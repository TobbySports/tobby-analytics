//! Seguimiento automatico de jugadores de un tramo (como el ATD de Metrica):
//! el clip pedido con un margen antes y despues, en segundo plano, con
//! progreso por eventos (`player-tracking`) y cancelacion.
//!
//! Etapas (crates/tracking-engine/src/player_tracking): FFmpeg lee el tramo a
//! 12,5 cuadros por segundo -> detector YOLOX (tarjeta grafica validada contra
//! la CPU con el primer cuadro) -> movimiento de camara y firmas de color ->
//! seguimiento offline. El resultado se guarda como JSON en `outputPath`.
//!
//! Archivos que necesita (se buscan en este orden): variable de entorno, al
//! lado del ejecutable, `binaries/` del proyecto (desarrollo):
//! - `onnxruntime.dll` (+ `DirectML.dll`): `ORT_DYLIB_PATH`;
//! - modelo `yolox_nano_futbol_v6.onnx`: `TOBBY_PLAYER_MODEL`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Runtime, State};
use tracking_engine::pacing;
use tracking_engine::player_tracking::appearance::RgbImage;
use tracking_engine::player_tracking::detector::{init_runtime, remembered_detector, Device};
use tracking_engine::player_tracking::segment::SegmentProcessor;
use tracking_engine::player_tracking::video::{probe_size, FrameReader};
use tracking_engine::player_tracking::{TrackSet, TrackingParams};

use super::turns::Turns;
use crate::services::ffmpeg;

pub const EVENT: &str = "player-tracking";
const MODEL_FILE: &str = "yolox_nano_futbol_v6.onnx";
const DETECTION_THRESHOLD: f32 = 0.2;
const DEFAULT_FPS: f64 = 12.5;
const DEFAULT_MARGIN_MS: f64 = 10_000.0;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerTrackingRequest {
    pub id: String,
    pub video_path: String,
    /// Tramo pedido (el clip), en ms del video.
    pub start_ms: f64,
    pub end_ms: f64,
    /// Margen antes y despues (por defecto 10 s, como Metrica).
    pub margin_ms: Option<f64>,
    /// Cuadros por segundo analizados (por defecto 12,5).
    pub fps: Option<f64>,
    pub output_path: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum TrackingStatus {
    Running,
    Finished,
    Canceled,
    Error,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerTrackingEvent {
    pub id: String,
    pub status: TrackingStatus,
    /// 0..1
    pub progress: f64,
    pub message: Option<String>,
    pub output_path: String,
}

/// Lo que se guarda en `outputPath`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerTrackingFile {
    pub version: u32,
    pub video_path: String,
    pub requested_start_ms: f64,
    pub requested_end_ms: f64,
    /// Donde empieza el tramo procesado (con el margen), en ms del video.
    pub segment_start_ms: f64,
    pub device: String,
    pub gpu_rejected: Option<String>,
    pub mosaic_frames: usize,
    pub seconds: f64,
    pub tracks: TrackSet,
}

/// Seguimientos en curso (id -> marca de cancelacion) y el ultimo aviso de cada
/// uno, para que el frontend lo recupere si se recarga la ventana.
#[derive(Default)]
pub struct PlayerTrackingJobs {
    jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
    last: Mutex<HashMap<String, PlayerTrackingEvent>>,
}

/// Solo una deteccion de clip completo a la vez.
static TURNS: Turns = Turns::new();

/// Archivo donde queda el error del ultimo intento (al lado del resultado).
pub fn error_path(output_path: &str) -> PathBuf {
    PathBuf::from(format!("{output_path}.error.txt"))
}

/// Tramo a procesar (segundos): el pedido con el margen, sin empezar antes de 0.
pub fn segment_range(start_ms: f64, end_ms: f64, margin_ms: f64) -> Result<(f64, f64), String> {
    if !(end_ms > start_ms) || !start_ms.is_finite() || !end_ms.is_finite() {
        return Err("el tramo debe terminar despues de empezar".into());
    }
    let start = (start_ms - margin_ms.max(0.0)).max(0.0);
    let end = end_ms + margin_ms.max(0.0);
    Ok((start / 1000.0, (end - start) / 1000.0))
}

/// Busca un archivo: variable de entorno, al lado del ejecutable o en `binaries/` del proyecto.
pub(super) fn find_file(env: &str, name: &str) -> Option<PathBuf> {
    if let Some(p) = std::env::var_os(env)
        .map(PathBuf::from)
        .filter(|p| p.is_file())
    {
        return Some(p);
    }
    let beside = std::env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(|d| d.join(name)));
    if let Some(p) = beside.filter(|p| p.is_file()) {
        return Some(p);
    }
    let bundled = std::env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(|d| d.join("binaries").join(name)));
    if let Some(p) = bundled.filter(|p| p.is_file()) {
        return Some(p);
    }
    Some(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(name),
    )
    .filter(|p| p.is_file())
}

