// Exportar timelines a video con FFmpeg (Fase 7). Dos caminos:
// - Solo video: FFmpeg recorta cada tramo de los archivos originales, los
//   lleva al mismo tamano y cuadros por segundo, y los une.
// - Video con dibujos: el frontend dibuja cada cuadro (video + dibujos) y lo
//   manda en RGBA crudo (`export_video_frame`); FFmpeg lo codifica y le suma
//   el audio de los tramos originales.
use super::ffmpeg::seconds;
use super::frame_socket::{self, FrameSocket};
use super::media_process::MediaProcesses;
use serde::Deserialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, LazyLock, Mutex};
use tauri::{AppHandle, State};

/// Un tramo de un archivo de video (un timeline).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSegment {
    pub path: String,
    pub start_ms: f64,
    pub end_ms: f64,
    #[serde(default = "yes")]
    pub has_audio: bool,
    /// Pausas: el primer cuadro repetido (y silencio) antes del tramo, en ms.
    #[serde(default)]
    pub pad_before_ms: f64,
    /// Pausas: el ultimo cuadro repetido (y silencio) despues del tramo, en ms.
    #[serde(default)]
    pub pad_after_ms: f64,
}

impl ExportSegment {
    /// Lo que se lee del archivo.
    fn media_ms(&self) -> f64 {
        (self.end_ms - self.start_ms).max(0.0)
    }
    /// Lo que dura en el video exportado (con las pausas).
    fn output_ms(&self) -> f64 {
        self.media_ms() + self.pad_before_ms.max(0.0) + self.pad_after_ms.max(0.0)
    }
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportVideoRequest {
    pub id: String,
    pub output_path: String,
    pub segments: Vec<ExportSegment>,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    /// `h264` o `hevc`.
    #[serde(default)]
    pub codec: String,
    /// `highest` .. `lowest`; `custom` usa `bitrate`.
    #[serde(default)]
    pub quality: String,
    #[serde(default)]
    pub bitrate: u64,
    #[serde(default = "yes")]
    pub hardware_acceleration: bool,
    #[serde(default)]
    pub pixel_format: String,
    #[serde(default)]
    pub audio: bool,
    #[serde(default = "default_audio_sample_rate")]
    pub audio_sample_rate: u32,
    /// Los cuadros los dibuja el frontend.
    #[serde(default)]
    pub frames: bool,
    /// Formato de esos cuadros: `rgba` (filas de abajo hacia arriba, como `readPixels`)
    /// o `yuv420p` (planos I420 BT.709 de rango limitado, filas de arriba hacia abajo,
    /// convertidos en la GPU: 2,7 veces menos bytes y FFmpeg no convierte colores).
    #[serde(default)]
    pub frame_format: String,
}

fn default_audio_sample_rate() -> u32 {
    48_000
}

impl ExportVideoRequest {
    pub fn total_ms(&self) -> f64 {
        self.segments.iter().map(ExportSegment::output_ms).sum()
    }

    /// Los cuadros del frontend llegan ya en YUV 4:2:0.
    pub fn yuv_frames(&self) -> bool {
        self.frame_format == "yuv420p"
    }

