// Captura en vivo como la de Metrica: la FUENTE se abre una vez (cámara DirectShow, URL o
// servidor RTMP) y queda abierta; GRABAR solo conecta un codificador a esa fuente.
//
// - FFmpeg lee la fuente y entrega: cuadros crudos yuv420p (stdout), una vista previa MJPEG
//   pequeña (TCP local) y, si hay audio, s16le estéreo 48 kHz (stdout de otro FFmpeg para
//   DirectShow, o TCP local para URL/servidor).
// - Rust reparte: guarda el último JPEG para la vista previa y, mientras se graba y no está
//   en pausa, pasa cuadros y audio al codificador único (video por stdin, audio por TCP).
// - El codificador numera cuadros y muestras por cantidad: la pausa no deja huecos y el tiempo
//   de la línea de tiempo son los cuadros que llegaron.
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, TryLockError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// Frecuencia y canales fijos del audio que llega al codificador (como el remuestreo de Metrica).
const AUDIO_RATE: u32 = 48_000;
const AUDIO_CHANNELS: u32 = 2;
/// Vista previa: cuadros por segundo y ancho.
const PREVIEW_FPS: u32 = 10;
const PREVIEW_WIDTH: u32 = 480;

/// De dónde viene la señal (los tres tipos de fuente de Metrica).
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SourceInput {
    /// Cámara DirectShow, con micrófono opcional.
    Device {
        video_name: String,
        #[serde(default)]
        input_codec: String,
        audio_name: Option<String>,
    },
    /// Transmisión por URL (RTMP, RTSP, HLS, SRT, archivo…). Los índices vienen del sondeo.
    Url {
        url: String,
        #[serde(default)]
        video_stream: u32,
        audio_stream: Option<u32>,
    },
    /// Servidor de captura: FFmpeg espera a que alguien publique por RTMP.
    Server {
        port: u16,
        path: String,
        #[serde(default)]
        has_audio: bool,
    },
}

/// Fuente y formato con el que se entregan los cuadros.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceSpec {
    pub input: SourceInput,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
}

impl SourceSpec {
    pub fn has_audio(&self) -> bool {
        match &self.input {
            SourceInput::Device { audio_name, .. } => audio_name.is_some(),
            SourceInput::Url { audio_stream, .. } => audio_stream.is_some(),
            SourceInput::Server { has_audio, .. } => *has_audio,
        }
    }
}

/// Comprueba lo que el codificador necesita: yuv420p exige dimensiones pares.
pub fn validate(spec: &SourceSpec) -> Result<(), String> {
    if spec.width == 0 || spec.height == 0 || spec.width % 2 != 0 || spec.height % 2 != 0 {
        return Err(format!(
            "resolución {}x{} no válida: el ancho y el alto deben ser pares",
            spec.width, spec.height
        ));
    }
    if !(spec.fps > 0.0 && spec.fps <= 240.0) {
        return Err(format!("cuadros por segundo no válidos: {}", spec.fps));
    }
    match &spec.input {
        SourceInput::Device { video_name, .. } if video_name.trim().is_empty() => {
            Err("falta la cámara".into())
        }
        SourceInput::Url { url, .. } if url.trim().is_empty() => {
            Err("falta la dirección de la transmisión".into())
        }
        SourceInput::Server { port, .. } if *port == 0 => {
            Err("puerto del servidor no válido".into())
        }
        _ => Ok(()),
    }
}

/// Bytes de un cuadro yuv420p.
pub fn frame_bytes(spec: &SourceSpec) -> usize {
    (spec.width * spec.height * 3 / 2) as usize
}

/// Una dirección que FFmpeg debe leer a su ritmo real (`-re`): archivos y descargas HTTP.
/// Las transmisiones en vivo (rtmp, rtsp, srt, udp) ya llegan a su ritmo.
fn needs_realtime_pacing(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    ![
        "rtmp://", "rtmps://", "rtsp://", "srt://", "udp://", "rtp://", "tcp://",
    ]
    .iter()
    .any(|p| lower.starts_with(p))
}

/// Dirección en la que escucha el servidor de captura.
fn server_listen_url(port: u16, path: &str) -> String {
    format!("rtmp://0.0.0.0:{port}/{}", path.trim_matches('/'))
}

/// Argumentos del FFmpeg que lee la fuente. Salidas: cuadros crudos en stdout, vista previa
/// MJPEG por TCP y, para URL/servidor con audio, s16le por TCP (`audio_port`).
pub fn source_args(spec: &SourceSpec, preview_port: u16, audio_port: Option<u16>) -> Vec<String> {
    let mut args: Vec<String> = ["-hide_banner", "-loglevel", "error", "-nostdin"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let size = format!("{}x{}", spec.width, spec.height);
    let fps = format!("{}", spec.fps);
    // Para URL/servidor se normaliza tamaño y cuadros: el codificador cuenta cuadros a ritmo fijo.
    let mut raw_filter: Option<String> =
        Some(format!("scale={}:{},fps={}", spec.width, spec.height, fps));
    let (video_map, audio_map) = match &spec.input {
        SourceInput::Device {
            video_name,
            input_codec,
            ..
        } => {
            if !input_codec.is_empty() {
                args.extend(["-vcodec".into(), input_codec.clone()]);
            }
            args.extend([
                "-video_size".into(),
                size,
                "-framerate".into(),
                fps,
                "-f".into(),
                "dshow".into(),
                "-i".into(),
                format!("video={video_name}"),
            ]);
            raw_filter = None;
            ("0:v:0".to_string(), None)
        }
        SourceInput::Url {
            url,
            video_stream,
            audio_stream,
        } => {
            if needs_realtime_pacing(url) {
                args.push("-re".into());
            }
            args.extend(["-i".into(), url.clone()]);
            (
                format!("0:v:{video_stream}"),
                audio_stream.map(|i| format!("0:a:{i}")),
            )
        }
        SourceInput::Server {
            port,
            path,
            has_audio,
        } => {
            args.extend([
                "-listen".into(),
                "1".into(),
                "-i".into(),
                server_listen_url(*port, path),
            ]);
            ("0:v:0".to_string(), has_audio.then(|| "0:a:0".to_string()))
        }
    };
    args.extend(["-map".into(), video_map.clone()]);
    if let Some(filter) = raw_filter {
        args.extend(["-vf".into(), filter]);
    }
    args.extend([
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-f".into(),
        "rawvideo".into(),
        "pipe:1".into(),
    ]);
    args.extend([
        "-map".into(),
        video_map,
        "-vf".into(),
        format!("fps={PREVIEW_FPS},scale={PREVIEW_WIDTH}:-2"),
        "-q:v".into(),
        "7".into(),
        "-f".into(),
        "mjpeg".into(),
        format!("tcp://127.0.0.1:{preview_port}"),
    ]);
    if let (Some(map), Some(port)) = (audio_map, audio_port) {
        args.extend([
            "-map".into(),
            map,
            "-ar".into(),
            AUDIO_RATE.to_string(),
            "-ac".into(),
            AUDIO_CHANNELS.to_string(),
            "-f".into(),
            "s16le".into(),
            format!("tcp://127.0.0.1:{port}"),
        ]);
    }
    args
}

/// Argumentos de FFmpeg que leen el micrófono DirectShow y escriben s16le estéreo 48 kHz en stdout.
pub fn audio_producer_args(device: &str) -> Vec<String> {
    [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-f",
        "dshow",
        "-i",
    ]
    .iter()
    .map(|s| s.to_string())
    .chain([
        format!("audio={device}"),
        "-ar".into(),
        AUDIO_RATE.to_string(),
        "-ac".into(),
        AUDIO_CHANNELS.to_string(),
        "-f".into(),
        "s16le".into(),
        "pipe:1".into(),
    ])
    .collect()
}

/// Códecs de video por hardware que se prueban antes del codificador por CPU.
pub const H264_HARDWARE_ENCODERS: [&str; 3] = ["h264_nvenc", "h264_qsv", "h264_amf"];
pub const H265_HARDWARE_ENCODERS: [&str; 3] = ["hevc_nvenc", "hevc_qsv", "hevc_amf"];

/// Codificador que responde en este equipo. Se prueba una vez por ejecución de la app:
/// x264 `veryfast` no alcanza el tiempo real con cuadros de cámara (0.8× aquí), así que se
/// usa aceleración por hardware si funciona, y si no, x264 `ultrafast` (3× aquí).
pub fn video_encoder(codec: &str, hardware_acceleration: bool) -> &'static str {
    if !hardware_acceleration {
        return if codec == "h265" {
            "libx265"
        } else {
            "libx264"
        };
    }
    static H264_ENCODER: OnceLock<&'static str> = OnceLock::new();
    static H265_ENCODER: OnceLock<&'static str> = OnceLock::new();
    let (cache, candidates, software) = if codec == "h265" {
        (&H265_ENCODER, &H265_HARDWARE_ENCODERS, "libx265")
    } else {
        (&H264_ENCODER, &H264_HARDWARE_ENCODERS, "libx264")
    };
    cache.get_or_init(|| {
        for &name in candidates {
            let works = crate::services::ffmpeg::command("ffmpeg")
                .args([
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-nostdin",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=black:s=1280x720:r=30",
                    "-frames:v",
                    "3",
                    "-c:v",
                    name,
                    "-f",
                    "null",
                    "-",
                ])
                .stdin(Stdio::null())
                .output()
                .map(|out| out.status.success())
                .unwrap_or(false);
            if works {
                return name;
            }
        }
        software
    })
}

/// Opciones del codificador de video según el códec elegido.
pub fn video_codec_args(encoder: &str, bitrate: u64) -> Vec<String> {
    if encoder == "libx264" || encoder == "libx265" {
        [
            "-c:v",
            encoder,
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
            "-b:v",
        ]
        .iter()
        .map(|s| s.to_string())
        .chain([bitrate.to_string()])
        .collect()
    } else {
        ["-c:v", encoder, "-b:v"]
            .iter()
            .map(|s| s.to_string())
            .chain([bitrate.to_string()])
            .collect()
    }
}

