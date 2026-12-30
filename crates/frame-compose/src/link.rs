//! Dibuja un enlace de dos o tres jugadores con sus anillos sin pasar por el navegador. La app
//! manda por cuadro dónde va cada pieza (`native-clip.ts`) y aquí se pinta con las fórmulas de
//! los materiales del lienzo: `RingRenderer`, `RibbonLineMaterial` y su sombra. Si cambian allí,
//! hay que cambiarlas aquí.

use crate::{Grass, Layer, compose};

/// Valores por cuadro.
pub const POSE: usize = 144;
const RINGS: usize = 3;
/// Partes de cada tramo de la línea.
const PIECES: usize = 8;
/// Lado (px) de los cuadros en que se reparte la zona: solo se pintan los que toca alguna pieza.
const TILE: usize = 8;

/// Los valores de un cuadro, en píxeles de la salida.
struct Pose<'a>(&'a [f32]);

impl Pose<'_> {
    fn four(&self, at: usize) -> [f32; 4] {
        [self.0[at], self.0[at + 1], self.0[at + 2], self.0[at + 3]]
    }
    /// Centro del aro y si existe.
    fn center(&self, ring: usize) -> [f32; 4] {
        self.four(ring * 4)
    }
    /// De píxeles a radios del aro, en los ejes de la cancha.
    fn inverse(&self, ring: usize) -> [f32; 4] {
        self.four(12 + ring * 4)
    }
    /// Lineal, con su opacidad.
    fn ring_color(&self) -> [f32; 4] {
        self.four(24)
    }
    fn line_color(&self) -> [f32; 4] {
        self.four(28)
    }
    /// Medio grosor del aro (radios), resplandor, borde difuminado y reloj del destello.
    fn style(&self) -> [f32; 4] {
        self.four(32)
    }
    /// Punto de la línea y su medio ancho hacia un lado.
    fn vertex(&self, i: usize) -> [f32; 4] {
        self.four(36 + i * 4)
    }
    /// Desplazamiento de la sombra en ese punto.
    fn shadow(&self, i: usize) -> [f32; 2] {
        [self.0[108 + i * 2], self.0[109 + i * 2]]
    }
    /// Ancho del borde suave de los trazos.
    fn softness(&self) -> f32 {
        self.0[3].max(0.01)
    }
    fn reach(&self) -> f32 {
        (self.style()[0] + 0.24).min(0.98)
    }
}

/// Pinta el enlace de `pose` sobre `frame` (I420 de `width` × `height`).
pub fn draw(
    frame: &mut [u8],
    width: usize,
    height: usize,
    pose: &[f32],
    grass: &Grass,
) -> Result<(), String> {
    if pose.len() != POSE || !pose.iter().all(|v| v.is_finite()) {
        return Err("los datos del enlace no son válidos".into());
    }
    let pose = Pose(pose);
    let (columns, rows) = (width.div_ceil(TILE), height.div_ceil(TILE));
    let tiles = mark(&pose, width, height, columns, rows);
    let used = |i: usize| tiles[i] != 0;
    let Some(first) = (0..tiles.len()).find(|i| used(*i)) else {
        return Ok(());
    };
    let last = (0..tiles.len()).rev().find(|i| used(*i)).unwrap_or(first);
    let (top, bottom) = (first / columns, last / columns + 1);
    let left = (0..columns)
        .find(|x| (top..bottom).any(|y| used(y * columns + x)))
        .unwrap_or(0);
    let right = (0..columns)
        .rev()
        .find(|x| (top..bottom).any(|y| used(y * columns + x)))
        .unwrap_or(left)
        + 1;
    let (x0, y0) = (left * TILE, top * TILE);
    let (w, h) = (
        (right * TILE).min(width) - x0,
        (bottom * TILE).min(height) - y0,
    );
    let mut rgba = vec![0u8; w * h * 4];
    for ty in top..bottom {
        for tx in left..right {
            let pieces = tiles[ty * columns + tx];
            if pieces == 0 {
                continue;
            }
            for y in ty * TILE..((ty + 1) * TILE).min(height) {
                for x in tx * TILE..((tx + 1) * TILE).min(width) {
                    let color = pixel(&pose, [x as f32 + 0.5, y as f32 + 0.5], pieces);
                    if color[3] > 0.002 {
                        // Filas de abajo hacia arriba, como las capas del lienzo.
                        let at = ((y0 + h - 1 - y) * w + x - x0) * 4;
                        for (to, value) in rgba[at..at + 4].iter_mut().zip(color) {
                            *to = (value * 255.0 + 0.5).clamp(0.0, 255.0) as u8;
                        }
                    }
                }
            }
        }
    }
    let layer = Layer {
        under: true,
        x: x0,
        bottom: height - y0 - h,
        width: w,
        height: h,
        rgba: &rgba,
    };
    compose(frame, width, height, &[layer], grass)
}

