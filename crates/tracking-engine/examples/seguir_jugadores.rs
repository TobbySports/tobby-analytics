//! Sigue a jugadores elegidos desde su caja (el «Tracking de Jugadores» de Tobby).
//!
//! uso: seguir_jugadores VIDEO DESDE_S DURACION_S MODELO.onnx ONNXRUNTIME.dll SALIDA.json "id:x1,y1,x2,y2;..." [cpu|gpu] [FPS]
//!
//! SALIDA.json: por jugador, sus cajas por cuadro (a FPS desde DESDE_S), dónde y por qué se
//! detuvo y los cuadros para revisar.
//!
//! Variables para comparar: `TOBBY_SEGUIR_ALTO` (alto de lectura, 0 = original; por defecto
//! 540), `TOBBY_SEGUIR_SIN_VUELTA` (sin verificar hacia atrás), `TOBBY_SEGUIR_SIN_SALTOS`
//! (detectar en todos los cuadros) y `TOBBY_SEGUIR_DEPURAR`.

use std::path::Path;
use std::process::Command;
use std::time::Instant;

use serde_json::json;
use tracking_engine::player_tracking::detector::{init_runtime, Device, YoloxDetector};
use tracking_engine::player_tracking::follow::FollowTarget;
use tracking_engine::player_tracking::follow_run::{follow_clip, Ending, Phase};
use tracking_engine::player_tracking::geometry::BoxPx;
use tracking_engine::player_tracking::video::{probe_size, reduced_size, FrameReader};

fn tool(name: &str) -> Command {
    Command::new(std::env::var(format!("TOBBY_{}", name.to_uppercase())).unwrap_or_else(|_| name.to_string()))
}

fn parse_targets(s: &str) -> Result<Vec<FollowTarget>, Box<dyn std::error::Error>> {
    let mut out = Vec::new();
    for part in s.split(';').filter(|p| !p.trim().is_empty()) {
        let (id, coords) = part.split_once(':').ok_or("falta «id:»")?;
        let v: Vec<f64> = coords.split(',').map(|x| x.trim().parse()).collect::<Result<_, _>>()?;
        if v.len() != 4 {
            return Err("cada caja necesita x1,y1,x2,y2".into());
        }
        out.push(FollowTarget { id: id.trim().parse()?, bbox: BoxPx { x1: v[0], y1: v[1], x2: v[2], y2: v[3] } });
    }
    Ok(out)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().collect();
    if a.len() < 8 {
        eprintln!("uso: seguir_jugadores VIDEO DESDE_S DURACION_S MODELO.onnx ONNXRUNTIME.dll SALIDA.json \"id:x1,y1,x2,y2;...\" [cpu|gpu] [FPS]");
        std::process::exit(2);
    }
    let video = Path::new(&a[1]);
    let (start, duration): (f64, f64) = (a[2].parse()?, a[3].parse()?);
    let targets = parse_targets(&a[7])?;
    let device = if a.get(8).map(String::as_str) == Some("cpu") { Device::Cpu } else { Device::DirectMl(0) };
    let fps: f64 = a.get(9).map(|s| s.parse()).transpose()?.unwrap_or(12.5);
    init_runtime(Path::new(&a[5]))?;
    let detector = YoloxDetector::new(Path::new(&a[4]), device, 0.3)?;
    let (w, h) = probe_size(tool("ffprobe"), video)?;
    // Como la referencia: se sigue sobre el video a 540p.
    let max_height = std::env::var("TOBBY_SEGUIR_ALTO").ok().and_then(|v| v.parse().ok()).unwrap_or(540);
    let (rw, rh, s) = reduced_size(w, h, max_height);
    let scale = |b: BoxPx, k: f64| BoxPx { x1: b.x1 * k, y1: b.y1 * k, x2: b.x2 * k, y2: b.y2 * k };
    let reduced: Vec<FollowTarget> = targets.iter().map(|t| FollowTarget { id: t.id, bbox: scale(t.bbox, s) }).collect();
    let mut open = |first: usize, count: usize| {
        let (t, d) = (start + first as f64 / fps, count as f64 / fps);
        if s < 1.0 {
            FrameReader::spawn_scaled(tool("ffmpeg"), video, t, d, fps, rw, rh)
        } else {
            FrameReader::spawn(tool("ffmpeg"), video, t, d, fps, w, h)
        }
    };
    let verify = std::env::var_os("TOBBY_SEGUIR_SIN_VUELTA").is_none();
    let max_frames = (duration * fps).round() as usize;
    let t0 = Instant::now();
    let mut forward_frames = 0usize;
    let mut t_back: Option<Instant> = None;
    let (runs, _) = follow_clip(&mut open, rw, rh, max_frames, &reduced, |_| Ok(detector), verify, &mut |phase, f| {
        match phase {
            Phase::Forward => forward_frames = forward_frames.max(f + 1),
            Phase::Backward => {
                t_back.get_or_insert_with(Instant::now);
            }
        }
        true
    })?;
    let backward_s = t_back.map_or(0.0, |t| t.elapsed().as_secs_f64());
    let secs = t0.elapsed().as_secs_f64();
    let reason = |e: Ending| match e {
        Ending::Lost => "perdido",
        Ending::Doubt => "duda",
        Ending::Switch => "cambio",
        Ending::End => "fin",
        Ending::Canceled => "detenido",
    };
    for r in &runs {
        if !matches!(r.stop.1, Ending::End) {
            eprintln!("jugador {}: {} a los {:.2} s", r.id, reason(r.stop.1), r.stop.0 as f64 / fps);
        }
    }
    let out = json!({
        "fps": fps, "width": w, "height": h, "startSeconds": start, "framesRead": forward_frames + 1,
        "players": runs.iter().map(|r| json!({"id": r.id, "frames": r.frames.iter().map(|(f, b)| json!({"frame": f, "bbox": scale(*b, 1.0 / s)})).collect::<Vec<_>>()})).collect::<Vec<_>>(),
        "stops": runs.iter().map(|r| json!({"id": r.id, "frame": r.stop.0, "seconds": r.stop.0 as f64 / fps, "reason": reason(r.stop.1)})).collect::<Vec<_>>(),
        "reviews": runs.iter().flat_map(|r| r.reviews.iter().map(move |f| json!({"id": r.id, "frame": f, "seconds": *f as f64 / fps}))).collect::<Vec<_>>(),
        "seconds": secs, "backwardSeconds": backward_s,
    });
    std::fs::write(&a[6], serde_json::to_string(&out)?)?;
    let n = forward_frames + 1;
    println!(
        "{} cuadros en {:.1} s = {:.0} ms/cuadro ({:.1}× tiempo real; vuelta {:.1} s) | {} jugadores, {} detenidos",
        n,
        secs,
        secs * 1000.0 / n as f64,
        n as f64 / fps / secs,
        backward_s,
        runs.len(),
        runs.iter().filter(|r| !matches!(r.stop.1, Ending::End)).count()
    );
    Ok(())
}
