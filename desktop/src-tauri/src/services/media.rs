// Datos de un archivo de video o imagen al importarlo (Metrica:
// `getVideoMetadata` en video-media.utils.ts, con su libreria nativa
// metrica-media). Aca se usa `ffprobe` (FFmpeg). Cuando se integre FFmpeg
// como libreria (Fase 7, export/conversion) esto se puede reemplazar sin
// cambiar el comando.
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};

/// Lo que se sabe de un video sin decodificarlo entero.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaProbe {
    pub has_video: bool,
    pub has_audio: bool,
    pub width: u32,
    pub height: u32,
    /// Rotacion del video en grados (0, 90, 180, 270).
    pub rotation: i32,
    pub fps: f64,
    pub duration_ms: f64,
    pub video_bitrate: u64,
    pub audio_bitrate: u64,
    /// Primer PTS del video en microsegundos (AV_TIME_BASE).
    pub video_first_pts: i64,
}

/// "30000/1001" -> 29.97.
fn parse_rate(rate: Option<&str>) -> Option<f64> {
    let rate = rate?;
    let (num, den) = rate.split_once('/').unwrap_or((rate, "1"));
    let (num, den): (f64, f64) = (num.parse().ok()?, den.parse().ok()?);
    (num > 0.0 && den > 0.0).then_some(num / den)
}

fn as_u64(value: Option<&Value>) -> u64 {
    match value {
        Some(Value::String(s)) => s.parse().unwrap_or(0),
        Some(Value::Number(n)) => n.as_u64().unwrap_or(0),
        _ => 0,
    }
}

fn as_f64(value: Option<&Value>) -> Option<f64> {
    match value {
        Some(Value::String(s)) => s.parse().ok(),
        Some(Value::Number(n)) => n.as_f64(),
        _ => None,
    }
}

/// Rotacion: tag `rotate` (viejo) o matriz de display (`side_data_list`).
fn stream_rotation(stream: &Value) -> i32 {
    let from_tag = stream.pointer("/tags/rotate").and_then(|v| as_f64(Some(v)));
    let from_side_data = stream
        .get("side_data_list")
        .and_then(Value::as_array)
        .and_then(|list| list.iter().find_map(|d| as_f64(d.get("rotation"))));
    // La matriz de display usa el sentido contrario al tag.
    let degrees = from_tag
        .or(from_side_data.map(|r| -r))
        .unwrap_or(0.0)
        .round() as i32;
    degrees.rem_euclid(360)
}

/// Interpreta la salida JSON de `ffprobe -show_streams -show_format`.
pub fn parse_ffprobe_output(json: &Value) -> Option<MediaProbe> {
    let streams = json.get("streams")?.as_array()?;
    let video = streams
        .iter()
        .find(|s| s.get("codec_type").and_then(Value::as_str) == Some("video"));
    let audio = streams
        .iter()
        .find(|s| s.get("codec_type").and_then(Value::as_str) == Some("audio"));
    if video.is_none() && audio.is_none() {
        return None;
    }
    let format_duration = as_f64(json.pointer("/format/duration"));
    let fps = video
        .and_then(|v| {
            parse_rate(v.get("avg_frame_rate").and_then(Value::as_str))
                .or_else(|| parse_rate(v.get("r_frame_rate").and_then(Value::as_str)))
        })
        .unwrap_or(25.0);
    let duration_s = format_duration
        .or_else(|| video.and_then(|v| as_f64(v.get("duration"))))
        .unwrap_or(0.0);
    Some(MediaProbe {
        has_video: video.is_some(),
        has_audio: audio.is_some(),
        width: video
            .and_then(|v| v.get("width"))
            .and_then(Value::as_u64)
            .unwrap_or(0) as u32,
        height: video
            .and_then(|v| v.get("height"))
            .and_then(Value::as_u64)
            .unwrap_or(0) as u32,
        rotation: video.map(stream_rotation).unwrap_or(0),
        fps,
        duration_ms: duration_s * 1000.0,
        video_bitrate: as_u64(video.and_then(|v| v.get("bit_rate"))),
        audio_bitrate: as_u64(audio.and_then(|a| a.get("bit_rate"))),
        video_first_pts: video
            .and_then(|v| as_f64(v.get("start_time")))
            .map(|s| (s * 1_000_000.0).round() as i64)
            .unwrap_or(0),
    })
}

pub fn probe(path: &Path) -> Result<MediaProbe, String> {
    probe_with_codecs(path).map(|(media, _)| media)
}

