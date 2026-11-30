//! Mide una pasada del detector (cuadro entero) y el mosaico sobre un cuadro de video.
//! cargo run --release -p tracking-engine --example medir_detector -- VIDEO SEGUNDO MODELO.onnx ONNXRUNTIME.dll

use std::path::Path;
use std::process::Command;
use std::time::Instant;

use tracking_engine::player_tracking::appearance::RgbImage;
use tracking_engine::player_tracking::detector::{init_runtime, Device, YoloxDetector};
use tracking_engine::player_tracking::video::{probe_size, FrameReader};

fn tool(name: &str) -> Command {
    Command::new(std::env::var(format!("TOBBY_{}", name.to_uppercase())).unwrap_or_else(|_| name.to_string()))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().collect();
    let video = Path::new(&a[1]);
    init_runtime(Path::new(&a[4]))?;
    let (w, h) = probe_size(tool("ffprobe"), video)?;
    let mut reader = FrameReader::spawn(tool("ffmpeg"), video, a[2].parse()?, 0.2, 12.5, w, h)?;
    let frame = reader.next_frame()?.ok_or("sin cuadros")?.to_vec();
    let img = RgbImage { data: &frame, width: w, height: h };
    for device in [Device::Cpu, Device::DirectMl(0)] {
        let mut det = YoloxDetector::new(Path::new(&a[3]), device, 0.2)?;
        det.detect_single(&img)?; // calentar
        let t = Instant::now();
        let mut n = 0;
        for _ in 0..20 {
            n = det.detect_single(&img)?.len();
        }
        let single = t.elapsed().as_secs_f64() * 1000.0 / 20.0;
        let t = Instant::now();
        for _ in 0..5 {
            det.detect_mosaic(&img)?;
        }
        let mosaic = t.elapsed().as_secs_f64() * 1000.0 / 5.0;
        println!("{device:?}: una pasada {single:.1} ms ({n} cajas), mosaico {mosaic:.1} ms");
    }
    Ok(())
}
