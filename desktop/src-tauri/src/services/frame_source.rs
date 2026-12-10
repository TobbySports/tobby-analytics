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
//! la respuesta es ese cuadro en RGBA (ancho × alto × 4, sin rotar), o un texto
//! `error: ...`. Los tiempos deben avanzar de a un cuadro o repetirse (pausas);
//! un salto hacia atrás o de más de 3 s reinicia FFmpeg en ese punto.
use super::ffmpeg;
use futures_util::{SinkExt, StreamExt};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::PathBuf;
use std::process::{Child, ChildStdout, Stdio};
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

/// FFmpeg leyendo desde `start` a `fps`, cuadro a cuadro.
struct Decoder {
    child: Child,
    stdout: ChildStdout,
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

/// Estado de un pedido a otro: el decodificador en curso y el último cuadro.
pub struct Source {
    video: PathBuf,
    fps: f64,
    /// Tamaño al que FFmpeg achica cada cuadro (None = el del archivo).
    scaled: Option<(u32, u32)>,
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
        Self { video, fps, scaled, frame_bytes, decoder: None, last: vec![0; frame_bytes], last_index: -1, has_last: false }
    }

    fn spawn(&self, start: f64) -> Result<Decoder, String> {
        let mut child = ffmpeg::command("ffmpeg")
            .args(["-v", "error", "-nostdin", "-noautorotate", "-ss", &format!("{:.4}", start.max(0.0)), "-i"])
            .arg(&self.video)
            .args(["-an", "-sn", "-vf", &match self.scaled {
                Some((w, h)) => format!("fps={},scale={w}:{h}:flags=bilinear", self.fps),
                None => format!("fps={}", self.fps),
            }, "-f", "rawvideo", "-pix_fmt", "rgba", "-"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("no se pudo abrir FFmpeg: {e}"))?;
        let stdout = child.stdout.take().ok_or("FFmpeg sin salida")?;
        Ok(Decoder { child, stdout, start: start.max(0.0), next: 0 })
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
            let mut filled = 0;
            while filled < self.frame_bytes {
                let n = decoder.stdout.read(&mut self.last[filled..]).map_err(|e| e.to_string())?;
                if n == 0 {
                    break;
                }
                filled += n;
            }
            if filled < self.frame_bytes {
                // Fin del archivo: se repite el último cuadro que hubo.
                if self.has_last {
                    return Ok(&self.last);
                }
                return Err("el video no tiene cuadros en ese momento".into());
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
        let mut source = Some(Source::with_size(video, fps, file_width, file_height, scaled));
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
    Ok(FrameSourceInfo { port, token, width, height })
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

    /// Video de prueba con FFmpeg: 2 s a 10 cps, cada cuadro de un gris distinto.
    fn sample_video(dir: &std::path::Path) -> Option<PathBuf> {
        let path = dir.join("muestra.mp4");
        let ok = ffmpeg::command("ffmpeg")
            .args(["-v", "error", "-y", "-f", "lavfi", "-i", "nullsrc=s=16x8:r=10:d=2,geq=lum='N*10':cb=128:cr=128", "-pix_fmt", "yuv420p", "-g", "10"])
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
}
