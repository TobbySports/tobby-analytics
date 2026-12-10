//! Prueba reproducible de los pesos de cancha sobre un cuadro de un video.
//!
//! Uso:
//! cargo run --release -p tracking-engine --example calibrar_cuadro --
//!   VIDEO SEGUNDO MODELO.onnx ONNXRUNTIME.dll [small|w18]

use std::path::Path;
use std::process::Command;
use std::time::Instant;

use tracking_engine::calibration::{
    calibrate_landmarks, legacy_small_v2_manifest, legacy_w18_manifest, CalibrationDevice,
    CalibrationPolicy, FieldDetector, FootballFieldGeometry, ImageSize, RansacConfig,
};
use tracking_engine::player_tracking::detector::init_runtime;
use tracking_engine::player_tracking::RgbImage;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().collect();
    if args.len() < 5 {
        return Err(
            "uso: calibrar_cuadro VIDEO SEGUNDO MODELO.onnx ONNXRUNTIME.dll [small|w18]".into(),
        );
    }
    let video = Path::new(&args[1]);
    let second = &args[2];
    let model = Path::new(&args[3]);
    let runtime = Path::new(&args[4]);
    let kind = args.get(5).map(String::as_str).unwrap_or("small");
    let dimensions = probe_dimensions(video)?;
    let rgb = extract_rgb_frame(video, second, dimensions)?;
    init_runtime(runtime)?;
    let manifest = match kind {
        "small" => legacy_small_v2_manifest(),
        "w18" => legacy_w18_manifest(),
        _ => return Err("el tipo debe ser small o w18".into()),
    };
    let start = Instant::now();
    let mut detector = FieldDetector::new(model, manifest, CalibrationDevice::Cpu)?;
    let points = detector.infer(&RgbImage {
        data: &rgb,
        width: dimensions.width as usize,
        height: dimensions.height as usize,
    })?;
    let inference_ms = start.elapsed().as_secs_f64() * 1000.0;
    let model_input = detector.manifest().input_size()?;
    let attempt = calibrate_landmarks(
        &points,
        &FootballFieldGeometry::new(105.0, 68.0)?,
        dimensions,
        0,
        (second.parse::<f64>()? * 1000.0).round() as u32,
        0,
        RansacConfig::for_model(dimensions, model_input),
        CalibrationPolicy::for_model(dimensions, model_input),
    )?;
    println!("modelo: {}", detector.manifest().model_id);
    println!("video: {}x{}", dimensions.width, dimensions.height);
    println!("puntos detectados: {}", points.len());
    for (index, point) in points.iter().enumerate() {
        let marker = if attempt.inlier_observation_indices.contains(&index) {
            "inlier"
        } else {
            "fuera"
        };
        println!(
            "  {:02} {:?}: ({:.1}, {:.1}) conf {:.3} {marker}",
            point.landmark.dataset_number(),
            point.landmark,
            point.position_px.x,
            point.position_px.y,
            point.confidence,
        );
    }
    println!("inliers: {}", attempt.inlier_observation_indices.len());
    println!("decision: {:?}", attempt.decision);
    println!("calidad: {:#?}", attempt.frame.quality);
    println!("inferencia total CPU: {inference_ms:.1} ms");
    Ok(())
}

fn probe_dimensions(video: &Path) -> Result<ImageSize, Box<dyn std::error::Error>> {
    let output = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height",
            "-of",
            "csv=s=x:p=0",
        ])
        .arg(video)
        .output()?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).into_owned().into());
    }
    let text = String::from_utf8(output.stdout)?;
    let (width, height) = text
        .trim()
        .split_once('x')
        .ok_or("ffprobe no devolvio dimensiones")?;
    Ok(ImageSize::new(width.parse()?, height.parse()?)?)
}

fn extract_rgb_frame(
    video: &Path,
    second: &str,
    size: ImageSize,
) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let output = Command::new("ffmpeg")
        .args(["-v", "error", "-ss", second, "-i"])
        .arg(video)
        .args([
            "-frames:v",
            "1",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "pipe:1",
        ])
        .output()?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).into_owned().into());
    }
    let expected = size.width as usize * size.height as usize * 3;
    if output.stdout.len() != expected {
        return Err(format!(
            "cuadro RGB incompleto: {} bytes, se esperaban {expected}",
            output.stdout.len()
        )
        .into());
    }
    Ok(output.stdout)
}
