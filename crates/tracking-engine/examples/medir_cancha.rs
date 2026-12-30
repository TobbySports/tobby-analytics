//! Recorre un partido y dice cuanto mide su cancha, sin abrir Tobby.
//!
//! Uso: cargo run --release -p tracking-engine --example medir_cancha -- CARPETA_DE_MODELOS VIDEO...
//!
//! `MEDIDAS=105,68` son las medidas de partida.

use std::{path::Path, process::Command, time::Instant};

use tracking_engine::calibration::*;
use tracking_engine::player_tracking::{
    detector::init_runtime,
    video::{probe_seconds, probe_size},
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().collect();
    let models = Path::new(&args[1]);
    let field: Vec<f64> = std::env::var("MEDIDAS")
        .unwrap_or_else(|_| "105,68".into())
        .split(',')
        .map(str::parse)
        .collect::<Result<_, _>>()?;
    let geometry = FootballFieldGeometry::new(field[0], field[1])?;
    init_runtime(&models.join("onnxruntime.dll"))?;
    let open = |device| {
        FieldDetector::new(&models.join("cancha-small-v2-384.onnx"), small_v2_manifest(), device)
    };
    let mut detector =
        open(CalibrationDevice::DirectMl(0)).or_else(|_| open(CalibrationDevice::Cpu))?;
    for path in &args[2..] {
        let clock = Instant::now();
        let path = Path::new(path);
        let (width, height) = probe_size(Command::new("ffprobe"), path)?;
        let seconds = probe_seconds(Command::new("ffprobe"), path)?;
        let video =
            SurveyVideo { ffmpeg: &|| Command::new("ffmpeg"), path, width, height, seconds };
        let mut looks = 0;
        let measure = survey_pitch(&video, &geometry, &mut detector, |look, _| {
            looks = look;
            true
        });
        println!(
            "{:.44} ({width}x{height}, {:.0} min): {looks} cuadros en {:.1} s",
            path.file_name().unwrap_or_default().to_string_lossy(),
            seconds / 60.0,
            clock.elapsed().as_secs_f64()
        );
        let chosen = measure.map(|measure| measure.chosen([field[0], field[1]]));
        println!("   {chosen:?} {measure:.2?}");
    }
    Ok(())
}
