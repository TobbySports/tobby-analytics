// Conversion de videos que el reproductor no puede abrir (codec o contenedor
// raro) a MP4 H.264/AAC, y miniaturas de un cuadro. Ambas con FFmpeg.
use super::ffmpeg::{self, seconds};
use super::media::{probe_with_codecs, verify_video_tail, SourceCodecs};
use super::media_process::MediaProcesses;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};

/// Argumentos para convertir a algo que se pueda reproducir. Si el video ya es
/// H.264 4:2:0 de lados pares (y el audio AAC), se copia tal cual y solo cambia el
/// contenedor: segundos en vez de recodificar todo el partido. Si no, H.264 por
/// software, achicando a lados pares solo cuando hace falta.
pub fn build_conversion_args(input: &str, output: &str, codecs: &SourceCodecs) -> Vec<String> {
    let even_size = codecs.width > 0 && codecs.height > 0 && codecs.width % 2 == 0 && codecs.height % 2 == 0;
    let copy_video = even_size
        && codecs.video.as_deref() == Some("h264")
        && matches!(codecs.pixel_format.as_deref(), Some("yuv420p" | "yuvj420p"));
    let copy_audio = codecs.audio.as_deref() == Some("aac");
    let mut args: Vec<String> = Vec::new();
    let mut push = |list: &[&str]| args.extend(list.iter().map(|s| s.to_string()));
    if copy_video {
        // Algunos AVI/TS no traen tiempos completos: se generan al copiar.
        push(&["-fflags", "+genpts"]);
    }
    // Primer video y, si hay, primer audio.
    push(&["-i", input, "-map", "0:v:0", "-map", "0:a:0?"]);
    if copy_video {
        push(&["-c:v", "copy"]);
    } else {
        push(&["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]);
        if !even_size {
            // Lados pares (yuv420p).
            push(&["-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2"]);
        }
    }
    if copy_audio {
        push(&["-c:a", "copy"]);
    } else {
        push(&["-c:a", "aac", "-b:a", "192k"]);
    }
    push(&["-movflags", "+faststart", "-y", output]);
    args
}

/// Convierte `input` en `output` (MP4). El progreso llega por `media-process`.
#[tauri::command]
pub async fn convert_video_start(
    app: AppHandle,
    id: String,
    input: String,
    output: String,
    processes: State<'_, Arc<MediaProcesses>>,
) -> Result<(), String> {
    let source = input.clone();
    let (total_ms, codecs) = tauri::async_runtime::spawn_blocking(move || {
        let (media, codecs) = probe_with_codecs(Path::new(&source))?;
        verify_video_tail(Path::new(&source), &media)?;
        Ok::<(f64, SourceCodecs), String>((media.duration_ms, codecs))
    })
    .await
    .map_err(|e| e.to_string())??;
    if Path::new(&input) == Path::new(&output) {
        return Err("el archivo convertido no puede reemplazar al original".into());
    }
    processes.spawn(
        app,
        id,
        build_conversion_args(&input, &output, &codecs),
        total_ms,
        PathBuf::from(output),
        false,
    )
}

/// Argumentos para guardar un tramo de un video como archivo nuevo. Se
/// recodifica (como la conversión) para que empiece justo en `from_ms`: con
/// copia directa empezaría en el cuadro clave anterior y los tiempos de la
/// secuencia quedarían corridos.
pub fn build_trim_args(input: &str, output: &str, from_ms: f64, to_ms: f64) -> Vec<String> {
    [
        "-ss",
        &seconds(from_ms),
        "-i",
        input,
        "-t",
        &seconds(to_ms - from_ms),
        "-map",
        "0:v:0",
        "-map",
        "0:a:0?",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        "-vf",
        "scale=trunc(iw/2)*2:trunc(ih/2)*2",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        output,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

/// Guarda el tramo `[from_ms, to_ms)` del archivo en `output` (MP4). El progreso llega por `media-process`.
#[tauri::command]
pub async fn trim_video_start(
    app: AppHandle,
    id: String,
    input: String,
    output: String,
    from_ms: f64,
    to_ms: f64,
    processes: State<'_, Arc<MediaProcesses>>,
) -> Result<(), String> {
    if !Path::new(&input).is_file() {
        return Err(format!("no existe '{input}'"));
    }
    if Path::new(&input) == Path::new(&output) {
        return Err("el recorte no puede reemplazar al original".into());
    }
    if !(from_ms >= 0.0 && to_ms > from_ms) {
        return Err("el tramo a recortar está vacío".into());
    }
    processes.spawn(
        app,
        id,
        build_trim_args(&input, &output, from_ms, to_ms),
        to_ms - from_ms,
        PathBuf::from(output),
        false,
    )
}

/// Nombre estable de la miniatura: cambia si cambia el archivo, el tiempo o el ancho.
pub fn thumbnail_name(path: &Path, time_ms: f64, width: u32) -> String {
    let mut hasher = DefaultHasher::new();
    path.to_string_lossy().hash(&mut hasher);
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .hash(&mut hasher);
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
    let result = ffmpeg::background_command("ffmpeg")
        .args([
            "-hide_banner",
            "-nostdin",
            "-loglevel",
            "error",
            "-threads",
            "1",
            "-ss",
            &seconds(time_ms),
            "-i",
        ])
        .arg(path)
        .args([
            "-an",
            "-sn",
            "-frames:v",
            "1",
            "-vf",
            &format!("scale={}:-2", width.max(16)),
            "-q:v",
            "4",
            "-y",
        ])
        .arg(&output)
        .output()
        .map_err(|e| format!("no se pudo ejecutar FFmpeg: {e}"))?;
    if !output.is_file() {
        // Pasado el final no hay cuadro: se prueba con el primero.
        if time_ms > 0.0 {
            return thumbnail(path, 0.0, width, dir).and_then(|first| {
                std::fs::copy(&first, &output)
                    .map(|_| output.clone())
                    .map_err(|e| e.to_string())
            });
        }
        return Err(String::from_utf8_lossy(&result.stderr).trim().to_string());
    }
    Ok(output)
}

/// Turnos para generar miniaturas (ver `media_thumbnail`).
fn thumbnail_slots() -> &'static tokio::sync::Semaphore {
    static SLOTS: std::sync::OnceLock<tokio::sync::Semaphore> = std::sync::OnceLock::new();
    SLOTS.get_or_init(|| tokio::sync::Semaphore::new(2))
}

/// Miniatura JPG de un video; devuelve la ruta (en la cache de la app).
#[tauri::command]
pub async fn media_thumbnail(
    app: AppHandle,
    path: String,
    time_ms: f64,
    width: u32,
) -> Result<String, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("thumbnails");
    // Como mucho dos FFmpeg de miniaturas a la vez: la lista pedía una por
    // secuencia, todas juntas (decenas de procesos y GB de RAM en un PC de 4 GB).
    let _turn = thumbnail_slots()
        .acquire()
        .await
        .map_err(|e| e.to_string())?;
    let file = tauri::async_runtime::spawn_blocking(move || {
        thumbnail(Path::new(&path), time_ms, width, &dir)
    })
    .await
    .map_err(|e| e.to_string())??;
    // El reproductor la lee por el protocolo de assets.
    app.asset_protocol_scope()
        .allow_file(&file)
        .map_err(|e| e.to_string())?;
    Ok(file.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::media::probe;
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
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc=size=320x240:rate=25:duration=6",
                "-y",
            ])
            .arg(&source)
            .status();
        if !made.is_ok_and(|s| s.success()) {
            eprintln!("sin FFmpeg: se omite");
            return;
        }
        let output = dir.join("recorte.mp4");
        let status = ffmpeg::command("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-nostdin"])
            .args(build_trim_args(
                &source.to_string_lossy(),
                &output.to_string_lossy(),
                1000.0,
                3500.0,
            ))
            .status()
            .unwrap();
        assert!(status.success());
        let info = probe(&output).unwrap();
        assert!(
            (info.duration_ms - 2500.0).abs() < 100.0,
            "duración {}",
            info.duration_ms
        );
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn convierte_a_h264_con_el_primer_audio_si_hay() {
        let joined = build_conversion_args("in.avi", "out.mp4", &SourceCodecs::default()).join(" ");
        assert!(joined.starts_with("-i in.avi -map 0:v:0 -map 0:a:0?"));
        assert!(joined.contains("-c:v libx264"));
        assert!(joined.ends_with("-y out.mp4"));
    }

    #[test]
    fn si_ya_es_h264_420_solo_cambia_el_contenedor() {
        let h264 = SourceCodecs {
            video: Some("h264".into()),
            pixel_format: Some("yuv420p".into()),
            audio: Some("aac".into()),
            width: 1920,
            height: 1080,
        };
        let joined = build_conversion_args("in.mkv", "out.mp4", &h264).join(" ");
        assert!(joined.contains("-c:v copy") && joined.contains("-c:a copy"), "{joined}");
        assert!(!joined.contains("libx264") && !joined.contains("scale="));
        // Audio que el mp4 del reproductor no lleva: solo el audio se recodifica.
        let pcm = SourceCodecs { audio: Some("pcm_s16le".into()), ..h264.clone() };
        let joined = build_conversion_args("in.avi", "out.mp4", &pcm).join(" ");
        assert!(joined.contains("-c:v copy") && joined.contains("-c:a aac"));
        // 10 bits o lados impares: se recodifica; el scale solo si hace falta.
        let ten_bits = SourceCodecs { pixel_format: Some("yuv420p10le".into()), ..h264.clone() };
        let joined = build_conversion_args("in.mkv", "out.mp4", &ten_bits).join(" ");
        assert!(joined.contains("libx264") && !joined.contains("scale="));
        let odd = SourceCodecs { width: 1919, ..h264 };
        assert!(build_conversion_args("in.mkv", "out.mp4", &odd).join(" ").contains("scale="));
    }

    #[test]
    fn el_nombre_de_la_miniatura_depende_del_tiempo_y_el_ancho() {
        let path = Path::new("no-existe.mp4");
        assert_eq!(
            thumbnail_name(path, 1000.0, 320),
            thumbnail_name(path, 1000.0, 320)
        );
        assert_ne!(
            thumbnail_name(path, 1000.0, 320),
            thumbnail_name(path, 2000.0, 320)
        );
        assert_ne!(
            thumbnail_name(path, 1000.0, 320),
            thumbnail_name(path, 1000.0, 160)
        );
    }

    /// Con FFmpeg disponible: genera un video de prueba, su miniatura y lo convierte.
    #[test]
    fn miniatura_de_un_video_real() {
        let dir = temp_dir();
        let video = dir.join("prueba.mkv");
        let made = ffmpeg::command("ffmpeg")
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc=size=160x90:rate=25:duration=2",
                "-y",
            ])
            .arg(&video)
            .status();
        if !made.is_ok_and(|s| s.success()) {
            eprintln!("sin FFmpeg: se omite");
            return;
        }
        let thumb = thumbnail(&video, 1000.0, 80, &dir.join("thumbs")).unwrap();
        assert!(thumb.is_file());
        // La segunda vez reutiliza el archivo.
        assert_eq!(
            thumbnail(&video, 1000.0, 80, &dir.join("thumbs")).unwrap(),
            thumb
        );
        // Pasado el final usa el primer cuadro.
        assert!(thumbnail(&video, 60_000.0, 80, &dir.join("thumbs"))
            .unwrap()
            .is_file());
        let converted = dir.join("prueba.mp4");
        let status = ffmpeg::command("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-nostdin"])
            .args(build_conversion_args(
                &video.to_string_lossy(),
                &converted.to_string_lossy(),
                &SourceCodecs::default(),
            ))
            .status()
            .unwrap();
        assert!(status.success());
        assert!(probe(&converted).unwrap().has_video);
        std::fs::remove_dir_all(dir).ok();
    }
}