    /// Bytes de cada cuadro que manda el frontend.
    pub fn frame_bytes(&self) -> usize {
        let pixels = even(self.width) as usize * even(self.height) as usize;
        if self.yuv_frames() {
            pixels * 3 / 2
        } else {
            pixels * 4
        }
    }
}

/// Etiquetas de color de los cuadros YUV de la GPU (BT.709, rango limitado).
const BT709: [&str; 8] = [
    "-color_range",
    "tv",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
];

/// Tamanos pares (los codecs con yuv420p lo exigen).
fn even(value: u32) -> u32 {
    (value.max(2) / 2) * 2
}

/// Calidad constante: menor = mejor.
fn crf(codec: &str, quality: &str) -> u32 {
    let h264 = match quality {
        "highest" => 16,
        "high" => 19,
        "medium" => 23,
        "low" => 27,
        "lowest" => 31,
        _ => 21,
    };
    // HEVC rinde lo mismo con unos 5 puntos mas.
    if codec == "hevc" {
        h264 + 5
    } else {
        h264
    }
}

/// Argumentos de FFmpeg para un export (sin los de progreso).
pub fn build_export_args(request: &ExportVideoRequest) -> Result<Vec<String>, String> {
    let software = if request.codec == "hevc" {
        "libx265"
    } else {
        "libx264"
    };
    build_export_args_with_encoder(request, software)
}

fn build_export_args_with_encoder(
    request: &ExportVideoRequest,
    encoder: &str,
) -> Result<Vec<String>, String> {
    if request.segments.is_empty() {
        return Err("no hay tramos para exportar".into());
    }
    let (width, height) = (even(request.width), even(request.height));
    let fps = if request.fps > 0.0 { request.fps } else { 25.0 };
    let hardware = encoder != "libx264" && encoder != "libx265";
    let pixel_format = if hardware && request.pixel_format == "nv12" {
        "nv12"
    } else {
        "yuv420p"
    };
    let audio_rate = request.audio_sample_rate.clamp(7_350, 192_000);
    let mut args: Vec<String> = Vec::new();
    let push =
        |args: &mut Vec<String>, list: &[&str]| args.extend(list.iter().map(|s| s.to_string()));
    let offset = usize::from(request.frames);
    if request.frames {
        if request.yuv_frames() {
            push(&mut args, &BT709);
        }
        push(
            &mut args,
            &[
                "-f",
                "rawvideo",
                "-pix_fmt",
                if request.yuv_frames() {
                    "yuv420p"
                } else {
                    "rgba"
                },
                "-s",
                &format!("{width}x{height}"),
                "-framerate",
                &format!("{fps}"),
                "-i",
                "pipe:0",
            ],
        );
    }
    for segment in &request.segments {
        push(
            &mut args,
            &[
                "-ss",
                &seconds(segment.start_ms),
                "-t",
                &seconds(segment.end_ms - segment.start_ms),
                "-i",
                &segment.path,
            ],
        );
    }
    let n = request.segments.len();
    let mut filters: Vec<String> = Vec::new();
    let mut concat_inputs = String::new();
    for (i, segment) in request.segments.iter().enumerate() {
        let input = i + offset;
        let duration = seconds(segment.output_ms());
        let (before, after) = (
            segment.pad_before_ms.max(0.0),
            segment.pad_after_ms.max(0.0),
        );
        if !request.frames {
            // Pausas: se repite el primer o el ultimo cuadro.
            let freeze = if before > 0.0 || after > 0.0 {
                format!(
                    ",tpad=start_mode=clone:start_duration={}:stop_mode=clone:stop_duration={}",
                    seconds(before),
                    seconds(after)
                )
            } else {
                String::new()
            };
            filters.push(format!("[{input}:v]scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={fps}{freeze},format={pixel_format}[v{i}]"));
            concat_inputs.push_str(&format!("[v{i}]"));
        }
        if request.audio {
            if segment.has_audio {
                // Silencio en las pausas: antes con adelay, despues lo rellena apad.
                let delay = if before > 0.0 {
                    format!(",adelay={}:all=1", before.round() as u64)
                } else {
                    String::new()
                };
                filters.push(format!("[{input}:a]aresample={audio_rate},aformat=channel_layouts=stereo{delay},apad,atrim=duration={duration}[a{i}]"));
            } else {
                filters.push(format!(
                    "anullsrc=r={audio_rate}:cl=stereo,atrim=duration={duration}[a{i}]"
                ));
            }
            concat_inputs.push_str(&format!("[a{i}]"));
        }
    }
    let audio = u8::from(request.audio);
    if request.frames {
        if request.yuv_frames() {
            // Ya viene en 4:2:0 y derecho: a lo sumo se reordena a NV12 para el hardware.
            filters.push(format!("[0:v]format={pixel_format}[vout]"));
        } else {
            // readPixels entrega las filas de abajo hacia arriba.
            filters.push(format!("[0:v]vflip,format={pixel_format}[vout]"));
        }
        if request.audio {
            filters.push(format!("{concat_inputs}concat=n={n}:v=0:a=1[aout]"));
        }
    } else {
        filters.push(format!(
            "{concat_inputs}concat=n={n}:v=1:a={audio}[vout]{}",
            if request.audio { "[aout]" } else { "" }
        ));
    }
    push(
        &mut args,
        &["-filter_complex", &filters.join(";"), "-map", "[vout]"],
    );
    if request.audio {
        push(
            &mut args,
            &["-map", "[aout]", "-c:a", "aac", "-b:a", "192k"],
        );
    }
    push(&mut args, &["-c:v", encoder]);
    if request.frames && request.yuv_frames() {
        // El archivo dice cómo leer los colores (sin esto, cada reproductor adivina).
        push(&mut args, &BT709);
    }
    if hardware {
        push(&mut args, &["-pix_fmt", pixel_format]);
        if encoder.ends_with("_amf") {
            // Medido en una Radeon Vega 8 (720p50): 14 % más rápido, con el mismo SSIM y tamaño.
            push(&mut args, &["-quality", "speed"]);
        }
    } else {
        // Cuatro hilos reducen el pico de RAM en equipos con memoria compartida GPU.
        push(
            &mut args,
            &[
                "-threads", "4", "-preset", "veryfast", "-pix_fmt", "yuv420p",
            ],
        );
    }
    if request.quality == "custom" && request.bitrate > 0 {
        push(
            &mut args,
            &[
                "-b:v",
                &request.bitrate.to_string(),
                "-maxrate",
                &request.bitrate.to_string(),
                "-bufsize",
                &(request.bitrate * 2).to_string(),
            ],
        );
    } else if hardware {
        let factor = match request.quality.as_str() {
            "highest" => 10.0,
            "high" => 6.5,
            "medium" => 4.8,
            "low" => 3.0,
            "lowest" => 1.5,
            _ => 6.5,
        };
        let efficiency = if request.codec == "hevc" { 0.65 } else { 1.0 };
        let bitrate = ((width as f64 * height as f64 * fps * factor * 0.025 * efficiency).round()
            as u64)
            .max(100_000);
        push(
            &mut args,
            &[
                "-b:v",
                &bitrate.to_string(),
                "-maxrate",
                &bitrate.to_string(),
                "-bufsize",
                &(bitrate * 2).to_string(),
            ],
        );
    } else {
        push(
            &mut args,
            &["-crf", &crf(&request.codec, &request.quality).to_string()],
        );
    }
    if request.codec == "hevc" {
        // Para que lo reconozcan los reproductores de Apple.
        push(&mut args, &["-tag:v", "hvc1"]);
    }
    push(
        &mut args,
        &[
            "-t",
            &seconds(request.total_ms()),
            "-movflags",
            "+faststart",
            "-n",
            &request.output_path,
        ],
    );
    Ok(args)
}

/// Codificador para ese export: el que responde en este equipo y, además, acepta el tamaño, el
/// ritmo y el formato pedidos (una tarjeta puede codificar 720p y no 4K a 60). Si ninguno de los
/// de la tarjeta puede, la CPU.
fn encoder_for(request: &ExportVideoRequest) -> &'static str {
    use super::live_recorder::{H264_HARDWARE_ENCODERS, H265_HARDWARE_ENCODERS, video_encoder};
    let hevc = request.codec == "hevc";
    let found = video_encoder(if hevc { "h265" } else { "h264" }, request.hardware_acceleration);
    let (candidates, software) = if hevc {
        (H265_HARDWARE_ENCODERS, "libx265")
    } else {
        (H264_HARDWARE_ENCODERS, "libx264")
    };
    choose_encoder(found, &candidates, software, |name| accepts(name, request))
}

