//! Sala local de solo lectura para eventos de codificación de Tobby.
use futures_util::{SinkExt, StreamExt};
use rand::RngCore;
use serde::Serialize;
use serde_json::Value;
use std::sync::{Arc, Mutex};
use std::net::UdpSocket;
use tauri::State;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{broadcast, oneshot};
use tokio::time::{timeout, Duration};
use tokio_tungstenite::{accept_async, tungstenite::Message};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomInfo {
    pub port: u16,
    pub code: String,
    pub address: String,
}

struct Room {
    info: RoomInfo,
    messages: broadcast::Sender<String>,
    shutdown: oneshot::Sender<()>,
}

#[derive(Default)]
pub struct LocalRoom(Mutex<Option<Room>>);

impl LocalRoom {
    pub async fn start(&self) -> Result<RoomInfo, String> {
        if self.0.lock().map_err(|e| e.to_string())?.is_some() {
            return Err("ya hay una sala local abierta".into());
        }
        let listener = TcpListener::bind("0.0.0.0:0").await.map_err(|e| format!("no se pudo abrir la sala local: {e}"))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let mut secret = [0_u8; 6];
        rand::rngs::OsRng.fill_bytes(&mut secret);
        let code = secret.iter().map(|byte| format!("{byte:02X}")).collect::<String>();
        // UDP connect solo consulta la ruta local; no envía paquetes.
        let address = UdpSocket::bind("0.0.0.0:0")
            .and_then(|socket| { socket.connect("192.0.2.1:80")?; socket.local_addr() })
            .map(|addr| addr.ip().to_string())
            .unwrap_or_else(|_| "127.0.0.1".into());
        let info = RoomInfo { port, code: code.clone(), address };
        let (messages, _) = broadcast::channel::<String>(64);
        let (shutdown, mut stopped) = oneshot::channel();
        {
            let mut active = self.0.lock().map_err(|e| e.to_string())?;
            if active.is_some() { return Err("ya hay una sala local abierta".into()); }
            *active = Some(Room { info: info.clone(), messages: messages.clone(), shutdown });
        }
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut stopped => break,
                    incoming = listener.accept() => match incoming {
                        Ok((stream, _)) => {
                            let code = code.clone();
                            let messages = messages.clone();
                            tokio::spawn(async move { serve_client(stream, &code, messages).await; });
                        }
                        Err(_) => break,
                    }
                }
            }
        });
        Ok(info)
    }

    pub fn stop(&self) -> Result<(), String> {
        if let Some(room) = self.0.lock().map_err(|e| e.to_string())?.take() {
            let _ = room.messages.send(r#"{"type":"closed"}"#.into());
            let _ = room.shutdown.send(());
        }
        Ok(())
    }

    pub fn info(&self) -> Result<Option<RoomInfo>, String> {
        Ok(self.0.lock().map_err(|e| e.to_string())?.as_ref().map(|room| room.info.clone()))
    }

    pub fn publish(&self, event: Value) -> Result<(), String> {
        if event.get("type").and_then(Value::as_str) != Some("coding-event") {
            return Err("solo se pueden compartir eventos de codificación".into());
        }
        let message = event.to_string();
        if message.len() > 64 * 1024 { return Err("el evento supera 64 kB".into()); }
        let active = self.0.lock().map_err(|e| e.to_string())?;
        let room = active.as_ref().ok_or("no hay una sala local abierta")?;
        let _ = room.messages.send(message);
        Ok(())
    }
}

async fn serve_client(stream: TcpStream, code: &str, messages: broadcast::Sender<String>) {
    let Ok(Ok(socket)) = timeout(Duration::from_secs(5), accept_async(stream)).await else { return; };
    let (mut writer, mut reader) = socket.split();
    let Ok(Some(Ok(Message::Text(first)))) = timeout(Duration::from_secs(10), reader.next()).await else { return; };
    let paired = serde_json::from_str::<Value>(&first).ok().is_some_and(|value| {
        value.get("type").and_then(Value::as_str) == Some("pair") && value.get("code").and_then(Value::as_str) == Some(code)
    });
    if !paired {
        let _ = writer.send(Message::Text(r#"{"type":"denied"}"#.into())).await;
        return;
    }
    let mut receiver = messages.subscribe();
    if writer.send(Message::Text(r#"{"type":"ready"}"#.into())).await.is_err() { return; }
    loop {
        tokio::select! {
            incoming = reader.next() => match incoming {
                Some(Ok(Message::Ping(data))) => { if writer.send(Message::Pong(data)).await.is_err() { break; } },
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                _ => {},
            },
            outgoing = receiver.recv() => match outgoing {
                Ok(text) => {
                    let closing = text == r#"{"type":"closed"}"#;
                    if writer.send(Message::Text(text.into())).await.is_err() || closing { break; }
                },
                Err(broadcast::error::RecvError::Lagged(_)) => {},
                Err(_) => break,
            }
        }
    }
}

#[tauri::command]
pub async fn local_room_start(room: State<'_, Arc<LocalRoom>>) -> Result<RoomInfo, String> { room.start().await }

#[tauri::command]
pub fn local_room_stop(room: State<'_, Arc<LocalRoom>>) -> Result<(), String> { room.stop() }

#[tauri::command]
pub fn local_room_info(room: State<'_, Arc<LocalRoom>>) -> Result<Option<RoomInfo>, String> { room.info() }

#[tauri::command]
pub fn local_room_publish(event: Value, room: State<'_, Arc<LocalRoom>>) -> Result<(), String> { room.publish(event) }

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn requiere_codigo_y_entrega_eventos_a_un_cliente_emparejado() {
        let room = LocalRoom::default();
        let info = room.start().await.unwrap();
        let url = format!("ws://127.0.0.1:{}", info.port);
        let (mut denied, _) = tokio_tungstenite::connect_async(&url).await.unwrap();
        denied.send(Message::Text(r#"{"type":"pair","code":"incorrecto"}"#.into())).await.unwrap();
        assert!(denied.next().await.unwrap().unwrap().to_text().unwrap().contains("denied"));
        let (mut paired, _) = tokio_tungstenite::connect_async(&url).await.unwrap();
        paired.send(Message::Text(format!(r#"{{"type":"pair","code":"{}"}}"#, info.code).into())).await.unwrap();
        assert!(paired.next().await.unwrap().unwrap().to_text().unwrap().contains("ready"));
        room.publish(serde_json::json!({"type":"coding-event","time":1234})).unwrap();
        let message = timeout(Duration::from_secs(2), paired.next()).await.unwrap().unwrap().unwrap();
        assert!(message.to_text().unwrap().contains("1234"));
        room.stop().unwrap();
        let closed = timeout(Duration::from_secs(2), paired.next()).await.unwrap().unwrap().unwrap();
        assert!(closed.to_text().unwrap().contains("closed"));
    }
}
