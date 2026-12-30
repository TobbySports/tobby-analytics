//! Cuánto tarda en pintarse un enlace en un cuadro: `cargo run -p frame-compose --example medir_enlace`.
use frame_compose::{Grass, GrassColor, link};
use std::time::Instant;

fn main() {
    for (w, h) in [(1280usize, 720usize), (1920, 1080)] {
        let k = w as f32 / 1280.0;
        let mut p = vec![0.0f32; link::POSE];
        p[3] = 1.7;
        for (ring, (x, y)) in [(260.0, 400.0), (612.0, 418.0), (632.0, 353.0)]
            .into_iter()
            .enumerate()
        {
            p[ring * 4..ring * 4 + 3].copy_from_slice(&[x * k, y * k, 1.0]);
            p[12 + ring * 4] = 0.055 / k;
            p[15 + ring * 4] = 0.18 / k;
        }
        p[24..36].copy_from_slice(&[
            1.0, 0.79, 0.003, 0.95, 1.0, 0.79, 0.003, 0.95, 0.045, 1.0, 0.0, 0.2,
        ]);
        for i in 0..18 {
            let t = (i % 9) as f32 / 8.0;
            let (a, b) = if i < 9 {
                ((260.0, 400.0), (612.0, 418.0))
            } else {
                ((612.0, 418.0), (632.0, 353.0))
            };
            p[36 + i * 4..40 + i * 4].copy_from_slice(&[
                (a.0 + (b.0 - a.0) * t) * k,
                (a.1 + (b.1 - a.1) * t) * k,
                1.0 * k,
                0.5 * k,
            ]);
            p[108 + i * 2..110 + i * 2].copy_from_slice(&[-2.0 * k, 2.0 * k]);
        }
        let grass = Grass {
            colors: [[0.243, 0.329, 0.082], [0.345, 0.439, 0.157]]
                .map(|rgb| GrassColor {
                    rgb,
                    threshold: 0.12,
                    smoothing: 0.08,
                })
                .to_vec(),
            blur: 1.0,
            resolution: 0.33,
        };
        let clean = vec![100u8; w * h * 3 / 2];
        let start = Instant::now();
        for _ in 0..200 {
            let mut frame = clean.clone();
            link::draw(&mut frame, w, h, &p, &grass).expect("enlace");
        }
        println!(
            "{w}x{h}: {:.2} ms por cuadro",
            start.elapsed().as_secs_f64() * 1000.0 / 200.0
        );
    }
}
