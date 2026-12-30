//! Cuadros del video para un export con dibujos, decodificados en orden por FFmpeg.
//!
//! Antes el webview movía su `<video>` a cada cuadro y esperaba a que el
//! navegador lo decodificara: con videos de cuadros clave espaciados (VP9 a
//! 50 cps, clave cada 1–5 s) cada salto decodificaba desde el último cuadro
//! clave, ~244 ms por cuadro, el 79 % del tiempo del export. Aquí FFmpeg lee el
//! tramo una sola vez y de corrido, y el webview pide cada cuadro por su tiempo.
//!
//! Protocolo (WebSocket en 127.0.0.1, como `frame_socket`): el primer mensaje es
//! el token; después, cada mensaje de texto es un segundo del archivo de video y
//! la respuesta es ese cuadro sin rotar, en RGBA (ancho × alto × 4) o en I420 (1,5 bytes
//! por píxel, 2,7 veces menos por el canal; la GPU lo pasa a color), o un texto
//! `error: ...`. Los tiempos deben avanzar de a un cuadro o repetirse (pausas);
//! un salto hacia atrás o de más de 3 s reinicia FFmpeg en ese punto.
use super::ffmpeg;
use futures_util::{SinkExt, StreamExt};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::mpsc::{sync_channel, Receiver};
use tokio::net::TcpListener;
use tokio::time::{timeout, Duration};
use tokio_tungstenite::{accept_async, tungstenite::Message};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameSourceRequest {
    pub video_path: String,
    /// Cuadros por segundo del export: FFmpeg entrega el video a ese ritmo.
    pub fps: f64,
    /// Tamaño de salida del export: si el video es más grande, FFmpeg lo entrega ya
    /// achicado (un 1080p exportado a 720p eran 8,3 MB por cuadro; así, 3,7 MB).
    #[serde(default)]
    pub max_width: Option<u32>,
    #[serde(default)]
    pub max_height: Option<u32>,
    /// `yuv420p` pide los cuadros en I420 BT.709 de rango limitado; si no, RGBA.
    #[serde(default)]
    pub format: String,
}

