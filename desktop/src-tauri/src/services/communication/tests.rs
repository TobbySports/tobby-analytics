use super::*;
use futures_util::stream::SplitStream;
use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};

type Phone = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// Sala de prueba: guarda lo que avisa a la app, espera poco a los celulares que se cortan y
/// se anuncia en un puerto propio.
async fn room_with(
    grace: Duration,
    trusted: Option<PathBuf>,
    discovery_port: u16,
) -> (LocalRoom, RoomInfo, Arc<Mutex<Vec<Value>>>) {
    room_full(grace, trusted, discovery_port, HEARTBEAT).await
}

async fn room_full(
    grace: Duration,
    trusted: Option<PathBuf>,
    discovery_port: u16,
    heartbeat: Duration,
) -> (LocalRoom, RoomInfo, Arc<Mutex<Vec<Value>>>) {
    let events = Arc::new(Mutex::new(Vec::new()));
    let sink = events.clone();
    let room = LocalRoom::default();
    let info = room
        .start(RoomOptions {
            emit: Arc::new(move |value| sink.lock().unwrap().push(value)),
            trusted_path: trusted,
            name: "PC de prueba".into(),
            grace,
            discovery_port,
            heartbeat,
        })
        .await
        .unwrap();
    (room, info, events)
}

async fn room() -> (LocalRoom, RoomInfo, Arc<Mutex<Vec<Value>>>) {
    room_with(Duration::from_secs(60), None, 0).await
}

async fn connect(info: &RoomInfo) -> Phone {
    connect_async(format!("ws://127.0.0.1:{}", info.port))
        .await
        .unwrap()
        .0
}

async fn send(phone: &mut Phone, value: Value) {
    phone.send(Message::Text(value.to_string())).await.unwrap();
}

/// Siguiente mensaje de texto (salta cuadros binarios).
async fn next_text(phone: &mut Phone) -> Value {
    loop {
        match timeout(Duration::from_secs(3), phone.next())
            .await
            .expect("sin respuesta")
            .unwrap()
            .unwrap()
        {
            Message::Text(text) => return serde_json::from_str(&text).unwrap(),
            Message::Close(_) => panic!("la sala cerró la conexión"),
            _ => {}
        }
    }
}

/// Empareja con el código y devuelve el `ready`.
async fn paired(info: &RoomInfo, device: &str) -> (Phone, Value) {
    let mut phone = connect(info).await;
    send(&mut phone, json!({ "type": "pair", "protocol": 2, "deviceId": device, "name": "Pixel", "code": info.code })).await;
    let ready = next_text(&mut phone).await;
    assert_eq!(ready["type"], "ready", "{ready}");
    (phone, ready)
}

