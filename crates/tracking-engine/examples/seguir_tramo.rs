//! Corre el seguimiento sobre un tramo guardado en JSON (`TrackingInput`) y
//! escribe el resultado (`TrackSet`). Sirve para comparar con el prototipo de
//! Python y para medir tiempos.
//!
//! cargo run --release -p tracking-engine --example seguir_tramo -- ENTRADA.json SALIDA.json

use std::time::Instant;

use tracking_engine::player_tracking::{track_players, TrackingInput, TrackingParams};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 3 {
        eprintln!("uso: seguir_tramo ENTRADA.json SALIDA.json");
        std::process::exit(2);
    }
    let input: TrackingInput = serde_json::from_str(&std::fs::read_to_string(&args[1])?)?;
    let start = Instant::now();
    let set = track_players(&input, &TrackingParams::default())?;
    let elapsed = start.elapsed();
    std::fs::write(&args[2], serde_json::to_string(&set)?)?;
    println!("{}", serde_json::to_string_pretty(&set.stats)?);
    println!("tiempo: {:.1} ms ({:.3} ms por cuadro)", elapsed.as_secs_f64() * 1000.0, elapsed.as_secs_f64() * 1000.0 / input.frames.len().max(1) as f64);
    Ok(())
}
