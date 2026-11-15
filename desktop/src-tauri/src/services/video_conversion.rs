// Conversion de videos que el reproductor no puede abrir (codec o contenedor
// raro) a MP4 H.264/AAC, y miniaturas de un cuadro. Ambas con FFmpeg.
use super::ffmpeg::{self, seconds};
use super::media::{probe, verify_video_tail};
use super::media_process::MediaProcesses;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};

/// Argumentos para convertir a algo que se pueda reproducir.
pub fn build_conversion_args(input: &str, output: &str) -> Vec<String> {
    [
        "-i", input,
        // Primer video y, si hay, primer audio.
        "-map", "0:v:0", "-map", "0:a:0?",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
        // Lados pares (yuv420p).
        "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
        "-c:a", "aac", "-b:a", "192k",
        "-movflags", "+faststart", "-y", output,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

/// Convierte `input` en `output` (MP4). El progreso llega por `media-process`.
#[tauri::command]
pub async fn convert_video_start(app: AppHandle, id: String, input: String, output: String, processes: State<'_, Arc<MediaProcesses>>) -> Result<(), String> {
    let source = input.clone();
    let total_ms = tauri::async_runtime::spawn_blocking(move || {
        let media = probe(Path::new(&source))?;
        verify_video_tail(Path::new(&source), &media)?;
        Ok::<f64, String>(media.duration_ms)
    }).await.map_err(|e| e.to_string())??;
    if Path::new(&input) == Path::new(&output) {
        return Err("el archivo convertido no puede reemplazar al original".into());
    }
    processes.spawn(app, id, build_conversion_args(&input, &output), total_ms, PathBuf::from(output), false)
}

/// Argumentos para guardar un tramo de un video como archivo nuevo. Se
/// recodifica (como la conversión) para que empiece justo en `from_ms`: con
/// copia directa empezaría en el cuadro clave anterior y los tiempos de la
/// secuencia quedarían corridos.
pub fn build_trim_args(input: &str, output: &str, from_ms: f64, to_ms: f64) -> Vec<String> {
    [
        "-ss", &seconds(from_ms), "-i", input, "-t", &seconds(to_ms - from_ms),
        "-map", "0:v:0", "-map", "0:a:0?",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
        "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
        "-c:a", "aac", "-b:a", "192k",
        "-movflags", "+faststart", output,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

/// Guarda el tramo `[from_ms, to_ms)` del archivo en `output` (MP4). El progreso llega por `media-process`.
#[tauri::command]
pub async fn trim_video_start(app: AppHandle, id: String, input: String, output: String, from_ms: f64, to_ms: f64, processes: State<'_, Arc<MediaProcesses>>) -> Result<(), String> {
    if !Path::new(&input).is_file() {
        return Err(format!("no existe '{input}'"));
    }
    if Path::new(&input) == Path::new(&output) {
        return Err("el recorte no puede reemplazar al original".into());
    }
    if !(from_ms >= 0.0 && to_ms > from_ms) {
        return Err("el tramo a recortar está vacío".into());
    }
    processes.spawn(app, id, build_trim_args(&input, &output, from_ms, to_ms), to_ms - from_ms, PathBuf::from(output), false)
}

/// Nombre estable de la miniatura: cambia si cambia el archivo, el tiempo o el ancho.
pub fn thumbnail_name(path: &Path, time_ms: f64, width: u32) -> String {
    let mut hasher = DefaultHasher::new();
    path.to_string_lossy().hash(&mut hasher);
    std::fs::metadata(path).and_then(|m| m.modified()).ok().hash(&mut hasher);
    (time_ms.round() as i64).hash(&mut hasher);
    width.hash(&mut hasher);
    format!("{:016x}.jpg", hasher.finish())
}

/// Saca un cuadro de `path` en `time_ms` a `dir` (si ya estaba, lo reutiliza).
pub fn thumbnail(path: &Path, time_ms: f64, width: u32, dir: &Path) -> Result<PathBuf, String> {
    if !path.is_file() {
        return Err(format!("no existe '{}'", path.display()));
    }
    let output = dir.join(thumbnail_name(path, time_ms, width));
    if output.is_file() {
        return Ok(output);
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let result = ffmpeg::command("ffmpeg")
        .args(["-hide_banner", "-nostdin", "-loglevel", "error", "-ss", &seconds(time_ms), "-i"])
        .arg(path)
        .args(["-frames:v", "1", "-vf", &format!("scale={}:-2", width.max(16)), "-q:v", "4", "-y"])
        .arg(&output)
        .output()
        .map_err(|e| format!("no se pudo ejecutar FFmpeg: {e}"))?;
    if !output.is_file() {
        // Pasado el final no hay cuadro: se prueba con el primero.
        if time_ms > 0.0 {
            return thumbnail(path, 0.0, width, dir).and_then(|first| std::fs::copy(&first, &output).map(|_| output.clone()).map_err(|e| e.to_string()));
        }
        return Err(String::from_utf8_lossy(&result.stderr).trim().to_string());
    }
    Ok(output)
}

/// Miniatura JPG de un video; devuelve la ruta (en la cache de la app).
#[tauri::command]
pub async fn media_thumbnail(app: AppHandle, path: String, time_ms: f64, width: u32) -> Result<String, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("thumbnails");
    let file = tauri::async_runtime::spawn_blocking(move || thumbnail(Path::new(&path), time_ms, width, &dir)).await.map_err(|e| e.to_string())??;
    // El reproductor la lee por el protocolo de assets.
    app.asset_protocol_scope().allow_file(&file).map_err(|e| e.to_string())?;
    Ok(file.to_string_lossy().to_string())
}

/// Resumen compacto de la amplitud del primer canal de audio. FFmpeg reduce
/// a mono/200 Hz antes de enviar PCM: aun un partido largo usa pocos MB.
pub fn waveform(path: &Path, max_points: usize) -> Result<Vec<f32>, String> {
    if !path.is_file() { return Err(format!("no existe '{}'", path.display())); }
    if !probe(path)?.has_audio { return Ok(Vec::new()); }
    let output = ffmpeg::command("ffmpeg")
        .args(["-hide_banner", "-nostdin", "-loglevel", "error", "-i"])
        .arg(path)
        .args(["-map", "0:a:0", "-vn", "-ac", "1", "-ar", "200", "-f", "s16le", "-acodec", "pcm_s16le", "pipe:1"])
        .output().map_err(|e| format!("no se pudo ejecutar FFmpeg: {e}"))?;
    if !output.status.success() { return Err(String::from_utf8_lossy(&output.stderr).trim().to_string()); }
    let count = output.stdout.len() / 2;
    if count == 0 { return Ok(Vec::new()); }
    let bins = max_points.clamp(64, 8192).min(count);
    let mut peaks = vec![0f32; bins];
    for (i, pair) in output.stdout.chunks_exact(2).enumerate() {
        let sample = i16::from_le_bytes([pair[0], pair[1]]);
        let amplitude = (sample as f32).abs() / 32768.0;
        let bin = i * bins / count;
        peaks[bin] = peaks[bin].max(amplitude);
    }
    Ok(peaks)
}

#[tauri::command]
pub async fn media_waveform(path: String, max_points: usize) -> Result<Vec<f32>, String> {
    tauri::async_runtime::spawn_blocking(move || waveform(Path::new(&path), max_points))
        .await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::test_support::temp_dir;

    #[test]
    fn recortar_empieza_en_el_tramo_pedido_y_dura_lo_pedido() {
        let args = build_trim_args("in.mp4", "out.mp4", 3000.0, 9500.0).join(" ");
        assert!(args.starts_with("-ss 3.000 -i in.mp4 -t 6.500"), "{args}");
        assert!(args.contains("-c:v libx264"));
        assert!(args.ends_with("out.mp4"));
        // Con FFmpeg: el archivo recortado dura el tramo.
        let dir = crate::state::test_support::temp_dir();
        let source = dir.join("fuente.mp4");
        let made = ffmpeg::command("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=25:duration=6", "-y"])
            .arg(&source)
            .status();
        if !made.is_ok_and(|s| s.success()) {
            eprintln!("sin FFmpeg: se omite");
            return;
        }
        let output = dir.join("recorte.mp4");
        let status = ffmpeg::command("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-nostdin"])
            .args(build_trim_args(&source.to_string_lossy(), &output.to_string_lossy(), 1000.0, 3500.0))
            .status()
            .unwrap();
        assert!(status.success());
        let info = probe(&output).unwrap();
        assert!((info.duration_ms - 2500.0).abs() < 100.0, "duración {}", info.duration_ms);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn convierte_a_h264_con_el_primer_audio_si_hay() {
        let joined = build_conversion_args("in.avi", "out.mp4").join(" ");
        assert!(joined.starts_with("-i in.avi -map 0:v:0 -map 0:a:0?"));
        assert!(joined.contains("-c:v libx264"));
        assert!(joined.ends_with("-y out.mp4"));
    }

    #[test]
    fn el_nombre_de_la_miniatura_depende_del_tiempo_y_el_ancho() {
        let path = Path::new("no-existe.mp4");
        assert_eq!(thumbnail_name(path, 1000.0, 320), thumbnail_name(path, 1000.0, 320));
        assert_ne!(thumbnail_name(path, 1000.0, 320), thumbnail_name(path, 2000.0, 320));
        assert_ne!(thumbnail_name(path, 1000.0, 320), thumbnail_name(path, 1000.0, 160));
    }

    /// Con FFmpeg disponible: genera un video de prueba, su miniatura y lo convierte.
    #[test]
    fn miniatura_de_un_video_real() {
        let dir = temp_dir();
        let video = dir.join("prueba.mkv");
        let made = ffmpeg::command("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=25:duration=2", "-y"])
            .arg(&video)
            .status();
        if !made.is_ok_and(|s| s.success()) {
            eprintln!("sin FFmpeg: se omite");
            return;
        }
        let thumb = thumbnail(&video, 1000.0, 80, &dir.join("thumbs")).unwrap();
        assert!(thumb.is_file());
        // La segunda vez reutiliza el archivo.
        assert_eq!(thumbnail(&video, 1000.0, 80, &dir.join("thumbs")).unwrap(), thumb);
        // Pasado el final usa el primer cuadro.
        assert!(thumbnail(&video, 60_000.0, 80, &dir.join("thumbs")).unwrap().is_file());
        let converted = dir.join("prueba.mp4");
        let status = ffmpeg::command("ffmpeg").args(["-hide_banner", "-loglevel", "error", "-nostdin"]).args(build_conversion_args(&video.to_string_lossy(), &converted.to_string_lossy())).status().unwrap();
        assert!(status.success());
        assert!(probe(&converted).unwrap().has_video);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn forma_de_onda_de_un_audio_real_y_video_sin_audio() {
        let dir = temp_dir();
        let audio = dir.join("tono.wav");
        let status = ffmpeg::command("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-y"])
            .arg(&audio).status();
        if !status.is_ok_and(|s| s.success()) { eprintln!("sin FFmpeg: se omite"); return; }
        let peaks = waveform(&audio, 100).unwrap();
        assert_eq!(peaks.len(), 100);
        assert!(peaks.iter().any(|v| *v > 0.01));
        assert!(peaks.iter().all(|v| *v >= 0.0 && *v <= 1.0));
        let silent = dir.join("sin-audio.mkv");
        let status = ffmpeg::command("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=size=32x32:rate=1:duration=1", "-an", "-y"])
            .arg(&silent).status().unwrap();
        assert!(status.success());
        assert!(waveform(&silent, 100).unwrap().is_empty());
        std::fs::remove_dir_all(dir).ok();
    }
}