pub(super) fn runtime_ready() -> Result<(), String> {
    static READY: OnceLock<Result<(), String>> = OnceLock::new();
    READY
        .get_or_init(|| {
            let dll = find_file("ORT_DYLIB_PATH", "onnxruntime.dll")
                .ok_or("no se encontro onnxruntime.dll")?;
            init_runtime(&dll).map_err(|e| format!("no se pudo cargar ONNX Runtime: {e}"))
        })
        .clone()
}

fn emit<R: Runtime>(
    app: &AppHandle<R>,
    jobs: &PlayerTrackingJobs,
    req: &PlayerTrackingRequest,
    status: TrackingStatus,
    progress: f64,
    message: Option<String>,
) {
    let event = PlayerTrackingEvent {
        id: req.id.clone(),
        status,
        progress,
        message,
        output_path: req.output_path.clone(),
    };
    if let Ok(mut last) = jobs.last.lock() {
        last.insert(req.id.clone(), event.clone());
    }
    let _ = app.emit(EVENT, event);
}

enum Outcome {
    Finished(String),
    Canceled,
}

fn run<R: Runtime>(
    app: &AppHandle<R>,
    jobs: &PlayerTrackingJobs,
    req: &PlayerTrackingRequest,
    cancel: &AtomicBool,
) -> Result<Outcome, String> {
    let started = Instant::now();
    runtime_ready()?;
    let model = find_file("TOBBY_PLAYER_MODEL", MODEL_FILE)
        .ok_or_else(|| format!("no se encontro el modelo {MODEL_FILE}"))?;
    let video = PathBuf::from(&req.video_path);
    let fps = req
        .fps
        .filter(|f| *f > 0.0 && *f <= 60.0)
        .unwrap_or(DEFAULT_FPS);
    let (start_s, duration_s) = segment_range(
        req.start_ms,
        req.end_ms,
        req.margin_ms.unwrap_or(DEFAULT_MARGIN_MS),
    )?;
    let (w, h) = probe_size(ffmpeg::command("ffprobe"), &video).map_err(|e| e.to_string())?;
    let mut reader = FrameReader::spawn(
        ffmpeg::background_command("ffmpeg"),
        &video,
        start_s,
        duration_s,
        fps,
        w,
        h,
    )
    .map_err(|e| e.to_string())?;
    let expected = (duration_s * fps).round().max(1.0);
    let params = TrackingParams::default();

    // El primer cuadro sirve de imagen de control para validar la tarjeta grafica.
    let first = reader
        .next_frame()
        .map_err(|e| e.to_string())?
        .ok_or("el tramo no tiene cuadros")?
        .to_vec();
    let control = RgbImage {
        data: &first,
        width: w,
        height: h,
    };
    let (detector, choice) =
        remembered_detector(&model, DETECTION_THRESHOLD, &control).map_err(|e| e.to_string())?;
    let device = match choice.device {
        Device::Cpu => "CPU".to_string(),
        Device::DirectMl(i) => format!("tarjeta grafica (DirectML {i})"),
    };
    log::info!(
        "seguimiento {}: {device}{}",
        req.id,
        choice
            .gpu_rejected
            .as_deref()
            .map(|r| format!(" ({r})"))
            .unwrap_or_default()
    );
    let mut seg = SegmentProcessor::new(detector, fps, &params, (start_s * fps).round() as u64);
    seg.push(&control).map_err(|e| e.to_string())?;
    let mut paced = Instant::now();
    loop {
        pacing::give_way(paced.elapsed());
        paced = Instant::now();
        if cancel.load(Ordering::Relaxed) {
            return Ok(Outcome::Canceled);
        }
        let Some(frame) = reader.next_frame().map_err(|e| e.to_string())? else {
            break;
        };
        seg.push(&RgbImage {
            data: frame,
            width: w,
            height: h,
        })
        .map_err(|e| e.to_string())?;
        let done = seg.frames_processed();
        if done % 5 == 0 {
            emit(
                app,
                jobs,
                req,
                TrackingStatus::Running,
                (done as f64 / expected).min(0.97),
                None,
            );
        }
    }
    let mosaic_frames = seg.mosaic_frames();
    // El seguimiento se fue alimentando cuadro a cuadro: aca solo queda la etapa offline.
    let tracks = seg.finish();
    let file = PlayerTrackingFile {
        version: 1,
        video_path: req.video_path.clone(),
        requested_start_ms: req.start_ms,
        requested_end_ms: req.end_ms,
        segment_start_ms: start_s * 1000.0,
        device: device.clone(),
        gpu_rejected: choice.gpu_rejected,
        mosaic_frames,
        seconds: started.elapsed().as_secs_f64(),
        tracks,
    };
    if let Some(dir) = Path::new(&req.output_path).parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    // Directo al disco, sin armar antes una copia entera del resultado en memoria.
    {
        use std::io::Write;
        let saved = std::fs::File::create(&req.output_path)
            .map(std::io::BufWriter::new)
            .map_err(|e| format!("no se pudo guardar {}: {e}", req.output_path))?;
        let mut out = saved;
        serde_json::to_writer(&mut out, &file).map_err(|e| format!("no se pudo armar el resultado: {e}"))?;
        out.flush().map_err(|e| format!("no se pudo guardar {}: {e}", req.output_path))?;
    }
    let _ = std::fs::remove_file(error_path(&req.output_path));
    Ok(Outcome::Finished(format!(
        "{} jugadores en {:.0} s ({device})",
        file.tracks.tracks.len(),
        file.seconds
    )))
}