/// Qué piezas tocan cada cuadro: bits 0 a 15, las partes de la línea; 16 a 18, los aros.
fn mark(pose: &Pose<'_>, width: usize, height: usize, columns: usize, rows: usize) -> Vec<u32> {
    let mut tiles = vec![0u32; columns * rows];
    let mut cover = |x0: f32, y0: f32, x1: f32, y1: f32, piece: u32| {
        let margin = 1.0 + pose.softness();
        if x1 + margin < 0.0
            || y1 + margin < 0.0
            || x0 - margin >= width as f32
            || y0 - margin >= height as f32
        {
            return;
        }
        let at = |v: f32, max: usize| ((v.max(0.0) as usize) / TILE).min(max - 1);
        for y in at(y0 - margin, rows)..=at(y1 + margin, rows) {
            for x in at(x0 - margin, columns)..=at(x1 + margin, columns) {
                tiles[y * columns + x] |= piece;
            }
        }
    };
    for ring in 0..RINGS {
        let (c, m) = (pose.center(ring), pose.inverse(ring));
        let det = (m[0] * m[3] - m[1] * m[2]).abs();
        if c[2] <= 0.0 || det < 1e-12 {
            continue;
        }
        let size = (1.0 + pose.reach()) / det;
        let (dx, dy) = (size * m[3].hypot(m[1]), size * m[2].hypot(m[0]));
        cover(c[0] - dx, c[1] - dy, c[0] + dx, c[1] + dy, 1 << (16 + ring));
    }
    for piece in 0..2 * PIECES {
        // Cada tramo tiene un punto más que partes.
        let first = piece + piece / PIECES;
        let mut area = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
        for i in first..first + 2 {
            let (v, s) = (pose.vertex(i), pose.shadow(i));
            for (x, y) in [(v[0], v[1]), (v[0] + s[0], v[1] + s[1])] {
                area = [
                    area[0].min(x - v[2].abs()),
                    area[1].min(y - v[3].abs()),
                    area[2].max(x + v[2].abs()),
                    area[3].max(y + v[3].abs()),
                ];
            }
        }
        cover(area[0], area[1], area[2], area[3], 1 << piece);
    }
    tiles
}

