//! Sala local de Tobby para el celular (como «Nexus Mobile» de la referencia, que también
//! funciona solo en la red local). La PC es siempre la anfitriona.
//!
//! Qué hace, comparado con la referencia:
//! - **Se anuncia sola** por UDP multicast cada 5 s (`tobby-room`), sin datos secretos: el
//!   celular la encuentra sin escribir la dirección. Al cerrarse manda `tobby-room-closed`.
//! - **Acceso con código** (más seguro que «misma organización» de la referencia). La primera
//!   vez el celular escribe el código; la sala le da una ficha y las siguientes veces entra solo.
//! - **Reconexión**: un dispositivo = una conexión; si se corta, se le espera 60 s antes de darlo
//!   por perdido y, al volver, recibe lo que no confirmó (clips) y el estado actual del vivo.
//! - **Relevo de datos**: la app (Angular) decide qué datos de codificación salen y aplica los
//!   que llegan del celular; Rust solo valida el tipo, el tamaño y el destino.
//! - **Video en vivo** por HLS desde un servidor HTTP propio, con una ficha aleatoria en la ruta
//!   (la referencia lo sirve abierto a toda la red), y vista previa JPEG.
//!
//! Protocolo (versión 2; WebSocket con JSON en mensajes de texto):
//! - celular → `{"type":"pair","protocol":2,"deviceId","name","code"}` o, ya emparejado,
//!   `{"type":"pair","deviceId","token"}`; sala → `{"type":"ready","protocol","roomId","name",
//!   "deviceId","token"}` o `{"type":"denied","reason"}`.
//! - sala → `coding-event`, `start-data-streaming`, `update-data`, `stop-data-streaming` y
//!   `update-timeline` (los arma la app; ver `coding-stream.service.ts`).
//! - celular → `{"type":"update-data",…}` (la app lo valida y lo aplica).
//! - sala → `{"type":"shared-clips","recordId","clips":[…]}` (cada clip con `fileId`,
//!   `fileName` y `size`); celular → `{"type":"clips-received","recordId"}` cuando los tiene. Lo
//!   no confirmado se vuelve a mandar al reconectarse.
//! - celular → `{"type":"get-file","fileId","offset"}`; sala → `file-start` (`fileId`, `offset`,
//!   `size`), los bytes en mensajes binarios y `file-end`; o `file-error`. Mientras baja un archivo
//!   siguen llegando los demás mensajes.
//! - sala → `{"type":"live-start","protocol","source"}`, cuadros JPEG binarios con la cabecera
//!   `TBBLIVE\0` (siempre el último: los viejos se descartan) y `{"type":"live-stop"}`.
//! - sala → `{"type":"start-video-streaming","timelineId","port","path"}`: el video se baja por
//!   HTTP de `http://<IP de la sala>:<port><path>`; `{"type":"stop-video-streaming","timelineId"}`.
//! - sala → `{"type":"closed"}` al cerrarse.
use futures_util::{SinkExt, StreamExt};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{Read, Seek, SeekFrom};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, SocketAddrV4, ToSocketAddrs, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, watch, Notify, Semaphore};
use tokio::time::{timeout, Duration, Instant};
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::{accept_async_with_config, tungstenite::Message};

/// Versión del protocolo de la sala.
pub const PROTOCOL: u64 = 2;
/// Grupo y puerto del anuncio (propios de Tobby; la referencia usa otros).
pub const DISCOVERY_GROUP: Ipv4Addr = Ipv4Addr::new(239, 255, 84, 66);
pub const DISCOVERY_PORT: u16 = 47_684;
const ANNOUNCE_EVERY: Duration = Duration::from_secs(5);
/// Como la referencia: un celular que se cortó sigue en la lista 60 s antes de darlo por perdido.
pub const RECONNECT_GRACE: Duration = Duration::from_secs(60);
/// Tamaño de cada parte de un archivo compartido.
const FILE_CHUNK_BYTES: usize = 256 * 1024;
const LIVE_FRAME_PREFIX: &[u8] = b"TBBLIVE\0";
const MAX_LIVE_FRAME_BYTES: usize = 4 * 1024 * 1024;
/// Lo más grande que puede mandar un celular (también antes de emparejarse).
const MAX_INCOMING_BYTES: usize = 1024 * 1024;
/// Lo más grande que se mira de quien aún no se emparejó: el mensaje de emparejar es corto.
const MAX_PAIR_BYTES: usize = 4 * 1024;
/// Lo más grande que puede mandar la app (un envío inicial con muchos eventos).
const MAX_OUTGOING_BYTES: usize = 8 * 1024 * 1024;
/// Mensajes pendientes por celular. Si se llena (un celular que no lee), se le corta y al
/// volver recibe el estado completo de nuevo.
const CLIENT_QUEUE: usize = 256;
/// Intentos fallidos de emparejar por dirección antes de rechazarla un minuto.
const MAX_FAILED_PAIRS: u32 = 5;
const FAILED_PAIRS_WINDOW: Duration = Duration::from_secs(60);
/// Envíos de clips que se recuerdan para reenviar.
const MAX_SHARES: usize = 50;
const PREVIEW_POLL: std::time::Duration = std::time::Duration::from_millis(100);
/// La vista previa deja de leerse si la fuente lleva 5 s cerrada sin que nadie lo avisara.
const PREVIEW_GIVE_UP_POLLS: u32 = 50;
/// Un envío a un celular que no lee no puede colgar su conexión para siempre.
const SEND_TIMEOUT: Duration = Duration::from_secs(20);
/// Latido: la sala manda un Ping cada tanto y corta a quien no responde en tres latidos (un
/// celular que perdió el wifi sin cerrar la conexión deja de figurar «conectado»).
pub const HEARTBEAT: Duration = Duration::from_secs(15);
/// Conexiones abiertas a la vez (celulares y video), para no agotar la memoria.
const MAX_CONNECTIONS: usize = 32;
const MAX_HTTP_CONNECTIONS: usize = 16;
/// Intentos de emparejar a la vez desde una misma dirección: con más, el bloqueo por intentos
/// fallidos se evitaría abriendo muchas conexiones en paralelo.
const MAX_UNPAIRED_PER_IP: u32 = 3;
/// Mensajes que la app puede mandar a los celulares.
const FROM_DESKTOP: &[&str] = &[
    "coding-event",
    "start-data-streaming",
    "update-data",
    "stop-data-streaming",
    "update-timeline",
];
/// Mensajes de un celular que se pasan a la app.
const FROM_PHONE: &[&str] = &["update-data"];
/// Mensajes por segundo que un celular puede pasar a la app; el resto se descarta aquí, antes
/// de cruzar el puente al webview (en un equipo de 4 GB ese cruce es lo caro).
const MAX_PHONE_MESSAGES_PER_SECOND: u32 = 20;

