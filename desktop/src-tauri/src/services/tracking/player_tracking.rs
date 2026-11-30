//! «Tracking de Jugadores» (como el de Metrica): se eligen jugadores con clics y se
//! los sigue desde ahí, en segundo plano, hasta que se pierden, la app duda entre dos
//! personas o termina el clip.
//!
//! - `player_follow_snap`: la persona detectada más cerca de un punto de un cuadro (para
//!   crear un jugador con un clic donde no había caja).
//! - `player_follow_start` / `player_follow_cancel`: sigue a los jugadores dados desde su
//!   caja en un segundo del video; progreso y resultado por el evento `player-follow`.
//!   El resultado (cajas por cuadro y dónde y por qué se detuvo cada uno) se guarda como
//!   JSON en `outputPath`; el frontend lo suma al tracking del video.
//!
//! El motor está en `tracking_engine::player_tracking::follow`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Runtime, State};
use tracking_engine::player_tracking::appearance::RgbImage;
use tracking_engine::player_tracking::detector::{remembered_detector, with_shared_detector};
use tracking_engine::player_tracking::follow::FollowTarget;
use tracking_engine::player_tracking::follow_run::{follow_clip, Ending, Phase};
use tracking_engine::player_tracking::geometry::BoxPx;
use tracking_engine::player_tracking::video::{probe_size, reduced_size, FrameReader};

use super::automated_tracking::{find_file, runtime_ready};
use crate::services::ffmpeg;