/// Códecs del primer video y del primer audio, del mismo `ffprobe` que `probe`:
/// sirven para decidir si al convertir alcanza con cambiar de contenedor.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SourceCodecs {
    pub video: Option<String>,
    pub pixel_format: Option<String>,
    pub audio: Option<String>,
    pub width: u32,
    pub height: u32,
}

pub fn parse_codecs(json: &Value) -> SourceCodecs {
    let streams = json.get("streams").and_then(Value::as_array);
    let first = |kind: &str| {
        streams.and_then(|list| {
            list.iter()
                .find(|s| s.get("codec_type").and_then(Value::as_str) == Some(kind))
        })
    };
    let text = |stream: Option<&Value>, key: &str| {
        stream
            .and_then(|s| s.get(key))
            .and_then(Value::as_str)
            .map(str::to_owned)
    };
    let video = first("video");
    let audio = first("audio");
    SourceCodecs {
        video: text(video, "codec_name"),
        pixel_format: text(video, "pix_fmt"),
        audio: text(audio, "codec_name"),
        width: video.and_then(|v| v.get("width")).and_then(Value::as_u64).unwrap_or(0) as u32,
        height: video.and_then(|v| v.get("height")).and_then(Value::as_u64).unwrap_or(0) as u32,
    }
}

pub fn probe_with_codecs(path: &Path) -> Result<(MediaProbe, SourceCodecs), String> {
    if !path.exists() {
        return Err(format!("no existe '{}'", path.display()));
    }
    let output = super::ffmpeg::command("ffprobe")
        .args(["-v", "error", "-print_format", "json", "-show_streams", "-show_format"])
        .arg(path)
        .output()
        .map_err(|e| format!("no se pudo ejecutar ffprobe (ejecuta desktop/scripts/preparar-ffmpeg.sh o define TOBBY_FFPROBE): {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    let json: Value = serde_json::from_slice(&output.stdout).map_err(|e| e.to_string())?;
    let codecs = parse_codecs(&json);
    let mut media = parse_ffprobe_output(&json)
        .ok_or_else(|| format!("'{}' no tiene video ni audio", path.display()))?;
    // MediaRecorder puede guardar VP8 con timebase 1/1000; ffprobe a veces
    // presenta ese timebase como si fuera la frecuencia real de los cuadros.
    if media.has_video && media.fps >= 240.0 && media.duration_ms > 0.0 {
        // Los primeros 300 paquetes alcanzan para medir la frecuencia: contar todos
        // (`-count_packets`) leia el archivo entero, un partido de varios GB.
        let packets = super::ffmpeg::command("ffprobe")
            .args([
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-read_intervals",
                "%+#300",
                "-show_entries",
                "packet=pts_time",
                "-of",
                "csv=p=0",
            ])
            .arg(path)
            .output()
            .map_err(|e| format!("no se pudo contar los cuadros del video: {e}"))?;
        if packets.status.success() {
            if let Some(measured) = fps_from_packet_times(&String::from_utf8_lossy(&packets.stdout)) {
                media.fps = measured;
            }
        }
    }
    Ok((media, codecs))
}

/// Cuadros por segundo a partir de los tiempos de los paquetes (uno por linea).
fn fps_from_packet_times(text: &str) -> Option<f64> {
    let times: Vec<f64> = text
        .lines()
        .filter_map(|line| line.trim().trim_end_matches(',').parse::<f64>().ok())
        .filter(|time| time.is_finite())
        .collect();
    if times.len() < 10 {
        return None;
    }
    let first = times.iter().copied().fold(f64::INFINITY, f64::min);
    let last = times.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let measured = (times.len() - 1) as f64 / (last - first);
    (measured.is_finite() && (1.0..=240.0).contains(&measured)).then_some(measured)
}

/// Un encabezado MP4 puede declarar minutos aunque el archivo esté cortado.
/// Lee solo paquetes cercanos al final, sin decodificar el partido completo.
pub fn verify_video_tail(path: &Path, media: &MediaProbe) -> Result<(), String> {
    if !media.has_video || media.duration_ms <= 0.0 {
        return Ok(());
    }
    let expected = media.duration_ms / 1000.0;
    let last = retry_until_some(3, || last_packet_time(path, (expected - 3.0).max(0.0)))?;
    let tolerance = (expected * 0.05).clamp(0.5, 3.0);
    if last.is_none_or(|time| time + tolerance < expected) {
        return Err(format!(
            "el video '{}' parece incompleto: declara {expected:.1} s, pero los cuadros terminan cerca de {:.1} s",
            path.display(),
            last.unwrap_or(0.0)
        ));
    }
    Ok(())
}

/// Con el equipo muy cargado, ffprobe termina bien pero sin ningun paquete (3 de cada 700 veces):
/// se pregunta otra vez antes de dar por cortado un video bueno.
fn retry_until_some<T>(attempts: usize, mut read: impl FnMut() -> Result<Option<T>, String>) -> Result<Option<T>, String> {
    for _ in 1..attempts {
        if let Some(value) = read()? {
            return Ok(Some(value));
        }
    }
    read()
}

/// Tiempo (s) del ultimo paquete de video a partir de `start`; `None` si no llego ninguno.
fn last_packet_time(path: &Path, start: f64) -> Result<Option<f64>, String> {
    let output = super::ffmpeg::command("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-read_intervals",
            &format!("{start:.3}%"),
            "-show_packets",
            "-show_entries",
            "packet=pts_time,dts_time",
            "-print_format",
            "json",
        ])
        .arg(path)
        .output()
        .map_err(|e| format!("no se pudo verificar el final del video: {e}"))?;
    if !output.status.success() {
        return Err(format!(
            "no se pudo leer el final de '{}': {}",
            path.display(),
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let json: Value = serde_json::from_slice(&output.stdout).map_err(|e| e.to_string())?;
    Ok(json
        .get("packets")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|packet| {
            as_f64(packet.get("pts_time")).or_else(|| as_f64(packet.get("dts_time")))
        })
        .fold(None::<f64>, |last, time| {
            Some(last.map_or(time, |v| v.max(time)))
        }))
}

/// Metadatos de un video o imagen.
#[tauri::command]
pub async fn probe_media<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    path: String,
) -> Result<MediaProbe, String> {
    tauri::async_runtime::spawn_blocking(move || {
        super::network_paths::check(&app, &path)?;
        let media = probe(Path::new(&path))?;
        verify_video_tail(Path::new(&path), &media)?;
        Ok(media)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Extensiones que el reproductor puede abrir con `<video>`/`<audio>`/`<img>`.
const PLAYABLE_EXTENSIONS: &[&str] = &[
    "mp4", "m4v", "mov", "mkv", "webm", "avi", "wmv", "mpg", "mpeg", "ts", "mts", "m2ts", "3gp",
    "ogv", "mp3", "wav", "aac", "m4a", "ogg", "flac", "png", "jpg", "jpeg", "webp", "gif", "bmp",
];

/// Si el archivo es un media que el reproductor puede leer.
pub fn is_playable_media(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| PLAYABLE_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// Deja que la vista lea ese archivo por el protocolo de assets (para el
/// `<video>`). Se habilita archivo por archivo, solo medias que existen:
/// la vista nunca tiene acceso libre al disco. Devuelve cuándo se modificó
/// (ms): con eso la vista nota que reemplazaron una imagen.
// Fuera del hilo de la ventana: el archivo puede estar en un disco lento o en otro equipo.
#[tauri::command(async)]
pub fn allow_media_file<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    path: String,
) -> Result<Option<u64>, String> {
    use tauri::Manager;
    super::network_paths::check(&app, &path)?;
    let path = PathBuf::from(path);
    if !is_playable_media(&path) {
        return Err(format!(
            "'{}' no es un video, audio o imagen",
            path.display()
        ));
    }
    if !path.is_file() {
        return Err(format!("no existe el archivo '{}'", path.display()));
    }
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|e| e.to_string())?;
    Ok(modified_ms(&path))
}

fn modified_ms(path: &Path) -> Option<u64> {
    let modified = std::fs::metadata(path).and_then(|m| m.modified()).ok()?;
    let since = modified.duration_since(std::time::UNIX_EPOCH).ok()?;
    u64::try_from(since.as_millis()).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mide_los_fps_con_los_primeros_paquetes() {
        let times: String = (0..300).map(|i| format!("{:.3}\n", i as f64 / 30.0)).collect();
        let fps = fps_from_packet_times(&times).unwrap();
        assert!((fps - 30.0).abs() < 0.01, "{fps}");
        assert_eq!(fps_from_packet_times("0.0\n0.1\n"), None);
        assert_eq!(fps_from_packet_times("N/A\n"), None);
    }
    use serde_json::json;

    #[test]
    fn solo_permite_medias_que_existen() {
        let dir = crate::state::test_support::temp_dir();
        let video = dir.join("Partido.MP4");
        std::fs::write(&video, b"x").unwrap();
        let notes = dir.join("notas.txt");
        std::fs::write(&notes, b"x").unwrap();
        let app = crate::state::test_support::app();
        let handle = app.handle().clone();
        assert!(allow_media_file(handle.clone(), video.to_string_lossy().into_owned()).is_ok());
        assert!(allow_media_file(handle.clone(), notes.to_string_lossy().into_owned()).is_err());
        assert!(
            allow_media_file(handle, dir.join("falta.mp4").to_string_lossy().into_owned()).is_err()
        );
        assert!(is_playable_media(Path::new("a/b.mkv")));
        assert!(!is_playable_media(Path::new("a/b")));
    }

    #[test]
    fn interpreta_video_con_audio_y_rotacion() {
        let output = json!({
            "streams": [
                {"codec_type": "video", "width": 1920, "height": 1080, "avg_frame_rate": "30000/1001", "bit_rate": "5000000",
                 "start_time": "0.033367", "side_data_list": [{"rotation": -90}]},
                {"codec_type": "audio", "bit_rate": "128000"}
            ],
            "format": {"duration": "12.5"}
        });
        let probe = parse_ffprobe_output(&output).unwrap();
        assert_eq!(
            (probe.width, probe.height, probe.rotation),
            (1920, 1080, 90)
        );
        assert!((probe.fps - 29.97).abs() < 0.01);
        assert_eq!(probe.duration_ms, 12500.0);
        assert_eq!(
            (probe.video_bitrate, probe.audio_bitrate),
            (5_000_000, 128_000)
        );
        assert_eq!(probe.video_first_pts, 33367);
        assert!(probe.has_audio && probe.has_video);
    }

    #[test]
    fn imagen_y_casos_sin_datos() {
        let image = json!({"streams": [{"codec_type": "video", "width": 640, "height": 480, "avg_frame_rate": "0/0", "r_frame_rate": "25/1", "tags": {"rotate": "180"}}], "format": {}});
        let probe = parse_ffprobe_output(&image).unwrap();
        assert_eq!(
            (probe.width, probe.fps, probe.rotation, probe.duration_ms),
            (640, 25.0, 180, 0.0)
        );
        assert!(!probe.has_audio);
        assert_eq!(parse_ffprobe_output(&json!({"streams": []})), None);
        assert_eq!(parse_rate(Some("x/y")), None);
    }

    #[test]
    fn probe_real_con_ffmpeg_si_esta_instalado() {
        let dir = std::env::temp_dir().join(format!("tobby-probe-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let video = dir.join("prueba.mp4");
        let made = crate::services::ffmpeg::command("ffmpeg")
            .args([
                "-y",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc=size=320x240:rate=25:duration=1",
                "-pix_fmt",
                "yuv420p",
            ])
            .arg(&video)
            .status();
        if !matches!(made, Ok(s) if s.success()) {
            eprintln!("ffmpeg no esta instalado: se saltea el test real");
            return;
        }
        let result = probe(&video).unwrap();
        assert_eq!((result.width, result.height), (320, 240));
        assert_eq!(result.fps, 25.0);
        assert!((result.duration_ms - 1000.0).abs() < 50.0);
        assert!(probe(&dir.join("no-existe.mp4"))
            .unwrap_err()
            .contains("no existe"));
        verify_video_tail(&video, &result).unwrap();
    }

    #[test]
    fn una_lectura_vacia_se_repite_y_un_error_no() {
        let mut calls = 0;
        let read = retry_until_some(3, || {
            calls += 1;
            Ok((calls == 3).then_some(9.5))
        });
        assert_eq!((read, calls), (Ok(Some(9.5)), 3));
        let mut calls = 0;
        assert_eq!(retry_until_some(3, || { calls += 1; Ok(None::<f64>) }), Ok(None));
        assert_eq!(calls, 3);
        let mut calls = 0;
        assert!(retry_until_some(3, || { calls += 1; Err::<Option<f64>, _>("roto".into()) }).is_err());
        assert_eq!(calls, 1);
    }

    #[test]
    fn rechaza_mp4_truncado_aunque_el_encabezado_declare_la_duracion() {
        let dir = crate::state::test_support::temp_dir();
        let video = dir.join("partido.mp4");
        let made = crate::services::ffmpeg::command("ffmpeg")
            .args([
                "-y",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc=size=320x180:rate=25:duration=8",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
            ])
            .arg(&video)
            .status();
        if !matches!(made, Ok(s) if s.success()) {
            return;
        }
        let full = probe(&video).unwrap();
        verify_video_tail(&video, &full).unwrap();
        let length = std::fs::metadata(&video).unwrap().len();
        std::fs::OpenOptions::new()
            .write(true)
            .open(&video)
            .unwrap()
            .set_len(length / 5)
            .unwrap();
        let declared = probe(&video).unwrap();
        assert!(declared.duration_ms >= 7_000.0);
        assert!(verify_video_tail(&video, &declared).is_err());
        std::fs::remove_dir_all(dir).ok();
    }
}