/// Avisa a la app (evento `local-room` de Tauri).
pub type Emit = Arc<dyn Fn(Value) + Send + Sync>;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub device_id: String,
    pub name: String,
    pub connected: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomInfo {
    pub room_id: String,
    pub name: String,
    pub port: u16,
    pub http_port: u16,
    pub code: String,
    /// Dirección principal (la de la ruta por defecto).
    pub address: String,
    /// Todas las direcciones IPv4 de la PC por las que se anuncia.
    pub addresses: Vec<String>,
    /// Celulares conectados ahora.
    pub clients: usize,
    /// Celulares de esta sala (conectados o esperando que vuelvan).
    pub devices: Vec<DeviceInfo>,
}

/// Archivo que la sala ofrece para descargar.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedFile {
    pub id: String,
    pub path: String,
}

/// Ajustes de la sala (las pruebas acortan los tiempos y usan otro puerto de anuncio).
pub struct RoomOptions {
    pub emit: Emit,
    /// Dónde se guardan los celulares de confianza; `None`, solo en memoria.
    pub trusted_path: Option<PathBuf>,
    pub name: String,
    pub grace: Duration,
    pub discovery_port: u16,
    pub heartbeat: Duration,
}

struct Conn {
    id: u64,
    tx: mpsc::Sender<Arc<str>>,
    close: Arc<Notify>,
}

struct Device {
    name: String,
    conn: Option<Conn>,
    disconnected_at: Option<Instant>,
    /// Ya se avisó que se perdió (pasaron 60 s).
    lost: bool,
    /// Envíos de clips que confirmó.
    acked: HashSet<String>,
}

/// `token`: la huella de la ficha, no la ficha. Quien copie el archivo no puede entrar con el.
#[derive(Clone, Serialize, Deserialize)]
struct TrustedDevice {
    name: String,
    token: String,
}

const FINGERPRINT: &str = "sha256:";

fn fingerprint(token: &str) -> String {
    let digest = Sha256::digest(token.as_bytes());
    let hex: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    format!("{FINGERPRINT}{hex}")
}

/// Celulares de confianza guardados. Los de versiones anteriores traen la ficha en claro.
fn read_trusted(path: &Path) -> Option<HashMap<String, TrustedDevice>> {
    let text = std::fs::read_to_string(path).ok()?;
    let mut trusted: HashMap<String, TrustedDevice> = serde_json::from_str(&text).ok()?;
    let mut old = false;
    for device in trusted.values_mut() {
        if !device.token.starts_with(FINGERPRINT) {
            device.token = fingerprint(&device.token);
            old = true;
        }
    }
    if let Some(text) = old.then(|| serde_json::to_string(&trusted).ok()).flatten() {
        let _ = std::fs::write(path, text);
    }
    Some(trusted)
}

struct VideoStream {
    timeline_id: String,
    token: String,
    dir: PathBuf,
    message: Arc<str>,
}

struct Shared {
    room_id: String,
    name: String,
    code: String,
    http_port: u16,
    grace: Duration,
    heartbeat: Duration,
    emit: Emit,
    devices: Mutex<HashMap<String, Device>>,
    files: Mutex<HashMap<String, PathBuf>>,
    shares: Mutex<VecDeque<(String, Arc<str>)>>,
    /// Último `live-start`, para los que entran después.
    live: Mutex<Option<Arc<str>>>,
    video: Mutex<Option<VideoStream>>,
    frames: watch::Sender<Option<Arc<Vec<u8>>>>,
    preview_stop: Mutex<Option<Arc<AtomicBool>>>,
    trusted: Mutex<HashMap<String, TrustedDevice>>,
    trusted_path: Option<PathBuf>,
    failures: Mutex<HashMap<IpAddr, (u32, Instant)>>,
    /// Intentos de emparejar en curso por dirección.
    unpaired: Mutex<HashMap<IpAddr, u32>>,
    next_conn: AtomicU64,
    shutdown: watch::Sender<bool>,
}

impl Shared {
    fn emit(&self, value: Value) {
        (self.emit)(value);
    }

    /// Manda un texto a los celulares conectados que pasen el filtro. Un celular con la cola
    /// llena se corta (al volver recibe todo de nuevo); no se le guardan mensajes sin límite.
    fn broadcast(&self, text: Arc<str>, filter: impl Fn(&str) -> bool) {
        let Ok(devices) = self.devices.lock() else {
            return;
        };
        for (id, device) in devices.iter() {
            let Some(conn) = &device.conn else { continue };
            if !filter(id) {
                continue;
            }
            if conn.tx.try_send(text.clone()).is_err() {
                conn.close.notify_one();
            }
        }
    }

    fn stop_preview(&self) {
        if let Ok(mut stop) = self.preview_stop.lock() {
            if let Some(flag) = stop.take() {
                flag.store(true, Ordering::SeqCst);
            }
        }
    }

    fn save_trusted(&self) {
        let (Some(path), Ok(trusted)) = (&self.trusted_path, self.trusted.lock()) else {
            return;
        };
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(text) = serde_json::to_string(&*trusted) {
            let _ = std::fs::write(path, text);
        }
    }

    /// Rechaza un minuto a una dirección con demasiados intentos fallidos.
    fn blocked(&self, ip: IpAddr) -> bool {
        let Ok(mut failures) = self.failures.lock() else {
            return true;
        };
        match failures.get(&ip) {
            Some((count, since)) if since.elapsed() < FAILED_PAIRS_WINDOW => {
                *count >= MAX_FAILED_PAIRS
            }
            Some(_) => {
                failures.remove(&ip);
                false
            }
            None => false,
        }
    }

    fn fail(&self, ip: IpAddr) {
        if let Ok(mut failures) = self.failures.lock() {
            let entry = failures.entry(ip).or_insert((0, Instant::now()));
            if entry.1.elapsed() >= FAILED_PAIRS_WINDOW {
                *entry = (0, Instant::now());
            }
            entry.0 += 1;
        }
    }

    fn devices_info(&self) -> Vec<DeviceInfo> {
        let Ok(devices) = self.devices.lock() else {
            return Vec::new();
        };
        let mut list: Vec<DeviceInfo> = devices
            .iter()
            .filter(|(_, device)| !device.lost)
            .map(|(id, device)| DeviceInfo {
                device_id: id.clone(),
                name: device.name.clone(),
                connected: device.conn.is_some(),
            })
            .collect();
        list.sort_by(|a, b| a.name.cmp(&b.name).then(a.device_id.cmp(&b.device_id)));
        list
    }
}

struct Room {
    shared: Arc<Shared>,
    port: u16,
    address: String,
    addresses: Vec<String>,
}

#[derive(Default)]
pub struct LocalRoom(Mutex<Option<Room>>);

