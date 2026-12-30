//! Canal local para los cuadros de un export con dibujos.
//!
//! Por el IPC de Tauri un cuadro RGBA de 1920×1080 (8,3 MB) tardaba ~200 ms y
//! WebView2 retenía cada cuerpo enviado hasta la recolección de basura: el
//! renderer llegaba a varios GB durante un export. Un WebSocket en 127.0.0.1
//! mueve el mismo cuadro en ~25 ms y no retiene memoria.
//!
//! Seguridad: escucha solo en la interfaz local, acepta una única conexión,
//! exige un token aleatorio como primer mensaje y valida el tamaño exacto de
//! cada cuadro. Cada cuadro escrito en FFmpeg se confirma con `ok`, así el
//! frontend nunca acumula más de unos pocos cuadros en memoria.
//!
//! En los tramos sin dibujos el frontend manda, en vez de cuadros, un texto JSON
//! (`CopyRequest`): Rust pasa esos cuadros del video directo a FFmpeg, avisa el avance con
//! `copied:N` y confirma con `ok` al terminar.
//!
//! Con `{"layers": …}` (`LayersRequest`) los mensajes binarios que siguen dejan de ser cuadros
//! enteros: traen solo la capa transparente de los dibujos (`frame_compose::parse`) y Rust la
//! pone sobre el video que él mismo decodifica. `{"layers": null}` vuelve a los cuadros enteros.
//!
//! `{"link": …}` (`LinkRequest`) y después un mensaje binario con `frames` × `link::POSE` valores
//! (f32) dibujan un tramo entero con un enlace de jugadores sin que el navegador pinte nada.
use super::frame_source::{Source, copy_frames};
use super::media_process::MediaProcesses;
use futures_util::{SinkExt, StreamExt};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::time::{timeout, Duration};
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::{accept_async_with_config, tungstenite::Message};

#[cfg(windows)]
mod shared;

/// Lo que necesita el frontend para conectarse.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameSocket {
    pub port: u16,
    pub token: String,
    pub shared_slots: usize,
}

/// Tramo del video que va directo a FFmpeg.
#[derive(Debug, Deserialize)]
struct CopyRequest {
    path: String,
    /// Segundo del archivo del primer cuadro.
    seconds: f64,
    frames: usize,
}

/// Empieza (o, sin `layers`, termina) un tramo en que solo llega la capa de los dibujos.
#[derive(Debug, Deserialize)]
struct LayersMessage {
    layers: Option<LayersRequest>,
}

#[derive(Debug, Deserialize)]
struct LayersRequest {
    path: String,
    /// Recorte del césped: `[r, g, b, umbral, suavizado]` por color.
    #[serde(default)]
    grass: Vec<[f32; 5]>,
    #[serde(default)]
    blur: f32,
    #[serde(default)]
    resolution: f32,
}

/// Capas recibidas que esperan a ponerse sobre el video, mientras llegan las siguientes.
const LAYERS_AHEAD: usize = 3;

enum Step {
    Layers(Vec<u8>),
    /// Avisa cuando todo lo anterior está escrito.
    Settled(tokio::sync::oneshot::Sender<()>),
}

/// Hilo que pone las capas sobre el video y escribe los cuadros en FFmpeg, en orden. `ok`
/// confirma que la capa entró en la cola: si algo falla después, el error sale con la siguiente
/// capa o al esperar (`settle`), que es obligatorio antes de escribir de otra forma o terminar.
struct Composing {
    steps: tokio::sync::mpsc::Sender<Step>,
    done: tokio::task::JoinHandle<Result<(), String>>,
}

impl Composing {
    fn start(mut composer: Composer, processes: Arc<MediaProcesses>, id: String) -> Self {
        let (steps, mut received) = tokio::sync::mpsc::channel::<Step>(LAYERS_AHEAD);
        let done = tokio::task::spawn_blocking(move || {
            while let Some(step) = received.blocking_recv() {
                match step {
                    Step::Layers(message) => processes.write_frame(&id, composer.compose(&message)?)?,
                    Step::Settled(reply) => drop(reply.send(())),
                }
            }
            Ok(())
        });
        Self { steps, done }
    }