/// Argumentos del codificador único: cuadros por stdin, audio por TCP si la fuente tiene.
/// Un keyframe por segundo: el MP4 fragmentado queda legible con ~1 s de retraso.
pub fn encoder_args(
    spec: &SourceSpec,
    bitrate: u64,
    audio_port: Option<u16>,
    output: &Path,
    encoder: &str,
    hls: bool,
) -> Vec<String> {
    let mut args: Vec<String> = ["-hide_banner", "-loglevel", "error", "-nostdin"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    args.extend([
        "-f".into(),
        "rawvideo".into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-video_size".into(),
        format!("{}x{}", spec.width, spec.height),
        "-framerate".into(),
        format!("{}", spec.fps),
        "-i".into(),
        "pipe:0".into(),
    ]);
    if let Some(port) = audio_port {
        args.extend([
            "-f".into(),
            "s16le".into(),
            "-ar".into(),
            AUDIO_RATE.to_string(),
            "-ac".into(),
            AUDIO_CHANNELS.to_string(),
            "-i".into(),
            format!("tcp://127.0.0.1:{port}"),
        ]);
        args.extend(["-map".into(), "0:v".into(), "-map".into(), "1:a".into()]);
    }
    args.extend(video_codec_args(encoder, bitrate));
    args.extend(["-g".into(), format!("{}", spec.fps.round().max(1.0) as u32)]);
    if audio_port.is_some() {
        args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "128k".into()]);
    }
    if !hls {
        args.extend([
            "-movflags".into(),
            "frag_keyframe+empty_moov+default_base_moof".into(),
            "-f".into(),
            "mp4".into(),
            output.to_string_lossy().into_owned(),
        ]);
        return args;
    }
    // Live compartido (como la «URL de Transmisión» de la referencia): el mismo codificado va al
    // MP4 y a una lista HLS, sin codificar dos veces. Los segmentos fMP4 sirven para H.264 y H.265.
    // La lista guarda la captura entera (como la referencia): en el descanso el cuerpo técnico
    // revisa en el celular las jugadas de todo el primer tiempo. Ocupa en disco lo mismo que el
    // MP4 hasta que la captura termina; por eso la carpeta va junto al MP4 y se avisa si falta
    // espacio (ver `disk_free_bytes`).
    if audio_port.is_none() {
        args.extend(["-map".into(), "0:v".into()]);
    }
    args.extend([
        "-flags".into(),
        "+global_header".into(),
        "-f".into(),
        "tee".into(),
        format!(
            "[f=mp4:movflags=frag_keyframe+empty_moov+default_base_moof]{}|[f=hls:onfail=ignore:hls_time=2:hls_list_size=0:hls_playlist_type=event:hls_flags=independent_segments:hls_segment_type=fmp4]{}",
            // `onfail=ignore` en la lista HLS: si su escritura falla (disco, antivirus), el MP4
            // sigue grabándose; por defecto el muxer `tee` cortaría las dos salidas.
            tee_quote(output),
            tee_quote(Path::new(HLS_PLAYLIST)),
        ),
    ]);
    args
}

/// Nombre de la lista HLS de una captura compartida; los segmentos van al lado
/// (`init.mp4` y `live<n>.m4s`, los nombres por defecto de FFmpeg). Son rutas relativas: el
/// codificador corre dentro de la carpeta HLS, porque FFmpeg escribe `init.mp4` en la carpeta
/// de trabajo y una ruta absoluta de Windows (`C:`) rompería las opciones del muxer `tee`.
pub const HLS_PLAYLIST: &str = "live.m3u8";

/// Prefijo de la carpeta HLS, que va junto al MP4 (como la referencia): en el disco que eligió
/// el usuario y no en el del sistema, que en muchas laptops está más lleno.
const HLS_DIR_PREFIX: &str = ".tobby-hls-";

/// Carpeta temporal donde se anotan las carpetas HLS en uso (y donde iban las de antes).
fn hls_root() -> PathBuf {
    // Las pruebas llevan su propio registro y candado: con Tobby abierto, ni dependen de él ni
    // tocan las carpetas que está usando.
    std::env::temp_dir().join(if cfg!(test) {
        "tobby-live-hls-pruebas"
    } else {
        "tobby-live-hls"
    })
}

fn hls_registry() -> PathBuf {
    hls_root().join("en-uso.txt")
}

fn hls_registry_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

/// Carpeta HLS nueva junto a `output`, anotada para poder borrarla si la app se cierra a mitad.
fn create_hls_dir(output: &Path) -> Result<PathBuf, String> {
    let mut random = [0_u8; 8];
    rand::RngCore::fill_bytes(&mut rand::rngs::OsRng, &mut random);
    let name: String = random.iter().map(|b| format!("{b:02x}")).collect();
    let parent = output.parent().ok_or("la grabación no tiene carpeta")?;
    let dir = parent.join(format!("{HLS_DIR_PREFIX}{name}"));
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("no se pudo preparar el video compartido: {e}"))?;
    let _guard = hls_registry_lock().lock();
    let _ = std::fs::create_dir_all(hls_root());
    let mut listed = std::fs::read_to_string(hls_registry()).unwrap_or_default();
    listed.push_str(&dir.to_string_lossy());
    listed.push('\n');
    let _ = std::fs::write(hls_registry(), listed);
    Ok(dir)
}

/// Borra una carpeta HLS (solo si tiene el nombre de Tobby) y la saca del registro.
fn remove_hls_dir(dir: &Path) {
    let ours = dir
        .file_name()
        .is_some_and(|name| name.to_string_lossy().starts_with(HLS_DIR_PREFIX));
    if ours {
        let _ = std::fs::remove_dir_all(dir);
        // Si no se pudo borrar (un archivo en uso), queda anotada para borrarla al próximo arranque.
        if dir.exists() {
            return;
        }
    }
    let _guard = hls_registry_lock().lock();
    let listed = std::fs::read_to_string(hls_registry()).unwrap_or_default();
    let kept: String = listed
        .lines()
        .filter(|line| !line.is_empty() && Path::new(line) != dir)
        .map(|line| format!("{line}\n"))
        .collect();
    let _ = std::fs::write(hls_registry(), kept);
}

/// Borra las carpetas HLS que quedaron de una sesión anterior (la app se cerró a mitad de una
/// captura compartida). Solo toca carpetas anotadas y con el nombre de Tobby.
pub fn cleanup_stale_hls() {
    // Con otra instancia de Tobby abierta, sus carpetas siguen en uso: no se toca nada.
    if !holds_instance_lock() {
        return;
    }
    let listed = std::fs::read_to_string(hls_registry()).unwrap_or_default();
    for line in listed.lines().filter(|line| !line.is_empty()) {
        let dir = Path::new(line);
        if dir
            .file_name()
            .is_some_and(|name| name.to_string_lossy().starts_with(HLS_DIR_PREFIX))
        {
            let _ = std::fs::remove_dir_all(dir);
        }
    }
    let _guard = hls_registry_lock().lock();
    let _ = std::fs::remove_file(hls_registry());
    // Las listas que antes iban en la carpeta temporal (todo menos el candado de instancia).
    if let Ok(entries) = std::fs::read_dir(hls_root()) {
        for entry in entries.flatten() {
            if entry.file_name() != INSTANCE_LOCK && entry.path().is_dir() {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
    }
}

const INSTANCE_LOCK: &str = "instancia.lock";

/// ¿Esta es la única instancia de Tobby? Abre `instancia.lock` sin compartir y lo mantiene
/// abierto mientras viva el proceso: una segunda instancia no lo puede abrir.
fn holds_instance_lock() -> bool {
    static LOCK: OnceLock<Option<std::fs::File>> = OnceLock::new();
    LOCK.get_or_init(|| {
        let _ = std::fs::create_dir_all(hls_root());
        let mut options = std::fs::OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.share_mode(0);
        }
        options.open(hls_root().join(INSTANCE_LOCK)).ok()
    })
    .is_some()
}

/// Espacio libre (bytes) del disco de `path` (o de su carpeta), si se puede saber.
pub fn disk_free_bytes(path: &Path) -> Option<u64> {
    let mut dir = path;
    while !dir.is_dir() {
        dir = dir.parent()?;
    }
    free_bytes_of(dir)
}

#[cfg(windows)]
fn free_bytes_of(dir: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut available = 0_u64;
    // SAFETY: `wide` termina en 0 y vive durante la llamada; los otros punteros pueden ser nulos.
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut available,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (ok != 0).then_some(available)
}

#[cfg(not(windows))]
fn free_bytes_of(_dir: &Path) -> Option<u64> {
    None
}

/// Ruta para el muxer `tee`: entre comillas simples, así `\`, `:` y `|` de una ruta de Windows
/// no se toman como separadores. Una comilla dentro de la ruta se cierra, se escapa y se reabre.
fn tee_quote(path: &Path) -> String {
    format!("'{}'", path.to_string_lossy().replace('\'', r"'\''"))
}

/// Separa los JPEG completos (FFD8…FFD9) de un flujo MJPEG. Devuelve el último completo y
/// deja en `buffer` solo los bytes del siguiente, aún incompleto.
pub fn take_last_jpeg(buffer: &mut Vec<u8>) -> Option<Vec<u8>> {
    let mut last: Option<(usize, usize)> = None;
    let mut start: Option<usize> = None;
    let mut i = 0;
    while i + 1 < buffer.len() {
        if buffer[i] == 0xFF {
            match buffer[i + 1] {
                0xD8 if start.is_none() => start = Some(i),
                0xD9 => {
                    if let Some(s) = start.take() {
                        last = Some((s, i + 2));
                    }
                }
                _ => {}
            }
            i += 2;
        } else {
            i += 1;
        }
    }
    let (s, e) = last?;
    let jpeg = buffer[s..e].to_vec();
    buffer.drain(..e);
    Some(jpeg)
}

/// Estado que comparten los hilos de una fuente.
struct Shared {
    /// Hay un codificador conectado y no está en pausa.
    recording: AtomicBool,
    /// Ya se entregó el primer cuadro de esta grabación: el audio empieza desde ahí.
    started: AtomicBool,
    /// Cuadros entregados al codificador en la grabación actual.
    frames: AtomicU64,
    /// Ha llegado al menos un cuadro de la fuente.
    connected: AtomicBool,
    /// Momento del último cuadro, en ms desde que se abrió la fuente.
    last_frame_ms: AtomicU64,
    closed: AtomicBool,
    /// La fuente tenía audio y se cortó.
    audio_lost: AtomicBool,
    video_sink: Mutex<Option<ChildStdin>>,
    audio_sink: Mutex<Option<TcpStream>>,
    /// Último JPEG de vista previa y su número.
    preview: Mutex<(u64, Vec<u8>)>,
    /// Últimas líneas de error de los FFmpeg de esta fuente («fuente: …», «codificador: …»).
    ffmpeg_log: Mutex<VecDeque<String>>,
    epoch: Instant,
}

/// Cuántas líneas de error de FFmpeg se guardan por fuente.
const FFMPEG_LOG_LINES: usize = 20;

impl Shared {
    fn now_ms(&self) -> u64 {
        self.epoch.elapsed().as_millis() as u64
    }
}

struct Recording {
    encoder: Child,
    output: PathBuf,
    /// Carpeta de la lista HLS si la captura se comparte con los celulares.
    hls_dir: Option<PathBuf>,
    /// Copia del canal de audio para cerrarlo sin esperar a los hilos.
    audio_control: Option<TcpStream>,
}

struct Source {
    spec: SourceSpec,
    shared: Arc<Shared>,
    processes: Vec<Child>,
    threads: Vec<JoinHandle<()>>,
    recording: Option<Recording>,
    paused: bool,
    error: Option<String>,
}

fn sources() -> &'static Mutex<HashMap<String, Source>> {
    static SOURCES: OnceLock<Mutex<HashMap<String, Source>>> = OnceLock::new();
    SOURCES.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Lanza FFmpeg. Sus errores (stderr) se guardan en `shared` con la etiqueta `role`, para
/// poder decir por qué se detuvo una captura en vez de un aviso genérico.
fn spawn(
    args: &[String],
    stdin: Stdio,
    stdout: Stdio,
    shared: &Arc<Shared>,
    role: &'static str,
) -> Result<Child, String> {
    spawn_in(args, stdin, stdout, shared, role, None)
}

/// Como `spawn`, dentro de `cwd` si se indica.
fn spawn_in(
    args: &[String],
    stdin: Stdio,
    stdout: Stdio,
    shared: &Arc<Shared>,
    role: &'static str,
    cwd: Option<&Path>,
) -> Result<Child, String> {
    let mut command = crate::services::ffmpeg::command("ffmpeg");
    if let Some(cwd) = cwd {
        command.current_dir(cwd);
    }
    let mut child = command
        .args(args)
        .stdin(stdin)
        .stdout(stdout)
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("no se pudo iniciar FFmpeg: {e}"))?;
    if let Some(stderr) = child.stderr.take() {
        let shared = shared.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines() {
                let Ok(line) = line else { break };
                let line = line.trim();
                if line.is_empty() {
                    continue;
                }
                if let Ok(mut log) = shared.ffmpeg_log.lock() {
                    if log.len() == FFMPEG_LOG_LINES {
                        log.pop_front();
                    }
                    log.push_back(format!("{role}: {line}"));
                }
            }
        });
    }
    Ok(child)
}