fn random_hex(bytes: usize) -> String {
    let mut buffer = vec![0_u8; bytes];
    rand::rngs::OsRng.fill_bytes(&mut buffer);
    buffer.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Compara sin cortar en el primer carácter distinto (no da pistas por el tiempo de respuesta).
fn same_secret(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0_u8, |acc, (x, y)| acc | (x ^ y))
            == 0
}

fn valid_device_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

fn clean_name(name: Option<&str>) -> String {
    let name: String = name
        .unwrap_or_default()
        .chars()
        .filter(|c| !c.is_control())
        .take(40)
        .collect();
    let name = name.trim();
    if name.is_empty() {
        "Celular".into()
    } else {
        name.into()
    }
}

/// Nombre del equipo (como la referencia, que nombra la sala con el nombre de la PC).
fn computer_name() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
        .map(|name| clean_name(Some(&name)))
        .filter(|name| name != "Celular")
        .unwrap_or_else(|| "Tobby".into())
}

/// Dirección de la ruta por defecto (`connect` en UDP no manda paquetes).
fn default_ipv4() -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:80").ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if !ip.is_unspecified() => Some(ip),
        _ => None,
    }
}

/// Direcciones IPv4 de la PC: la de la ruta por defecto y las que resuelve su nombre (en
/// Windows, una por adaptador). Sin las de bucle local ni las automáticas 169.254.x.x.
fn local_ipv4s() -> Vec<Ipv4Addr> {
    let mut list: Vec<Ipv4Addr> = default_ipv4().into_iter().collect();
    let host = std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME"));
    if let Ok(host) = host {
        if let Ok(addresses) = (host.as_str(), 0).to_socket_addrs() {
            for address in addresses {
                if let IpAddr::V4(ip) = address.ip() {
                    list.push(ip);
                }
            }
        }
    }
    let mut seen = HashSet::new();
    list.retain(|ip| !ip.is_loopback() && !ip.is_link_local() && seen.insert(*ip));
    list
}

/// Manda el anuncio por cada interfaz (como la referencia). TTL 1: no sale de la red local.
fn announce(addresses: &[Ipv4Addr], port: u16, message: &[u8]) {
    use socket2::{Domain, Protocol, Socket, Type};
    let target: SocketAddr = SocketAddrV4::new(DISCOVERY_GROUP, port).into();
    let mut interfaces: Vec<Option<Ipv4Addr>> = addresses.iter().copied().map(Some).collect();
    if interfaces.is_empty() {
        interfaces.push(None);
    }
    for interface in interfaces {
        let Ok(socket) = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)) else {
            continue;
        };
        let _ = socket.set_multicast_ttl_v4(1);
        let _ = socket.set_multicast_loop_v4(true);
        if let Some(ip) = interface {
            let _ = socket.set_multicast_if_v4(&ip);
            if socket
                .bind(&SocketAddr::from(SocketAddrV4::new(ip, 0)).into())
                .is_err()
            {
                continue;
            }
        }
        let _ = socket.send_to(message, &target.into());
    }
}

const SHARE_DIR_PREFIX: &str = "tobby-compartir-";

/// Borra las carpetas temporales de «Compartir al móvil» de los clips que esta sala ofreció.
/// Las demás (una exportación en curso para compartir) no se tocan.
fn cleanup_share_dirs(files: &[PathBuf]) {
    let dirs: HashSet<PathBuf> = files
        .iter()
        .filter_map(|file| file.parent().map(Path::to_path_buf))
        .filter(|dir| {
            dir.file_name()
                .is_some_and(|name| name.to_string_lossy().starts_with(SHARE_DIR_PREFIX))
        })
        .collect();
    for dir in dirs {
        let _ = std::fs::remove_dir_all(dir);
    }
}