fn choose_encoder(
    found: &'static str,
    candidates: &[&'static str],
    software: &'static str,
    mut accepts: impl FnMut(&str) -> bool,
) -> &'static str {
    if found == software {
        return software;
    }
    std::iter::once(found)
        .chain(candidates.iter().copied().filter(|name| *name != found))
        .find(|name| accepts(name))
        .unwrap_or(software)
}

/// Codifica tres cuadros negros como los del export. Se prueba una vez por combinación.
fn accepts(encoder: &str, request: &ExportVideoRequest) -> bool {
    static KNOWN: LazyLock<Mutex<HashMap<String, bool>>> = LazyLock::new(Default::default);
    let format = if request.pixel_format == "nv12" { "nv12" } else { "yuv420p" };
    let (width, height) = (even(request.width), even(request.height));
    let fps = if request.fps > 0.0 { request.fps } else { 25.0 };
    let source = format!("color=c=black:s={width}x{height}:r={fps}");
    let key = format!("{encoder}|{source}|{format}");
    if let Some(known) = KNOWN.lock().ok().and_then(|k| k.get(&key).copied()) {
        return known;
    }
    let works = super::ffmpeg::command("ffmpeg")
        .args(["-hide_banner", "-loglevel", "error", "-nostdin", "-f", "lavfi", "-i", &source])
        .args(["-frames:v", "3", "-c:v", encoder, "-pix_fmt", format, "-f", "null", "-"])
        .stdin(std::process::Stdio::null())
        .output()
        .is_ok_and(|out| out.status.success());
    if let Ok(mut known) = KNOWN.lock() {
        known.insert(key, works);
    }
    works
}

