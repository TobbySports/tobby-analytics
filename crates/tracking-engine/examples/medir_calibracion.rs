//! Mide la calibración de cancha sobre una lista de cuadros RGB sueltos.
//!
//! Uso:
//! cargo run --release -p tracking-engine --example medir_calibracion --
//!   CUADROS.txt MODELO.onnx SHA256 small|w18 CANALES ONNXRUNTIME.dll cpu|gpu > salida.jsonl
//!
//! Con MODELO `-`, CUADROS es un .jsonl (`nombre`, `ancho`, `alto`, `puntos`) con puntos ya
//! detectados: solo se repite la geometría, sin pasar el modelo.
//!
//! Cada línea de CUADROS.txt es `nombre|ancho|alto|archivo.rgb`. Se imprime una línea JSON por
//! cuadro con la decisión, la calidad y los puntos, para comparar modelos con el código de la app.

use std::path::Path;

use serde_json::json;
use shared_types::models::field_calibration::{CalibrationSource, FootballLandmark};
use tracking_engine::calibration::{
    calibrate_landmarks, small_v2_manifest, w18_manifest, CalibrationDevice, CalibrationPolicy,
    DecodedLandmark, FieldDetector, FootballFieldGeometry, ImageSize, RansacConfig,
    VideoPointPixels,
};
use tracking_engine::player_tracking::detector::init_runtime;
use tracking_engine::player_tracking::RgbImage;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().collect();
    if args.len() < 8 {
        return Err("faltan argumentos: ver el comentario del ejemplo".into());
    }
    let list = std::fs::read_to_string(&args[1])?;
    let mut manifest = match args[4].as_str() {
        "small" => small_v2_manifest(),
        "w18" => w18_manifest(),
        _ => return Err("el tipo debe ser small o w18".into()),
    };
    manifest.sha256 = args[3].clone();
    manifest.output_channels = args[5].parse()?;
    manifest
        .channels
        .truncate(manifest.output_channels as usize);
    let device = match args[7].as_str() {
        "gpu" => CalibrationDevice::DirectMl(0),
        _ => CalibrationDevice::Cpu,
    };
    let geometry = FootballFieldGeometry::new(105.0, 68.0)?;
    if args[2] == "-" {
        let input = manifest.input_size()?;
        for line in list.lines().filter(|line| !line.trim().is_empty()) {
            let row: serde_json::Value = serde_json::from_str(line)?;
            let number = |value: &serde_json::Value| value.as_f64().ok_or("número inválido");
            let size = ImageSize::new(number(&row["ancho"])? as u32, number(&row["alto"])? as u32)?;
            let mut points = Vec::new();
            for p in row["puntos"].as_array().ok_or("faltan los puntos")? {
                let channel = number(&p[0])? as usize - 1;
                points.push(DecodedLandmark {
                    landmark: FootballLandmark::ALL[channel],
                    position_px: VideoPointPixels {
                        x: number(&p[1])?,
                        y: number(&p[2])?,
                    },
                    confidence: number(&p[3])? as f32,
                    source: CalibrationSource::Automatic,
                });
            }
            print_row(
                row["nombre"].as_str().unwrap_or(""),
                &points,
                &geometry,
                size,
                input,
            );
        }
        return Ok(());
    }
    init_runtime(Path::new(&args[6]))?;
    let mut detector = FieldDetector::new(Path::new(&args[2]), manifest, device)?;
    let input = detector.manifest().input_size()?;
    for line in list.lines().filter(|line| !line.trim().is_empty()) {
        let mut parts = line.trim().splitn(4, '|');
        let mut next = || parts.next().ok_or("línea incompleta en la lista");
        let (name, width, height, file) = (next()?, next()?, next()?, next()?);
        let size = ImageSize::new(width.parse()?, height.parse()?)?;
        let data = std::fs::read(file)?;
        let points = detector.infer(&RgbImage {
            data: &data,
            width: size.width as usize,
            height: size.height as usize,
        })?;
        print_row(name, &points, &geometry, size, input);
    }
    Ok(())
}

fn print_row(
    name: &str,
    points: &[DecodedLandmark],
    geometry: &FootballFieldGeometry,
    size: ImageSize,
    input: ImageSize,
) {
    let listed: Vec<_> = points
        .iter()
        .map(|p| {
            json!([
                p.landmark.dataset_number(),
                p.position_px.x,
                p.position_px.y,
                p.confidence
            ])
        })
        .collect();
    let row = match calibrate_landmarks(
        points,
        geometry,
        size,
        0,
        0,
        0,
        RansacConfig::for_model(size, input),
        CalibrationPolicy::for_model(size, input),
    ) {
        Ok(attempt) => json!({
            "nombre": name,
            "decision": format!("{:?}", attempt.decision),
            "calidad": attempt.frame.quality,
            "homografia": attempt.frame.field_to_video_homography,
            "usados": attempt.inlier_observation_indices,
            "puntos": listed,
        }),
        Err(error) => json!({
            "nombre": name,
            "decision": format!("Error({error})"),
            "puntos": listed,
        }),
    };
    println!("{row}");
}