fn smooth(from: f32, to: f32, x: f32) -> f32 {
    let t = ((x - from) / (to - from)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// De lineal a sRGB.
fn encode(c: f32) -> f32 {
    if c <= 0.003_130_8 {
        c.max(0.0) * 12.92
    } else {
        1.055 * c.powf(0.416_66) - 0.055
    }
}

/// Pinta encima; colores premultiplicados en sRGB, como mezcla el lienzo.
fn over(under: &mut [f32; 4], color: [f32; 3], alpha: f32) {
    if alpha <= 0.0 {
        return;
    }
    for (value, c) in under.iter_mut().zip([color[0], color[1], color[2], 1.0]) {
        *value = c * alpha + *value * (1.0 - alpha);
    }
}

/// Oscurecido del principio del trazo.
fn dim(color: [f32; 4], u: f32) -> [f32; 3] {
    let k = 0.6 + 0.4 * smooth(0.0, 0.6, u);
    [color[0] * k, color[1] * k, color[2] * k]
}

fn pixel(pose: &Pose<'_>, p: [f32; 2], pieces: u32) -> [f32; 4] {
    let mut out = [0.0f32; 4];
    for ring in 0..RINGS {
        if pieces >> (16 + ring) & 1 == 1 {
            draw_ring(&mut out, pose, ring, p);
        }
    }
    if pieces & 0xffff == 0 {
        return out;
    }
    let (color, style) = (pose.line_color(), pose.style());
    let ends = |u: f32| {
        let (low, high) = ((style[2] - 0.3).clamp(0.0, 1.0), style[2].clamp(0.0, 1.0));
        if high <= 0.0 {
            1.0
        } else {
            smooth(low, high, u) * smooth(low, high, 1.0 - u)
        }
    };
    // Las dos sombras van debajo de los dos tramos.
    for side in 0..2 {
        let (seen, u) = stretch(pose, side, pieces >> (side * PIECES), p, true);
        over(&mut out, [0.0; 3], seen * 0.25 * color[3] * ends(u));
    }
    for side in 0..2 {
        let (seen, u) = stretch(pose, side, pieces >> (side * PIECES), p, false);
        if seen <= 0.0 {
            continue;
        }
        let x = (u / 0.75 - style[3]).clamp(0.0, 1.0);
        let shine = 0.35 * 64.0 * (x * (1.0 - x)).powi(3);
        let rgb = dim(color, u).map(|c| encode(c + (1.0 - c) * shine));
        over(&mut out, rgb, seen * color[3] * ends(u));
    }
    out
}

fn draw_ring(out: &mut [f32; 4], pose: &Pose<'_>, ring: usize, p: [f32; 2]) {
    let (c, m, color, style, reach) = (
        pose.center(ring),
        pose.inverse(ring),
        pose.ring_color(),
        pose.style(),
        pose.reach(),
    );
    let v = [p[0] - c[0], p[1] - c[1]];
    let q = [m[0] * v[0] + m[1] * v[1], m[2] * v[0] + m[3] * v[1]];
    let r = q[0].hypot(q[1]);
    if r > 1.5 + reach {
        return;
    }
    let t = (1.0 - (r - 1.0).abs() / reach).clamp(0.0, 1.0);
    if style[1] > 0.0 && t > 0.0 {
        let glow = color[3] * style[1] * (0.35 * t + 0.65 * t * t * t);
        over(
            out,
            [encode(color[0]), encode(color[1]), encode(color[2])],
            glow,
        );
    }
    let n = [q[0] / r.max(1e-5), q[1] / r.max(1e-5)];
    let per_pixel = (n[0] * m[0] + n[1] * m[2])
        .hypot(n[0] * m[1] + n[1] * m[3])
        .max(1e-5);
    let seen = band(
        (r - 1.0 + style[0]) / per_pixel,
        (1.0 + style[0] - r) / per_pixel,
        pose.softness(),
    );
    if seen > 0.0 {
        let u = ((-q[1]).atan2(q[0]) / std::f32::consts::TAU).rem_euclid(1.0);
        over(out, dim(color, u).map(encode), color[3] * seen);
    }
}

/// Parte del píxel que cae entre dos bordes, según lo que hay hasta cada uno.
fn band(before: f32, after: f32, softness: f32) -> f32 {
    let half = 0.5 * softness;
    ((before.min(half) + after.min(half)) / softness).max(0.0)
}

/// Cuánto cubre ese tramo (o su sombra) al píxel y a qué altura del tramo está.
fn stretch(pose: &Pose<'_>, side: usize, pieces: u32, p: [f32; 2], dark: bool) -> (f32, f32) {
    let (mut sum, mut along) = (0.0f32, 0.0f32);
    for k in (0..PIECES).filter(|k| pieces >> k & 1 == 1) {
        let first = side * (PIECES + 1) + k;
        let point = |i: usize| {
            let (mut v, s) = (pose.vertex(i), pose.shadow(i));
            if dark {
                v[0] += s[0];
                v[1] += s[1];
            }
            v
        };
        let (a, b) = (point(first), point(first + 1));
        let d = [b[0] - a[0], b[1] - a[1]];
        let length = d[0].hypot(d[1]);
        if length < 1e-4 {
            continue;
        }
        let d = [d[0] / length, d[1] / length];
        let v = [p[0] - a[0], p[1] - a[1]];
        let s = v[0] * d[0] + v[1] * d[1];
        let mut part = band(s, length - s, pose.softness());
        if part <= 0.0 {
            continue;
        }
        let t = (s / length).clamp(0.0, 1.0);
        let (from, to) = (
            (d[0] * a[3] - d[1] * a[2]).abs(),
            (d[0] * b[3] - d[1] * b[2]).abs(),
        );
        let (half, away) = (from + (to - from) * t, (d[0] * v[1] - d[1] * v[0]).abs());
        part *= band(half + away, half - away, pose.softness());
        sum += part;
        along += part * (k as f32 + t) / PIECES as f32;
    }
    (sum.min(1.0), if sum > 0.0 { along / sum } else { 0.0 })
}

#[cfg(test)]
mod tests {
    use super::*;

    const VERTICES: usize = 2 * (PIECES + 1);

    /// Dos aros de 20 px de radio unidos por una línea horizontal, sobre negro.
    fn pose() -> Vec<f32> {
        let mut p = vec![0.0f32; POSE];
        p[3] = 1.0;
        for (ring, x) in [(0, 60.0), (1, 260.0)] {
            p[ring * 4] = x;
            p[ring * 4 + 1] = 80.0;
            p[ring * 4 + 2] = 1.0;
            p[12 + ring * 4] = 0.05;
            p[15 + ring * 4] = 0.05;
        }
        p[24..28].copy_from_slice(&[1.0, 1.0, 1.0, 1.0]);
        p[28..32].copy_from_slice(&[1.0, 1.0, 1.0, 1.0]);
        p[32..36].copy_from_slice(&[0.1, 0.0, 0.0, 9.0]);
        for i in 0..VERTICES {
            let x = if i <= PIECES {
                60.0 + 25.0 * i as f32
            } else {
                260.0
            };
            p[36 + i * 4] = x;
            p[37 + i * 4] = 80.0;
            p[39 + i * 4] = if i <= PIECES { 2.0 } else { 0.0 };
        }
        p
    }

    fn drawn(pose: &[f32]) -> Vec<u8> {
        let (w, h) = (320, 160);
        let mut frame = vec![16u8; w * h];
        frame.extend(vec![128u8; w * h / 2]);
        draw(&mut frame, w, h, pose, &Grass::default()).unwrap();
        frame
    }

    #[test]
    fn pinta_la_linea_de_pies_a_pies_con_su_ancho() {
        let frame = drawn(&pose());
        let at = |x: usize, y: usize| frame[y * 320 + x];
        // Cuatro píxeles de alto (78 a 81) en el centro; nada fuera.
        assert!(
            (78..82).all(|y| at(200, y) > 220),
            "{:?}",
            (76..84).map(|y| at(200, y)).collect::<Vec<_>>()
        );
        assert_eq!((at(200, 76), at(200, 83)), (16, 16));
        // Llega dentro del aro, más oscura al principio que al final.
        assert!(at(62, 80) > 100 && at(62, 80) < at(250, 80));
        assert_eq!(at(20, 20), 16);
    }

    #[test]
    fn el_aro_queda_a_su_radio() {
        let frame = drawn(&pose());
        let at = |x: usize, y: usize| frame[y * 320 + x];
        // Radio 20 y 2 px a cada lado, medido hacia arriba.
        assert!(at(260, 60) > 150 && at(260, 61) > 150);
        assert_eq!((at(260, 56), at(260, 65)), (16, 16));
    }

    #[test]
    fn sin_piezas_o_fuera_de_la_imagen_no_toca_nada() {
        let clean = drawn(&{
            let mut p = vec![0.0; POSE];
            p[3] = 1.0;
            p
        });
        // Una línea sin largo ni ancho no pinta.
        assert!(clean[..320 * 160].iter().all(|v| *v == 16));
        let mut away = pose();
        for i in (0..12).step_by(4) {
            away[i] -= 5000.0;
        }
        (0..VERTICES).for_each(|i| away[36 + i * 4] -= 5000.0);
        assert!(drawn(&away)[..320 * 160].iter().all(|v| *v == 16));
        let mut frame = vec![0u8; 6];
        assert!(draw(&mut frame, 2, 2, &[0.0; 3], &Grass::default()).is_err());
        assert!(draw(&mut frame, 2, 2, &[f32::NAN; POSE], &Grass::default()).is_err());
    }
}