async fn wait_for(events: &Arc<Mutex<Vec<Value>>>, check: impl Fn(&Value) -> bool) -> Value {
    for _ in 0..400 {
        if let Some(found) = events.lock().unwrap().iter().find(|v| check(v)).cloned() {
            return found;
        }
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    panic!("no llegó el aviso esperado: {:?}", events.lock().unwrap());
}

#[tokio::test]
async fn empareja_con_codigo_y_despues_entra_con_la_ficha() {
    let dir = crate::state::test_support::temp_dir();
    let trusted = dir.join("confianza.json");
    let (room, info, events) = room_with(Duration::from_secs(60), Some(trusted.clone()), 0).await;
    // Código incorrecto.
    let mut wrong = connect(&info).await;
    send(
        &mut wrong,
        json!({ "type": "pair", "deviceId": "tel-1", "code": "incorrecto" }),
    )
    .await;
    let denied = next_text(&mut wrong).await;
    assert_eq!(denied["type"], "denied");
    // Código correcto (en minúsculas también vale).
    let mut phone = connect(&info).await;
    send(&mut phone, json!({ "type": "pair", "deviceId": "tel-1", "name": "Pixel\u{7}  7", "code": info.code.to_lowercase() })).await;
    let ready = next_text(&mut phone).await;
    assert_eq!(ready["type"], "ready");
    assert_eq!(ready["protocol"], PROTOCOL);
    assert_eq!(ready["name"], "PC de prueba");
    let token = ready["token"].as_str().unwrap().to_string();
    assert_eq!(token.len(), 32);
    let connected = wait_for(&events, |v| v["state"] == "connected").await;
    assert_eq!(connected["name"], "Pixel  7");
    // En el archivo va su huella: copiarlo no sirve para entrar.
    let saved = std::fs::read_to_string(&trusted).unwrap();
    assert!(!saved.contains(&token) && saved.contains(&fingerprint(&token)));
    // Un archivo de una versión anterior, con la ficha en claro, sigue valiendo y se convierte.
    std::fs::write(&trusted, saved.replace(&fingerprint(&token), &token)).unwrap();
    assert_eq!(read_trusted(&trusted).unwrap()["tel-1"].token, fingerprint(&token));
    assert_eq!(std::fs::read_to_string(&trusted).unwrap(), saved);
    drop(phone);
    room.stop().unwrap();

    // Otra sala (otro código): el celular de confianza entra con su ficha, sin código.
    let (room, info, _) = room_with(Duration::from_secs(60), Some(trusted.clone()), 0).await;
    let mut phone = connect(&info).await;
    send(
        &mut phone,
        json!({ "type": "pair", "deviceId": "tel-1", "token": token }),
    )
    .await;
    assert_eq!(next_text(&mut phone).await["type"], "ready");
    // La ficha de otro dispositivo no sirve.
    let mut other = connect(&info).await;
    send(
        &mut other,
        json!({ "type": "pair", "deviceId": "tel-2", "token": token }),
    )
    .await;
    assert_eq!(next_text(&mut other).await["type"], "denied");
    // Olvidar: la ficha deja de servir.
    LocalRoom::forget_devices(Some(&trusted), Some(&room)).unwrap();
    assert!(!trusted.exists());
    let mut again = connect(&info).await;
    send(
        &mut again,
        json!({ "type": "pair", "deviceId": "tel-1", "token": token }),
    )
    .await;
    assert_eq!(next_text(&mut again).await["type"], "denied");
    room.stop().unwrap();
}

#[tokio::test]
async fn rechaza_una_direccion_tras_cinco_intentos_fallidos() {
    let (room, info, _) = room().await;
    for _ in 0..MAX_FAILED_PAIRS {
        let mut phone = connect(&info).await;
        send(
            &mut phone,
            json!({ "type": "pair", "deviceId": "x", "code": "000000000000" }),
        )
        .await;
        assert_eq!(next_text(&mut phone).await["type"], "denied");
    }
    // Ni con el código correcto: se corta sin responder.
    let mut phone = connect_async(format!("ws://127.0.0.1:{}", info.port)).await;
    if let Ok((phone, _)) = phone.as_mut() {
        let _ = phone
            .send(Message::Text(
                json!({ "type": "pair", "deviceId": "x", "code": info.code }).to_string(),
            ))
            .await;
        let reply = timeout(Duration::from_secs(2), phone.next())
            .await
            .ok()
            .flatten();
        assert!(!matches!(reply, Some(Ok(Message::Text(_)))), "{reply:?}");
    }
    room.stop().unwrap();
}

#[tokio::test]
async fn un_mensaje_enorme_antes_de_emparejar_corta_la_conexion() {
    let (room, info, _) = room().await;
    let mut phone = connect(&info).await;
    let huge = "x".repeat(MAX_INCOMING_BYTES + 10);
    let _ = phone.send(Message::Text(huge)).await;
    let reply = timeout(Duration::from_secs(3), phone.next()).await.unwrap();
    assert!(!matches!(reply, Some(Ok(Message::Text(_)))), "{reply:?}");
    assert_eq!(room.info().unwrap().unwrap().clients, 0);
    room.stop().unwrap();
}

#[tokio::test]
async fn relevo_de_datos_en_los_dos_sentidos_sin_eco() {
    let (room, info, events) = room().await;
    let (mut a, _) = paired(&info, "tel-a").await;
    let (mut b, _) = paired(&info, "tel-b").await;
    assert_eq!(room.info().unwrap().unwrap().clients, 2);
    // A uno solo.
    room.send(
        json!({ "type": "start-data-streaming", "timelineId": "t1", "n": 1 }),
        Some("tel-b".into()),
        None,
    )
    .unwrap();
    assert_eq!(next_text(&mut b).await["n"], 1);
    // A todos menos el que originó el cambio.
    room.send(
        json!({ "type": "update-data", "timelineId": "t1", "n": 2 }),
        None,
        Some("tel-b".into()),
    )
    .unwrap();
    assert_eq!(next_text(&mut a).await["n"], 2);
    room.send(
        json!({ "type": "update-data", "timelineId": "t1", "n": 3 }),
        None,
        None,
    )
    .unwrap();
    assert_eq!(next_text(&mut a).await["n"], 3);
    assert_eq!(next_text(&mut b).await["n"], 3, "b no debía recibir el 2");
    // Tipos que la app no puede mandar.
    assert!(room.send(json!({ "type": "closed" }), None, None).is_err());
    assert!(room.send(json!({ "type": "ready" }), None, None).is_err());
    // Del celular a la app: solo los tipos permitidos.
    send(&mut a, json!({ "type": "hackear" })).await;
    send(
        &mut a,
        json!({ "type": "update-data", "timelineId": "t1", "transactionId": "x1" }),
    )
    .await;
    let message = wait_for(&events, |v| v["kind"] == "message").await;
    assert_eq!(message["deviceId"], "tel-a");
    assert_eq!(message["message"]["transactionId"], "x1");
    assert_eq!(
        events
            .lock()
            .unwrap()
            .iter()
            .filter(|v| v["kind"] == "message")
            .count(),
        1
    );
    room.stop().unwrap();
    assert_eq!(next_text(&mut a).await["type"], "closed");
}

#[tokio::test]
async fn un_celular_que_vuelve_reemplaza_su_conexion_y_recibe_lo_pendiente() {
    // El plazo para volver tiene que dar tiempo tambien en un equipo cargado.
    let (room, info, events) = room_with(Duration::from_secs(2), None, 0).await;
    let (mut phone, ready) = paired(&info, "tel-1").await;
    let token = ready["token"].as_str().unwrap().to_string();
    let dir = crate::state::test_support::temp_dir();
    let path = dir.join("Gol.mp4");
    std::fs::write(&path, b"mp4").unwrap();
    let first = room
        .share(
            json!([{ "fileId": "c1", "fileName": "Gol.mp4" }]),
            vec![SharedFile {
                id: "c1".into(),
                path: path.to_string_lossy().into(),
            }],
        )
        .unwrap();
    let shared = next_text(&mut phone).await;
    assert_eq!(shared["recordId"], first.as_str());
    assert_eq!(shared["clips"][0]["size"], 3);
    send(
        &mut phone,
        json!({ "type": "clips-received", "recordId": first }),
    )
    .await;
    // Se corta; mientras tanto se comparte otro envío y empieza el vivo.
    tokio::time::sleep(Duration::from_millis(100)).await;
    drop(phone);
    wait_for(&events, |v| v["state"] == "disconnected").await;
    let second = room
        .share(
            json!([{ "fileId": "c2", "fileName": "Gol 2.mp4" }]),
            vec![SharedFile {
                id: "c2".into(),
                path: path.to_string_lossy().into(),
            }],
        )
        .unwrap();
    room.live_start(json!({ "width": 640 }), None).unwrap();
    assert_eq!(
        room.info().unwrap().unwrap().devices.len(),
        1,
        "sigue en la lista durante la espera"
    );
    // Vuelve dentro del plazo: no es «conectado» nuevo y recibe el vivo y el envío pendiente.
    let mut phone = connect(&info).await;
    send(
        &mut phone,
        json!({ "type": "pair", "deviceId": "tel-1", "token": token }),
    )
    .await;
    assert_eq!(next_text(&mut phone).await["type"], "ready");
    assert_eq!(next_text(&mut phone).await["type"], "live-start");
    let pending = next_text(&mut phone).await;
    assert_eq!(
        pending["recordId"],
        second.as_str(),
        "el confirmado no se reenvía"
    );
    wait_for(&events, |v| v["state"] == "reconnected").await;
    // Una segunda conexión del mismo celular cierra la primera, sin avisar «desconectado».
    let disconnects = events
        .lock()
        .unwrap()
        .iter()
        .filter(|v| v["state"] == "disconnected")
        .count();
    let mut duplicate = connect(&info).await;
    send(
        &mut duplicate,
        json!({ "type": "pair", "deviceId": "tel-1", "token": token }),
    )
    .await;
    assert_eq!(next_text(&mut duplicate).await["type"], "ready");
    let closed = timeout(Duration::from_secs(2), async {
        loop {
            match phone.next().await {
                None | Some(Err(_)) | Some(Ok(Message::Close(_))) => break,
                _ => {}
            }
        }
    })
    .await;
    assert!(closed.is_ok(), "la conexión vieja tenía que cerrarse");
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(
        events
            .lock()
            .unwrap()
            .iter()
            .filter(|v| v["state"] == "disconnected")
            .count(),
        disconnects
    );
    assert_eq!(room.info().unwrap().unwrap().clients, 1);
    // Se va y no vuelve: pasado el plazo, «perdido» y fuera de la lista.
    drop(duplicate);
    wait_for(&events, |v| v["state"] == "lost").await;
    assert!(room.info().unwrap().unwrap().devices.is_empty());
    room.stop().unwrap();
}

#[tokio::test]
async fn manda_el_archivo_por_partes_sin_frenar_los_demas_mensajes() {
    let (room, info, _) = room().await;
    let (mut phone, _) = paired(&info, "tel-1").await;
    let dir = crate::state::test_support::temp_dir();
    let path = dir.join("Gol - 1.mp4");
    let bytes: Vec<u8> = (0..1_200_000).map(|i| (i % 251) as u8).collect();
    std::fs::write(&path, &bytes).unwrap();
    room.share(
        json!([{ "fileId": "clip-1", "fileName": "Gol - 1.mp4" }]),
        vec![SharedFile {
            id: "clip-1".into(),
            path: path.to_string_lossy().into(),
        }],
    )
    .unwrap();
    assert_eq!(next_text(&mut phone).await["clips"][0]["size"], 1_200_000);
    assert!(room
        .share(
            json!([]),
            vec![SharedFile {
                id: "x".into(),
                path: dir.join("no-existe.mp4").to_string_lossy().into()
            }]
        )
        .is_err());
    // Retomar desde el byte 100 000; a mitad de la descarga llega un evento.
    send(
        &mut phone,
        json!({ "type": "get-file", "fileId": "clip-1", "offset": 100_000 }),
    )
    .await;
    let start = next_text(&mut phone).await;
    assert_eq!(start["type"], "file-start");
    assert_eq!(start["size"], 1_200_000);
    room.send(json!({ "type": "update-data", "n": 7 }), None, None)
        .unwrap();
    let mut received = Vec::new();
    let mut saw_update_before_end = false;
    loop {
        match timeout(Duration::from_secs(3), phone.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap()
        {
            Message::Binary(chunk) => received.extend_from_slice(&chunk),
            Message::Text(text) if text.contains("update-data") => saw_update_before_end = true,
            Message::Text(text) => {
                assert!(text.contains("file-end"), "{text}");
                break;
            }
            _ => {}
        }
    }
    assert!(saw_update_before_end, "el evento quedó detrás del archivo");
    assert_eq!(received, bytes[100_000..]);
    send(
        &mut phone,
        json!({ "type": "get-file", "fileId": "otro", "offset": 0 }),
    )
    .await;
    assert_eq!(next_text(&mut phone).await["type"], "file-error");
    room.stop().unwrap();
}

#[tokio::test]
async fn el_vivo_manda_siempre_el_ultimo_cuadro() {
    let (room, info, _) = room().await;
    let (mut phone, _) = paired(&info, "tel-1").await;
    room.live_start(json!({ "width": 1280, "height": 720, "fps": 10 }), None)
        .unwrap();
    assert_eq!(next_text(&mut phone).await["type"], "live-start");
    // Tres cuadros seguidos: puede perderse alguno, pero el último llega y llega entero.
    for n in 1..=3_u8 {
        room.live_frame(&[0xff, 0xd8, n, 0xff, 0xd9]).unwrap();
    }
    let mut last = 0;
    while last != 3 {
        match timeout(Duration::from_secs(2), phone.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap()
        {
            Message::Binary(bytes) => {
                assert!(bytes.starts_with(LIVE_FRAME_PREFIX));
                last = bytes[LIVE_FRAME_PREFIX.len() + 2];
            }
            other => panic!("{other:?}"),
        }
    }
    assert!(room.live_frame(&[]).is_err());
    room.live_stop().unwrap();
    assert_eq!(next_text(&mut phone).await["type"], "live-stop");
    room.stop().unwrap();
}

/// GET por TCP simple; devuelve el estado y el cuerpo.
async fn http_get(port: u16, path: &str) -> (u16, Vec<u8>) {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    stream
        .write_all(format!("GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes())
        .await
        .unwrap();
    let mut response = Vec::new();
    stream.read_to_end(&mut response).await.unwrap();
    let split = response.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    let status = String::from_utf8_lossy(&response[9..12]).parse().unwrap();
    (status, response[split + 4..].to_vec())
}

#[tokio::test]
async fn sirve_el_video_hls_solo_con_la_ficha_y_archivos_validos() {
    let (room, info, _) = room().await;
    let (mut phone, _) = paired(&info, "tel-1").await;
    let dir = crate::state::test_support::temp_dir();
    std::fs::write(dir.join("live.m3u8"), "#EXTM3U\n").unwrap();
    std::fs::write(dir.join("live0.m4s"), b"segmento").unwrap();
    std::fs::write(dir.join("secreto.txt"), b"no").unwrap();
    room.video_start_from("t1".into(), dir.clone()).unwrap();
    let started = next_text(&mut phone).await;
    assert_eq!(started["type"], "start-video-streaming");
    assert_eq!(started["port"], info.http_port);
    let path = started["path"].as_str().unwrap().to_string();
    let (status, body) = http_get(info.http_port, &path).await;
    assert_eq!((status, body), (200, b"#EXTM3U\n".to_vec()));
    let segment = path.replace("live.m3u8", "live0.m4s");
    assert_eq!(
        http_get(info.http_port, &segment).await,
        (200, b"segmento".to_vec())
    );
    // Otra ficha, otro archivo, o salir de la carpeta: nada.
    assert_eq!(
        http_get(info.http_port, "/live/0000/live.m3u8").await.0,
        404
    );
    assert_eq!(
        http_get(info.http_port, &path.replace("live.m3u8", "secreto.txt"))
            .await
            .0,
        404
    );
    assert_eq!(
        http_get(
            info.http_port,
            &path.replace("live.m3u8", "..%2Fsecreto.txt")
        )
        .await
        .0,
        404
    );
    assert_eq!(
        http_get(info.http_port, &format!("{path}/../secreto.txt"))
            .await
            .0,
        404
    );
    // Quien entra tarde recibe el video en curso.
    let (mut late, _) = paired(&info, "tel-2").await;
    assert_eq!(next_text(&mut late).await["type"], "start-video-streaming");
    // Detener otra secuencia no hace nada; la propia, sí.
    room.video_stop("otra").unwrap();
    room.video_stop("t1").unwrap();
    assert_eq!(next_text(&mut phone).await["type"], "stop-video-streaming");
    assert_eq!(http_get(info.http_port, &path).await.0, 404);
    room.stop().unwrap();
}

#[tokio::test]
async fn se_anuncia_por_multicast_sin_el_codigo() {
    use socket2::{Domain, Protocol, Socket, Type};
    let port = 47_000 + (rand::random::<u16>() % 1000);
    let socket = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)).unwrap();
    socket.set_reuse_address(true).unwrap();
    socket
        .bind(&SocketAddr::from(SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, port)).into())
        .unwrap();
    let interfaces = local_ipv4s();
    for ip in interfaces.iter().copied().chain([Ipv4Addr::UNSPECIFIED]) {
        let _ = socket.join_multicast_v4(&DISCOVERY_GROUP, &ip);
    }
    let socket: UdpSocket = socket.into();
    socket
        .set_read_timeout(Some(std::time::Duration::from_secs(4)))
        .unwrap();
    let (room, info, _) = room_with(Duration::from_secs(60), None, port).await;
    let received = tokio::task::spawn_blocking(move || {
        let mut buffer = [0_u8; 2048];
        socket
            .recv_from(&mut buffer)
            .ok()
            .map(|(n, _)| buffer[..n].to_vec())
    })
    .await
    .unwrap();
    let Some(received) = received else {
        // Sin interfaz de red con multicast (algunos entornos de CI): no se puede comprobar.
        eprintln!("multicast no disponible en este equipo");
        room.stop().unwrap();
        return;
    };
    let announce: Value = serde_json::from_slice(&received).unwrap();
    assert_eq!(announce["type"], "tobby-room");
    assert_eq!(announce["port"], info.port);
    assert_eq!(announce["roomId"], info.room_id.as_str());
    assert!(
        !String::from_utf8_lossy(&received).contains(&info.code),
        "el código no viaja en el anuncio"
    );
    room.stop().unwrap();
}

#[tokio::test]
async fn corta_al_celular_que_no_responde_al_latido() {
    let (room, info, events) =
        room_full(Duration::from_secs(60), None, 0, Duration::from_millis(150)).await;
    // Uno que lee (y por eso contesta los Ping) y otro que nunca vuelve a leer.
    let (mut alive, _) = paired(&info, "vivo").await;
    let (silent, _) = paired(&info, "mudo").await;
    let reader = tokio::spawn(async move { while let Some(Ok(_)) = alive.next().await {} });
    let lost = wait_for(&events, |v| v["state"] == "disconnected").await;
    assert_eq!(lost["deviceId"], "mudo");
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(
        room.info().unwrap().unwrap().clients,
        1,
        "el que contesta sigue conectado"
    );
    drop(silent);
    room.stop().unwrap();
    let _ = reader.await;
}

#[tokio::test]
async fn limita_los_intentos_de_emparejar_en_paralelo_desde_una_direccion() {
    let (room, info, _) = room().await;
    // Tres conexiones a medio emparejar ocupan el cupo de esta dirección...
    let mut waiting = Vec::new();
    for _ in 0..MAX_UNPAIRED_PER_IP {
        waiting.push(connect(&info).await);
    }
    // ...y la cuarta se corta sin llegar a probar un código.
    let extra = connect_async(format!("ws://127.0.0.1:{}", info.port)).await;
    if let Ok((mut extra, _)) = extra {
        let _ = extra
            .send(Message::Text(
                json!({ "type": "pair", "deviceId": "x", "code": info.code }).to_string(),
            ))
            .await;
        let reply = timeout(Duration::from_secs(2), extra.next())
            .await
            .ok()
            .flatten();
        assert!(!matches!(reply, Some(Ok(Message::Text(_)))), "{reply:?}");
    }
    // Al terminar uno de los intentos, vuelve a haber lugar.
    let mut first = waiting.remove(0);
    send(
        &mut first,
        json!({ "type": "pair", "deviceId": "tel-1", "code": info.code }),
    )
    .await;
    assert_eq!(next_text(&mut first).await["type"], "ready");
    let (_, ready) = paired(&info, "tel-2").await;
    assert_eq!(ready["type"], "ready");
    room.stop().unwrap();
}

#[tokio::test]
async fn olvidar_corta_a_los_conectados_y_los_anonimos_no_se_guardan() {
    let dir = crate::state::test_support::temp_dir();
    let trusted = dir.join("confianza.json");
    let (room, info, events) = room_with(Duration::from_secs(60), Some(trusted.clone()), 0).await;
    let (mut phone, _) = paired(&info, "tel-1").await;
    // Un cliente del protocolo 1, sin identificador: entra, pero sin ficha ni registro.
    let mut simple = connect(&info).await;
    send(&mut simple, json!({ "type": "pair", "code": info.code })).await;
    let ready = next_text(&mut simple).await;
    assert_eq!(ready["type"], "ready");
    assert_eq!(ready["token"], "");
    let saved = std::fs::read_to_string(&trusted).unwrap();
    assert!(
        saved.contains("tel-1") && !saved.contains("anonimo"),
        "{saved}"
    );
    LocalRoom::forget_devices(Some(&trusted), Some(&room)).unwrap();
    let closed = timeout(Duration::from_secs(2), async {
        loop {
            match phone.next().await {
                None | Some(Err(_)) | Some(Ok(Message::Close(_))) => break,
                _ => {}
            }
        }
    })
    .await;
    assert!(closed.is_ok(), "olvidar tenía que cortar al conectado");
    wait_for(&events, |v| {
        v["state"] == "disconnected" && v["deviceId"] == "tel-1"
    })
    .await;
    room.stop().unwrap();
}

#[tokio::test]
async fn apagar_live_retira_tambien_el_video() {
    let (room, info, _) = room().await;
    let (mut phone, _) = paired(&info, "tel-1").await;
    let dir = crate::state::test_support::temp_dir();
    std::fs::write(
        dir.join("live.m3u8"),
        "#EXTM3U
",
    )
    .unwrap();
    room.live_start(json!({ "width": 640 }), None).unwrap();
    assert_eq!(next_text(&mut phone).await["type"], "live-start");
    room.video_start_from("t1".into(), dir).unwrap();
    let started = next_text(&mut phone).await;
    let path = started["path"].as_str().unwrap().to_string();
    assert_eq!(http_get(info.http_port, &path).await.0, 200);
    // Apagar «Compartir Live»: el celular recibe los dos cortes y la ficha deja de valer.
    room.live_stop().unwrap();
    assert_eq!(next_text(&mut phone).await["type"], "live-stop");
    let stopped = next_text(&mut phone).await;
    assert_eq!(stopped["type"], "stop-video-streaming");
    assert_eq!(stopped["timelineId"], "t1");
    assert_eq!(http_get(info.http_port, &path).await.0, 404);
    // Quien entra después ya no recibe el video.
    let (mut late, _) = paired(&info, "tel-2").await;
    room.send(
        json!({ "type": "update-data", "n": 1 }),
        Some("tel-2".into()),
        None,
    )
    .unwrap();
    assert_eq!(next_text(&mut late).await["type"], "update-data");
    room.stop().unwrap();
}

#[tokio::test]
async fn un_celular_no_pasa_mas_de_n_mensajes_por_segundo_ni_confirma_envios_inexistentes() {
    let (room, info, events) = room().await;
    let (mut phone, _) = paired(&info, "tel-1").await;
    for n in 0..(MAX_PHONE_MESSAGES_PER_SECOND + 10) {
        send(
            &mut phone,
            json!({ "type": "update-data", "timelineId": "t1", "n": n }),
        )
        .await;
    }
    send(
        &mut phone,
        json!({ "type": "clips-received", "recordId": "no-existe" }),
    )
    .await;
    tokio::time::sleep(Duration::from_millis(400)).await;
    let passed = events
        .lock()
        .unwrap()
        .iter()
        .filter(|v| v["kind"] == "message")
        .count();
    assert_eq!(passed, MAX_PHONE_MESSAGES_PER_SECOND as usize);
    let shared = room.shared().unwrap();
    assert!(shared.devices.lock().unwrap()["tel-1"].acked.is_empty());
    room.stop().unwrap();
}

#[tokio::test]
async fn cerrar_la_sala_borra_solo_las_carpetas_de_sus_clips() {
    let (room, info, _) = room().await;
    let (_phone, _) = paired(&info, "tel-1").await;
    let base = std::env::temp_dir();
    let mine = base.join(format!("{SHARE_DIR_PREFIX}prueba-mia-{}", random_hex(4)));
    let other = base.join(format!("{SHARE_DIR_PREFIX}prueba-otra-{}", random_hex(4)));
    std::fs::create_dir_all(&mine).unwrap();
    std::fs::create_dir_all(&other).unwrap();
    std::fs::write(mine.join("Gol.mp4"), b"mp4").unwrap();
    room.share(
        json!([{ "fileId": "c1", "fileName": "Gol.mp4" }]),
        vec![SharedFile {
            id: "c1".into(),
            path: mine.join("Gol.mp4").to_string_lossy().into(),
        }],
    )
    .unwrap();
    let files = room.stop().unwrap();
    cleanup_share_dirs(&files);
    assert!(
        !mine.exists(),
        "la carpeta de los clips de la sala se borra"
    );
    assert!(other.exists(), "una exportación en curso no se toca");
    let _ = std::fs::remove_dir_all(other);
}

#[test]
fn nombres_de_archivo_hls_permitidos() {
    for ok in ["live.m3u8", "init.mp4", "live0.m4s", "live123456789.m4s"] {
        assert!(hls_file_allowed(ok), "{ok}");
    }
    for bad in [
        "",
        "live.m4s",
        "live1234567890.m4s",
        "live-1.m4s",
        "../live0.m4s",
        "live0.m4s/",
        "other.mp4",
        "live0.ts",
    ] {
        assert!(!hls_file_allowed(bad), "{bad}");
    }
    assert!(same_secret("abc", "abc"));
    assert!(!same_secret("abc", "abd"));
    assert!(!same_secret("abc", "abcd"));
    assert!(valid_device_id("pixel-7_a.b"));
    assert!(!valid_device_id(""));
    assert!(!valid_device_id("con espacio"));
    assert_eq!(clean_name(Some("  ")), "Celular");
}

#[allow(dead_code)]
fn _tipos(_: SplitStream<Phone>) {}

/// JSON que desbordaba la pila de `serde_json` hasta 1.0.156 (RUSTSEC-2026-0650) y cerraba la app.
fn deeply_nested(layers: usize) -> String {
    let mut nested = "1".to_string();
    for _ in 0..layers {
        let text = format!("{}{nested}{}", "[".repeat(120), "]".repeat(120))
            .replace('\\', "\\u005c")
            .replace('"', "\\u0022");
        nested = format!(r#"{{"$serde_json::private::RawValue":"{text}"}}"#);
    }
    nested
}

#[tokio::test]
async fn un_mensaje_muy_anidado_no_cierra_la_app() {
    let (room, info, _) = room().await;
    // Sin emparejar: ni se mira.
    let mut stranger = connect(&info).await;
    stranger.send(Message::Text(deeply_nested(60))).await.unwrap();
    assert_eq!(next_text(&mut stranger).await["type"], "denied");
    // Emparejado: se descarta y la sala sigue respondiendo.
    let (mut phone, _) = paired(&info, "tel-1").await;
    phone.send(Message::Text(deeply_nested(60))).await.unwrap();
    send(&mut phone, json!({ "type": "get-file", "fileId": "no-existe" })).await;
    assert_eq!(next_text(&mut phone).await["type"], "file-error");
    room.stop().unwrap();
}
