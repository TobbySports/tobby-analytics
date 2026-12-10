//! Seguimiento completo en Rust sobre un tramo de video: FFmpeg -> detector
//! (ONNX Runtime) -> camara y firmas -> seguimiento. Sirve para comparar con
//! el prototipo de Python y medir tiempos.
//!
//! cargo run --release -p tracking-engine --example procesar_tramo -- \
//!     VIDEO DESDE_S DURACION_S MODELO.onnx ONNXRUNTIME.dll SALIDA.json [cpu|gpu] [FPS]
//!
//! Usa `ffmpeg`/`ffprobe` de TOBBY_FFMPEG / TOBBY_FFPROBE o del PATH. Ademas de
//! SALIDA.json (TrackSet) escribe SALIDA.entrada.json (TrackingInput).

use std::path::Path;
use std::process::Command;
use std::time::Instant;

use tracking_engine::player_tracking::appearance::RgbImage;
use tracking_engine::player_tracking::detector::{init_runtime, Device, YoloxDetector};
use tracking_engine::player_tracking::segment::SegmentProcessor;
use tracking_engine::player_tracking::video::{probe_size, FrameReader};
use tracking_engine::player_tracking::TrackingParams;

fn tool(name: &str) -> Command {
    Command::new(std::env::var(format!("TOBBY_{}", name.to_uppercase())).unwrap_or_else(|_| name.to_string()))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().collect();
    if a.len() < 7 {
        eprintln!("uso: procesar_tramo VIDEO DESDE_S DURACION_S MODELO.onnx ONNXRUNTIME.dll SALIDA.json [cpu|gpu] [FPS]");
        std::process::exit(2);
    }
    let video = Path::new(&a[1]);
    let (start, duration): (f64, f64) = (a[2].parse()?, a[3].parse()?);
    let device = if a.get(7).map(String::as_str) == Some("cpu") { Device::Cpu } else { Device::DirectMl(0) };
    let fps: f64 = a.get(8).map(|s| s.parse()).transpose()?.unwrap_or(12.5);
    init_runtime(Path::new(&a[5]))?;
    let params = TrackingParams::default();
    let t0 = Instant::now();
    let detector = YoloxDetector::new(Path::new(&a[4]), device, 0.2)?;
    let (w, h) = probe_size(tool("ffprobe"), video)?;
    let mut reader = FrameReader::spawn(tool("ffmpeg"), video, start, duration, fps, w, h)?;
    let mut seg = SegmentProcessor::new(detector, fps, &params, (start * fps).round() as u64).record_input();
    let t_load = t0.elapsed();
    let t1 = Instant::now();
    while let Some(frame) = reader.next_frame()? {
        seg.push(&RgbImage { data: frame, width: w, height: h })?;
        if seg.frames_processed() % 50 == 0 {
            eprintln!("{} cuadros, {:.0} ms/cuadro", seg.frames_processed(), t1.elapsed().as_secs_f64() * 1000.0 / seg.frames_processed() as f64);
        }
    }
    let mosaic = seg.mosaic_frames();
    eprintln!("pasadas del modelo: {} ({:.2} por cuadro)", seg.passes(), seg.passes() as f64 / seg.frames_processed().max(1) as f64);
    let tm = seg.timing;
    let nf = seg.frames_processed().max(1) as f64;
    eprintln!("por cuadro: detector {:.0} ms, camara {:.0} ms, firmas {:.1} ms", tm.detector_ms / nf, tm.camera_ms / nf, tm.appearance_ms / nf);
    let input = seg.recorded_input().expect("se pidio record_input");
    let t_frames = t1.elapsed();
    let t2 = Instant::now();
    let set = seg.finish();
    let t_track = t2.elapsed();
    let out = Path::new(&a[6]);
    std::fs::write(out, serde_json::to_string(&set)?)?;
    std::fs::write(out.with_extension("entrada.json"), serde_json::to_string(&input)?)?;
    println!("{}", serde_json::to_string_pretty(&set.stats)?);
    println!(
        "dispositivo {:?}; carga {:.1} s; {} cuadros ({} con mosaico) en {:.1} s = {:.0} ms/cuadro; seguimiento {:.0} ms",
        device,
        t_load.as_secs_f64(),
        input.frames.len(),
        mosaic,
        t_frames.as_secs_f64(),
        t_frames.as_secs_f64() * 1000.0 / input.frames.len().max(1) as f64,
        t_track.as_secs_f64() * 1000.0
    );
    Ok(())
}
