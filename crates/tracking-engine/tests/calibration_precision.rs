//! Falla si un cambio en la geometria empeora la precision de la cancha.
//!
//! Los datos son solo numeros de 9 cuadros reales de camara tactica: los puntos que dio el
//! modelo y, medidos aparte, puntos de las lineas blancas. No hay imagenes del partido.

use serde_json::Value;
use shared_types::models::field_calibration::{CalibrationSource, FootballLandmark};
use tracking_engine::calibration::{
    CalibrationPolicy, DecodedLandmark, FootballFieldGeometry, ImageSize, RansacConfig,
    VideoPointPixels, calibrate_landmarks, small_v2_manifest,
};

/// Hoy: 0,17 m de media y 0,24 m en el peor cuadro.
const MAXIMUM_MEAN_M: f64 = 0.20;
const MAXIMUM_FRAME_M: f64 = 0.32;

fn pair(value: &Value) -> [f64; 2] {
    [value[0].as_f64().unwrap(), value[1].as_f64().unwrap()]
}

/// Distancia (m) de un punto del video a la recta de la cancha que le corresponde.
fn distance_to_line(h: &[f64; 9], pixel: [f64; 2], from: [f64; 2], to: [f64; 2]) -> f64 {
    // Resuelve H * [x, y, 1] ~ [u, v, 1] para x, y.
    let [u, v] = pixel;
    let (a, b, c) = (h[0] - u * h[6], h[1] - u * h[7], u * h[8] - h[2]);
    let (d, e, f) = (h[3] - v * h[6], h[4] - v * h[7], v * h[8] - h[5]);
    let determinant = a * e - b * d;
    let (x, y) = ((c * e - b * f) / determinant, (a * f - c * d) / determinant);
    let (dx, dy) = (to[0] - from[0], to[1] - from[1]);
    ((y - from[1]) * dx - (x - from[0]) * dy).abs() / dx.hypot(dy)
}

#[test]
fn la_cancha_encaja_con_las_lineas_blancas() {
    let data: Value =
        serde_json::from_str(include_str!("fixtures/calibration_precision.json")).unwrap();
    let size = pair(&data["videoSize"]);
    let video = ImageSize::new(size[0] as u32, size[1] as u32).unwrap();
    let model = small_v2_manifest().input_size().unwrap();
    let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();

    let errors: Vec<f64> = data["frames"]
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
        .map(|(index, frame)| {
            let landmarks: Vec<DecodedLandmark> = frame["landmarks"]
                .as_array()
                .unwrap()
                .iter()
                .map(|point| DecodedLandmark {
                    landmark: serde_json::from_value::<FootballLandmark>(point[0].clone()).unwrap(),
                    position_px: VideoPointPixels {
                        x: point[1].as_f64().unwrap(),
                        y: point[2].as_f64().unwrap(),
                    },
                    confidence: point[3].as_f64().unwrap() as f32,
                    source: CalibrationSource::Automatic,
                })
                .collect();
            let homography = calibrate_landmarks(
                &landmarks,
                &geometry,
                video,
                index as u32,
                0,
                0,
                RansacConfig::for_model(video, model),
                CalibrationPolicy::for_model(video, model),
            )
            .unwrap()
            .frame
            .field_to_video_homography
            .expect("el cuadro dejo de calibrarse");
            let lines = frame["lines"].as_array().unwrap();
            let total: f64 = lines
                .iter()
                .map(|line| {
                    let (from, to) = (pair(&line["from"]), pair(&line["to"]));
                    let mut distances: Vec<f64> = line["points"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|point| distance_to_line(&homography, pair(point), from, to))
                        .collect();
                    distances.sort_by(f64::total_cmp);
                    distances[distances.len() / 2]
                })
                .sum();
            total / lines.len() as f64
        })
        .collect();

    let mean = errors.iter().sum::<f64>() / errors.len() as f64;
    let worst = errors.iter().copied().fold(0.0, f64::max);
    println!("media {mean:.3} m, peor cuadro {worst:.3} m, {errors:.3?}");
    assert!(mean <= MAXIMUM_MEAN_M, "media {mean:.3} m: {errors:.3?}");
    assert!(worst <= MAXIMUM_FRAME_M, "peor {worst:.3} m: {errors:.3?}");
}