/// Empieza un export. Con `frames`, devuelve el canal local por el que el
/// frontend manda los cuadros (ver `frame_socket`).
#[tauri::command]
pub async fn export_video_start(
    app: AppHandle,
    webview: tauri::Webview,
    request: ExportVideoRequest,
    processes: State<'_, Arc<MediaProcesses>>,
) -> Result<Option<FrameSocket>, String> {
    if PathBuf::from(&request.output_path).exists() {
        return Err(format!(
            "ya existe '{}'; elige otro nombre o carpeta",
            request.output_path
        ));
    }
    let asked = request.clone();
    let encoder = tokio::task::spawn_blocking(move || encoder_for(&asked))
        .await
        .map_err(|e| e.to_string())?;
    let args = build_export_args_with_encoder(&request, encoder)?;
    let processes = processes.inner().clone();
    processes.spawn(
        app,
        request.id.clone(),
        args,
        request.total_ms(),
        PathBuf::from(&request.output_path),
        request.frames,
    )?;
    if !request.frames {
        return Ok(None);
    }
    let frame_bytes = request.frame_bytes();
    let shape = frame_socket::OutputShape { width: request.width, height: request.height, fps: request.fps };
    match frame_socket::open(processes.clone(), request.id.clone(), frame_bytes, shape, Some(webview)).await {
        Ok(socket) => Ok(Some(socket)),
        Err(error) => {
            let _ = processes.cancel(&request.id);
            Err(error)
        }
    }
}

/// Un cuadro RGBA del export `x-export-id` (cuerpo vacio = repetir el anterior).
/// Camino anterior por IPC; el frontend usa el canal de `frame_socket`.
#[tauri::command]
pub async fn export_video_frame(
    request: tauri::ipc::Request<'_>,
    processes: State<'_, Arc<MediaProcesses>>,
) -> Result<(), String> {
    let id = request
        .headers()
        .get("x-export-id")
        .and_then(|v| v.to_str().ok())
        .ok_or("falta el id del export")?
        .to_string();
    let frame = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        _ => Vec::new(),
    };
    let processes = processes.inner().clone();
    tauri::async_runtime::spawn_blocking(move || processes.write_frame(&id, frame))
        .await
        .map_err(|e| e.to_string())?
}

