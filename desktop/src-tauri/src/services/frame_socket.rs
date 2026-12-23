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
use super::frame_source::copy_frames;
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

/// Lo que necesita el frontend para conectarse.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameSocket {
    pub port: u16,
    pub token: String,
}

/// Tramo del video que va directo a FFmpeg.
#[derive(Debug, Deserialize)]
struct CopyRequest {
    path: String,
    /// Segundo del archivo del primer cuadro.
    seconds: f64,
    frames: usize,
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
) -> Result<FrameSocket, String> {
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
        config.max_frame_size = Some(frame_bytes.max(1024) + 1024);
        config.max_message_size = Some(frame_bytes.max(1024) + 1024);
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
        while let Some(Ok(message)) = reader.next().await {
            let frame = match message {
                Message::Binary(bytes) => bytes,
                Message::Text(text) => {
                    let (sent, mut copied) = tokio::sync::mpsc::unbounded_channel::<usize>();
                    let (processes, job) = (processes.clone(), id.clone());
                    let copy = tokio::task::spawn_blocking(move || {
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
                            |frame| processes.write_frame(&job, frame),
                            |done| {
                                if done % COPY_PROGRESS_FRAMES == 0 || done == request.frames {
                                    let _ = sent.send(done);
                                }
                            },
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
    Ok(FrameSocket { port, token })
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
        let socket = open(processes.clone(), "x".into(), 16, SHAPE).await.unwrap();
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
        let socket = open(processes.clone(), "x".into(), 16, SHAPE).await.unwrap();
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
        let socket = open(processes, "x".into(), 16, SHAPE).await.unwrap();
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
        ] {
            let socket = open(Arc::new(MediaProcesses::default()), "x".into(), bytes, SHAPE).await.unwrap();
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
