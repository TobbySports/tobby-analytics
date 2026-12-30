//! Repite el ajuste final sobre una calibración guardada, sin ejecutar los detectores.
use shared_types::models::field_calibration::{CalibrationFrame, CalibrationFrameState};
use std::{fs::File, path::Path, process::Command};
use tracking_engine::calibration::*;
use tracking_engine::player_tracking::{video::FrameReader, RgbImage};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().collect();
    assert_eq!(args.len(), 3, "entrada.cancha.json salida.json");
    let mut cfg: serde_json::Value = serde_json::from_reader(File::open(&args[1])?)?;
    assert_eq!(cfg["lensCurvature"].as_f64().unwrap_or_default(), 0.0);
    let w = cfg["videoWidth"].as_u64().unwrap();
    let h = cfg["videoHeight"].as_u64().unwrap();
    let size = ImageSize::new(w as u32, h as u32).unwrap();
    let geometry = FootballFieldGeometry::new(
        cfg["fieldLengthM"].as_f64().unwrap(),
        cfg["fieldWidthM"].as_f64().unwrap(),
    )
    .unwrap();
    let start = cfg["startMs"].as_f64().unwrap();
    let mut reader = FrameReader::spawn(
        Command::new("ffmpeg"),
        Path::new(cfg["videoPath"].as_str().unwrap()),
        start / 1000.0,
        (cfg["endMs"].as_f64().unwrap() - start) / 1000.0,
        cfg["fps"].as_f64().unwrap(),
        w as usize,
        h as usize,
    )?;
    let mut samples = Vec::new();
    let mut frames: Vec<CalibrationFrame> = serde_json::from_value(cfg["frames"].clone())?;
    let mut index = 0;
    for frame in &frames {
        while index < frame.frame_index {
            reader.next_frame()?.ok_or("fin anticipado")?;
            index += 1;
        }
        let data = reader.next_frame()?.ok_or("fin anticipado")?;
        index += 1;
        if frame.state != CalibrationFrameState::Propagated {
            continue;
        }
        let Some(matrix) = frame.field_to_video_homography else {
            continue;
        };
        samples.push((
            frame.frame_index as usize,
            find_line_samples(
                &RgbImage {
                    data,
                    width: w as usize,
                    height: h as usize,
                },
                matrix,
                &geometry,
            ),
        ));
    }
    let count = refine_painted_lines(&mut frames, &samples, &geometry, size);
    for (value, frame) in cfg["frames"].as_array_mut().unwrap().iter_mut().zip(frames) {
        if frame.state != CalibrationFrameState::Propagated {
            continue;
        }
        value["field_to_video_homography"] = serde_json::to_value(frame.field_to_video_homography)?;
        value["camera"] = serde_json::to_value(frame.camera)?;
    }
    serde_json::to_writer(File::create_new(&args[2])?, &cfg)?;
    println!("{count} cuadros ajustados");
    Ok(())
}