/// Último error que dejó FFmpeg con esa etiqueta, si dejó alguno.
fn last_ffmpeg_error(shared: &Shared, role: &str) -> Option<String> {
    let prefix = format!("{role}: ");
    let log = shared.ffmpeg_log.lock().ok()?;
    log.iter()
        .rev()
        .find_map(|line| line.strip_prefix(&prefix).map(str::to_string))
}

/// Espera una conexión local hasta `deadline` (o hasta que la fuente se cierre si no hay plazo).
fn accept_until(
    listener: &TcpListener,
    deadline: Option<Instant>,
    closed: &AtomicBool,
) -> Option<TcpStream> {
    listener.set_nonblocking(true).ok()?;
    loop {
        match listener.accept() {
            Ok((socket, _)) => {
                socket.set_nonblocking(false).ok()?;
                return Some(socket);
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if closed.load(Ordering::SeqCst) || deadline.is_some_and(|d| Instant::now() >= d) {
                    return None;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => return None,
        }
    }
}

/// Lee cuadros de la fuente. Los pasa al codificador solo mientras se graba y no hay pausa.
fn video_pump(mut source: impl Read, frame_len: usize, shared: Arc<Shared>) {
    let mut buf = vec![0u8; frame_len];
    while source.read_exact(&mut buf).is_ok() {
        shared
            .last_frame_ms
            .store(shared.now_ms(), Ordering::SeqCst);
        shared.connected.store(true, Ordering::SeqCst);
        if !shared.recording.load(Ordering::SeqCst) {
            continue;
        }
        let mut sink = match shared.video_sink.lock() {
            Ok(sink) => sink,
            Err(_) => break,
        };
        if let Some(encoder_in) = sink.as_mut() {
            if encoder_in.write_all(&buf).is_ok() {
                shared.frames.fetch_add(1, Ordering::SeqCst);
                shared.started.store(true, Ordering::SeqCst);
            } else {
                // El codificador murió: se suelta para que `status` lo detecte.
                *sink = None;
            }
        }
    }
}

/// Lee audio de la fuente y lo pasa al codificador con la misma compuerta, desde el primer cuadro.
fn audio_pump(mut source: impl Read, shared: Arc<Shared>) {
    let mut buf = vec![0u8; 16 * 1024];
    loop {
        let n = match source.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        if !shared.recording.load(Ordering::SeqCst) || !shared.started.load(Ordering::SeqCst) {
            continue;
        }
        let Ok(mut sink) = shared.audio_sink.lock() else {
            break;
        };
        if let Some(socket) = sink.as_mut() {
            if socket.write_all(&buf[..n]).is_err() {
                if let Some(socket) = sink.take() {
                    let _ = socket.shutdown(std::net::Shutdown::Both);
                }
            }
        }
    }
    // El audio se cortó: se cierra su canal para que el codificador siga solo con video en vez
    // de quedarse esperando muestras que no van a llegar. Hay que cerrar la conexión (no solo
    // soltar este extremo): la grabación guarda un clon (`audio_control`) que la mantenía
    // abierta, FFmpeg nunca veía el fin del audio, dejaba de leer video y la imagen se congelaba.
    if let Ok(mut sink) = shared.audio_sink.lock() {
        if let Some(socket) = sink.take() {
            let _ = socket.shutdown(std::net::Shutdown::Both);
        }
    }
    shared.audio_lost.store(true, Ordering::SeqCst);
}

/// Lee la vista previa MJPEG y guarda el último JPEG completo.
fn preview_pump(mut source: impl Read, shared: Arc<Shared>) {
    let mut pending: Vec<u8> = Vec::with_capacity(256 * 1024);
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = match source.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        pending.extend_from_slice(&buf[..n]);
        if let Some(jpeg) = take_last_jpeg(&mut pending) {
            if let Ok(mut preview) = shared.preview.lock() {
                preview.0 += 1;
                preview.1 = jpeg;
            }
        }
        // Un flujo corrupto no debe crecer sin límite.
        if pending.len() > 8 * 1024 * 1024 {
            pending.clear();
        }
    }
}

fn kill_all(processes: &mut Vec<Child>) {
    for child in processes.iter_mut() {
        let _ = child.kill();
        let _ = child.wait();
    }
    processes.clear();
}

/// Abre la fuente y la deja entregando vista previa. No graba todavía.
pub fn open(id: &str, spec: SourceSpec) -> Result<(), String> {
    validate(&spec)?;
    let mut map = sources().lock().map_err(|e| e.to_string())?;
    if map.contains_key(id) {
        return Err("la fuente ya está abierta".into());
    }
    let local = |what: &str| {
        TcpListener::bind("127.0.0.1:0")
            .map_err(|e| format!("no se pudo abrir el canal de {what}: {e}"))
    };
    let port_of = |l: &TcpListener| l.local_addr().map(|a| a.port()).map_err(|e| e.to_string());
    let preview_listener = local("vista previa")?;
    let preview_port = port_of(&preview_listener)?;
    let device_audio = match &spec.input {
        SourceInput::Device { audio_name, .. } => audio_name.clone(),
        _ => None,
    };
    // URL/servidor: el audio sale del mismo FFmpeg por TCP. DirectShow: de un FFmpeg aparte.
    let stream_audio_listener = if spec.has_audio() && device_audio.is_none() {
        Some(local("audio")?)
    } else {
        None
    };
    let stream_audio_port = match &stream_audio_listener {
        Some(l) => Some(port_of(l)?),
        None => None,
    };
    let shared = Arc::new(Shared {
        recording: AtomicBool::new(false),
        started: AtomicBool::new(false),
        frames: AtomicU64::new(0),
        connected: AtomicBool::new(false),
        last_frame_ms: AtomicU64::new(0),
        closed: AtomicBool::new(false),
        audio_lost: AtomicBool::new(false),
        video_sink: Mutex::new(None),
        audio_sink: Mutex::new(None),
        preview: Mutex::new((0, Vec::new())),
        ffmpeg_log: Mutex::new(VecDeque::new()),
        epoch: Instant::now(),
    });
    let mut processes = Vec::new();
    let mut threads = Vec::new();
    let mut video = spawn(
        &source_args(&spec, preview_port, stream_audio_port),
        Stdio::null(),
        Stdio::piped(),
        &shared,
        "fuente",
    )?;
    let Some(video_out) = video.stdout.take() else {
        let _ = video.kill();
        return Err("no se pudo conectar la salida de video".into());
    };
    processes.push(video);
    {
        let (shared, len) = (shared.clone(), frame_bytes(&spec));
        threads.push(std::thread::spawn(move || {
            video_pump(video_out, len, shared)
        }));
    }
    {
        let shared = shared.clone();
        threads.push(std::thread::spawn(move || {
            if let Some(socket) = accept_until(&preview_listener, None, &shared.closed) {
                preview_pump(socket, shared);
            }
        }));
    }
    if let Some(listener) = stream_audio_listener {
        let shared = shared.clone();
        threads.push(std::thread::spawn(move || {
            if let Some(socket) = accept_until(&listener, None, &shared.closed) {
                audio_pump(socket, shared);
            }
        }));
    }
    if let Some(name) = device_audio {
        match spawn(
            &audio_producer_args(&name),
            Stdio::null(),
            Stdio::piped(),
            &shared,
            "micrófono",
        ) {
            Ok(mut child) => {
                if let Some(out) = child.stdout.take() {
                    let shared = shared.clone();
                    threads.push(std::thread::spawn(move || audio_pump(out, shared)));
                }
                // Un micrófono ocupado o desactivado falla enseguida: se avisa al abrir.
                std::thread::sleep(Duration::from_millis(700));
                if !matches!(child.try_wait(), Ok(None)) {
                    shared.closed.store(true, Ordering::SeqCst);
                    kill_all(&mut processes);
                    return Err(format!(
                        "no se pudo abrir el micrófono «{name}»: puede estar en uso o desactivado"
                    ));
                }
                processes.push(child);
            }
            Err(error) => {
                shared.closed.store(true, Ordering::SeqCst);
                kill_all(&mut processes);
                return Err(error);
            }
        }
    }
    map.insert(
        id.into(),
        Source {
            spec,
            shared,
            processes,
            threads,
            recording: None,
            paused: false,
            error: None,
        },
    );
    Ok(())
}

/// Empieza a grabar: conecta un codificador a la fuente ya abierta.
pub fn start(
    id: &str,
    output: PathBuf,
    bitrate: u64,
    codec: &str,
    hardware_acceleration: bool,
    hls: bool,
) -> Result<(), String> {
    if output.exists() {
        return Err(format!(
            "ya existe '{}'; elige otro nombre para no reemplazarlo",
            output.display()
        ));
    }
    let mut map = sources().lock().map_err(|e| e.to_string())?;
    let source = map.get_mut(id).ok_or("la fuente no está abierta")?;
    if source.recording.is_some() {
        return Err("la captura ya está iniciada".into());
    }
    let mut audio_control: Option<TcpStream> = None;
    let audio_listener =
        if source.spec.has_audio() && !source.shared.audio_lost.load(Ordering::SeqCst) {
            Some(
                TcpListener::bind("127.0.0.1:0")
                    .map_err(|e| format!("no se pudo abrir el canal de audio: {e}"))?,
            )
        } else {
            None
        };
    let audio_port = match &audio_listener {
        Some(l) => Some(l.local_addr().map_err(|e| e.to_string())?.port()),
        None => None,
    };
    if codec != "h264" && codec != "h265" {
        return Err(format!("códec de captura no válido: {codec}"));
    }
    let selected_encoder = video_encoder(codec, hardware_acceleration);
    // El codificador corre en la carpeta HLS: la salida MP4 tiene que ser absoluta. Se resuelve
    // antes de crear la carpeta para no dejarla huérfana si falla.
    let output = std::path::absolute(&output).map_err(|e| e.to_string())?;
    let hls_dir = if hls {
        Some(create_hls_dir(&output)?)
    } else {
        None
    };
    let remove_hls = |dir: &Option<PathBuf>| {
        if let Some(dir) = dir {
            remove_hls_dir(dir);
        }
    };
    let mut encoder = match spawn_in(
        &encoder_args(
            &source.spec,
            bitrate,
            audio_port,
            &output,
            selected_encoder,
            hls_dir.is_some(),
        ),
        Stdio::piped(),
        Stdio::null(),
        &source.shared,
        "codificador",
        hls_dir.as_deref(),
    ) {
        Ok(encoder) => encoder,
        Err(error) => {
            remove_hls(&hls_dir);
            return Err(error);
        }
    };
    let Some(encoder_in) = encoder.stdin.take() else {
        let _ = encoder.kill();
        let _ = encoder.wait();
        remove_hls(&hls_dir);
        return Err("no se pudo conectar la entrada del codificador".into());
    };
    // El video se entrega ya: FFmpeg analiza unos cuadros de la primera entrada antes de abrir
    // la del audio, así que esperar el audio sin enviar video se bloquearía.
    source.shared.frames.store(0, Ordering::SeqCst);
    source.shared.started.store(false, Ordering::SeqCst);
    // Un candado envenenado no corta aquí: dejaría el codificador y la carpeta HLS sueltos.
    *source
        .shared
        .video_sink
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = Some(encoder_in);
    source.shared.recording.store(true, Ordering::SeqCst);
    if let Some(listener) = audio_listener {
        let connected = accept_until(
            &listener,
            Some(Instant::now() + Duration::from_secs(10)),
            &source.shared.closed,
        )
        .and_then(|mut socket| {
            // Los cuadros que ya salieron no tienen audio: se rellenan con silencio para que
            // el sonido no quede adelantado respecto a la imagen.
            let lead = source.shared.frames.load(Ordering::SeqCst) as f64 / source.spec.fps;
            let silence =
                vec![0u8; (lead * AUDIO_RATE as f64) as usize * (AUDIO_CHANNELS as usize) * 2];
            socket.write_all(&silence).ok().map(|_| socket)
        });
        match connected {
            Some(socket) => {
                audio_control = socket.try_clone().ok();
                *source
                    .shared
                    .audio_sink
                    .lock()
                    .unwrap_or_else(|e| e.into_inner()) = Some(socket);
            }
            None => {
                source.shared.recording.store(false, Ordering::SeqCst);
                *source
                    .shared
                    .video_sink
                    .lock()
                    .unwrap_or_else(|e| e.into_inner()) = None;
                let _ = encoder.kill();
                let _ = encoder.wait();
                let _ = std::fs::remove_file(&output);
                remove_hls(&hls_dir);
                return Err("el codificador no abrió el canal de audio".into());
            }
        }
    }
    source.recording = Some(Recording {
        encoder,
        output,
        hls_dir,
        audio_control,
    });
    source.paused = false;
    source.error = None;
    Ok(())
}

/// Pausa: la compuerta descarta los datos; la fuente sigue abierta y no hay huecos al reanudar.
pub fn pause(id: &str) -> Result<(), String> {
    let mut map = sources().lock().map_err(|e| e.to_string())?;
    let source = map.get_mut(id).ok_or("la fuente no está abierta")?;
    if source.recording.is_none() {
        return Err("no hay una captura activa".into());
    }
    source.shared.recording.store(false, Ordering::SeqCst);
    source.paused = true;
    Ok(())
}

/// Reanuda: vuelve a entregar datos al codificador.
pub fn resume(id: &str) -> Result<(), String> {
    let mut map = sources().lock().map_err(|e| e.to_string())?;
    let source = map.get_mut(id).ok_or("la fuente no está abierta")?;
    if source.recording.is_none() {
        return Err("no hay una captura activa".into());
    }
    source.shared.recording.store(true, Ordering::SeqCst);
    source.paused = false;
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveStatus {
    /// La fuente y, si se graba, el codificador siguen vivos.
    pub running: bool,
    /// Ya llegó señal de la fuente (un servidor espera hasta que alguien publique).
    pub connected: bool,
    /// Hay un codificador conectado (aunque esté en pausa).
    pub recording: bool,
    pub paused: bool,
    /// Si algo se detuvo sin que se pidiera (cámara desconectada, transmisión caída…).
    pub error: Option<String>,
    /// Cuadros entregados al codificador: la duración de la línea de tiempo sale de aquí.
    pub frames: u64,
    /// Milisegundos sin recibir cuadros de la fuente (para el corte por inactividad).
    pub idle_ms: u64,
    /// La fuente tenía audio y se cortó: lo que se grabe desde ahí queda sin sonido.
    pub audio_lost: bool,
}

/// Estado actual. Si la fuente o el codificador terminaron solos, lo marca como error.
pub fn status(id: &str) -> Result<LiveStatus, String> {
    let mut map = sources().lock().map_err(|e| e.to_string())?;
    let source = map.get_mut(id).ok_or("la fuente no está abierta")?;
    let source_alive = source
        .processes
        .first_mut()
        .is_some_and(|p| matches!(p.try_wait(), Ok(None)));
    let encoder_alive = match source.recording.as_mut() {
        Some(recording) => matches!(recording.encoder.try_wait(), Ok(None)),
        None => true,
    };
    if source.error.is_none() {
        let with_reason =
            |message: String, role: &str| match last_ffmpeg_error(&source.shared, role) {
                Some(reason) => format!("{message} (FFmpeg: {reason})"),
                None => message,
            };
        if !source_alive {
            let message: String = match &source.spec.input {
                SourceInput::Device { .. } => {
                    "la cámara se desconectó o FFmpeg se detuvo: revisa que siga conectada".into()
                }
                SourceInput::Url { .. } => {
                    "la transmisión se cortó o no se pudo abrir la dirección".into()
                }
                SourceInput::Server { .. } => {
                    "el servidor de captura se detuvo o la transmisión terminó".into()
                }
            };
            let error = with_reason(message, "fuente");
            source.error = Some(error);
        } else if !encoder_alive {
            let error = with_reason("FFmpeg dejó de escribir el archivo".into(), "codificador");
            source.error = Some(error);
        }
    }
    let shared = &source.shared;
    let connected = shared.connected.load(Ordering::SeqCst);
    let reference = if connected {
        shared.last_frame_ms.load(Ordering::SeqCst)
    } else {
        0
    };
    Ok(LiveStatus {
        running: source_alive && encoder_alive,
        connected,
        recording: source.recording.is_some(),
        paused: source.paused,
        error: source.error.clone(),
        frames: shared.frames.load(Ordering::SeqCst),
        idle_ms: shared.now_ms().saturating_sub(reference),
        audio_lost: shared.audio_lost.load(Ordering::SeqCst),
    })
}

/// Último JPEG de vista previa si es más nuevo que `after`. Formato: 8 bytes con el número
/// de cuadro (little endian) y después el JPEG; vacío si no hay uno nuevo.
pub fn preview(id: &str, after: u64) -> Result<Vec<u8>, String> {
    let map = sources().lock().map_err(|e| e.to_string())?;
    let source = map.get(id).ok_or("la fuente no está abierta")?;
    let preview = source.shared.preview.lock().map_err(|e| e.to_string())?;
    if preview.0 <= after || preview.1.is_empty() {
        return Ok(Vec::new());
    }
    let mut out = Vec::with_capacity(8 + preview.1.len());
    out.extend_from_slice(&preview.0.to_le_bytes());
    out.extend_from_slice(&preview.1);
    Ok(out)
}

/// Resultado de terminar: el archivo final y su duración real (la que dice el archivo, no el reloj).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveStopResult {
    pub path: String,
    /// Duración del archivo en ms; 0 si no se pudo leer.
    pub duration_ms: u64,
    /// Algo salió mal al cerrar, pero el archivo tiene lo grabado (se conserva y se avisa).
    pub warning: Option<String>,
}

/// Duración de un archivo en ms (ffprobe); 0 si no se puede leer.
fn duration_ms(path: &Path) -> u64 {
    let out = crate::services::ffmpeg::command("ffprobe")
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "csv=p=0",
        ])
        .arg(path)
        .output();
    match out {
        Ok(out) => String::from_utf8_lossy(&out.stdout)
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|s| s.is_finite() && *s > 0.0)
            .map_or(0, |s| (s * 1000.0).round() as u64),
        Err(_) => 0,
    }
}