/// Ya se mandaron todos los cuadros.
#[tauri::command]
pub fn export_video_finish(
    id: String,
    processes: State<'_, Arc<MediaProcesses>>,
) -> Result<(), String> {
    processes.finish_frames(&id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(frames: bool, audio: bool) -> ExportVideoRequest {
        ExportVideoRequest {
            id: "e".into(),
            output_path: "salida.mp4".into(),
            segments: vec![
                ExportSegment {
                    path: "a.mp4".into(),
                    start_ms: 1000.0,
                    end_ms: 3500.0,
                    has_audio: true,
                    pad_before_ms: 0.0,
                    pad_after_ms: 0.0,
                },
                ExportSegment {
                    path: "b.mp4".into(),
                    start_ms: 0.0,
                    end_ms: 2000.0,
                    has_audio: false,
                    pad_before_ms: 0.0,
                    pad_after_ms: 0.0,
                },
            ],
            width: 1281,
            height: 721,
            fps: 25.0,
            codec: "h264".into(),
            quality: "high".into(),
            bitrate: 0,
            hardware_acceleration: false,
            pixel_format: "yuv420p".into(),
            audio,
            audio_sample_rate: 48_000,
            frames,
            frame_format: String::new(),
        }
    }

    #[test]
    fn solo_video_recorta_y_une_los_tramos() {
        let args = build_export_args(&request(false, true)).unwrap();
        let joined = args.join(" ");
        assert!(joined.contains("-ss 1.000 -t 2.500 -i a.mp4"));
        assert!(joined.contains("-ss 0.000 -t 2.000 -i b.mp4"));
        // Tamano par y el mismo para los dos tramos.
        assert!(joined.contains("scale=1280:720"));
        // El tramo sin audio pone silencio.
        assert!(joined.contains("anullsrc=r=48000:cl=stereo,atrim=duration=2.000[a1]"));
        assert!(joined.contains("[v0][a0][v1][a1]concat=n=2:v=1:a=1[vout][aout]"));
        assert!(joined.contains("-crf 19"));
        assert!(joined.contains("-c:v libx264 -threads 4"));
        assert!(joined.ends_with("-t 4.500 -movflags +faststart -n salida.mp4"));
    }

    #[test]
    fn con_dibujos_lee_los_cuadros_de_la_entrada() {
        let args = build_export_args(&request(true, false)).unwrap();
        let joined = args.join(" ");
        assert!(joined.starts_with("-f rawvideo -pix_fmt rgba -s 1280x720 -framerate 25 -i pipe:0"));
        assert!(joined.contains("[0:v]vflip,format=yuv420p[vout]"));
        assert!(!joined.contains("concat"));
        assert!(!joined.contains("-c:a"));
    }

    #[test]
    fn con_dibujos_en_yuv_no_convierte_ni_da_vuelta() {
        let mut r = request(true, false);
        r.frame_format = "yuv420p".into();
        let joined = build_export_args(&r).unwrap().join(" ");
        assert!(joined.starts_with("-color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709 -f rawvideo -pix_fmt yuv420p -s 1280x720"));
        assert!(joined.contains("[0:v]format=yuv420p[vout]"));
        assert!(!joined.contains("vflip"));
        assert!(joined.contains("-c:v libx264 -color_range tv -colorspace bt709"));
        assert_eq!(r.frame_bytes(), 1280 * 720 * 3 / 2);
        r.frame_format = "rgba".into();
        assert_eq!(r.frame_bytes(), 1280 * 720 * 4);
    }

    #[test]
    fn con_dibujos_y_audio_une_solo_el_audio() {
        let joined = build_export_args(&request(true, true)).unwrap().join(" ");
        // Los archivos son las entradas 1 y 2 (la 0 son los cuadros).
        assert!(joined.contains("[1:a]aresample"));
        assert!(joined.contains("[a0][a1]concat=n=2:v=0:a=1[aout]"));
    }

    #[test]
    fn hevc_y_bitrate_propio() {
        let mut r = request(false, false);
        r.codec = "hevc".into();
        r.quality = "custom".into();
        r.bitrate = 8_000_000;
        let joined = build_export_args(&r).unwrap().join(" ");
        assert!(joined.contains("-c:v libx265"));
        assert!(joined.contains("-b:v 8000000"));
        assert!(joined.contains("-tag:v hvc1"));
    }

    #[test]
    fn hardware_respeta_formato_calidad_y_frecuencia_de_audio() {
        let mut r = request(false, true);
        r.hardware_acceleration = true;
        r.pixel_format = "nv12".into();
        r.audio_sample_rate = 44_100;
        let joined = build_export_args_with_encoder(&r, "h264_nvenc")
            .unwrap()
            .join(" ");
        assert!(joined.contains("format=nv12"));
        assert!(joined.contains("aresample=44100"));
        assert!(joined.contains("anullsrc=r=44100"));
        assert!(joined.contains("-c:v h264_nvenc -pix_fmt nv12"));
        assert!(!joined.contains("-quality"));
        let amd = build_export_args_with_encoder(&r, "h264_amf")
            .unwrap()
            .join(" ");
        assert!(amd.contains("-c:v h264_amf -pix_fmt nv12 -quality speed"));
        assert!(joined.contains("-b:v "));
        assert!(!joined.contains("-crf"));
        assert!(!joined.contains("-preset veryfast"));
        assert!(joined.ends_with("-n salida.mp4"));
    }

    #[test]
    fn las_pausas_repiten_el_cuadro_y_ponen_silencio() {
        let mut r = request(false, true);
        r.segments[0].pad_after_ms = 5000.0;
        r.segments[1].pad_before_ms = 1000.0;
        let joined = build_export_args(&r).unwrap().join(" ");
        // Se lee lo mismo del archivo; lo que dura la pausa se agrega con el cuadro repetido.
        assert!(joined.contains("-ss 1.000 -t 2.500 -i a.mp4"));
        assert!(joined.contains("fps=25,tpad=start_mode=clone:start_duration=0.000:stop_mode=clone:stop_duration=5.000,format=yuv420p[v0]"));
        assert!(joined.contains(
            "tpad=start_mode=clone:start_duration=1.000:stop_mode=clone:stop_duration=0.000"
        ));
        assert!(joined.contains("apad,atrim=duration=7.500[a0]"));
        assert!(joined.contains("anullsrc=r=48000:cl=stereo,atrim=duration=3.000[a1]"));
        assert!(joined.ends_with("-t 10.500 -movflags +faststart -n salida.mp4"));
        let mut r = request(true, true);
        r.segments[1].has_audio = true;
        r.segments[1].pad_before_ms = 1000.0;
        let joined = build_export_args(&r).unwrap().join(" ");
        assert!(joined.contains("adelay=1000:all=1,apad,atrim=duration=3.000[a1]"));
    }

    #[test]
    fn el_codificador_tiene_que_aceptar_lo_pedido() {
        let all = ["h264_nvenc", "h264_qsv", "h264_amf"];
        let choose = |found, works: &[&str]| {
            let mut tried = Vec::new();
            let chosen = choose_encoder(found, &all, "libx264", |name| {
                tried.push(name.to_string());
                works.contains(&name)
            });
            (chosen, tried)
        };
        assert_eq!(choose("h264_qsv", &["h264_qsv"]), ("h264_qsv", vec!["h264_qsv".to_string()]));
        // Con dos tarjetas, la otra puede aceptar lo que la primera no.
        assert_eq!(choose("h264_nvenc", &["h264_amf"]).0, "h264_amf");
        assert_eq!(choose("h264_amf", &[]).0, "libx264");
        // Sin aceleración no se prueba nada.
        assert_eq!(choose("libx264", &all), ("libx264", vec![]));
    }

    #[test]
    fn sin_tramos_es_un_error() {
        let mut r = request(false, false);
        r.segments.clear();
        assert!(build_export_args(&r).is_err());
    }

    /// Con FFmpeg disponible: exporta de verdad los dos caminos.
    #[test]
    fn exporta_videos_reales() {
        use crate::services::{ffmpeg, media::probe};
        use std::io::Write;
        let dir = crate::state::test_support::temp_dir();
        let source = dir.join("fuente.mp4");
        let made = ffmpeg::command("ffmpeg")
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc=size=320x180:rate=25:duration=4",
                "-f",
                "lavfi",
                "-i",
                "sine=duration=4",
                "-shortest",
                "-y",
            ])
            .arg(&source)
            .status();
        if !made.is_ok_and(|s| s.success()) {
            eprintln!("sin FFmpeg: se omite");
            return;
        }
        let path = source.to_string_lossy().to_string();
        let base = |output: &str, frames: bool| ExportVideoRequest {
            id: output.into(),
            output_path: dir.join(output).to_string_lossy().to_string(),
            segments: vec![
                ExportSegment {
                    path: path.clone(),
                    start_ms: 500.0,
                    end_ms: 1500.0,
                    has_audio: true,
                    pad_before_ms: 0.0,
                    pad_after_ms: 0.0,
                },
                ExportSegment {
                    path: path.clone(),
                    start_ms: 2000.0,
                    end_ms: 3000.0,
                    has_audio: false,
                    pad_before_ms: 0.0,
                    pad_after_ms: 0.0,
                },
            ],
            width: 320,
            height: 180,
            fps: 25.0,
            codec: "h264".into(),
            quality: "medium".into(),
            bitrate: 0,
            hardware_acceleration: false,
            pixel_format: "yuv420p".into(),
            audio: true,
            audio_sample_rate: 48_000,
            frames,
            frame_format: String::new(),
        };
        // Solo video.
        let request = base("solo.mp4", false);
        let status = ffmpeg::command("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-nostdin"])
            .args(build_export_args(&request).unwrap())
            .status()
            .unwrap();
        assert!(status.success());
        let out = probe(std::path::Path::new(&request.output_path)).unwrap();
        assert!(out.has_video && out.has_audio);
        assert!(
            (out.duration_ms - 2000.0).abs() < 150.0,
            "duracion {}",
            out.duration_ms
        );
        // Con una pausa de 1,5 s al final del primer tramo.
        let mut request = base("pausa.mp4", false);
        request.segments[0].pad_after_ms = 1500.0;
        let status = ffmpeg::command("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-nostdin"])
            .args(build_export_args(&request).unwrap())
            .status()
            .unwrap();
        assert!(status.success());
        let out = probe(std::path::Path::new(&request.output_path)).unwrap();
        assert!(out.has_video && out.has_audio);
        assert!(
            (out.duration_ms - 3500.0).abs() < 150.0,
            "duracion con pausa {}",
            out.duration_ms
        );
        // Con cuadros por la entrada (50 cuadros = 2 s a 25 fps).
        let request = base("dibujos.mp4", true);
        let mut child = ffmpeg::command("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error"])
            .args(build_export_args(&request).unwrap())
            .stdin(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        let frame = vec![128u8; 320 * 180 * 4];
        let mut stdin = child.stdin.take().unwrap();
        for _ in 0..50 {
            stdin.write_all(&frame).unwrap();
        }
        drop(stdin);
        assert!(child.wait().unwrap().success());
        let out = probe(std::path::Path::new(&request.output_path)).unwrap();
        assert_eq!((out.width, out.height), (320, 180));
        assert!(out.has_audio);
        assert!(
            (out.duration_ms - 2000.0).abs() < 150.0,
            "duracion {}",
            out.duration_ms
        );
        // Los mismos cuadros ya en YUV 4:2:0 (como los convierte la GPU).
        let mut request = base("dibujos_yuv.mp4", true);
        request.frame_format = "yuv420p".into();
        let mut child = ffmpeg::command("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error"])
            .args(build_export_args(&request).unwrap())
            .stdin(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        let frame = vec![128u8; request.frame_bytes()];
        let mut stdin = child.stdin.take().unwrap();
        for _ in 0..50 {
            stdin.write_all(&frame).unwrap();
        }
        drop(stdin);
        assert!(child.wait().unwrap().success());
        let out = probe(std::path::Path::new(&request.output_path)).unwrap();
        assert_eq!((out.width, out.height), (320, 180));
        assert!(
            (out.duration_ms - 2000.0).abs() < 150.0,
            "duracion yuv {}",
            out.duration_ms
        );
        std::fs::remove_dir_all(dir).ok();
    }
}