/// Tamaño de entrega: el del video, achicado (nunca agrandado) para caber en la
/// salida. Se compara lado largo con lado largo y corto con corto, porque los
/// cuadros llegan sin rotar y la salida está en la orientación que se ve.
fn delivery_size(width: u32, height: u32, max_width: Option<u32>, max_height: Option<u32>) -> (u32, u32) {
    let (Some(max_w), Some(max_h)) = (max_width, max_height) else {
        return (width, height);
    };
    if max_w == 0 || max_h == 0 {
        return (width, height);
    }
    let (long_in, short_in) = (width.max(height) as f64, width.min(height) as f64);
    let (long_out, short_out) = (max_w.max(max_h) as f64, max_w.min(max_h) as f64);
    let scale = (long_out / long_in).min(short_out / short_in);
    if scale >= 1.0 {
        return (width, height);
    }
    let even = |value: f64| (((value / 2.0).round() as u32) * 2).max(2);
    (even(width as f64 * scale), even(height as f64 * scale))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameSourceInfo {
    pub port: u16,
    pub token: String,
    pub width: u32,
    pub height: u32,
    /// Formato en que llegarán los cuadros (`rgba` o `yuv420p`).
    pub format: &'static str,
}

fn random_token() -> String {
    let mut bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Ancho y alto del archivo tal como está guardado (sin aplicar la rotación).
fn probe_size(video: &PathBuf) -> Result<(u32, u32), String> {
    let out = ffmpeg::command("ffprobe")
        .args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0"])
        .arg(video)
        .output()
        .map_err(|e| format!("no se pudo ejecutar ffprobe: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);
    let mut parts = text.trim().split(',').map(|p| p.trim().parse::<u32>());
    match (parts.next(), parts.next()) {
        (Some(Ok(w)), Some(Ok(h))) if w > 0 && h > 0 => Ok((w, h)),
        _ => Err(format!("ffprobe no dio el tamaño del video: {}", text.trim())),
    }
}

/// Cómo abrir el video para que el primer cuadro sea el que se ve en `seconds`: se entra un
/// poco antes y el filtro `fps` recorta. Con `-ss` justo en `seconds`, FFmpeg descarta el
/// cuadro que empezó antes (videos a menos cps que la salida, o tiempos redondeados a ms) y
/// todo quedaba un cuadro adelantado. `setpts` cuenta desde `seconds`: si no, en videos con
/// audio FFmpeg rellena esa entrada repitiendo el primer cuadro (medio segundo de atraso).
/// `round=up`: en cada instante se ve el último cuadro que ya empezó, como en el reproductor.
/// Con el redondeo normal salía el siguiente si faltaba menos de medio cuadro, y los dibujos,
/// que siguen el instante exacto, quedaban atrás.
fn exact_start(seconds: f64, fps: f64) -> (String, String) {
    let seconds = seconds.max(0.0);
    let entry = (seconds - 0.5).max(0.0);
    let start = seconds - entry + CLOCK_SLACK;
    (format!("{entry:.4}"), format!("setpts=PTS-{start:.4}/TB,fps={fps}:start_time=0:round=up"))
}

/// Algunos archivos guardan la hora de cada cuadro redondeada al milisegundo (s).
const CLOCK_SLACK: f64 = 0.0008;

/// Pasa `frames` cuadros del video, desde `seconds`, a `write` en I420 BT.709 del tamaño de
/// salida, sin que lleguen a la interfaz (tramos de un export sin dibujos). `progress` recibe
/// cuántos van. Si el video se acaba antes, se repite el último cuadro.
pub fn copy_frames(
    video: &Path,
    seconds: f64,
    frames: usize,
    fps: f64,
    (width, height): (u32, u32),
    mut write: impl FnMut(Vec<u8>) -> Result<(), String>,
    mut progress: impl FnMut(usize),
) -> Result<(), String> {
    if !video.is_file() {
        return Err(format!("no existe el video '{}'", video.display()));
    }
    let (entry, rate) = exact_start(seconds, fps);
    let child = ffmpeg::command("ffmpeg")
        .args(["-v", "error", "-nostdin", "-ss", &entry, "-i"])
        .arg(video)
        .args(["-an", "-sn", "-vf", &format!("{rate},scale={width}:{height}:flags=bilinear:out_color_matrix=bt709:out_range=tv,format=yuv420p")])
        .args(["-frames:v", &frames.to_string(), "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("no se pudo abrir FFmpeg: {e}"))?;
    // Si se cancela a mitad, FFmpeg se corta al salir de aquí.
    let mut child = KillOnDrop(child);
    let mut stdout = child.0.stdout.take().ok_or("FFmpeg sin salida")?;
    let frame_bytes = width as usize * height as usize * 3 / 2;
    let mut last: Option<Vec<u8>> = None;
    let mut ended = false;
    for done in 0..frames {
        if !ended {
            let mut frame = vec![0u8; frame_bytes];
            match stdout.read_exact(&mut frame) {
                Ok(()) => last = Some(frame),
                Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => ended = true,
                Err(e) => return Err(e.to_string()),
            }
        }
        write(last.clone().ok_or("el video no tiene cuadros en ese momento")?)?;
        progress(done + 1);
    }
    Ok(())
}

struct KillOnDrop(Child);

impl Drop for KillOnDrop {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// FFmpeg leyendo desde `start` a `fps`, cuadro a cuadro.
struct Decoder {
    child: Child,
    /// Los cuadros que un hilo va leyendo por delante, mientras la interfaz dibuja los anteriores.
    frames: Receiver<std::io::Result<Vec<u8>>>,
    start: f64,
    /// Índice del próximo cuadro que entregará FFmpeg.
    next: i64,
}

impl Drop for Decoder {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Cuadros listos por delante para exportación secuencial.
///
/// El lector de FFmpeg trabaja en un hilo separado; mantener una cola algo
/// mayor absorbe las pequeñas pausas del WebView y evita que cada petición
/// tenga que esperar al decodificador. La entrega sigue siendo acotada para
/// no convertir la precarga en un consumo descontrolado de memoria.
const FRAMES_AHEAD: usize = 6;

/// Estado de un pedido a otro: el decodificador en curso y el último cuadro.
pub struct Source {
    video: PathBuf,
    fps: f64,
    /// Tamaño al que FFmpeg achica cada cuadro (None = el del archivo).
    scaled: Option<(u32, u32)>,
    /// I420 BT.709 de rango limitado en vez de RGBA.
    yuv: bool,
    frame_bytes: usize,
    decoder: Option<Decoder>,
    last: Vec<u8>,
    /// Índice (desde el inicio del decodificador) del cuadro en `last`.
    last_index: i64,
    has_last: bool,
}

impl Source {
    pub fn new(video: PathBuf, fps: f64, width: u32, height: u32) -> Self {
        Self::with_size(video, fps, width, height, None)
    }

    /// Como `new`, pero con los cuadros achicados a `scaled` (ancho, alto).
    pub fn with_size(video: PathBuf, fps: f64, width: u32, height: u32, scaled: Option<(u32, u32)>) -> Self {
        let (w, h) = scaled.unwrap_or((width, height));
        let frame_bytes = w as usize * h as usize * 4;
        Self { video, fps, scaled, yuv: false, frame_bytes, decoder: None, last: Vec::new(), last_index: -1, has_last: false }
    }

    /// Entrega los cuadros en I420 (el ancho y el alto deben ser pares).
    pub fn in_yuv(mut self) -> Self {
        self.yuv = true;
        self.frame_bytes = self.frame_bytes * 3 / 8;
        self
    }

    fn spawn(&self, start: f64) -> Result<Decoder, String> {
        let (entry, rate) = exact_start(start, self.fps);
        let mut child = ffmpeg::command("ffmpeg")
            .args(["-v", "error", "-nostdin", "-noautorotate", "-ss", &entry, "-i"])
            .arg(&self.video)
            .args(["-an", "-sn", "-vf", &match (self.scaled, self.yuv) {
                (Some((w, h)), true) => format!("{rate},scale={w}:{h}:flags=bilinear:out_color_matrix=bt709:out_range=tv,format=yuv420p"),
                (None, true) => format!("{rate},scale=flags=bilinear:out_color_matrix=bt709:out_range=tv,format=yuv420p"),
                (Some((w, h)), false) => format!("{rate},scale={w}:{h}:flags=bilinear"),
                (None, false) => rate,
            }, "-f", "rawvideo", "-pix_fmt", if self.yuv { "yuv420p" } else { "rgba" }, "-"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("no se pudo abrir FFmpeg: {e}"))?;
        let mut stdout = child.stdout.take().ok_or("FFmpeg sin salida")?;
        let (sent, frames) = sync_channel(FRAMES_AHEAD);
        let frame_bytes = self.frame_bytes;
        // Termina solo: al acabarse el video, o al soltar el decodificador (nadie recibe).
        std::thread::spawn(move || loop {
            let mut frame = vec![0u8; frame_bytes];
            let read = match stdout.read_exact(&mut frame) {
                Ok(()) => Ok(frame),
                Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
                Err(e) => Err(e),
            };
            let failed = read.is_err();
            if sent.send(read).is_err() || failed {
                break;
            }
        });
        Ok(Decoder { child, frames, start: start.max(0.0), next: 0 })
    }

    /// Cuadro del video en ese segundo (lee hacia adelante; repite el último si no avanzó).
    pub fn frame_at(&mut self, seconds: f64) -> Result<&[u8], String> {
        let index_in = |d: &Decoder| ((seconds - d.start) * self.fps).round() as i64;
        let restart = match &self.decoder {
            None => true,
            Some(d) => {
                let k = index_in(d);
                k < self.last_index || k < 0 || k > d.next + (self.fps * 3.0) as i64
            }
        };
        if restart {
            self.decoder = Some(self.spawn(seconds)?);
            self.last_index = -1;
            self.has_last = false;
        }
        let decoder = self.decoder.as_mut().expect("decodificador abierto");
        let k = ((seconds - decoder.start) * self.fps).round().max(0.0) as i64;
        while decoder.next <= k {
            match decoder.frames.recv() {
                Ok(frame) => self.last = frame.map_err(|e| e.to_string())?,
                // Fin del archivo: se repite el último cuadro que hubo.
                Err(_) if self.has_last => return Ok(&self.last),
                Err(_) => return Err("el video no tiene cuadros en ese momento".into()),
            }
            self.last_index = decoder.next;
            self.has_last = true;
            decoder.next += 1;
        }
        Ok(&self.last)
    }
}

/// Abre la fuente de cuadros de un export (`renderTimelineFrames` la usa en vez de mover el `<video>`).
#[tauri::command]
pub async fn export_frames_open(request: FrameSourceRequest) -> Result<FrameSourceInfo, String> {
    let video = PathBuf::from(&request.video_path);
    if !video.is_file() {
        return Err(format!("no existe el video '{}'", request.video_path));
    }
    if !(request.fps > 0.0 && request.fps <= 240.0) {
        return Err(format!("cuadros por segundo no válidos: {}", request.fps));
    }
    let probe_video = video.clone();
    let (file_width, file_height) = tokio::task::spawn_blocking(move || probe_size(&probe_video)).await.map_err(|e| e.to_string())??;
    let (width, height) = delivery_size(file_width, file_height, request.max_width, request.max_height);
    let scaled = ((width, height) != (file_width, file_height)).then_some((width, height));
    // I420 guarda el color a media resolución: con un lado impar se queda en RGBA.
    let yuv = request.format == "yuv420p" && width % 2 == 0 && height % 2 == 0;
    let listener = TcpListener::bind("127.0.0.1:0").await.map_err(|e| format!("no se pudo abrir el canal de cuadros: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = random_token();
    let expected = token.clone();
    let fps = request.fps;
    tokio::spawn(async move {
        let Ok(Ok((stream, _))) = timeout(Duration::from_secs(30), listener.accept()).await else {
            return;
        };
        drop(listener);
        let Ok(Ok(socket)) = timeout(Duration::from_secs(5), accept_async(stream)).await else {
            return;
        };
        let (mut writer, mut reader) = socket.split();
        let authorized = matches!(timeout(Duration::from_secs(5), reader.next()).await, Ok(Some(Ok(Message::Text(ref text)))) if *text == expected);
        if !authorized {
            let _ = writer.send(Message::Close(None)).await;
            return;
        }
        let source = Source::with_size(video, fps, file_width, file_height, scaled);
        let mut source = Some(if yuv { source.in_yuv() } else { source });
        while let Some(Ok(message)) = reader.next().await {
            let seconds = match message {
                Message::Text(text) => text.trim().parse::<f64>().ok(),
                Message::Close(_) => break,
                _ => continue,
            };
            let Some(seconds) = seconds.filter(|s| s.is_finite()) else {
                let _ = writer.send(Message::Text("error: tiempo no válido".into())).await;
                break;
            };
            // La lectura de FFmpeg bloquea: fuera del hilo de tokio, devolviendo el estado.
            let mut state = source.take().expect("fuente disponible");
            let (state, reply) = match tokio::task::spawn_blocking(move || {
                let reply = state.frame_at(seconds).map(|f| f.to_vec());
                (state, reply)
            })
            .await
            {
                Ok(result) => result,
                Err(e) => {
                    let _ = writer.send(Message::Text(format!("error: {e}"))).await;
                    break;
                }
            };
            source = Some(state);
            let message = match reply {
                Ok(frame) => Message::Binary(frame),
                Err(error) => Message::Text(format!("error: {error}")),
            };
            let failed = matches!(message, Message::Text(_));
            if writer.send(message).await.is_err() || failed {
                break;
            }
        }
        let _ = writer.close().await;
    });
    Ok(FrameSourceInfo { port, token, width, height, format: if yuv { "yuv420p" } else { "rgba" } })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn entrega_achicado_al_tamano_de_salida_sin_agrandar() {
        // 1080p exportado a 720p.
        assert_eq!(delivery_size(1920, 1080, Some(1280), Some(720)), (1280, 720));
        // Video vertical guardado sin rotar (1080x1920) y salida que se ve vertical (720x1280).
        assert_eq!(delivery_size(1080, 1920, Some(720), Some(1280)), (720, 1280));
        // Más chico que la salida, o sin tamaño pedido: tal cual.
        assert_eq!(delivery_size(1280, 720, Some(1920), Some(1080)), (1280, 720));
        assert_eq!(delivery_size(1920, 1080, None, None), (1920, 1080));
        // Siempre lados pares.
        let (w, h) = delivery_size(1920, 1080, Some(853), Some(480));
        assert!(w % 2 == 0 && h % 2 == 0 && w <= 854 && h <= 480, "{w}x{h}");
    }

    /// Video de prueba con FFmpeg: 2 s a 10 cps, cada cuadro de un gris distinto. Con audio,
    /// como un partido: sin él, FFmpeg no repite cuadros aunque el filtro deje mal los tiempos.
    fn sample_video(dir: &std::path::Path) -> Option<PathBuf> {
        let path = dir.join("muestra.mp4");
        let ok = ffmpeg::command("ffmpeg")
            .args(["-v", "error", "-y", "-f", "lavfi", "-i", "nullsrc=s=16x8:r=10:d=2,geq=lum='N*10':cb=128:cr=128", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", "2", "-pix_fmt", "yuv420p", "-g", "10"])
            .arg(&path)
            .status()
            .ok()?
            .success();
        ok.then_some(path)
    }

    #[test]
    fn entrega_los_cuadros_en_orden_y_repite_en_pausas() {
        let dir = std::env::temp_dir().join(format!("tobby-fuente-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let Some(video) = sample_video(&dir) else {
            eprintln!("sin FFmpeg: prueba omitida");
            return;
        };
        let (w, h) = probe_size(&video).unwrap();
        assert_eq!((w, h), (16, 8));
        let mut source = Source::new(video, 10.0, w, h);
        let gray = |s: &mut Source, t: f64| s.frame_at(t).unwrap()[0];
        let a = gray(&mut source, 0.5);
        let b = gray(&mut source, 0.6);
        assert!(b > a, "avanza: {a} -> {b}");
        assert_eq!(gray(&mut source, 0.6), b, "una pausa repite el cuadro");
        // Saltar atrás reinicia y da el mismo cuadro que antes.
        assert_eq!(gray(&mut source, 0.5), a);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn el_tramo_directo_trae_los_mismos_cuadros_que_la_fuente() {
        let dir = std::env::temp_dir().join(format!("tobby-directo-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let Some(video) = sample_video(&dir) else {
            eprintln!("sin FFmpeg: prueba omitida");
            return;
        };
        let copied = |seconds: f64, frames: usize, fps: f64| {
            let (mut lumas, mut steps) = (Vec::new(), Vec::new());
            copy_frames(&video, seconds, frames, fps, (16, 8), |f| {
                assert_eq!(f.len(), 16 * 8 * 3 / 2);
                lumas.push(f[0] as i32);
                Ok(())
            }, |n| steps.push(n)).unwrap();
            assert_eq!(steps, (1..=frames).collect::<Vec<_>>());
            lumas
        };
        let near = |got: &[i32], want: &[i32]| assert!(got.len() == want.len() && got.iter().zip(want).all(|(a, b)| (a - b).abs() <= 2), "{got:?} != {want:?}");
        // El cuadro N vale N*10: 0,7 s a 10 cps es el 7.
        near(&copied(0.7, 3, 10.0), &[70, 80, 90]);
        near(&copied(0.2, 2, 10.0), &[20, 30]);
        // A 25 ms del siguiente todavía se ve el 6, también en los dos cuadros que vienen.
        near(&copied(0.675, 3, 10.0), &[60, 70, 80]);
        // A la mitad de cps: 0,65 s, 0,85 s y 1,05 s.
        near(&copied(0.65, 3, 5.0), &[60, 80, 100]);
        let mut late = Source::new(video.clone(), 10.0, 16, 8);
        let first = late.frame_at(0.675).unwrap()[0];
        assert_eq!(first, Source::new(video.clone(), 10.0, 16, 8).frame_at(0.6).unwrap()[0]);
        // Salida al doble de cps, entrando a mitad de un cuadro: primero el que ya se veía.
        let mut source = Source::new(video.clone(), 20.0, 16, 8);
        let whole = copied(0.0, 20, 20.0);
        near(&copied(0.65, 4, 20.0), &whole[13..17]);
        let shown: Vec<i32> = (0..4).map(|i| source.frame_at(0.65 + i as f64 / 20.0).unwrap()[0] as i32).collect();
        assert!(shown.windows(2).filter(|w| w[0] == w[1]).count() == whole[13..17].windows(2).filter(|w| w[0] == w[1]).count(), "{shown:?} / {whole:?}");
        // En I420 la fuente da lo mismo que el tramo directo.
        let mut planar = Source::new(video.clone(), 10.0, 16, 8).in_yuv();
        let planar: Vec<i32> = (0..3).map(|i| { let f = planar.frame_at(0.7 + i as f64 / 10.0).unwrap(); assert_eq!(f.len(), 16 * 8 * 3 / 2); f[0] as i32 }).collect();
        assert_eq!(planar, copied(0.7, 3, 10.0));
        // Pasado el final se repite el último cuadro.
        near(&copied(1.8, 4, 10.0), &[180, 190, 190, 190]);
        // Un error al escribir (exportación cancelada) corta la copia.
        assert!(copy_frames(&video, 0.0, 5, 10.0, (16, 8), |_| Err("cancelado".into()), |_| ()).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