/// Lo que se espera al codificador sin que escriba nada antes de darlo por colgado.
const CLOSE_STALL: Duration = Duration::from_secs(15);

/// Espera a que FFmpeg cierre el archivo mientras lo siga escribiendo. Colgado (un controlador de
/// video que no responde, un disco que se fue) dejaba la app sin poder cerrarse: se termina, y lo
/// grabado hasta ahi se puede leer.
fn wait_while_writing(
    encoder: &mut Child,
    output: &Path,
    stall: Duration,
) -> std::io::Result<ExitStatus> {
    let size = || std::fs::metadata(output).map_or(0, |file| file.len());
    let (mut written, mut since) = (size(), Instant::now());
    loop {
        if let Some(status) = encoder.try_wait()? {
            return Ok(status);
        }
        let now = size();
        if now != written {
            (written, since) = (now, Instant::now());
        } else if since.elapsed() >= stall {
            log::error!("el codificador no termina de cerrar {}", output.display());
            encoder.kill()?;
            return encoder.wait();
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// Suelta una entrada del codificador. Colgado, deja atascado al hilo que le escribe y la entrada
/// queda ocupada para siempre: al terminarlo, ese hilo falla y la suelta.
fn drop_sink<T>(sink: &Mutex<Option<T>>, encoder: &mut Child) {
    let since = Instant::now();
    let mut killed = false;
    loop {
        match sink.try_lock() {
            Ok(mut open) => {
                *open = None;
                return;
            }
            Err(TryLockError::Poisoned(_)) => return,
            Err(TryLockError::WouldBlock) => {
                if !killed && since.elapsed() >= CLOSE_STALL {
                    log::error!("el codificador no lee: se termina para cerrar la captura");
                    let _ = encoder.kill();
                    killed = true;
                }
                std::thread::sleep(Duration::from_millis(5));
            }
        }
    }
}

fn finish_recording(source: &mut Source) -> Result<LiveStopResult, String> {
    let Some(mut recording) = source.recording.take() else {
        return Err("no hay una captura activa".into());
    };
    source.shared.recording.store(false, Ordering::SeqCst);
    source.paused = false;
    // Primero se cierra el audio: si el codificador esperaba muestras, deja de esperar y vuelve
    // a leer video, y así ningún hilo queda atascado escribiéndole.
    if let Some(control) = recording.audio_control.take() {
        let _ = control.shutdown(std::net::Shutdown::Both);
    }
    // Soltar las entradas del codificador: recibe fin de archivo y cierra el MP4.
    drop_sink(&source.shared.video_sink, &mut recording.encoder);
    drop_sink(&source.shared.audio_sink, &mut recording.encoder);
    let encoded = wait_while_writing(&mut recording.encoder, &recording.output, CLOSE_STALL);
    // La lista HLS solo existe mientras dura la captura (como la referencia, que deja de
    // transmitir al terminar): el archivo que queda es el MP4.
    if let Some(dir) = recording.hls_dir.take() {
        remove_hls_dir(&dir);
    }
    let encoded = encoded.map_err(|e| e.to_string())?;
    let frames = source.shared.frames.load(Ordering::SeqCst);
    if frames == 0 {
        let _ = std::fs::remove_file(&recording.output);
        return Err("no se grabó nada".into());
    }
    let duration_ms = duration_ms(&recording.output);
    if !encoded.success() {
        // El MP4 es fragmentado: aunque FFmpeg termine mal, lo escrito hasta ahí se puede leer.
        // Si el archivo tiene duración, la captura no se pierde (en un partido, perder la
        // secuencia y sus eventos por un error al cerrar sería lo peor); solo se avisa.
        if duration_ms == 0 {
            return Err(format!(
                "FFmpeg no pudo cerrar el archivo '{}'",
                recording.output.display()
            ));
        }
        return Ok(LiveStopResult {
            path: recording.output.to_string_lossy().into_owned(),
            duration_ms,
            warning: Some(format!(
                "FFmpeg terminó con un error al cerrar '{}'; se conserva lo grabado (puede faltar el último segundo).",
                recording.output.display()
            )),
        });
    }
    Ok(LiveStopResult {
        path: recording.output.to_string_lossy().into_owned(),
        duration_ms,
        warning: None,
    })
}

/// Termina la grabación. La fuente sigue abierta (con vista previa) para la siguiente captura.
pub fn stop(id: &str) -> Result<LiveStopResult, String> {
    let mut map = sources().lock().map_err(|e| e.to_string())?;
    let source = map.get_mut(id).ok_or("la fuente no está abierta")?;
    finish_recording(source)
}

/// Carpeta de la lista HLS de la captura en curso, si se está compartiendo.
pub fn hls_dir(id: &str) -> Option<PathBuf> {
    let map = sources().lock().ok()?;
    map.get(id)?.recording.as_ref()?.hls_dir.clone()
}

/// Cierra la fuente. Si se estaba grabando, primero cierra el archivo.
pub fn close(id: &str) -> Result<(), String> {
    let Some(mut source) = sources().lock().map_err(|e| e.to_string())?.remove(id) else {
        return Ok(());
    };
    if source.recording.is_some() {
        let _ = finish_recording(&mut source);
    }
    source.shared.closed.store(true, Ordering::SeqCst);
    kill_all(&mut source.processes);
    for thread in source.threads.drain(..) {
        let _ = thread.join();
    }
    Ok(())
}

/// Cierra todas las fuentes (al cerrar la app): termina la grabación en curso, de modo que el MP4
/// queda bien cerrado, y no deja procesos FFmpeg vivos (un servidor RTMP ocuparía el puerto en
/// la siguiente sesión).
pub fn close_all() {
    let ids: Vec<String> = sources()
        .lock()
        .map(|map| map.keys().cloned().collect())
        .unwrap_or_default();
    for id in ids {
        let _ = close(&id);
    }
}

/// Lo que el sondeo dice de una transmisión (como `openAsync` de Metrica).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UrlProbe {
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    /// Índice del flujo de video elegido (el más ancho), entre los de video.
    pub video_stream: u32,
    /// Índice del flujo de audio elegido (el más cercano a 44,1 kHz estéreo), entre los de audio.
    pub audio_stream: Option<u32>,
}

/// `30000/1001` → 29.97 (redondeado a 2 decimales).
pub fn parse_rate(text: &str) -> f64 {
    let value = match text.split_once('/') {
        Some((n, d)) => {
            let (n, d) = (
                n.trim().parse::<f64>().unwrap_or(0.0),
                d.trim().parse::<f64>().unwrap_or(0.0),
            );
            if d > 0.0 {
                n / d
            } else {
                0.0
            }
        }
        None => text.trim().parse::<f64>().unwrap_or(0.0),
    };
    (value * 100.0).round() / 100.0
}

/// Elige los flujos de la salida JSON de ffprobe: video más ancho; audio más cercano a 44,1 kHz estéreo.
pub fn pick_streams(json: &str) -> Result<UrlProbe, String> {
    let value: serde_json::Value =
        serde_json::from_str(json).map_err(|e| format!("respuesta de ffprobe no válida: {e}"))?;
    let streams = value
        .get("streams")
        .and_then(|s| s.as_array())
        .cloned()
        .unwrap_or_default();
    let mut video: Option<(u32, u32, u32, f64)> = None;
    let mut audio: Option<(u32, i64, i64)> = None;
    let (mut video_index, mut audio_index) = (0u32, 0u32);
    for stream in &streams {
        match stream.get("codec_type").and_then(|v| v.as_str()) {
            Some("video") => {
                let width = stream.get("width").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                let height = stream.get("height").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                let mut fps = parse_rate(
                    stream
                        .get("avg_frame_rate")
                        .and_then(|v| v.as_str())
                        .unwrap_or("0"),
                );
                if fps <= 0.0 {
                    fps = parse_rate(
                        stream
                            .get("r_frame_rate")
                            .and_then(|v| v.as_str())
                            .unwrap_or("0"),
                    );
                }
                if width > 0 && height > 0 && video.is_none_or(|(_, w, _, _)| width > w) {
                    video = Some((video_index, width, height, fps));
                }
                video_index += 1;
            }
            Some("audio") => {
                let rate = stream
                    .get("sample_rate")
                    .and_then(|v| v.as_str())
                    .and_then(|v| v.parse::<i64>().ok())
                    .unwrap_or(0);
                let channels = stream.get("channels").and_then(|v| v.as_i64()).unwrap_or(0);
                let (rate_diff, channel_diff) = ((rate - 44_100).abs(), (channels - 2).abs());
                if audio
                    .is_none_or(|(_, r, c)| rate_diff < r || (rate_diff == r && channel_diff < c))
                {
                    audio = Some((audio_index, rate_diff, channel_diff));
                }
                audio_index += 1;
            }
            _ => {}
        }
    }
    let (video_stream, width, height, fps) = video.ok_or("la transmisión no tiene video")?;
    Ok(UrlProbe {
        // yuv420p exige dimensiones pares.
        width: width - width % 2,
        height: height - height % 2,
        fps: if fps > 0.0 { fps.min(120.0) } else { 30.0 },
        video_stream,
        audio_stream: audio.map(|(index, _, _)| index),
    })
}

/// Sondea una transmisión por URL.
pub fn probe_url(url: &str) -> Result<UrlProbe, String> {
    if url.trim().is_empty() {
        return Err("falta la dirección de la transmisión".into());
    }
    let out = crate::services::ffmpeg::command("ffprobe")
        .args([
            "-v",
            "error",
            "-rw_timeout",
            "10000000",
            "-show_entries",
            "stream=codec_type,width,height,avg_frame_rate,r_frame_rate,sample_rate,channels",
            "-of",
            "json",
        ])
        .arg(url)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("no se pudo iniciar ffprobe: {e}"))?;
    if !out.status.success() {
        let reason = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!(
            "no se pudo abrir la transmisión{}",
            if reason.is_empty() {
                String::new()
            } else {
                format!(": {reason}")
            }
        ));
    }
    pick_streams(&String::from_utf8_lossy(&out.stdout))
}