    async fn failure(&mut self) -> String {
        match (&mut self.done).await {
            Ok(Err(error)) => error,
            Ok(Ok(())) => "se cortó la composición de los dibujos".into(),
            Err(error) => error.to_string(),
        }
    }

    async fn push(&mut self, message: Vec<u8>) -> Result<(), String> {
        match self.steps.send(Step::Layers(message)).await {
            Ok(()) => Ok(()),
            Err(_) => Err(self.failure().await),
        }
    }

    async fn settle(&mut self) -> Result<(), String> {
        let (reply, settled) = tokio::sync::oneshot::channel();
        if self.steps.send(Step::Settled(reply)).await.is_ok() && settled.await.is_ok() {
            return Ok(());
        }
        Err(self.failure().await)
    }
}

#[derive(Debug, Deserialize)]
struct LinkMessage {
    link: LinkRequest,
}

/// Tramo del video con un enlace de jugadores.
#[derive(Debug, Deserialize)]
struct LinkRequest {
    #[serde(flatten)]
    video: LayersRequest,
    seconds: f64,
    frames: usize,
}

/// Dibuja el tramo de `request` con sus `poses` y lo escribe en FFmpeg.
fn draw_link(request: LinkRequest, poses: &[u8], shape: OutputShape, frame_bytes: usize, mut write: impl FnMut(Vec<u8>) -> Result<(), String>, mut progress: impl FnMut(usize)) -> Result<(), String> {
    use frame_compose::link;
    let (seconds, frames) = (request.seconds, request.frames);
    if !seconds.is_finite() || frames.checked_mul(link::POSE * 4) != Some(poses.len()) {
        return Err("los datos del enlace no cuadran con el tramo".into());
    }
    let Composer { mut source, grass, size: (width, height) } = Composer::open(request.video, shape, frame_bytes)?;
    // La mitad de los hilos: FFmpeg lee y codifica al mismo tiempo.
    let workers = std::thread::available_parallelism().map_or(1, |n| n.get() / 2).clamp(1, 4);
    frame_compose::paint_in_order(
        frames,
        workers,
        |i| Ok(source.frame_at(seconds + i as f64 / shape.fps)?.to_vec()),
        |i, frame| {
            let pose: Vec<f32> = poses[i * link::POSE * 4..][..link::POSE * 4]
                .chunks_exact(4)
                .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
                .collect();
            link::draw(frame, width, height, &pose, &grass)
        },
        |i, frame| {
            write(frame)?;
            progress(i + 1);
            Ok(())
        },
    )
}

/// El video sobre el que se ponen las capas.
struct Composer {
    source: Source,
    grass: frame_compose::Grass,
    size: (usize, usize),
}

impl Composer {
    fn open(request: LayersRequest, shape: OutputShape, frame_bytes: usize) -> Result<Self, String> {
        let video = PathBuf::from(&request.path);
        if !video.is_file() {
            return Err(format!("no existe el video '{}'", request.path));
        }
        let (width, height) = (shape.width as usize, shape.height as usize);
        if frame_bytes != width * height * 3 / 2 || width % 2 != 0 || height % 2 != 0 {
            return Err("el export no recibe cuadros yuv420p".into());
        }
        let colors = request.grass.iter().map(|c| frame_compose::GrassColor {
            rgb: [c[0], c[1], c[2]],
            threshold: c[3],
            smoothing: c[4],
        });
        Ok(Self {
            source: Source::with_size(video, shape.fps, shape.width, shape.height, Some((shape.width, shape.height))).in_yuv(),
            grass: frame_compose::Grass { colors: colors.collect(), blur: request.blur, resolution: request.resolution },
            size: (width, height),
        })
    }

