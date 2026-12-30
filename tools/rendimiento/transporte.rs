//! Ensayo aislado. Mismo formato y confirmaciones que frame_socket, sin Tauri ni render.
use std::{
    io::{Read, Write},
    net::TcpListener,
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use tungstenite::Message;

const SIZE: usize = 1280 * 720 * 3 / 2;
const N: usize = 180;

fn main() {
    let mut args = std::env::args().skip(1);
    let ffmpeg = args.next().unwrap();
    let mode = args.next().unwrap();
    let mut sample = vec![0; SIZE];
    std::io::stdin().read_exact(&mut sample).unwrap();
    let mut encoder = (mode != "canal").then(|| {
        Command::new(ffmpeg)
            .args([
                "-v",
                "error",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "yuv420p",
                "-s",
                "1280x720",
                "-framerate",
                "50",
                "-i",
                "pipe:0",
                "-c:v",
                "h264_amf",
                "-quality",
                "speed",
                "-b:v",
                "7488000",
                "-maxrate",
                "7488000",
                "-bufsize",
                "14976000",
                "-f",
                "null",
                "-",
            ])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap()
    });
    let mut ws = (mode != "local").then(|| {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        println!("{}", listener.local_addr().unwrap().port());
        std::io::stdout().flush().unwrap();
        let (stream, _) = listener.accept().unwrap();
        if mode == "amplio" {
            socket2::SockRef::from(&stream)
                .set_recv_buffer_size(SIZE * 2)
                .unwrap();
        }
        stream
            .set_read_timeout(Some(Duration::from_secs(10)))
            .unwrap();
        let mut cfg = tungstenite::protocol::WebSocketConfig::default();
        cfg.max_message_size = Some(SIZE);
        let mut socket = tungstenite::accept_with_config(stream, Some(cfg)).unwrap();
        let mut key = String::new();
        std::io::stdin().read_line(&mut key).unwrap();
        assert_eq!(socket.read().unwrap(), Message::Text(key.trim().to_owned()));
        socket.send(Message::Binary(sample.clone())).unwrap();
        socket
    });
    let mut start = Instant::now();
    let mut write = Duration::ZERO;
    for n in 0..N + 20 {
        if n == 20 {
            start = Instant::now();
            write = Duration::ZERO;
        }
        if let Some(socket) = &mut ws {
            let Message::Binary(bytes) = socket.read().unwrap() else {
                panic!("cuadro inválido")
            };
            assert_eq!(bytes.len(), SIZE);
            sample = bytes;
        }
        let mark = Instant::now();
        if let Some(child) = &mut encoder {
            child.stdin.as_mut().unwrap().write_all(&sample).unwrap();
        }
        write += mark.elapsed();
        if let Some(socket) = &mut ws {
            socket.send(Message::Text("ok".into())).unwrap();
        }
    }
    let elapsed = start.elapsed();
    if let Some(mut child) = encoder {
        assert!(child.wait().unwrap().success());
    }
    println!(
        "{:.3} {:.3}",
        elapsed.as_secs_f64() * 1000. / N as f64,
        write.as_secs_f64() * 1000. / N as f64
    );
}