/// Dirección que se le da a quien transmite hacia el servidor de captura (IP de la red local).
pub fn server_address(port: u16, path: &str) -> String {
    let ip = std::net::UdpSocket::bind("0.0.0.0:0")
        .and_then(|socket| {
            // No envía nada: solo pregunta al sistema qué interfaz usaría para salir a la red.
            socket.connect("8.8.8.8:80")?;
            socket.local_addr()
        })
        .map(|addr| addr.ip().to_string())
        .unwrap_or_else(|_| "127.0.0.1".into());
    format!("rtmp://{ip}:{port}/{}", path.trim_matches('/'))
}

fn run<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> impl std::future::Future<Output = Result<T, String>> {
    async move {
        tauri::async_runtime::spawn_blocking(work)
            .await
            .map_err(|e| e.to_string())?
    }
}

#[tauri::command]
pub async fn live_open(id: String, spec: SourceSpec) -> Result<(), String> {
    run(move || open(&id, spec)).await
}

#[tauri::command]
pub async fn live_close(id: String) -> Result<(), String> {
    run(move || close(&id)).await
}

#[tauri::command]
pub async fn live_start(
    id: String,
    output_path: String,
    bitrate: u64,
    codec: String,
    hardware_acceleration: bool,
    hls: Option<bool>,
) -> Result<(), String> {
    run(move || {
        start(
            &id,
            PathBuf::from(output_path),
            bitrate,
            &codec,
            hardware_acceleration,
            hls.unwrap_or(false),
        )
    })
    .await
}