/// Al arrancar la app no hay ninguna exportación en curso: se borran las carpetas de compartir
/// que quedaron de sesiones anteriores.
pub fn cleanup_stale_share_dirs() {
    let Ok(entries) = std::fs::read_dir(std::env::temp_dir()) else {
        return;
    };
    for entry in entries.flatten() {
        if entry
            .file_name()
            .to_string_lossy()
            .starts_with(SHARE_DIR_PREFIX)
        {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

impl LocalRoom {
    pub async fn start(&self, options: RoomOptions) -> Result<RoomInfo, String> {
        if self.0.lock().map_err(|e| e.to_string())?.is_some() {
            return Err("ya hay una sala local abierta".into());
        }
        let config = || {
            let mut config = WebSocketConfig::default();
            config.max_message_size = Some(MAX_INCOMING_BYTES);
            config.max_frame_size = Some(MAX_INCOMING_BYTES);
            config
        };
        let listener = TcpListener::bind("0.0.0.0:0")
            .await
            .map_err(|e| format!("no se pudo abrir la sala local: {e}"))?;
        let http = TcpListener::bind("0.0.0.0:0")
            .await
            .map_err(|e| format!("no se pudo abrir el video de la sala: {e}"))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let http_port = http.local_addr().map_err(|e| e.to_string())?.port();
        // Resolver el nombre del equipo puede bloquear (un DNS lento): fuera del hilo de la app.
        let addresses = tokio::task::spawn_blocking(local_ipv4s)
            .await
            .unwrap_or_default();
        let address = addresses
            .first()
            .map(|ip| ip.to_string())
            .unwrap_or_else(|| "127.0.0.1".into());
        // Leer el archivo de celulares de confianza bloquea: fuera del hilo de la app.
        let trusted_path = options.trusted_path.clone();
        let trusted: HashMap<String, TrustedDevice> = tokio::task::spawn_blocking(move || {
            trusted_path.as_deref().and_then(read_trusted)
        })
        .await
        .ok()
        .flatten()
        .unwrap_or_default();
        let (frames, _) = watch::channel(None);
        let (shutdown, _) = watch::channel(false);
        let shared = Arc::new(Shared {
            room_id: random_hex(8),
            name: options.name,
            code: random_hex(6).to_uppercase(),
            http_port,
            grace: options.grace,
            heartbeat: options.heartbeat,
            emit: options.emit,
            devices: Mutex::default(),
            files: Mutex::default(),
            shares: Mutex::default(),
            live: Mutex::default(),
            video: Mutex::default(),
            frames,
            preview_stop: Mutex::default(),
            trusted: Mutex::new(trusted),
            trusted_path: options.trusted_path,
            failures: Mutex::default(),
            unpaired: Mutex::default(),
            next_conn: AtomicU64::new(1),
            shutdown,
        });
        {
            let mut active = self.0.lock().map_err(|e| e.to_string())?;
            if active.is_some() {
                return Err("ya hay una sala local abierta".into());
            }
            *active = Some(Room {
                shared: shared.clone(),
                port,
                address,
                addresses: addresses.iter().map(|ip| ip.to_string()).collect(),
            });
        }
        // Celulares.
        {
            let shared = shared.clone();
            let mut stopped = shared.shutdown.subscribe();
            let permits = Arc::new(Semaphore::new(MAX_CONNECTIONS));
            tokio::spawn(async move {
                loop {
                    tokio::select! {
                        _ = stopped.changed() => break,
                        incoming = listener.accept() => match incoming {
                            Ok((stream, peer)) => {
                                // Sin lugar: se corta en el acto (el celular reintenta).
                                let Ok(permit) = permits.clone().try_acquire_owned() else { continue };
                                let shared = shared.clone();
                                tokio::spawn(async move {
                                    serve_client(shared, stream, peer.ip(), config()).await;
                                    drop(permit);
                                });
                            }
                            Err(_) => break,
                        }
                    }
                }
            });
        }
        // Video HLS.
        {
            let shared = shared.clone();
            let mut stopped = shared.shutdown.subscribe();
            let permits = Arc::new(Semaphore::new(MAX_HTTP_CONNECTIONS));
            tokio::spawn(async move {
                loop {
                    tokio::select! {
                        _ = stopped.changed() => break,
                        incoming = http.accept() => match incoming {
                            Ok((stream, _)) => {
                                let Ok(permit) = permits.clone().try_acquire_owned() else { continue };
                                let shared = shared.clone();
                                tokio::spawn(async move {
                                    serve_http(shared, stream).await;
                                    drop(permit);
                                });
                            }
                            Err(_) => break,
                        }
                    }
                }
            });
        }
        // Anuncio y celulares perdidos.
        {
            let shared = shared.clone();
            let mut stopped = shared.shutdown.subscribe();
            let discovery_port = options.discovery_port;
            let message = json!({
                "type": "tobby-room",
                "protocol": PROTOCOL,
                "roomId": shared.room_id,
                "name": shared.name,
                "port": port,
            })
            .to_string();
            let closed =
                json!({ "type": "tobby-room-closed", "roomId": shared.room_id }).to_string();
            let sweep = shared
                .grace
                .min(ANNOUNCE_EVERY)
                .max(Duration::from_millis(50));
            tokio::spawn(async move {
                let mut next_announce = Instant::now();
                loop {
                    if Instant::now() >= next_announce {
                        let message = message.clone();
                        let _ = tokio::task::spawn_blocking(move || {
                            announce(&local_ipv4s(), discovery_port, message.as_bytes())
                        })
                        .await;
                        next_announce = Instant::now() + ANNOUNCE_EVERY;
                    }
                    sweep_lost(&shared);
                    tokio::select! {
                        _ = stopped.changed() => break,
                        _ = tokio::time::sleep(sweep) => {},
                    }
                }
                let _ = tokio::task::spawn_blocking(move || {
                    announce(&local_ipv4s(), discovery_port, closed.as_bytes())
                })
                .await;
            });
        }
        self.info()?
            .ok_or_else(|| "la sala no quedó abierta".into())
    }

    fn shared(&self) -> Result<Arc<Shared>, String> {
        let active = self.0.lock().map_err(|e| e.to_string())?;
        active
            .as_ref()
            .map(|room| room.shared.clone())
            .ok_or_else(|| "no hay una sala local abierta".into())
    }

    /// Cierra la sala. Devuelve los archivos que ofrecía, para borrar sus carpetas temporales
    /// fuera del hilo de la app (`local_room_stop`).
    pub fn stop(&self) -> Result<Vec<PathBuf>, String> {
        let Some(room) = self.0.lock().map_err(|e| e.to_string())?.take() else {
            return Ok(Vec::new());
        };
        let shared = room.shared;
        shared.stop_preview();
        shared.frames.send_replace(None);
        if let Ok(mut video) = shared.video.lock() {
            *video = None;
        }
        // Cada conexión, al ver el cierre, manda `closed` y termina.
        shared.shutdown.send_replace(true);
        let files = shared
            .files
            .lock()
            .map(|files| files.values().cloned().collect())
            .unwrap_or_default();
        Ok(files)
    }

    pub fn info(&self) -> Result<Option<RoomInfo>, String> {
        let active = self.0.lock().map_err(|e| e.to_string())?;
        Ok(active.as_ref().map(|room| {
            let devices = room.shared.devices_info();
            RoomInfo {
                room_id: room.shared.room_id.clone(),
                name: room.shared.name.clone(),
                port: room.port,
                http_port: room.shared.http_port,
                code: room.shared.code.clone(),
                address: room.address.clone(),
                addresses: room.addresses.clone(),
                clients: devices.iter().filter(|device| device.connected).count(),
                devices,
            }
        }))
    }

    /// Manda un mensaje de la app a los celulares: a uno (`to`), a todos menos uno (`except`,
    /// el que originó un cambio, para no devolverle su propio eco) o a todos.
    pub fn send(
        &self,
        message: Value,
        to: Option<String>,
        except: Option<String>,
    ) -> Result<(), String> {
        let kind = message
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if !FROM_DESKTOP.contains(&kind) {
            return Err(format!("mensaje no permitido para la sala: '{kind}'"));
        }
        let text = message.to_string();
        if text.len() > MAX_OUTGOING_BYTES {
            return Err("el mensaje para la sala supera 8 MB".into());
        }
        let shared = self.shared()?;
        shared.broadcast(text.into(), |id| {
            to.as_deref().is_none_or(|to| to == id) && except.as_deref() != Some(id)
        });
        Ok(())
    }

    /// Evento de codificación suelto (protocolo 1; se mantiene para clientes simples).
    pub fn publish(&self, event: Value) -> Result<(), String> {
        if event.get("type").and_then(Value::as_str) != Some("coding-event") {
            return Err("solo se pueden compartir eventos de codificación".into());
        }
        if event.to_string().len() > 64 * 1024 {
            return Err("el evento supera 64 kB".into());
        }
        self.send(event, None, None)
    }

    /// Anuncia la fuente que se verá en vivo. Con `source_id`, la sala toma la vista previa
    /// directamente del grabador (sin pasar los JPEG por la app).
    pub fn live_start(&self, source: Value, source_id: Option<String>) -> Result<(), String> {
        let shared = self.shared()?;
        let message: Arc<str> =
            json!({ "type": "live-start", "protocol": PROTOCOL, "source": source })
                .to_string()
                .into();
        *shared.live.lock().map_err(|e| e.to_string())? = Some(message.clone());
        shared.broadcast(message, |_| true);
        shared.frames.send_replace(None);
        // Se para el hilo anterior y se anota el nuevo bajo el mismo candado: con dos llamadas
        // seguidas, una no puede pisar la marca de la otra y dejar un hilo sin forma de pararlo.
        let mut slot = shared.preview_stop.lock().map_err(|e| e.to_string())?;
        if let Some(previous) = slot.take() {
            previous.store(true, Ordering::SeqCst);
        }
        if let Some(id) = source_id {
            let stop = Arc::new(AtomicBool::new(false));
            *slot = Some(stop.clone());
            drop(slot);
            let shared = shared.clone();
            std::thread::spawn(move || {
                let mut seen = 0_u64;
                let mut failures = 0_u32;
                while !stop.load(Ordering::SeqCst) {
                    match super::live_recorder::preview(&id, seen) {
                        Ok(reply) => {
                            failures = 0;
                            if reply.len() > 8 {
                                seen =
                                    u64::from_le_bytes(reply[..8].try_into().unwrap_or_default());
                                let _ = publish_frame(&shared, &reply[8..]);
                            }
                        }
                        // La fuente se cerró sin `live_stop`: el hilo no queda vivo para siempre.
                        Err(_) => {
                            failures += 1;
                            if failures >= PREVIEW_GIVE_UP_POLLS {
                                break;
                            }
                        }
                    }
                    std::thread::sleep(PREVIEW_POLL);
                }
            });
        }
        Ok(())
    }

    /// Publica un JPEG (en producción los toma la sala del grabador; esto es para las pruebas).
    #[cfg(test)]
    pub fn live_frame(&self, frame: &[u8]) -> Result<(), String> {
        let shared = self.shared()?;
        publish_frame(&shared, frame)
    }

    /// Deja de compartir Live: la vista previa y también el video de la captura. Antes el video
    /// seguía ofrecido (y su ficha seguía valiendo) hasta terminar la grabación, aunque el
    /// usuario hubiera apagado «Compartir Live».
    pub fn live_stop(&self) -> Result<(), String> {
        let shared = self.shared()?;
        shared.stop_preview();
        shared.frames.send_replace(None);
        *shared.live.lock().map_err(|e| e.to_string())? = None;
        shared.broadcast(r#"{"type":"live-stop"}"#.into(), |_| true);
        let video = shared.video.lock().map_err(|e| e.to_string())?.take();
        if let Some(video) = video {
            shared.broadcast(
                json!({ "type": "stop-video-streaming", "timelineId": video.timeline_id })
                    .to_string()
                    .into(),
                |_| true,
            );
        }
        Ok(())
    }

    /// Ofrece por HTTP la lista HLS de la captura `source_id` y la anuncia.
    pub async fn video_start(&self, timeline_id: String, source_id: String) -> Result<(), String> {
        // El grabador puede tener su candado tomado varios segundos (abrir el audio, cerrar el
        // archivo): se espera fuera del hilo de la app.
        let dir = tokio::task::spawn_blocking(move || super::live_recorder::hls_dir(&source_id))
            .await
            .ok()
            .flatten()
            .ok_or("la captura no se está compartiendo como video")?;
        self.video_start_from(timeline_id, dir)
    }

    fn video_start_from(&self, timeline_id: String, dir: PathBuf) -> Result<(), String> {
        let shared = self.shared()?;
        let token = random_hex(16);
        let message: Arc<str> = json!({
            "type": "start-video-streaming",
            "timelineId": timeline_id,
            "port": shared.http_port,
            "path": format!("/live/{token}/{}", super::live_recorder::HLS_PLAYLIST),
        })
        .to_string()
        .into();
        *shared.video.lock().map_err(|e| e.to_string())? = Some(VideoStream {
            timeline_id,
            token,
            dir,
            message: message.clone(),
        });
        shared.broadcast(message, |_| true);
        Ok(())
    }

    pub fn video_stop(&self, timeline_id: &str) -> Result<(), String> {
        let shared = self.shared()?;
        let stopped = {
            let mut video = shared.video.lock().map_err(|e| e.to_string())?;
            if video.as_ref().is_some_and(|v| v.timeline_id == timeline_id) {
                video.take()
            } else {
                None
            }
        };
        if stopped.is_some() {
            shared.broadcast(
                json!({ "type": "stop-video-streaming", "timelineId": timeline_id })
                    .to_string()
                    .into(),
                |_| true,
            );
        }
        Ok(())
    }

    /// Ofrece esos archivos y avisa a los celulares qué clips hay para bajar. Los que no están
    /// conectados (o no confirman) lo reciben al volver. Devuelve el id del envío.
    pub fn share(&self, mut clips: Value, files: Vec<SharedFile>) -> Result<String, String> {
        let Some(list) = clips.as_array_mut() else {
            return Err("los clips tienen que ser una lista".into());
        };
        let mut sizes = HashMap::new();
        for file in &files {
            let size = std::fs::metadata(&file.path)
                .ok()
                .filter(|meta| meta.is_file())
                .map(|meta| meta.len());
            sizes.insert(
                file.id.clone(),
                size.ok_or_else(|| format!("no existe '{}'", file.path))?,
            );
        }
        // Cada clip lleva el tamaño de su archivo (para la barra de progreso y para retomar).
        for clip in list.iter_mut() {
            let size = clip
                .get("fileId")
                .and_then(Value::as_str)
                .and_then(|id| sizes.get(id))
                .copied();
            if let (Some(size), Some(object)) = (size, clip.as_object_mut()) {
                object.insert("size".into(), json!(size));
            }
        }
        let record_id = random_hex(8);
        let message =
            json!({ "type": "shared-clips", "recordId": record_id, "clips": clips }).to_string();
        if message.len() > 256 * 1024 {
            return Err("la lista de clips supera 256 kB".into());
        }
        let shared = self.shared()?;
        {
            let mut registry = shared.files.lock().map_err(|e| e.to_string())?;
            for file in files {
                registry.insert(file.id, PathBuf::from(&file.path));
            }
        }
        let message: Arc<str> = message.into();
        {
            let mut shares = shared.shares.lock().map_err(|e| e.to_string())?;
            shares.push_back((record_id.clone(), message.clone()));
            while shares.len() > MAX_SHARES {
                shares.pop_front();
            }
        }
        shared.broadcast(message, |_| true);
        Ok(record_id)
    }

    /// Olvida los celulares de confianza: tendrán que volver a escribir el código.
    pub fn forget_devices(path: Option<&Path>, room: Option<&Self>) -> Result<(), String> {
        let shared = room.and_then(|room| room.shared().ok());
        // El candado de la lista de confianza se toma antes de borrar el archivo y se suelta
        // después de vaciarla: un emparejamiento a la vez ya no puede volver a escribir las
        // fichas viejas entre las dos cosas (al reiniciar, los olvidados entraban solos).
        let mut trusted = match shared.as_ref() {
            Some(shared) => Some(shared.trusted.lock().map_err(|e| e.to_string())?),
            None => None,
        };
        if let Some(path) = path {
            match std::fs::remove_file(path) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(format!("no se pudo olvidar los celulares: {error}")),
            }
        }
        if let Some(trusted) = trusted.as_mut() {
            trusted.clear();
        }
        drop(trusted);
        if let Some(shared) = shared {
            // Los conectados se cortan: para volver a entrar tendrán que escribir el código.
            if let Ok(devices) = shared.devices.lock() {
                for conn in devices.values().filter_map(|device| device.conn.as_ref()) {
                    conn.close.notify_one();
                }
            }
        }
        Ok(())
    }
}

fn publish_frame(shared: &Shared, frame: &[u8]) -> Result<(), String> {
    if frame.is_empty() || frame.len() > MAX_LIVE_FRAME_BYTES {
        return Err("el cuadro Live está vacío o supera 4 MB".into());
    }
    let mut payload = Vec::with_capacity(LIVE_FRAME_PREFIX.len() + frame.len());
    payload.extend_from_slice(LIVE_FRAME_PREFIX);
    payload.extend_from_slice(frame);
    shared.frames.send_replace(Some(Arc::new(payload)));
    Ok(())
}

/// Da por perdidos a los celulares que no volvieron dentro del plazo.
fn sweep_lost(shared: &Shared) {
    let mut lost = Vec::new();
    if let Ok(mut devices) = shared.devices.lock() {
        for (id, device) in devices.iter_mut() {
            if device.conn.is_none()
                && !device.lost
                && device
                    .disconnected_at
                    .is_some_and(|at| at.elapsed() >= shared.grace)
            {
                device.lost = true;
                lost.push((id.clone(), device.name.clone()));
            }
        }
    }
    for (id, name) in lost {
        shared.emit(json!({ "kind": "device", "state": "lost", "deviceId": id, "name": name }));
    }
}

/// Un archivo que se está mandando a un celular, de a una parte por vuelta del bucle.
struct Transfer {
    id: String,
    file: std::fs::File,
}

/// Abre el archivo pedido y arma `file-start`, o `file-error` si no se puede.
fn open_transfer(shared: &Shared, request: &Value) -> Result<(Transfer, String), String> {
    let id = request
        .get("fileId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let offset = request.get("offset").and_then(Value::as_u64).unwrap_or(0);
    let error = json!({ "type": "file-error", "fileId": id }).to_string();
    let path = shared
        .files
        .lock()
        .ok()
        .and_then(|registry| registry.get(&id).cloned());
    let opened = path
        .and_then(|path| std::fs::File::open(path).ok())
        .and_then(|file| file.metadata().ok().map(|meta| (file, meta.len())));
    let Some((mut file, size)) = opened.filter(|(_, size)| offset <= *size) else {
        return Err(error);
    };
    if file.seek(SeekFrom::Start(offset)).is_err() {
        return Err(error);
    }
    let start =
        json!({ "type": "file-start", "fileId": id, "offset": offset, "size": size }).to_string();
    Ok((Transfer { id, file }, start))
}

enum Pairing {
    Accepted {
        device_id: String,
        name: String,
        token: String,
    },
    Denied(&'static str),
}

fn pair(shared: &Shared, request: &Value) -> Pairing {
    if request.get("type").and_then(Value::as_str) != Some("pair") {
        return Pairing::Denied("primero hay que emparejar");
    }
    let (device_id, anonymous) = match request.get("deviceId").and_then(Value::as_str) {
        Some(id) if valid_device_id(id) => (id.to_string(), false),
        Some(_) => return Pairing::Denied("identificador de dispositivo no válido"),
        // Clientes simples del protocolo 1: entran con el código y no se guardan (sin ficha).
        None => (format!("anonimo-{}", random_hex(4)), true),
    };
    let name = clean_name(request.get("name").and_then(Value::as_str));
    let code = request.get("code").and_then(Value::as_str);
    let token = request.get("token").and_then(Value::as_str);
    let Ok(mut trusted) = shared.trusted.lock() else {
        return Pairing::Denied("error interno");
    };
    if let Some(token) = token.filter(|token| !token.is_empty()) {
        if let Some(known) = trusted.get(&device_id) {
            if same_secret(&known.token, &fingerprint(token)) {
                return Pairing::Accepted {
                    device_id,
                    name,
                    token: token.to_owned(),
                };
            }
        }
    }
    if let Some(code) = code {
        if same_secret(&shared.code, &code.trim().to_uppercase()) {
            if anonymous {
                return Pairing::Accepted {
                    device_id,
                    name,
                    token: String::new(),
                };
            }
            let token = random_hex(16);
            trusted.insert(
                device_id.clone(),
                TrustedDevice {
                    name: name.clone(),
                    token: fingerprint(&token),
                },
            );
            drop(trusted);
            shared.save_trusted();
            return Pairing::Accepted {
                device_id,
                name,
                token,
            };
        }
    }
    Pairing::Denied("código incorrecto")
}

/// Manda con tiempo límite: un celular que deja de leer no cuelga su conexión.
async fn send_within<S>(writer: &mut S, message: Message) -> bool
where
    S: futures_util::Sink<Message> + Unpin,
{
    matches!(
        timeout(SEND_TIMEOUT, writer.send(message)).await,
        Ok(Ok(()))
    )
}

/// Un intento de emparejar en curso; al soltarse, deja lugar a otro de la misma dirección.
struct UnpairedGuard {
    shared: Arc<Shared>,
    ip: IpAddr,
}

impl UnpairedGuard {
    fn new(shared: &Arc<Shared>, ip: IpAddr) -> Option<Self> {
        let mut unpaired = shared.unpaired.lock().ok()?;
        let count = unpaired.entry(ip).or_insert(0);
        if *count >= MAX_UNPAIRED_PER_IP {
            return None;
        }
        *count += 1;
        Some(Self {
            shared: shared.clone(),
            ip,
        })
    }
}

impl Drop for UnpairedGuard {
    fn drop(&mut self) {
        if let Ok(mut unpaired) = self.shared.unpaired.lock() {
            if let Some(count) = unpaired.get_mut(&self.ip) {
                *count = count.saturating_sub(1);
                if *count == 0 {
                    unpaired.remove(&self.ip);
                }
            }
        }
    }
}

async fn serve_client(
    shared: Arc<Shared>,
    stream: TcpStream,
    peer: IpAddr,
    config: WebSocketConfig,
) {
    if shared.blocked(peer) {
        return;
    }
    let Some(attempt) = UnpairedGuard::new(&shared, peer) else {
        return;
    };
    let Ok(Ok(socket)) = timeout(
        Duration::from_secs(5),
        accept_async_with_config(stream, Some(config)),
    )
    .await
    else {
        return;
    };
    let (mut writer, mut reader) = socket.split();
    let Ok(Some(Ok(Message::Text(first)))) = timeout(Duration::from_secs(10), reader.next()).await
    else {
        return;
    };
    // Otra vez: mientras esta conexión esperaba, otras de la misma dirección pudieron fallar.
    if shared.blocked(peer) {
        return;
    }
    let request = if first.len() > MAX_PAIR_BYTES {
        Value::Null
    } else {
        serde_json::from_str::<Value>(&first).unwrap_or(Value::Null)
    };
    let paired = pair(&shared, &request);
    drop(attempt);
    let (device_id, name, token) = match paired {
        Pairing::Accepted {
            device_id,
            name,
            token,
        } => (device_id, name, token),
        Pairing::Denied(reason) => {
            shared.fail(peer);
            let _ = send_within(
                &mut writer,
                Message::Text(json!({ "type": "denied", "reason": reason }).to_string()),
            )
            .await;
            return;
        }
    };
    let (tx, mut rx) = mpsc::channel::<Arc<str>>(CLIENT_QUEUE);
    let close = Arc::new(Notify::new());
    let conn_id = shared.next_conn.fetch_add(1, Ordering::SeqCst);
    let ready = json!({
        "type": "ready",
        "protocol": PROTOCOL,
        "roomId": shared.room_id,
        "name": shared.name,
        "deviceId": device_id,
        "token": token,
    })
    .to_string();
    let state = {
        let Ok(mut devices) = shared.devices.lock() else {
            return;
        };
        let previous = devices.remove(&device_id);
        // Un dispositivo, una conexión: la anterior se cierra sin avisar «desconectado».
        if let Some(conn) = previous.as_ref().and_then(|device| device.conn.as_ref()) {
            conn.close.notify_one();
        }
        let returning = previous.as_ref().is_some_and(|device| !device.lost);
        let acked = previous.map(|device| device.acked).unwrap_or_default();
        // Lo que este celular necesita al entrar: el vivo actual y los clips sin confirmar.
        let mut pending: Vec<Arc<str>> = Vec::new();
        if let Some(live) = shared.live.lock().ok().and_then(|live| live.clone()) {
            pending.push(live);
        }
        if let Some(video) = shared
            .video
            .lock()
            .ok()
            .and_then(|v| v.as_ref().map(|v| v.message.clone()))
        {
            pending.push(video);
        }
        if let Ok(shares) = shared.shares.lock() {
            pending.extend(
                shares
                    .iter()
                    .filter(|(id, _)| !acked.contains(id))
                    .map(|(_, m)| m.clone()),
            );
        }
        for message in pending {
            let _ = tx.try_send(message);
        }
        devices.insert(
            device_id.clone(),
            Device {
                name: name.clone(),
                conn: Some(Conn {
                    id: conn_id,
                    tx,
                    close: close.clone(),
                }),
                disconnected_at: None,
                lost: false,
                acked,
            },
        );
        if returning {
            "reconnected"
        } else {
            "connected"
        }
    };
    if !send_within(&mut writer, Message::Text(ready)).await {
        disconnect(&shared, &device_id, conn_id);
        return;
    }
    shared.emit(json!({ "kind": "device", "state": state, "deviceId": device_id, "name": name }));
    let mut frames = shared.frames.subscribe();
    frames.mark_changed();
    let mut stopped = shared.shutdown.subscribe();
    if *stopped.borrow_and_update() {
        disconnect(&shared, &device_id, conn_id);
        return;
    }
    let mut transfer: Option<Transfer> = None;
    let mut buffer = vec![0_u8; FILE_CHUNK_BYTES];
    let mut heartbeat =
        tokio::time::interval_at(Instant::now() + shared.heartbeat, shared.heartbeat);
    let mut last_heard = Instant::now();
    let mut phone_window = Instant::now();
    let mut phone_messages = 0_u32;
    loop {
        tokio::select! {
            biased;
            _ = stopped.changed() => {
                let _ = send_within(&mut writer, Message::Text(r#"{"type":"closed"}"#.into())).await;
                let _ = timeout(SEND_TIMEOUT, writer.close()).await;
                break;
            }
            _ = close.notified() => break,
            incoming = reader.next() => {
                if matches!(incoming, Some(Ok(_))) {
                    last_heard = Instant::now();
                }
                match incoming {
                Some(Ok(Message::Ping(data))) => { if !send_within(&mut writer, Message::Pong(data)).await { break; } }
                Some(Ok(Message::Text(text))) => {
                    let request = serde_json::from_str::<Value>(&text).unwrap_or(Value::Null);
                    match request.get("type").and_then(Value::as_str).unwrap_or_default() {
                        "get-file" => match open_transfer(&shared, &request) {
                            Ok((next, start)) => {
                                transfer = Some(next);
                                if !send_within(&mut writer, Message::Text(start)).await { break; }
                            }
                            Err(error) => { if !send_within(&mut writer, Message::Text(error)).await { break; } }
                        },
                        "clips-received" => {
                            // Solo envíos que existen: un id cualquiera haría crecer la lista sin tope.
                            let record = request.get("recordId").and_then(Value::as_str).filter(|record| {
                                shared.shares.lock().is_ok_and(|shares| shares.iter().any(|(id, _)| id == record))
                            });
                            if let Some(record) = record {
                                if let Ok(mut devices) = shared.devices.lock() {
                                    if let Some(device) = devices.get_mut(&device_id) {
                                        device.acked.insert(record.to_string());
                                    }
                                }
                            }
                        }
                        kind if FROM_PHONE.contains(&kind) => {
                            if phone_window.elapsed() >= Duration::from_secs(1) {
                                phone_window = Instant::now();
                                phone_messages = 0;
                            }
                            phone_messages += 1;
                            if phone_messages <= MAX_PHONE_MESSAGES_PER_SECOND {
                                shared.emit(json!({ "kind": "message", "deviceId": device_id, "message": request }));
                            }
                        }
                        _ => {}
                    }
                }
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                _ => {}
                }
            },
            outgoing = rx.recv() => match outgoing {
                Some(text) => { if !send_within(&mut writer, Message::Text(text.to_string())).await { break; } }
                None => break,
            },
            changed = frames.changed() => {
                if changed.is_err() { break; }
                let frame = frames.borrow_and_update().clone();
                if let Some(frame) = frame {
                    if !send_within(&mut writer, Message::Binary(frame.to_vec())).await { break; }
                }
            }
            _ = heartbeat.tick() => {
                // Tres latidos sin nada del celular (ni el Pong): se lo da por cortado.
                if last_heard.elapsed() >= shared.heartbeat * 3 { break; }
                if !send_within(&mut writer, Message::Ping(Vec::new())).await { break; }
            }
            _ = std::future::ready(()), if transfer.is_some() => {
                let Some(current) = transfer.as_mut() else { continue };
                match current.file.read(&mut buffer) {
                    Ok(0) => {
                        let end = json!({ "type": "file-end", "fileId": current.id }).to_string();
                        transfer = None;
                        if !send_within(&mut writer, Message::Text(end)).await { break; }
                    }
                    Ok(read) => {
                        if !send_within(&mut writer, Message::Binary(buffer[..read].to_vec())).await { break; }
                    }
                    // Un error de lectura no se presenta como archivo completo.
                    Err(_) => {
                        let error = json!({ "type": "file-error", "fileId": current.id }).to_string();
                        transfer = None;
                        if !send_within(&mut writer, Message::Text(error)).await { break; }
                    }
                }
            }
        }
    }
    disconnect(&shared, &device_id, conn_id);
}

/// La conexión terminó. Si no la reemplazó otra del mismo celular, queda esperando que vuelva.
fn disconnect(shared: &Shared, device_id: &str, conn_id: u64) {
    let name = {
        let Ok(mut devices) = shared.devices.lock() else {
            return;
        };
        let Some(device) = devices.get_mut(device_id) else {
            return;
        };
        if device.conn.as_ref().map(|conn| conn.id) != Some(conn_id) {
            return;
        }
        device.conn = None;
        device.disconnected_at = Some(Instant::now());
        device.name.clone()
    };
    if *shared.shutdown.borrow() {
        return;
    }
    shared.emit(
        json!({ "kind": "device", "state": "disconnected", "deviceId": device_id, "name": name }),
    );
}

/// Nombre de archivo HLS permitido: la lista, el inicio y los segmentos numerados.
fn hls_file_allowed(name: &str) -> bool {
    name == super::live_recorder::HLS_PLAYLIST
        || name == "init.mp4"
        || name
            .strip_prefix("live")
            .and_then(|rest| rest.strip_suffix(".m4s"))
            .is_some_and(|n| (1..=9).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_digit()))
}

/// Servidor HTTP mínimo para el video en vivo: solo `GET`/`HEAD` de
/// `/live/<ficha>/<archivo>` de la captura compartida ahora.
async fn serve_http(shared: Arc<Shared>, mut stream: TcpStream) {
    let mut head = Vec::with_capacity(1024);
    let mut chunk = [0_u8; 1024];
    let read_head = async {
        while !head.windows(4).any(|w| w == b"\r\n\r\n") {
            let read = stream.read(&mut chunk).await.ok()?;
            if read == 0 || head.len() + read > 8 * 1024 {
                return None;
            }
            head.extend_from_slice(&chunk[..read]);
        }
        Some(())
    };
    if timeout(Duration::from_secs(10), read_head)
        .await
        .ok()
        .flatten()
        .is_none()
    {
        return;
    }
    let text = String::from_utf8_lossy(&head);
    let mut parts = text.lines().next().unwrap_or_default().split(' ');
    let (method, target) = (
        parts.next().unwrap_or_default(),
        parts.next().unwrap_or_default(),
    );
    let found = (method == "GET" || method == "HEAD")
        .then(|| {
            let mut segments = target.split('?').next()?.strip_prefix("/live/")?.split('/');
            let (token, file) = (segments.next()?, segments.next()?);
            if segments.next().is_some() || !hls_file_allowed(file) {
                return None;
            }
            let video = shared.video.lock().ok()?;
            let video = video
                .as_ref()
                .filter(|video| same_secret(&video.token, token))?;
            Some((video.dir.join(file), file.to_string()))
        })
        .flatten();
    // Leer el segmento del disco bloquea: fuera del hilo de la sala.
    let found = match found {
        Some((path, file)) => tokio::task::spawn_blocking(move || std::fs::read(path).ok().map(|bytes| (bytes, file)))
            .await
            .ok()
            .flatten(),
        None => None,
    };
    let response = match found {
        Some((bytes, file)) => {
            let (kind, cache) = if file.ends_with(".m3u8") {
                ("application/vnd.apple.mpegurl", "no-cache")
            } else if file.ends_with(".m4s") {
                ("video/iso.segment", "max-age=3600")
            } else {
                ("video/mp4", "max-age=3600")
            };
            let mut response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: {cache}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
                bytes.len()
            )
            .into_bytes();
            if method == "GET" {
                response.extend_from_slice(&bytes);
            }
            response
        }
        None => {
            b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec()
        }
    };
    let _ = timeout(SEND_TIMEOUT, stream.write_all(&response)).await;
    let _ = timeout(SEND_TIMEOUT, stream.shutdown()).await;
}

fn trusted_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join("celulares-de-confianza.json"))
}

#[tauri::command]
pub async fn local_room_start(
    app: tauri::AppHandle,
    room: State<'_, Arc<LocalRoom>>,
) -> Result<RoomInfo, String> {
    let emitter = app.clone();
    room.start(RoomOptions {
        emit: Arc::new(move |value| {
            let _ = emitter.emit("local-room", value);
        }),
        trusted_path: trusted_path(&app),
        name: computer_name(),
        grace: RECONNECT_GRACE,
        discovery_port: DISCOVERY_PORT,
        heartbeat: HEARTBEAT,
    })
    .await
}

#[tauri::command]
pub async fn local_room_stop(room: State<'_, Arc<LocalRoom>>) -> Result<(), String> {
    let files = room.stop()?;
    // Borrar varios MP4 puede tardar: no en el hilo de la app.
    let _ = tokio::task::spawn_blocking(move || cleanup_share_dirs(&files)).await;
    Ok(())
}

#[tauri::command]
pub fn local_room_info(room: State<'_, Arc<LocalRoom>>) -> Result<Option<RoomInfo>, String> {
    room.info()
}

#[tauri::command]
pub fn local_room_publish(event: Value, room: State<'_, Arc<LocalRoom>>) -> Result<(), String> {
    room.publish(event)
}

#[tauri::command]
pub async fn local_room_send(
    message: Value,
    to: Option<String>,
    except: Option<String>,
    room: State<'_, Arc<LocalRoom>>,
) -> Result<(), String> {
    room.send(message, to, except)
}

#[tauri::command]
pub async fn local_room_live_start(
    source: Value,
    source_id: Option<String>,
    room: State<'_, Arc<LocalRoom>>,
) -> Result<(), String> {
    room.live_start(source, source_id)
}

#[tauri::command]
pub async fn local_room_live_stop(room: State<'_, Arc<LocalRoom>>) -> Result<(), String> {
    room.live_stop()
}

#[tauri::command]
pub async fn local_room_video_start(
    timeline_id: String,
    source_id: String,
    room: State<'_, Arc<LocalRoom>>,
) -> Result<(), String> {
    room.video_start(timeline_id, source_id).await
}

#[tauri::command]
pub async fn local_room_video_stop(
    timeline_id: String,
    room: State<'_, Arc<LocalRoom>>,
) -> Result<(), String> {
    room.video_stop(&timeline_id)
}

#[tauri::command]
pub async fn local_room_share(
    clips: Value,
    files: Vec<SharedFile>,
    room: State<'_, Arc<LocalRoom>>,
) -> Result<String, String> {
    room.share(clips, files)
}

#[tauri::command]
pub async fn local_room_forget_devices(
    app: tauri::AppHandle,
    room: State<'_, Arc<LocalRoom>>,
) -> Result<(), String> {
    LocalRoom::forget_devices(trusted_path(&app).as_deref(), Some(room.inner().as_ref()))
}

#[cfg(test)]
mod tests;
