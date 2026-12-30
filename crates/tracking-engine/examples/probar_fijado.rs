//! Mira cuadros sueltos de un partido y dice en cuáles se encuentra la cancha y con qué modelo.
//!
//! cargo run --release -p tracking-engine --example probar_fijado --
//!   VIDEO INICIO_S PASO_S CUADROS CARPETA_DE_MODELOS [SALIDA.json]
//!
//! `SALIDA.json` guarda la cancha de cada cuadro fijado, para dibujarla encima y revisarla.
//! Con RECORDAR=1 las camaras de los cuadros anteriores ayudan a los siguientes, como en Tobby.

use std::{path::Path, process::Command, time::Instant};

use shared_types::models::field_calibration::CalibrationFrameState;
use tracking_engine::calibration::*;
use tracking_engine::player_tracking::{
    RgbImage,
    detector::init_runtime,
    video::{FrameReader, probe_size},
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().collect();
    let (video, models) = (Path::new(&args[1]), Path::new(&args[5]));
    let (start, step, count): (f64, f64, usize) = (args[2].parse()?, args[3].parse()?, args[4].parse()?);
    let (width, height) = probe_size(Command::new("ffprobe"), video)?;
    let size = ImageSize::new(width as u32, height as u32)?;
    let geometry = FootballFieldGeometry::new(105.0, 68.0)?;
    init_runtime(&models.join("onnxruntime.dll"))?;
    let open = |file: &str, manifest: CalibrationModelManifest| {
        FieldDetector::new(&models.join(file), manifest.clone(), CalibrationDevice::DirectMl(0))
            .or_else(|_| FieldDetector::new(&models.join(file), manifest, CalibrationDevice::Cpu))
    };
    let mut detectors = [
        open("cancha-small-v2-384.onnx", small_v2_manifest())?,
        open("cancha-w18-512.onnx", w18_manifest())?,
    ];
    let mut found = Vec::new();
    let remember = std::env::var("RECORDAR").is_ok();
    let mut tracker = ShotTracker::new(&geometry, size, 1);
    let mut spent = [0.0; 2];
    let mut runs = [0; 2];
    for shot in 0..count {
        let at = start + step * shot as f64;
        let mut reader = FrameReader::spawn(Command::new("ffmpeg"), video, at, 0.2, 12.5, width, height)?;
        let Some(data) = reader.next_frame()? else {
            println!("{at:.0} sin cuadro");
            continue;
        };
        let image = RgbImage { data, width, height };
        print!("{at:.0}");
        for (model, detector) in detectors.iter_mut().enumerate() {
            let clock = Instant::now();
            let points = detector.infer(&image)?;
            spent[model] += clock.elapsed().as_secs_f64();
            runs[model] += 1;
            let input = detector.manifest().input_size()?;
            if std::env::var("PUNTOS").is_ok() {
                for point in &points {
                    let field = geometry.point(point.landmark);
                    println!(
                        "PUNTO {at:.0} {model} {:?} {:.2} {:.2} {:.1} {:.1} {:.2}",
                        point.landmark, field.x, field.y, point.position_px.x, point.position_px.y, point.confidence
                    );
                }
            }
            let mut sure: Vec<_> = points.iter().map(|point| point.confidence).collect();
            sure.sort_by(|a, b| b.total_cmp(a));
            let attempt = calibrate_landmarks(
                &points, &geometry, size, 0, 0, 0,
                RansacConfig::for_model(size, input),
                CalibrationPolicy::for_model(size, input),
            );
            let (mut state, mut inliers) = ("nada", 0);
            if let Ok(attempt) = &attempt {
                state = match attempt.frame.state {
                    CalibrationFrameState::Confirmed => "confirma",
                    CalibrationFrameState::Candidate => "candidato",
                    _ => "rechaza",
                };
                inliers = attempt.frame.quality.as_ref().map_or(0, |quality| quality.inlier_count);
            }
            let homography = attempt.ok().and_then(|attempt| attempt.frame.field_to_video_homography);
            // Cada cuadro se juzga solo, salvo que se pida recordar las camaras ya vistas.
            if !remember {
                tracker = ShotTracker::new(&geometry, size, 1);
            }
            if model == 0 || !remember {
                tracker.step(&image, &[], true);
            }
            let clock = Instant::now();
            let mut locked = tracker.anchor_with(&points, homography);
            if !locked && model == 1 && points.len() >= 4 {
                print!(" (por las rayas)");
                locked = tracker.recognize(&points);
            }
            let searching = clock.elapsed().as_secs_f64() * 1_000.0;
            let mut share = 0.0;
            if locked && std::env::var("CIEGO").is_ok() {
                let good = tracker.homography().expect("recien fijada");
                let mut blind = ShotTracker::new(&geometry, size, 1);
                blind.step(&image, &[], true);
                let clock = Instant::now();
                let found = blind.recognize(&[]);
                let spent = clock.elapsed().as_secs_f64() * 1_000.0;
                let gap = blind.homography().filter(|_| found).map(|h| {
                    let project = |h: &[f64; 9], x: f64, y: f64| {
                        let w = h[6] * x + h[7] * y + h[8];
                        [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w, w]
                    };
                    let mut gaps = Vec::new();
                    for i in 0..=20 {
                        for j in 0..=12 {
                            let (x, y) = (5.25 * f64::from(i), 68.0 / 12.0 * f64::from(j));
                            let [u, v, w] = project(&good, x, y);
                            if w > 0.0 && u > 0.0 && v > 0.0 && u < width as f64 && v < height as f64 {
                                let [a, b, _] = project(&h, x, y);
                                gaps.push((a - u).hypot(b - v) * 720.0 / height as f64);
                            }
                        }
                    }
                    gaps.sort_by(f64::total_cmp);
                    gaps[gaps.len() / 2]
                });
                print!(" CIEGO {} en {spent:.0} ms", gap.map_or("no la encuentra".into(), |gap| format!("a {gap:.1} px")));
            }
            if locked {
                let mut only = ShotTracker::new(&geometry, size, 1);
                only.step(&image, &[], true);
                let blind = std::env::var("CIEGO").is_ok();
                if if blind { only.recognize(&[]) } else { only.anchor(tracker.homography().expect("recien fijada")) } {
                    let pitch = only.finish();
                    if let (Some(frame), Some(shot)) = (&pitch.frames[0], pitch.shots.first()) {
                        share = frame.points as f64 / frame.expected as f64;
                        found.push(serde_json::json!({
                            "s": at, "h": frame.homography, "center": shot.center,
                            "curvature": [shot.k, shot.k2], "crown": shot.crown,
                            "points": frame.points, "expected": frame.expected, "medianPx": frame.median_px,
                            "w": width, "hh": height,
                        }));
                    }
                }
            }
            print!(
                " | {} puntos {:.2} {state} {inliers} {} ({searching:.0} ms)",
                points.len(),
                sure.get(3).unwrap_or(&0.0),
                if locked { format!("FIJA {share:.2}") } else { "-".into() }
            );
            if locked || points.len() < 4 {
                break;
            }
        }
        println!();
    }
    if let Some(output) = args.get(6) {
        std::fs::write(output, serde_json::to_string(&found)?)?;
    }
    println!(
        "por inferencia: chico {:.2} s ({}), W18 {:.2} s ({})",
        spent[0] / f64::from(runs[0]), runs[0],
        spent[1] / f64::from(runs[1].max(1)), runs[1]
    );
    Ok(())
}