/// Espacio libre del disco donde se va a grabar (`None` si no se sabe).
#[tauri::command]
pub async fn live_disk_free(path: String) -> Option<u64> {
    run(move || Ok::<_, String>(disk_free_bytes(Path::new(&path))))
        .await
        .ok()
        .flatten()
}

#[tauri::command]
pub async fn live_pause(id: String) -> Result<(), String> {
    run(move || pause(&id)).await
}

#[tauri::command]
pub async fn live_resume(id: String) -> Result<(), String> {
    run(move || resume(&id)).await
}

#[tauri::command]
pub async fn live_status(id: String) -> Result<LiveStatus, String> {
    run(move || status(&id)).await
}

#[tauri::command]
pub async fn live_stop(id: String) -> Result<LiveStopResult, String> {
    run(move || stop(&id)).await
}

/// Vista previa como bytes crudos (sin pasar por JSON).
#[tauri::command]
pub async fn live_preview(id: String, after: u64) -> Result<tauri::ipc::Response, String> {
    run(move || preview(&id, after))
        .await
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn live_probe_url(url: String) -> Result<UrlProbe, String> {
    run(move || probe_url(&url)).await
}

#[tauri::command]
pub fn live_server_address(port: u16, path: String) -> String {
    server_address(port, &path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn device(audio: Option<&str>) -> SourceSpec {
        SourceSpec {
            input: SourceInput::Device {
                video_name: "USB2.0 HD UVC WebCam".into(),
                input_codec: "mjpeg".into(),
                audio_name: audio.map(String::from),
            },
            width: 1280,
            height: 720,
            fps: 30.0,
        }
    }

    #[test]
    fn cuadro_yuv420p_pesa_tres_medios_del_area() {
        assert_eq!(frame_bytes(&device(None)), 1280 * 720 * 3 / 2);
    }

    #[test]
    fn rechaza_dimensiones_impares_cuadros_no_validos_y_fuentes_vacias() {
        let mut odd = device(None);
        odd.width = 1279;
        assert!(validate(&odd).is_err());
        let mut no_fps = device(None);
        no_fps.fps = 0.0;
        assert!(validate(&no_fps).is_err());
        let empty_url = SourceSpec {
            input: SourceInput::Url {
                url: " ".into(),
                video_stream: 0,
                audio_stream: None,
            },
            width: 1280,
            height: 720,
            fps: 30.0,
        };
        assert!(validate(&empty_url).is_err());
        assert!(validate(&device(None)).is_ok());
    }

    #[test]
    fn la_cámara_entrega_cuadros_crudos_y_vista_previa() {
        let joined = source_args(&device(None), 7001, None).join(" ");
        assert!(joined.contains("-vcodec mjpeg -video_size 1280x720 -framerate 30 -f dshow -i video=USB2.0 HD UVC WebCam"));
        assert!(joined.contains("-map 0:v:0 -pix_fmt yuv420p -f rawvideo pipe:1"));
        assert!(joined.contains("-vf fps=10,scale=480:-2 -q:v 7 -f mjpeg tcp://127.0.0.1:7001"));
        assert!(!joined.contains("s16le"));
    }

    #[test]
    fn un_codificador_colgado_no_deja_la_captura_sin_cerrar() {
        // FFmpeg esperando una entrada que nunca se cierra: no escribe ni termina.
        let hang = || {
            crate::services::ffmpeg::command("ffmpeg")
                .args(["-v", "error", "-f", "rawvideo", "-s", "2x2", "-i", "-", "-f", "null", "-"])
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap()
        };
        let mut encoder = hang();
        let started = Instant::now();
        let status = wait_while_writing(
            &mut encoder,
            Path::new("no-existe.mp4"),
            Duration::from_millis(400),
        );
        assert!(!status.unwrap().success());
        assert!(started.elapsed() < Duration::from_secs(5));

        // Con la entrada cerrada termina solo, sin esperar el tope.
        let mut encoder = hang();
        drop(encoder.stdin.take());
        wait_while_writing(&mut encoder, Path::new("no-existe.mp4"), CLOSE_STALL).unwrap();
    }

    #[test]
    fn una_url_se_normaliza_y_su_audio_sale_por_tcp() {
        let spec = SourceSpec {
            input: SourceInput::Url {
                url: "rtmp://servidor/live/partido".into(),
                video_stream: 1,
                audio_stream: Some(0),
            },
            width: 1920,
            height: 1080,
            fps: 25.0,
        };
        let joined = source_args(&spec, 7001, Some(7002)).join(" ");
        assert!(joined.contains("-i rtmp://servidor/live/partido"));
        assert!(
            !joined.contains("-re"),
            "una transmisión en vivo no se frena con -re"
        );
        assert!(joined
            .contains("-map 0:v:1 -vf scale=1920:1080,fps=25 -pix_fmt yuv420p -f rawvideo pipe:1"));
        assert!(joined.contains("-map 0:a:0 -ar 48000 -ac 2 -f s16le tcp://127.0.0.1:7002"));
    }

    #[test]
    fn un_archivo_o_descarga_se_lee_a_ritmo_real() {
        let spec = SourceSpec {
            input: SourceInput::Url {
                url: "C:/videos/partido.mp4".into(),
                video_stream: 0,
                audio_stream: None,
            },
            width: 1280,
            height: 720,
            fps: 30.0,
        };
        assert!(source_args(&spec, 7001, None)
            .join(" ")
            .contains("-re -i C:/videos/partido.mp4"));
    }

    #[test]
    fn el_servidor_escucha_rtmp_en_todas_las_interfaces() {
        let spec = SourceSpec {
            input: SourceInput::Server {
                port: 1935,
                path: "live/app".into(),
                has_audio: true,
            },
            width: 1280,
            height: 720,
            fps: 30.0,
        };
        let joined = source_args(&spec, 7001, Some(7002)).join(" ");
        assert!(joined.contains("-listen 1 -i rtmp://0.0.0.0:1935/live/app"));
        assert!(joined.contains("-map 0:a:0"));
        assert!(spec.has_audio());
    }

    #[test]
    fn el_micrófono_se_entrega_en_estereo_48_khz_s16le() {
        let joined = audio_producer_args("Micrófono (Realtek(R) Audio)").join(" ");
        assert!(joined.contains(
            "-f dshow -i audio=Micrófono (Realtek(R) Audio) -ar 48000 -ac 2 -f s16le pipe:1"
        ));
    }

    #[test]
    fn un_solo_codificador_con_video_por_stdin_y_audio_por_tcp() {
        let out = Path::new("/p/partido.mp4");
        let joined = encoder_args(
            &device(Some("Micrófono")),
            4_492_800,
            Some(5555),
            out,
            "libx264",
            false,
        )
        .join(" ");
        assert!(joined
            .contains("-f rawvideo -pix_fmt yuv420p -video_size 1280x720 -framerate 30 -i pipe:0"));
        assert!(joined.contains("-f s16le -ar 48000 -ac 2 -i tcp://127.0.0.1:5555"));
        assert!(joined.contains("-map 0:v -map 1:a"));
        assert!(joined.contains("-b:v 4492800 -g 30"));
        assert!(joined.contains("-c:a aac -b:a 128k"));
        assert!(joined.contains(
            "-movflags frag_keyframe+empty_moov+default_base_moof -f mp4 /p/partido.mp4"
        ));
    }

    #[test]
    fn sin_audio_el_codificador_solo_tiene_video() {
        let joined = encoder_args(
            &device(None),
            1_000_000,
            None,
            Path::new("/p/a.mp4"),
            "h264_amf",
            false,
        )
        .join(" ");
        assert!(!joined.contains("tcp://"));
        assert!(!joined.contains("-map"));
        assert!(!joined.contains("-c:a"));
        assert!(joined.contains("-c:v h264_amf -b:v 1000000"));
    }

    #[test]
    fn la_carpeta_hls_va_junto_al_mp4_y_se_limpia_si_quedo_a_medias() {
        let root = std::env::temp_dir().join(format!("tobby-hls-registro-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let output = root.join("partido.mp4");
        let dir = create_hls_dir(&output).unwrap();
        assert_eq!(dir.parent().unwrap(), root.as_path());
        assert!(dir
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with(HLS_DIR_PREFIX));
        std::fs::write(dir.join("live0.m4s"), b"x").unwrap();
        // Una carpeta ajena anotada a mano no se toca.
        let ajena = root.join("mis-videos");
        std::fs::create_dir_all(&ajena).unwrap();
        {
            let _guard = hls_registry_lock().lock();
            let mut listed = std::fs::read_to_string(hls_registry()).unwrap_or_default();
            listed.push_str(&format!("{}\n", ajena.display()));
            std::fs::write(hls_registry(), listed).unwrap();
        }
        // La app se cerró a mitad: al arrancar se borra la carpeta HLS, no la ajena.
        cleanup_stale_hls();
        assert!(!dir.exists());
        assert!(ajena.exists());
        // Y una que termina bien se borra y sale del registro.
        let dir = create_hls_dir(&output).unwrap();
        remove_hls_dir(&dir);
        assert!(!dir.exists());
        assert!(!std::fs::read_to_string(hls_registry())
            .unwrap_or_default()
            .contains(&dir.to_string_lossy().to_string()));
        assert!(disk_free_bytes(&output).is_none_or(|free| free > 0));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn compartido_va_al_mp4_y_a_hls_con_un_solo_codificado() {
        let args = encoder_args(
            &device(None),
            1_000_000,
            None,
            Path::new(r"C:\Capturas\it's|1.mp4"),
            "libx264",
            true,
        );
        let joined = args.join(" ");
        assert!(joined.contains("-map 0:v -flags +global_header -f tee"));
        let tee = args.last().unwrap();
        assert!(tee.starts_with(
            "[f=mp4:movflags=frag_keyframe+empty_moov+default_base_moof]'C:\\Capturas\\it'\\''s|1.mp4'|"
        ));
        assert!(tee.ends_with("[f=hls:onfail=ignore:hls_time=2:hls_list_size=0:hls_playlist_type=event:hls_flags=independent_segments:hls_segment_type=fmp4]'live.m3u8'"));
        // Un solo -c:v: no se codifica dos veces.
        assert_eq!(args.iter().filter(|a| *a == "-c:v").count(), 1);
    }

    /// Con FFmpeg real: cuadros crudos por stdin → MP4 válido y lista HLS con segmentos, en
    /// una ruta con espacios, comilla y corchetes.
    #[test]
    fn el_codificador_compartido_escribe_mp4_y_hls_reales() {
        let root = std::env::temp_dir().join("tobby-tee-prueba");
        let _ = std::fs::remove_dir_all(&root);
        let output = root.join("it's partido [1].mp4");
        let hls = root.join("hls");
        std::fs::create_dir_all(&hls).unwrap();
        let spec = SourceSpec {
            input: SourceInput::Device {
                video_name: "x".into(),
                input_codec: "mjpeg".into(),
                audio_name: None,
            },
            width: 160,
            height: 120,
            fps: 10.0,
        };
        let args = encoder_args(&spec, 300_000, None, &output, "libx264", true);
        let mut child = crate::services::ffmpeg::command("ffmpeg")
            .current_dir(&hls)
            .args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        {
            let mut stdin = child.stdin.take().unwrap();
            // 5 s a 10 fps de un degradado que cambia.
            for i in 0..50_u32 {
                let mut frame = vec![128_u8; 160 * 120 * 3 / 2];
                for (p, byte) in frame.iter_mut().take(160 * 120).enumerate() {
                    *byte = ((p as u32 + i * 7) % 255) as u8;
                }
                stdin.write_all(&frame).unwrap();
            }
        }
        let out = child.wait_with_output().unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        let codec = crate::services::ffmpeg::command("ffprobe")
            .args([
                "-v",
                "error",
                "-show_entries",
                "stream=codec_name",
                "-of",
                "csv=p=0",
            ])
            .arg(&output)
            .output()
            .unwrap();
        assert_eq!(String::from_utf8_lossy(&codec.stdout).trim(), "h264");
        let playlist = std::fs::read_to_string(hls.join(HLS_PLAYLIST)).unwrap();
        assert!(
            playlist.contains("#EXT-X-PLAYLIST-TYPE:EVENT"),
            "lista de la captura entera: {playlist}"
        );
        assert!(
            playlist.contains("#EXT-X-MAP:URI=\"init.mp4\""),
            "{playlist}"
        );
        assert!(playlist.contains("live0.m4s"), "{playlist}");
        assert!(hls.join("init.mp4").is_file());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn h265_por_cpu_y_gpu_generan_los_argumentos_correctos() {
        let cpu = video_codec_args("libx265", 2_000_000).join(" ");
        let gpu = video_codec_args("hevc_nvenc", 2_000_000).join(" ");
        assert!(cpu.contains("-c:v libx265 -preset ultrafast -pix_fmt yuv420p -b:v 2000000"));
        assert!(gpu.contains("-c:v hevc_nvenc -b:v 2000000"));
        assert_eq!(video_encoder("h265", false), "libx265");
        assert_eq!(video_encoder("h264", false), "libx264");
    }

    #[test]
    fn separa_el_último_jpeg_completo_y_guarda_el_incompleto() {
        let mut buffer = vec![
            0xFF, 0xD8, 1, 2, 0xFF, 0xD9, 0xFF, 0xD8, 3, 0xFF, 0xD9, 0xFF, 0xD8, 9,
        ];
        assert_eq!(
            take_last_jpeg(&mut buffer),
            Some(vec![0xFF, 0xD8, 3, 0xFF, 0xD9])
        );
        assert_eq!(buffer, vec![0xFF, 0xD8, 9]);
        assert_eq!(take_last_jpeg(&mut buffer), None);
        buffer.extend([0xFF, 0xD9]);
        assert_eq!(
            take_last_jpeg(&mut buffer),
            Some(vec![0xFF, 0xD8, 9, 0xFF, 0xD9])
        );
        assert!(buffer.is_empty());
    }

    #[test]
    fn interpreta_cuadros_por_segundo_como_fracción() {
        assert_eq!(parse_rate("30000/1001"), 29.97);
        assert_eq!(parse_rate("25/1"), 25.0);
        assert_eq!(parse_rate("0/0"), 0.0);
    }

    #[test]
    fn del_sondeo_elige_el_video_más_ancho_y_el_audio_más_cercano_a_44_1_estéreo() {
        let json = r#"{"streams":[
            {"codec_type":"video","width":640,"height":360,"avg_frame_rate":"30/1"},
            {"codec_type":"audio","sample_rate":"48000","channels":6},
            {"codec_type":"video","width":1921,"height":1080,"avg_frame_rate":"30000/1001"},
            {"codec_type":"audio","sample_rate":"44100","channels":2}
        ]}"#;
        let probe = pick_streams(json).unwrap();
        assert_eq!(
            probe,
            UrlProbe {
                width: 1920,
                height: 1080,
                fps: 29.97,
                video_stream: 1,
                audio_stream: Some(1)
            }
        );
        assert!(pick_streams(
            r#"{"streams":[{"codec_type":"audio","sample_rate":"44100","channels":2}]}"#
        )
        .is_err());
    }

    #[test]
    fn la_dirección_del_servidor_lleva_puerto_y_ruta() {
        let address = server_address(1935, "/live/app/");
        assert!(
            address.starts_with("rtmp://") && address.ends_with(":1935/live/app"),
            "{address}"
        );
    }

    #[test]
    fn la_fuente_llega_desde_el_frontend_en_camel_case() {
        let spec: SourceSpec = serde_json::from_str(r#"{"input":{"kind":"device","videoName":"Cam","inputCodec":"mjpeg","audioName":null},"width":1280,"height":720,"fps":30}"#).unwrap();
        assert_eq!(
            spec,
            SourceSpec {
                input: SourceInput::Device {
                    video_name: "Cam".into(),
                    input_codec: "mjpeg".into(),
                    audio_name: None
                },
                width: 1280,
                height: 720,
                fps: 30.0
            }
        );
        let url: SourceSpec = serde_json::from_str(r#"{"input":{"kind":"url","url":"rtmp://x/y","videoStream":0,"audioStream":1},"width":2,"height":2,"fps":25}"#).unwrap();
        assert!(url.has_audio());
        let server: SourceSpec = serde_json::from_str(r#"{"input":{"kind":"server","port":1935,"path":"live/app","hasAudio":false},"width":2,"height":2,"fps":25}"#).unwrap();
        assert!(!server.has_audio());
    }
}

/// Pruebas con hardware o red local: `cargo test -- --ignored <nombre> --nocapture --test-threads=1`.
#[cfg(test)]
mod hardware {
    use super::*;

    const MIC: &str = "Micrófono (Realtek(R) Audio)";

    fn camera(audio: Option<&str>) -> SourceSpec {
        SourceSpec {
            input: SourceInput::Device {
                video_name: "USB2.0 HD UVC WebCam".into(),
                input_codec: "mjpeg".into(),
                audio_name: audio.map(String::from),
            },
            width: 1280,
            height: 720,
            fps: 30.0,
        }
    }

    fn probe(path: &Path, what: &str) -> String {
        let out = std::process::Command::new(crate::services::ffmpeg::tool_path("ffprobe"))
            .args(["-v", "error", "-show_entries", what, "-of", "csv=p=0"])
            .arg(path)
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(name);
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn wait_connected(id: &str, seconds: u64) -> f64 {
        let begin = Instant::now();
        while begin.elapsed() < Duration::from_secs(seconds) {
            if status(id).unwrap().connected {
                return begin.elapsed().as_secs_f64();
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        panic!(
            "la fuente no entregó señal en {seconds} s: {:?}",
            status(id).unwrap().error
        );
    }

    fn sleep(seconds: f64) {
        std::thread::sleep(Duration::from_secs_f64(seconds));
    }

    /// Cámara abierta antes de grabar: vista previa, dos grabaciones seguidas sin reabrir,
    /// pausa sin huecos y arranque inmediato (el primer cuadro no espera a la cámara).
    #[test]
    #[ignore]
    fn camara_abierta_vista_previa_y_dos_grabaciones() {
        let dir = dir("tobby-live-camara");
        open("cam", camera(None)).unwrap();
        println!("cámara lista en {:.2} s", wait_connected("cam", 10));
        sleep(1.0);
        let jpeg = preview("cam", 0).unwrap();
        assert!(
            jpeg.len() > 8 && jpeg[8] == 0xFF && jpeg[9] == 0xD8,
            "sin vista previa antes de grabar"
        );
        println!(
            "vista previa: {} bytes, cuadro n.º {}",
            jpeg.len() - 8,
            u64::from_le_bytes(jpeg[..8].try_into().unwrap())
        );

        // Primera grabación: 3 s + pausa 2 s + 3 s.
        let first = dir.join("uno.mp4");
        start("cam", first.clone(), 4_492_800, "h264", true, false).unwrap();
        sleep(3.0);
        pause("cam").unwrap();
        sleep(0.2);
        let paused_at = status("cam").unwrap().frames;
        sleep(1.8);
        assert_eq!(
            status("cam").unwrap().frames,
            paused_at,
            "en pausa no deben llegar cuadros al archivo"
        );
        assert!(
            preview("cam", 0).unwrap().len() > 8,
            "la vista previa sigue en pausa"
        );
        resume("cam").unwrap();
        sleep(3.0);
        let total = status("cam").unwrap().frames;
        let result = stop("cam").unwrap();
        let seconds: f64 = probe(&first, "format=duration").parse().unwrap();
        println!(
            "grabación 1: {seconds:.3} s, {total} cuadros ({:.3} s), duración informada {} ms",
            total as f64 / 30.0,
            result.duration_ms
        );
        assert!(
            (seconds - total as f64 / 30.0).abs() < 0.2,
            "archivo {seconds} s no coincide con {total} cuadros"
        );
        // Con la cámara ya abierta no se pierde el arranque: ~6 s grabados.
        assert!(
            (5.6..6.3).contains(&seconds),
            "duración {seconds} fuera de ~6 s"
        );

        // Segunda grabación sin reabrir la cámara.
        assert!(
            status("cam").unwrap().running,
            "la cámara debe seguir abierta tras terminar"
        );
        let second = dir.join("dos.mp4");
        start("cam", second.clone(), 4_492_800, "h264", true, false).unwrap();
        sleep(2.0);
        stop("cam").unwrap();
        let seconds: f64 = probe(&second, "format=duration").parse().unwrap();
        println!("grabación 2: {seconds:.3} s");
        assert!(
            (1.7..2.3).contains(&seconds),
            "duración {seconds} fuera de ~2 s"
        );
        close("cam").unwrap();
    }

    /// Cámara y micrófono: flujos de video y audio con la misma duración.
    #[test]
    #[ignore]
    fn camara_y_microfono() {
        let dir = dir("tobby-live-audio");
        let output = dir.join("audio.mp4");
        open("mic", camera(Some(MIC))).unwrap();
        wait_connected("mic", 10);
        sleep(1.0);
        start("mic", output.clone(), 4_492_800, "h264", true, false).unwrap();
        sleep(3.0);
        pause("mic").unwrap();
        sleep(2.0);
        resume("mic").unwrap();
        sleep(3.0);
        let total = status("mic").unwrap().frames;
        stop("mic").unwrap();
        close("mic").unwrap();
        let streams = probe(&output, "stream=codec_type,duration");
        println!("flujos: {streams:?}, cuadros: {total}");
        assert!(
            streams.contains("video") && streams.contains("audio"),
            "faltan flujos: {streams}"
        );
        let seconds: f64 = probe(&output, "format=duration").parse().unwrap();
        assert!(
            (seconds - total as f64 / 30.0).abs() < 0.3,
            "archivo {seconds} s no coincide con {total} cuadros"
        );
        assert!(
            (5.6..6.3).contains(&seconds),
            "duración {seconds} fuera de ~6 s"
        );
    }

    /// Grabación larga con cámara y micrófono: cada flujo debe durar lo mismo que el tiempo real.
    /// `LIVE_SEGUNDOS=90 cargo test -- --ignored live_larga_audio_video --nocapture`.
    #[test]
    #[ignore]
    fn live_larga_audio_video() {
        let seconds: u64 = std::env::var("LIVE_SEGUNDOS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(90);
        let output = dir("tobby-live-larga").join("larga.mp4");
        open("larga", camera(Some(MIC))).unwrap();
        wait_connected("larga", 10);
        sleep(1.0);
        start("larga", output.clone(), 4_492_800, "h264", true, false).unwrap();
        let wall = Instant::now();
        std::thread::sleep(Duration::from_secs(seconds));
        let wall_seconds = wall.elapsed().as_secs_f64();
        let total = status("larga").unwrap().frames;
        stop("larga").unwrap();
        close("larga").unwrap();
        println!(
            "tiempo de pared: {wall_seconds:.3} s, cuadros entregados: {total} ({:.3} s a 30 fps)",
            total as f64 / 30.0
        );
        for line in probe(&output, "stream=codec_type,start_time,duration").lines() {
            println!("flujo (tipo,inicio,duración): {line}");
        }
    }

    fn make_clip(path: &Path, seconds: u32) {
        let ok = crate::services::ffmpeg::command("ffmpeg")
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-nostdin",
                "-y",
                "-f",
                "lavfi",
                "-i",
                &format!("testsrc=size=640x360:rate=25:duration={seconds}"),
                "-f",
                "lavfi",
                "-i",
                &format!("sine=frequency=440:sample_rate=44100:duration={seconds}"),
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-shortest",
            ])
            .arg(path)
            .status()
            .unwrap()
            .success();
        assert!(ok, "no se pudo crear el clip de prueba");
    }

    /// Fuente por URL (un archivo local leído a ritmo real): sondeo, vista previa y grabación con audio.
    #[test]
    #[ignore]
    fn fuente_por_url_con_sondeo() {
        let dir = dir("tobby-live-url");
        let clip = dir.join("origen.mp4");
        make_clip(&clip, 12);
        let url = clip.to_string_lossy().into_owned();
        let found = probe_url(&url).unwrap();
        println!("sondeo: {found:?}");
        assert_eq!(
            (found.width, found.height, found.fps, found.audio_stream),
            (640, 360, 25.0, Some(0))
        );
        let spec = SourceSpec {
            input: SourceInput::Url {
                url,
                video_stream: found.video_stream,
                audio_stream: found.audio_stream,
            },
            width: found.width,
            height: found.height,
            fps: found.fps,
        };
        open("url", spec).unwrap();
        wait_connected("url", 10);
        let output = dir.join("captura.mp4");
        start("url", output.clone(), 1_000_000, "h264", true, false).unwrap();
        sleep(4.0);
        assert!(
            preview("url", 0).unwrap().len() > 8,
            "sin vista previa de la URL"
        );
        let total = status("url").unwrap().frames;
        stop("url").unwrap();
        close("url").unwrap();
        let streams = probe(&output, "stream=codec_type");
        let seconds: f64 = probe(&output, "format=duration").parse().unwrap();
        println!("URL: {seconds:.3} s, {total} cuadros, flujos {streams:?}");
        assert!(streams.contains("video") && streams.contains("audio"));
        assert!(
            (3.5..4.5).contains(&seconds),
            "duración {seconds} fuera de ~4 s"
        );
    }

    /// Servidor de captura: FFmpeg espera en RTMP, otro FFmpeg publica y se graba lo que llega.
    #[test]
    #[ignore]
    fn servidor_de_captura_rtmp() {
        let dir = dir("tobby-live-rtmp");
        let port = 19350;
        let spec = SourceSpec {
            input: SourceInput::Server {
                port,
                path: "live/app".into(),
                has_audio: true,
            },
            width: 1280,
            height: 720,
            fps: 30.0,
        };
        open("srv", spec).unwrap();
        sleep(1.5);
        let waiting = status("srv").unwrap();
        assert!(
            waiting.running && !waiting.connected,
            "el servidor debe esperar sin señal: {waiting:?}"
        );
        println!(
            "dirección para publicar: {}",
            server_address(port, "live/app")
        );
        let mut publisher = crate::services::ffmpeg::command("ffmpeg")
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-nostdin",
                "-re",
                "-f",
                "lavfi",
                "-i",
                "testsrc=size=640x360:rate=25",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:sample_rate=44100",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-pix_fmt",
                "yuv420p",
                "-g",
                "25",
                "-c:a",
                "aac",
                "-f",
                "flv",
                &format!("rtmp://127.0.0.1:{port}/live/app"),
            ])
            .stdin(Stdio::null())
            .spawn()
            .unwrap();
        println!("señal recibida en {:.2} s", wait_connected("srv", 20));
        let output = dir.join("rtmp.mp4");
        start("srv", output.clone(), 2_000_000, "h264", true, false).unwrap();
        sleep(4.0);
        let total = status("srv").unwrap().frames;
        stop("srv").unwrap();
        let _ = publisher.kill();
        let _ = publisher.wait();
        sleep(1.0);
        println!(
            "tras cortar la transmisión: {:?}",
            status("srv").unwrap().error
        );
        close("srv").unwrap();
        let streams = probe(&output, "stream=codec_type,width,height");
        let seconds: f64 = probe(&output, "format=duration").parse().unwrap();
        println!("RTMP: {seconds:.3} s, {total} cuadros, flujos {streams:?}");
        assert!(
            streams.contains("video,1280,720") && streams.contains("audio"),
            "{streams}"
        );
        assert!(
            (3.5..4.5).contains(&seconds),
            "duración {seconds} fuera de ~4 s"
        );
    }

    /// Inactividad: sin cuadros, `idle_ms` crece (el corte a los 45 s lo decide el frontend).
    #[test]
    #[ignore]
    fn inactividad_crece_cuando_no_llega_señal() {
        let spec = SourceSpec {
            input: SourceInput::Server {
                port: 19351,
                path: "live/app".into(),
                has_audio: false,
            },
            width: 1280,
            height: 720,
            fps: 30.0,
        };
        open("idle", spec).unwrap();
        sleep(2.0);
        let s = status("idle").unwrap();
        close("idle").unwrap();
        assert!(!s.connected && s.idle_ms >= 1900, "{s:?}");
    }
}