pub const EVENT: &str = "player-follow";
const MODEL_FILE: &str = "yolox_nano_futbol_v6.onnx";
const THRESHOLD: f32 = 0.3;
const FPS: f64 = 12.5;
/// Alto al que se lee el video para seguir jugadores (como la referencia).
const FOLLOW_HEIGHT: usize = 540;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowTargetRequest {
    pub id: u32,
    pub x1: f64,
    pub y1: f64,
    pub x2: f64,
    pub y2: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerFollowRequest {
    /// Clave del proceso (el media).
    pub id: String,
    pub video_path: String,
    /// Segundo del archivo donde están las cajas de `targets`.
    pub start_seconds: f64,
    /// Hasta dónde seguir (fin del clip), en segundos del archivo.
    pub end_seconds: f64,
    pub targets: Vec<FollowTargetRequest>,
    pub output_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowStop {
    pub id: u32,
    /// Segundo del archivo del último cuadro en que se lo buscó.
    pub seconds: f64,
    /// `perdido`, `duda`, `cambio` (no coincide al verificar hacia atrás), `fin` o `detenido`.
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowFrame {
    /// Segundo del archivo.
    pub seconds: f64,
    pub bbox: BoxPx,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowPlayer {
    pub id: u32,
    pub frames: Vec<FollowFrame>,
}

/// Lo que se guarda en `outputPath`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowFile {
    pub fps: f64,
    pub width: usize,
    pub height: usize,
    pub start_seconds: f64,
    pub players: Vec<FollowPlayer>,
    pub stops: Vec<FollowStop>,
    /// Dónde se decidió en un cruce con poca diferencia (conviene revisar).
    pub reviews: Vec<FollowReview>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowReview {
    pub id: u32,
    pub seconds: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum FollowStatus {
    Running,
    Finished,
    Canceled,
    Error,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerFollowEvent {
    pub id: String,
    pub status: FollowStatus,
    /// Segundo del archivo alcanzado.
    pub seconds: f64,
    pub message: Option<String>,
    pub output_path: String,
}

#[derive(Default)]
pub struct PlayerFollowJobs {
    jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

fn emit<R: Runtime>(app: &AppHandle<R>, req: &PlayerFollowRequest, status: FollowStatus, seconds: f64, message: Option<String>) {
    let _ = app.emit(EVENT, PlayerFollowEvent { id: req.id.clone(), status, seconds, message, output_path: req.output_path.clone() });
}

fn model_path() -> Result<PathBuf, String> {
    runtime_ready()?;
    find_file("TOBBY_PLAYER_MODEL", MODEL_FILE).ok_or_else(|| format!("no se encontro el modelo {MODEL_FILE}"))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapRequest {
    pub video_path: String,
    pub seconds: f64,
    /// Punto del clic en la imagen (0..1, arriba a la izquierda = 0,0).
    pub u: f64,
    pub v: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapResult {
    pub bbox: Option<BoxPx>,
    pub width: usize,
    pub height: usize,
}

/// La persona detectada que contiene el punto o tiene los pies más cerca de él (o ninguna).
pub fn snap(req: &SnapRequest) -> Result<SnapResult, String> {
    let model = model_path()?;
    let video = PathBuf::from(&req.video_path);
    let (w, h) = probe_size(ffmpeg::command("ffprobe"), &video).map_err(|e| e.to_string())?;
    let mut reader = FrameReader::spawn(ffmpeg::command("ffmpeg"), &video, req.seconds.max(0.0), 1.0 / FPS, FPS, w, h).map_err(|e| e.to_string())?;
    let frame = reader.next_frame().map_err(|e| e.to_string())?.ok_or("no hay cuadro en ese momento")?.to_vec();
    let img = RgbImage { data: &frame, width: w, height: h };
    let (px, py) = (req.u * w as f64, req.v * h as f64);
    // Un recorte alrededor del clic: los jugadores lejanos se ven grandes.
    let side = (h as f64 * 0.25).max(160.0);
    let x0 = (px - side / 2.0).clamp(0.0, (w as f64 - side).max(0.0)) as usize;
    let y0 = (py - side / 2.0).clamp(0.0, (h as f64 - side).max(0.0)) as usize;
    let cw = (side as usize).min(w - x0);
    let ch = (side as usize).min(h - y0);
    // El detector queda abierto entre clics (antes se abría en CPU y GPU en cada uno).
    let dets = with_shared_detector(&model, THRESHOLD, &img, |detector| detector.detect_region(&img, x0, y0, cw, ch)).map_err(|e| e.to_string())?;
    let inside = |b: &BoxPx| px >= b.x1 && px <= b.x2 && py >= b.y1 && py <= b.y2;
    let distance = |b: &BoxPx| {
        let f = b.feet();
        (f[0] - px).hypot(f[1] - 0.5 * b.height() - py) / b.height().max(1.0)
    };
    let best = dets
        .iter()
        .map(|d| d.bbox)
        .filter(|b| inside(b) || distance(b) < 1.0)
        .min_by(|a, b| (!inside(a), distance(a)).partial_cmp(&(!inside(b), distance(b))).unwrap_or(std::cmp::Ordering::Equal));
    Ok(SnapResult { bbox: best, width: w, height: h })
}

/// Ubica al jugador donde se hizo clic (para crear un jugador nuevo).
#[tauri::command]
pub async fn player_follow_snap(request: SnapRequest) -> Result<SnapResult, String> {
    tokio::task::spawn_blocking(move || snap(&request)).await.map_err(|e| e.to_string())?
}

enum Outcome {
    Finished(String),
    Canceled,
}

fn run<R: Runtime>(app: &AppHandle<R>, req: &PlayerFollowRequest, cancel: &AtomicBool) -> Result<Outcome, String> {
    let model = model_path()?;
    let video = PathBuf::from(&req.video_path);
    let (w, h) = probe_size(ffmpeg::command("ffprobe"), &video).map_err(|e| e.to_string())?;
    // Como la referencia, se sigue sobre el video a 540p: menos datos por cuadro, y el detector
    // igual trabaja sobre recortes ampliados alrededor de cada jugador.
    let (rw, rh, s) = reduced_size(w, h, FOLLOW_HEIGHT);
    let scale = |b: BoxPx, k: f64| BoxPx { x1: b.x1 * k, y1: b.y1 * k, x2: b.x2 * k, y2: b.y2 * k };
    let mut open = |first: usize, count: usize| {
        let (t, d) = (req.start_seconds.max(0.0) + first as f64 / FPS, count as f64 / FPS);
        if s < 1.0 {
            FrameReader::spawn_scaled(ffmpeg::command("ffmpeg"), &video, t, d, FPS, rw, rh)
        } else {
            FrameReader::spawn(ffmpeg::command("ffmpeg"), &video, t, d, FPS, w, h)
        }
    };
    let targets: Vec<FollowTarget> = req.targets.iter().map(|t| FollowTarget { id: t.id, bbox: scale(BoxPx { x1: t.x1, y1: t.y1, x2: t.x2, y2: t.y2 }, s) }).collect();
    let max_frames = ((req.end_seconds - req.start_seconds) * FPS).round().max(1.0) as usize;
    let at = |frame: usize| req.start_seconds + frame as f64 / FPS;
    let mut reached = 0usize;
    let (runs, canceled) = follow_clip(
        &mut open,
        rw,
        rh,
        max_frames,
        &targets,
        |first| remembered_detector(&model, THRESHOLD, first).map(|(d, _)| d).map_err(|e| e.to_string()),
        true,
        &mut |phase, f| {
            match phase {
                Phase::Forward => {
                    reached = f;
                    if f % 3 == 0 {
                        emit(app, req, FollowStatus::Running, at(f), None);
                    }
                }
                // Verificando hacia atrás: el avance va del final al principio.
                Phase::Backward if f % 3 == 0 => emit(app, req, FollowStatus::Running, at(f), Some("verificando".into())),
                Phase::Backward => {}
            }
            !cancel.load(Ordering::Relaxed)
        },
    )?;
    let reason = |e: Ending| match e {
        Ending::Lost => "perdido",
        Ending::Doubt => "duda",
        Ending::Switch => "cambio",
        Ending::End => "fin",
        Ending::Canceled => "detenido",
    };
    let file = FollowFile {
        fps: FPS,
        width: w,
        height: h,
        start_seconds: req.start_seconds,
        players: runs.iter().map(|r| FollowPlayer { id: r.id, frames: r.frames.iter().map(|(f, b)| FollowFrame { seconds: at(*f), bbox: scale(*b, 1.0 / s) }).collect() }).collect(),
        stops: runs.iter().map(|r| FollowStop { id: r.id, seconds: at(r.stop.0), reason: reason(r.stop.1).into() }).collect(),
        reviews: runs.iter().flat_map(|r| r.reviews.iter().map(move |f| FollowReview { id: r.id, seconds: at(*f) })).collect(),
    };
    if let Some(dir) = Path::new(&req.output_path).parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&req.output_path, serde_json::to_string(&file).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    if canceled {
        return Ok(Outcome::Canceled);
    }
    Ok(Outcome::Finished(format!("{:.1} s seguidos", reached as f64 / FPS)))
}

/// Empieza a seguir a los jugadores dados, en segundo plano.
#[tauri::command]
pub fn player_follow_start<R: Runtime>(app: AppHandle<R>, jobs: State<'_, Arc<PlayerFollowJobs>>, request: PlayerFollowRequest) -> Result<(), String> {
    if request.targets.is_empty() {
        return Err("no hay jugadores para seguir".into());
    }
    if request.end_seconds <= request.start_seconds {
        return Err("no queda clip para seguir".into());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut map = jobs.jobs.lock().map_err(|e| e.to_string())?;
        if map.contains_key(&request.id) {
            return Err("ya se están siguiendo jugadores en este video".into());
        }
        map.insert(request.id.clone(), cancel.clone());
    }
    let jobs = jobs.inner().clone();
    std::thread::Builder::new()
        .name(format!("seguir-{}", request.id))
        .spawn(move || {
            emit(&app, &request, FollowStatus::Running, request.start_seconds, None);
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(&app, &request, &cancel)))
                .unwrap_or_else(|_| Err("fallo inesperado al seguir jugadores".into()));
            // Al cancelar también queda escrito lo seguido hasta ahí (el frontend lo suma).
            match result {
                Ok(Outcome::Finished(msg)) => emit(&app, &request, FollowStatus::Finished, request.end_seconds, Some(msg)),
                Ok(Outcome::Canceled) => emit(&app, &request, FollowStatus::Canceled, request.start_seconds, None),
                Err(e) => {
                    log::error!("seguir jugadores {}: {e}", request.id);
                    emit(&app, &request, FollowStatus::Error, request.start_seconds, Some(e));
                }
            }
            if let Ok(mut map) = jobs.jobs.lock() {
                map.remove(&request.id);
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Detiene el seguimiento (lo seguido hasta ahí se guarda igual). Devuelve si existía.
#[tauri::command]
pub fn player_follow_cancel(jobs: State<'_, Arc<PlayerFollowJobs>>, id: String) -> Result<bool, String> {
    let map = jobs.jobs.lock().map_err(|e| e.to_string())?;
    Ok(map.get(&id).map(|c| c.store(true, Ordering::Relaxed)).is_some())
}
