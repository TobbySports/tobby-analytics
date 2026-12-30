//! Calibra un tramo de video con el seguimiento por pintura, sin abrir Tobby.
//!
//! Uso:
//! cargo run --release -p tracking-engine --example seguir_cancha --
//!   VIDEO INICIO_MS DURACION_MS CARPETA_DE_MODELOS SALIDA.json [FPS]
//!
//! La carpeta tiene `cancha-small-v2-384.onnx`, `cancha-w18-512.onnx` y `onnxruntime.dll`.
//! `SALIDA.json` usa el mismo formato que las calibraciones de Tobby, para medirlo con las
//! herramientas de `tools/field-calibration-qa`.

use std::{path::Path, process::Command, time::Instant};

use serde_json::json;
use tracking_engine::calibration::*;
use tracking_engine::player_tracking::{
    RgbImage,
    camera::CameraEstimator,
    detector::init_runtime,
    video::{FrameReader, probe_size},
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().collect();
    if args.len() < 6 {
        return Err("faltan argumentos: ver el comentario del ejemplo".into());
    }
    let (video, models) = (Path::new(&args[1]), Path::new(&args[4]));
    let (start_ms, duration_ms): (f64, f64) = (args[2].parse()?, args[3].parse()?);
    let fps: f64 = args.get(6).map_or(Ok(12.5), |value| value.parse())?;
    let (width, height) = probe_size(Command::new("ffprobe"), video)?;
    let size = ImageSize::new(width as u32, height as u32)?;
    let field: Vec<f64> = std::env::var("MEDIDAS")
        .unwrap_or_else(|_| "105,68".into())
        .split(',')
        .map(str::parse)
        .collect::<Result<_, _>>()?;
    let geometry = FootballFieldGeometry::new(field[0], field[1])?;
    init_runtime(&models.join("onnxruntime.dll"))?;
    let open = |file: &str, manifest: CalibrationModelManifest| {
        FieldDetector::new(&models.join(file), manifest.clone(), CalibrationDevice::DirectMl(0))
            .or_else(|_| FieldDetector::new(&models.join(file), manifest, CalibrationDevice::Cpu))
    };
    let started = Instant::now();
    let mut small = open("cancha-small-v2-384.onnx", small_v2_manifest())?;
    let mut large = open("cancha-w18-512.onnx", w18_manifest())?;
    let opened = started.elapsed().as_secs_f64();
    let mut reader = FrameReader::spawn(
        Command::new("ffmpeg"),
        video,
        start_ms / 1_000.0,
        duration_ms / 1_000.0,
        fps,
        width,
        height,
    )?;
    let expected = (duration_ms / 1_000.0 * fps).round() as usize;
    let mut camera = CameraEstimator::with_work_height(15.0, 360)
        .with_corners(std::env::var("ESQUINAS").map_or(260, |value| value.parse().unwrap_or(260)))
        .with_fast_pans();
    let refine = std::env::var_os("AFINAR").is_some();
    let mut tracker = ShotTracker::new(&geometry, size, expected).refine_size(refine);
    let (mut read, mut flow, mut paint, mut network) = (0.0, 0.0, 0.0, 0.0);
    let (mut attempts, mut accepted, mut pace) = (0, 0, SearchPace::default());
    let mut scenes = Vec::new();
    let mut scene = 0;
    loop {
        let clock = Instant::now();
        let Some(data) = reader.next_frame()? else {
            break;
        };
        read += clock.elapsed().as_secs_f64();
        let index = tracker.len();
        let image = RgbImage {
            data,
            width,
            height,
        };
        let clock = Instant::now();
        let motion = camera.step(&image, &[]);
        flow += clock.elapsed().as_secs_f64();
        let cut = motion.scene_change >= 15.0;
        if cut {
            scene += 1;
            // Un plano que dura menos (una cortinilla) no se busca: lo rellena la deteccion.
            pace.restart((index + 3).min(expected.saturating_sub(1)));
        }
        scenes.push(scene);
        let clock = Instant::now();
        tracker.step(&image, camera.matches(), cut);
        paint += clock.elapsed().as_secs_f64();
        if !tracker.needs_anchor() {
            pace.restart(index + 1);
        } else if pace.is_due(index) {
            attempts += 1;
            let clock = Instant::now();
            let found = find_pitch(
                &mut tracker,
                &mut small,
                &mut large,
                &image,
                index as u32,
                0,
                scene,
                pace.worth(index, fps),
            );
            network += clock.elapsed().as_secs_f64();
            println!(
                "cuadro {index} escena {scene}: {} puntos, a fondo {}, fijada {}, {:.2} s",
                found.points,
                found.thorough,
                found.locked,
                clock.elapsed().as_secs_f64()
            );
            if found.locked {
                accepted += 1;
            } else {
                pace.missed(index, fps, &found);
            }
        }
    }
    let clock = Instant::now();
    let pitch = tracker.finish();
    let solve = clock.elapsed().as_secs_f64();
    let total = started.elapsed().as_secs_f64();
    let known: Vec<_> = pitch.frames.iter().flatten().collect();
    let mut errors: Vec<f64> = known.iter().map(|frame| frame.median_px).collect();
    errors.sort_by(f64::total_cmp);
    let mean = |values: &mut dyn Iterator<Item = f64>| {
        let (sum, count) = values.fold((0.0, 0), |(sum, count), v| (sum + v, count + 1));
        sum / f64::from(count.max(1))
    };
    println!(
        "{} cuadros, {} con cancha; {attempts} intentos de la red, {accepted} fijados",
        pitch.frames.len(),
        known.len()
    );
    println!(
        "error mediano: tipico {:.2} px, peor cuadro {:.2}; puntos por cuadro {:.0} de {:.0}",
        errors.get(errors.len() / 2).unwrap_or(&f64::NAN),
        errors.last().unwrap_or(&f64::NAN),
        mean(&mut known.iter().map(|frame| frame.points as f64)),
        mean(&mut known.iter().map(|frame| frame.expected as f64)),
    );
    for (id, shot) in pitch.shots.iter().enumerate() {
        let frames = known.iter().filter(|frame| frame.shot == id).count();
        println!("plano {id}: {frames} cuadros, {shot:.3?}");
    }
    println!(
        "tiempo {total:.1} s: modelos {opened:.1}, video {read:.1}, fondo {flow:.1}, pintura {paint:.1}, red {network:.1}, ajuste {solve:.1}"
    );
    let shots: Vec<_> = pitch
        .shots
        .iter()
        .enumerate()
        .filter_map(|(id, shot)| {
            let of_shot = |frame: &Option<TrackedFrame>| {
                frame.as_ref().is_some_and(|frame| frame.shot == id)
            };
            Some(json!({
                "firstFrame": pitch.frames.iter().position(of_shot)?,
                "lastFrame": pitch.frames.iter().rposition(of_shot)?,
                "center": shot.center, "curvature": [shot.k, shot.k2], "crown": shot.crown,
            }))
        })
        .collect();
    let frames: Vec<_> = pitch
        .frames
        .iter()
        .enumerate()
        .filter_map(|(index, frame)| {
            let frame = frame.as_ref()?;
            Some(json!({
                "frame_index": index,
                "timestamp_ms": (start_ms + index as f64 * 1_000.0 / fps).round() as u32,
                "scene_id": scenes[index],
                "state": "propagated",
                "source": "automatic",
                "observations": [],
                "field_to_video_homography": frame.homography,
                "camera": frame.camera,
                "quality": null,
                "points": frame.points, "expected": frame.expected, "medianPx": frame.median_px,
                "alignment": frame.alignment.map(|a| [a.mean_m, a.worst_line_m]),
            }))
        })
        .collect();
    let output = json!({
        "version": 4, "videoPath": args[1], "startMs": start_ms, "endMs": start_ms + duration_ms,
        "fps": fps, "videoWidth": width, "videoHeight": height,
        "fieldLengthM": pitch.size[0], "fieldWidthM": pitch.size[1],
        "lensCurvature": 0.0, "shots": shots,
        "seconds": total, "frames": frames,
    });
    serde_json::to_writer(std::fs::File::create(&args[5])?, &output)?;
    Ok(())
}