/// La ventana avisa que se reproduce o se edita: los analisis en curso le dejan sitio.
#[tauri::command]
pub fn analysis_give_way() {
    pacing::ui_in_use();
}

/// Empieza el seguimiento de un tramo en segundo plano.
#[tauri::command]
pub fn player_tracking_start<R: Runtime>(
    app: AppHandle<R>,
    jobs: State<'_, Arc<PlayerTrackingJobs>>,
    request: PlayerTrackingRequest,
) -> Result<(), String> {
    segment_range(
        request.start_ms,
        request.end_ms,
        request.margin_ms.unwrap_or(DEFAULT_MARGIN_MS),
    )?;
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut map = jobs.jobs.lock().map_err(|e| e.to_string())?;
        if map.contains_key(&request.id) {
            return Err("ese seguimiento ya esta en curso".into());
        }
        map.insert(request.id.clone(), cancel.clone());
    }
    let jobs = jobs.inner().clone();
    std::thread::Builder::new()
        .name(format!("seguimiento-{}", request.id))
        .spawn(move || {
            emit(&app, &jobs, &request, TrackingStatus::Running, 0.0, None);
            pacing::work_in_background();
            let turn = TURNS.wait(&cancel, || {
                emit(&app, &jobs, &request, TrackingStatus::Running, 0.0, Some("en espera: se están detectando los jugadores de otra secuencia".into()));
            });
            // Un panico (p. ej. en el detector) no debe dejar el proceso «en curso» para siempre.
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                if turn.is_none() {
                    return Ok(Outcome::Canceled);
                }
                run(&app, &jobs, &request, &cancel)
            }))
                .unwrap_or_else(|panic| {
                    let text = panic
                        .downcast_ref::<String>()
                        .cloned()
                        .or_else(|| panic.downcast_ref::<&str>().map(|s| s.to_string()))
                        .unwrap_or_else(|| "error interno".into());
                    Err(format!("fallo inesperado: {text}"))
                });
            match result {
                Ok(Outcome::Finished(msg)) => {
                    emit(&app, &jobs, &request, TrackingStatus::Finished, 1.0, Some(msg))
                }
                Ok(Outcome::Canceled) => emit(&app, &jobs, &request, TrackingStatus::Canceled, 0.0, None),
                Err(e) => {
                    log::error!("seguimiento {}: {e}", request.id);
                    // Queda escrito para verlo aunque se recargue o se cierre la ventana.
                    if let Some(dir) = Path::new(&request.output_path).parent() {
                        let _ = std::fs::create_dir_all(dir);
                    }
                    let _ = std::fs::write(error_path(&request.output_path), &e);
                    emit(&app, &jobs, &request, TrackingStatus::Error, 0.0, Some(e));
                }
            }
            drop(turn);
            if let Ok(mut map) = jobs.jobs.lock() {
                map.remove(&request.id);
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Ultimo aviso de un seguimiento de esta sesion de la app (para retomar tras recargar la ventana).
#[tauri::command]
pub fn player_tracking_status(
    jobs: State<'_, Arc<PlayerTrackingJobs>>,
    id: String,
) -> Result<Option<PlayerTrackingEvent>, String> {
    let last = jobs.last.lock().map_err(|e| e.to_string())?;
    Ok(last.get(&id).cloned())
}

/// Cancela un seguimiento en curso. Devuelve si existia.
#[tauri::command]
pub fn player_tracking_cancel(
    jobs: State<'_, Arc<PlayerTrackingJobs>>,
    id: String,
) -> Result<bool, String> {
    let map = jobs.jobs.lock().map_err(|e| e.to_string())?;
    Ok(map
        .get(&id)
        .map(|c| c.store(true, Ordering::Relaxed))
        .is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn el_tramo_lleva_el_margen_y_no_empieza_antes_de_cero() {
        assert_eq!(
            segment_range(30_000.0, 40_000.0, 10_000.0).unwrap(),
            (20.0, 30.0)
        );
        assert_eq!(
            segment_range(5_000.0, 8_000.0, 10_000.0).unwrap(),
            (0.0, 18.0)
        );
        assert!(segment_range(8_000.0, 8_000.0, 0.0).is_err());
    }

    /// Prueba de punta a punta con un video local (no corre por defecto):
    /// TOBBY_TEST_VIDEO=ruta TOBBY_TEST_DESDE_MS=300000 cargo test -p app --release automated_tracking -- --ignored --nocapture
    /// (opcionales: TOBBY_TEST_HASTA_MS, TOBBY_TEST_MARGEN_MS, TOBBY_TEST_SALIDA)
    #[test]
    #[ignore]
    fn sigue_un_tramo_real() {
        let Some(video) = std::env::var_os("TOBBY_TEST_VIDEO") else {
            return;
        };
        let start: f64 = std::env::var("TOBBY_TEST_DESDE_MS")
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(0.0);
        // Opcionales, para repetir un tramo ya procesado y comparar resultados.
        let env_ms = |name: &str| std::env::var(name).ok().and_then(|s| s.parse::<f64>().ok());
        let end = env_ms("TOBBY_TEST_HASTA_MS").unwrap_or(start + 10_000.0);
        let margin = env_ms("TOBBY_TEST_MARGEN_MS").unwrap_or(0.0);
        let out = std::env::var_os("TOBBY_TEST_SALIDA")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::env::temp_dir().join("tobby-seguimiento-prueba.json"));
        let app = tauri::test::mock_app();
        let req = PlayerTrackingRequest {
            id: "prueba".into(),
            video_path: video.to_string_lossy().into(),
            start_ms: start,
            end_ms: end,
            margin_ms: Some(margin),
            fps: None,
            output_path: out.to_string_lossy().into(),
        };
        match run(app.handle(), &PlayerTrackingJobs::default(), &req, &AtomicBool::new(false)) {
            Ok(Outcome::Finished(msg)) => eprintln!("{msg} -> {}", out.display()),
            Ok(Outcome::Canceled) => panic!("no deberia cancelarse"),
            Err(e) => panic!("{e}"),
        }
        let text = std::fs::read_to_string(&out).unwrap();
        assert!(text.contains("\"tracks\""));
    }
}