    /// El cuadro del video con sus dibujos.
    fn compose(&mut self, message: &[u8]) -> Result<Vec<u8>, String> {
        let (seconds, layers) = frame_compose::parse(message)?;
        let mut frame = self.source.frame_at(seconds)?.to_vec();
        frame_compose::compose(&mut frame, self.size.0, self.size.1, &layers, &self.grass)?;
        Ok(frame)
    }
}

/// Tamaño y ritmo de la salida, para los tramos que se pasan directo.
#[derive(Debug, Clone, Copy)]
pub struct OutputShape {
    pub width: u32,
    pub height: u32,
    pub fps: f64,
}

/// Cada cuántos cuadros se avisa el avance de un tramo directo.
const COPY_PROGRESS_FRAMES: usize = 10;

fn random_token() -> String {
    let mut bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Abre el canal del export `id`; cada mensaje binario debe medir `frame_bytes`.
pub async fn open(
    processes: Arc<MediaProcesses>,
    id: String,
    frame_bytes: usize,
    shape: OutputShape,
    webview: Option<tauri::Webview>,
) -> Result<FrameSocket, String> {
    let shared_slots = if cfg!(windows) && webview.is_some() && (1..=4_194_304).contains(&frame_bytes) { 3 } else { 0 };
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("no se pudo abrir el canal de cuadros: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = random_token();
    let expected = token.clone();
    tokio::spawn(async move {
        // Si nadie se conecta pronto, el canal se cierra solo.
        let Ok(Ok((stream, _))) = timeout(Duration::from_secs(30), listener.accept()).await else {
            return;
        };
        drop(listener);
        let mut config = WebSocketConfig::default();
        // Lo más grande: dos capas RGBA de toda la imagen.
        // (o los datos de un enlace de media hora a 60 cuadros por segundo).
        let largest = (shape.width as usize * shape.height as usize * 8).max(frame_bytes).max(64 * 1024 * 1024) + 1024;
        config.max_frame_size = Some(largest);
        config.max_message_size = Some(largest);
        let Ok(Ok(socket)) = timeout(
            Duration::from_secs(5),
            accept_async_with_config(stream, Some(config)),
        )
        .await
        else {
            return;
        };
        let (mut writer, mut reader) = socket.split();
        let authorized = matches!(timeout(Duration::from_secs(5), reader.next()).await, Ok(Some(Ok(Message::Text(ref text)))) if *text == expected);
        if !authorized {
            let _ = writer.send(Message::Close(None)).await;
            return;
        }
        #[cfg(windows)]
        let mut window = webview.filter(|_| shared_slots > 0);
        #[cfg(windows)]
        let mut ring = None;
        let mut composing: Option<Composing> = None;
        while let Some(Ok(message)) = reader.next().await {
            let frame = match message {
                Message::Binary(bytes) if composing.is_some() => {
                    let pushed = composing.as_mut().expect("con capas").push(bytes).await;
                    let failed = pushed.is_err();
                    let reply = pushed.map_or_else(|e| format!("error: {e}"), |()| "ok".into());
                    if writer.send(Message::Text(reply)).await.is_err() || failed {
                        break;
                    }
                    continue;
                }
                Message::Binary(bytes) => bytes,
                Message::Text(text) if text.starts_with("{\"layers\"") => {
                    let settled = match composing.as_mut() {
                        Some(current) => current.settle().await,
                        None => Ok(()),
                    };
                    let opened = settled.and_then(|()| {
                        let message: LayersMessage = serde_json::from_str(&text).map_err(|e| format!("capas no válidas: {e}"))?;
                        message.layers.map(|request| Composer::open(request, shape, frame_bytes)).transpose()
                    });
                    let reply = match opened {
                        Ok(next) => {
                            composing = next.map(|composer| Composing::start(composer, processes.clone(), id.clone()));
                            "ok".to_string()
                        }
                        Err(error) => format!("error: {error}"),
                    };
                    let failed = reply != "ok";
                    if writer.send(Message::Text(reply)).await.is_err() || failed {
                        break;
                    }
                    continue;
                }
                #[cfg(windows)]
                Message::Text(text) if text == "shared" && window.is_some() => {
                    ring = shared::open(window.take().unwrap(), port, frame_bytes, shared_slots).await;
                    if ring.is_none() && writer.send(Message::Text("fallback".into())).await.is_err() {
                        break;
                    }
                    continue;
                }
                #[cfg(windows)]
                Message::Text(text) if text.starts_with("slot:") => {
                    let slot = text[5..].parse::<usize>().ok();
                    let Some(bytes) = ring.as_mut().and_then(|r| r.take(slot?)) else {
                        let _ = writer.send(Message::Text("error: cuadro compartido inválido".into())).await;
                        break;
                    };
                    bytes
                }
                Message::Text(text) => {
                    // Las capas anteriores van antes que este tramo.
                    if let Some(Err(error)) = match composing.as_mut() {
                        Some(current) => Some(current.settle().await),
                        None => None,
                    } {
                        let _ = writer.send(Message::Text(format!("error: {error}"))).await;
                        break;
                    }
                    let link = if text.starts_with("{\"link\"") {
                        match reader.next().await {
                            Some(Ok(Message::Binary(poses))) => Some(poses),
                            _ => break,
                        }
                    } else {
                        None
                    };
                    let (sent, mut copied) = tokio::sync::mpsc::unbounded_channel::<usize>();
                    let (processes, job) = (processes.clone(), id.clone());
                    let copy = tokio::task::spawn_blocking(move || {
                        let write = |frame| processes.write_frame(&job, frame);
                        let progress = |done| {
                            if done % COPY_PROGRESS_FRAMES == 0 {
                                let _ = sent.send(done);
                            }
                        };
                        if let Some(poses) = link {
                            let message: LinkMessage = serde_json::from_str(&text).map_err(|e| format!("enlace no válido: {e}"))?;
                            return draw_link(message.link, &poses, shape, frame_bytes, write, progress);
                        }
                        let request: CopyRequest = serde_json::from_str(&text)
                            .map_err(|e| format!("tramo no válido: {e}"))?;
                        // Los cuadros directos solo existen en I420.
                        if frame_bytes != shape.width as usize * shape.height as usize * 3 / 2 {
                            return Err("el export no recibe cuadros yuv420p".to_string());
                        }
                        copy_frames(
                            &PathBuf::from(&request.path),
                            request.seconds,
                            request.frames,
                            shape.fps,
                            (shape.width, shape.height),
                            write,
                            progress,
                        )
                    });
                    // El canal se cierra cuando termina la copia.
                    while let Some(done) = copied.recv().await {
                        if writer.send(Message::Text(format!("copied:{done}"))).await.is_err() {
                            break;
                        }
                    }
                    let result = copy.await.map_err(|e| e.to_string()).and_then(|r| r);
                    let failed = result.is_err();
                    let reply = result.map_or_else(|e| format!("error: {e}"), |()| "ok".into());
                    if writer.send(Message::Text(reply)).await.is_err() || failed {
                        break;
                    }
                    continue;
                }
                Message::Close(_) => break,
                _ => continue,
            };
            if frame.len() != frame_bytes {
                let _ = writer
                    .send(Message::Text(format!(
                        "error: el cuadro mide {} bytes y se esperaban {frame_bytes}",
                        frame.len()
                    )))
                    .await;
                break;
            }
            let processes = processes.clone();
            let job = id.clone();
            let written = tokio::task::spawn_blocking(move || processes.write_frame(&job, frame))
                .await
                .map_err(|e| e.to_string())
                .and_then(|r| r);
            let reply = match written {
                Ok(()) => "ok".to_string(),
                Err(error) => format!("error: {error}"),
            };
            let failed = reply != "ok";
            if writer.send(Message::Text(reply)).await.is_err() || failed {
                break;
            }
        }
        let _ = writer.close().await;
    });
    Ok(FrameSocket { port, token, shared_slots })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio_tungstenite::connect_async;

    const SHAPE: OutputShape = OutputShape { width: 2, height: 2, fps: 25.0 };

    #[tokio::test]
    async fn exige_token_y_rechaza_cuadros_de_otro_tamano() {
        let processes = Arc::new(MediaProcesses::default());
        // Token incorrecto: el servidor cierra sin aceptar cuadros.
        let socket = open(processes.clone(), "x".into(), 16, SHAPE, None).await.unwrap();
        let (mut ws, _) = connect_async(format!("ws://127.0.0.1:{}", socket.port))
            .await
            .unwrap();
        ws.send(Message::Text("incorrecto".into())).await.unwrap();
        let reply = timeout(Duration::from_secs(2), ws.next()).await.unwrap();
        assert!(matches!(
            reply,
            Some(Ok(Message::Close(_))) | None | Some(Err(_))
        ));
        // Token correcto pero cuadro de otro tamaño: avisa el error.
        let socket = open(processes.clone(), "x".into(), 16, SHAPE, None).await.unwrap();
        let (mut ws, _) = connect_async(format!("ws://127.0.0.1:{}", socket.port))
            .await
            .unwrap();
        ws.send(Message::Text(socket.token.clone())).await.unwrap();
        ws.send(Message::Binary(vec![0u8; 8])).await.unwrap();
        let Some(Ok(Message::Text(text))) =
            timeout(Duration::from_secs(2), ws.next()).await.unwrap()
        else {
            panic!("sin respuesta")
        };
        assert!(text.starts_with("error: el cuadro mide 8"), "{text}");
        // Tamaño correcto sin export en curso: error del proceso, no se cuelga.
        let socket = open(processes, "x".into(), 16, SHAPE, None).await.unwrap();
        let (mut ws, _) = connect_async(format!("ws://127.0.0.1:{}", socket.port))
            .await
            .unwrap();
        ws.send(Message::Text(socket.token.clone())).await.unwrap();
        ws.send(Message::Binary(vec![0u8; 16])).await.unwrap();
        let Some(Ok(Message::Text(text))) =
            timeout(Duration::from_secs(2), ws.next()).await.unwrap()
        else {
            panic!("sin respuesta")
        };
        assert!(text.contains("no esta en curso"), "{text}");
    }

    #[tokio::test]
    async fn un_tramo_directo_invalido_avisa_y_cierra() {
        // 2×2 en I420 son 6 bytes; con otro tamaño de cuadro el export no es yuv420p.
        for (bytes, request, expected) in [
            (6, "no es json", "tramo no válido"),
            (16, r#"{"path":"x.mp4","seconds":0,"frames":1}"#, "yuv420p"),
            (6, r#"{"path":"no-existe.mp4","seconds":0,"frames":1}"#, "no existe el video"),
            (6, r#"{"layers":{"path":"no-existe.mp4"}}"#, "no existe el video"),
            (6, r#"{"layers":5}"#, "capas no válidas"),
        ] {
            let socket = open(Arc::new(MediaProcesses::default()), "x".into(), bytes, SHAPE, None).await.unwrap();
            let (mut ws, _) = connect_async(format!("ws://127.0.0.1:{}", socket.port)).await.unwrap();
            ws.send(Message::Text(socket.token.clone())).await.unwrap();
            ws.send(Message::Text(request.into())).await.unwrap();
            let Some(Ok(Message::Text(text))) = timeout(Duration::from_secs(5), ws.next()).await.unwrap() else {
                panic!("sin respuesta")
            };
            assert!(text.starts_with("error:") && text.contains(expected), "{text}");
        }
    }
}
