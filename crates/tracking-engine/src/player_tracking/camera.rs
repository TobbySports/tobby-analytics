//! Movimiento de camara entre cuadros y cortes de plano, sin OpenCV.
//!
//! Igual que el prototipo (`detectar.py`): el cuadro se pasa a gris a 540 px
//! de alto, se buscan esquinas del fondo (Shi-Tomasi, fuera de las cajas de
//! los jugadores y del marcador), se siguen con flujo optico piramidal
//! (Lucas-Kanade) y se ajusta una afin (rotacion, escalas, cizalla y traslacion)
//! con RANSAC. Si el resultado es imposible entre cuadros seguidos, o hay corte de
//! plano, se toma "sin movimiento".

use super::appearance::{RgbImage, rgb_to_hsv};
use super::geometry::{BoxPx, CameraMotion};

const WORK_HEIGHT: usize = 540;
const CUT_HEIGHT: usize = 135;
const MAX_CORNERS: usize = 400;
const QUALITY: f32 = 0.01;
const MIN_DISTANCE: f32 = 8.0;
const LK_HALF_WINDOW: i32 = 10; // ventana 21x21
const LK_LEVELS: usize = 3;
const LK_ITERATIONS: usize = 30;
const RANSAC_THRESHOLD: f32 = 2.0;
const RANSAC_ITERATIONS: usize = 2000;
const FORWARD_BACKWARD_THRESHOLD: f32 = 1.5;
const MIN_MOTION_INLIERS: usize = 18;
const MIN_MOTION_INLIER_RATIO: f64 = 0.55;
const MIN_MOTION_SPAN_X: f32 = 0.25;
const MIN_MOTION_SPAN_Y: f32 = 0.12;

#[derive(Debug, Clone)]
pub struct Gray {
    pub data: Vec<f32>,
    pub width: usize,
    pub height: usize,
}

impl Gray {
    fn at(&self, x: usize, y: usize) -> f32 {
        self.data[y * self.width + x]
    }
    fn downsample(&self) -> Gray {
        // Suavizado 1-2-1 y mitad de tamano.
        let (w, h) = ((self.width / 2).max(1), (self.height / 2).max(1));
        let mut data = vec![0.0; w * h];
        for y in 0..h {
            for x in 0..w {
                let (cx, cy) = (2 * x, 2 * y);
                let mut acc = 0.0;
                let mut wsum = 0.0;
                for dy in -1i32..=1 {
                    for dx in -1i32..=1 {
                        let xx = (cx as i32 + dx).clamp(0, self.width as i32 - 1) as usize;
                        let yy = (cy as i32 + dy).clamp(0, self.height as i32 - 1) as usize;
                        let wgt = (2 - dx.abs()) as f32 * (2 - dy.abs()) as f32;
                        acc += wgt * self.at(xx, yy);
                        wsum += wgt;
                    }
                }
                data[y * w + x] = acc / wsum;
            }
        }
        Gray {
            data,
            width: w,
            height: h,
        }
    }
}

/// Muestra un pixel RGB de la imagen original con interpolacion bilineal (centros de pixel, como `cv2.resize`).
fn sample_rgb(img: &RgbImage, fx: f32, fy: f32) -> [f32; 3] {
    let fx = fx.max(0.0);
    let fy = fy.max(0.0);
    let x0 = (fx as usize).min(img.width - 1);
    let y0 = (fy as usize).min(img.height - 1);
    let x1 = (x0 + 1).min(img.width - 1);
    let y1 = (y0 + 1).min(img.height - 1);
    let (wx, wy) = (fx - x0 as f32, fy - y0 as f32);
    let p = |x: usize, y: usize, c: usize| f32::from(img.data[(y * img.width + x) * 3 + c]);
    let mut out = [0.0; 3];
    for (c, o) in out.iter_mut().enumerate() {
        *o = (1.0 - wy) * ((1.0 - wx) * p(x0, y0, c) + wx * p(x1, y0, c))
            + wy * ((1.0 - wx) * p(x0, y1, c) + wx * p(x1, y1, c));
    }
    out
}

/// Indices y pesos de interpolacion bilineal de una dimension (centros de pixel, como `cv2.resize`).
fn axis_weights(src: usize, dst: usize) -> Vec<(usize, usize, f32)> {
    let scale = src as f32 / dst as f32;
    (0..dst)
        .map(|i| {
            let f = ((i as f32 + 0.5) * scale - 0.5).max(0.0);
            let a = (f as usize).min(src - 1);
            (a, (a + 1).min(src - 1), f - a as f32)
        })
        .collect()
}

/// Gris (0,299 R + 0,587 G + 0,114 B) reducido a `height` de alto.
pub fn gray_resized(img: &RgbImage, height: usize) -> Gray {
    let scale = height as f32 / img.height as f32;
    let width = ((img.width as f32 * scale) as usize).max(1);
    let xs = axis_weights(img.width, width);
    let ys = axis_weights(img.height, height);
    // Primero el gris de las filas que hacen falta, despues la interpolacion.
    let luma = |row: usize| -> Vec<f32> {
        let base = row * img.width * 3;
        img.data[base..base + img.width * 3]
            .chunks_exact(3)
            .map(|p| 0.299 * f32::from(p[0]) + 0.587 * f32::from(p[1]) + 0.114 * f32::from(p[2]))
            .collect()
    };
    let mut data = Vec::with_capacity(width * height);
    let mut cache: Option<(usize, Vec<f32>)> = None;
    for &(y0, y1, wy) in &ys {
        let r0 = match cache.take() {
            Some((r, v)) if r == y0 => v,
            _ => luma(y0),
        };
        let r1 = if y1 == y0 { r0.clone() } else { luma(y1) };
        for &(x0, x1, wx) in &xs {
            let top = r0[x0] + (r0[x1] - r0[x0]) * wx;
            let bottom = r1[x0] + (r1[x1] - r1[x0]) * wx;
            data.push(top + (bottom - top) * wy);
        }
        cache = Some((y1, r1));
    }
    Gray {
        data,
        width,
        height,
    }
}

/// HSV del cuadro reducido a 135 px de alto (para los cortes de plano).
pub fn small_hsv(img: &RgbImage) -> Vec<[u8; 3]> {
    let width = ((img.width as f32 * CUT_HEIGHT as f32 / img.height as f32) as usize).max(1);
    let (sx, sy) = (
        img.width as f32 / width as f32,
        img.height as f32 / CUT_HEIGHT as f32,
    );
    let mut out = Vec::with_capacity(width * CUT_HEIGHT);
    for y in 0..CUT_HEIGHT {
        for x in 0..width {
            let [r, g, b] = sample_rgb(
                img,
                (x as f32 + 0.5) * sx - 0.5,
                (y as f32 + 0.5) * sy - 0.5,
            );
            let p = rgb_to_hsv(r.round() as u8, g.round() as u8, b.round() as u8);
            out.push([p.h, p.s, p.v]);
        }
    }
    out
}

/// Diferencia media por canal HSV entre dos cuadros reducidos.
pub fn scene_change(prev: &[[u8; 3]], cur: &[[u8; 3]]) -> f64 {
    if prev.len() != cur.len() || prev.is_empty() {
        return 0.0;
    }
    let total: u64 = prev
        .iter()
        .zip(cur)
        .map(|(a, b)| (0..3).map(|c| u64::from(a[c].abs_diff(b[c]))).sum::<u64>())
        .sum();
    total as f64 / (prev.len() * 3) as f64
}

/// Esquinas de Shi-Tomasi (minimo autovalor del tensor de estructura en 3x3).
fn good_features(img: &Gray, mask: &[bool]) -> Vec<(f32, f32)> {
    let (w, h) = (img.width, img.height);
    if w < 5 || h < 5 {
        return Vec::new();
    }
    let d = &img.data;
    let mut ix = vec![0.0f32; w * h];
    let mut iy = vec![0.0f32; w * h];
    for y in 1..h - 1 {
        let (u, c, l) = ((y - 1) * w, y * w, (y + 1) * w);
        for x in 1..w - 1 {
            ix[c + x] = (d[u + x + 1] + 2.0 * d[c + x + 1] + d[l + x + 1])
                - (d[u + x - 1] + 2.0 * d[c + x - 1] + d[l + x - 1]);
            iy[c + x] = (d[l + x - 1] + 2.0 * d[l + x] + d[l + x + 1])
                - (d[u + x - 1] + 2.0 * d[u + x] + d[u + x + 1]);
        }
    }
    // Productos y suma 3x3 separable (horizontal y despues vertical).
    let mut sa = vec![0.0f32; w * h];
    let mut sb = vec![0.0f32; w * h];
    let mut sc = vec![0.0f32; w * h];
    for y in 0..h {
        let r = y * w;
        for x in 1..w - 1 {
            let (k0, k1, k2) = (r + x - 1, r + x, r + x + 1);
            sa[k1] = ix[k0] * ix[k0] + ix[k1] * ix[k1] + ix[k2] * ix[k2];
            sb[k1] = ix[k0] * iy[k0] + ix[k1] * iy[k1] + ix[k2] * iy[k2];
            sc[k1] = iy[k0] * iy[k0] + iy[k1] * iy[k1] + iy[k2] * iy[k2];
        }
    }
    let mut response = vec![0.0f32; w * h];
    let mut max_r = 0.0f32;
    for y in 2..h - 2 {
        let (u, c, l) = ((y - 1) * w, y * w, (y + 1) * w);
        for x in 2..w - 2 {
            let a = sa[u + x] + sa[c + x] + sa[l + x];
            let b = sb[u + x] + sb[c + x] + sb[l + x];
            let cc = sc[u + x] + sc[c + x] + sc[l + x];
            let r = (a + cc) / 2.0 - (((a - cc) / 2.0).powi(2) + b * b).sqrt();
            response[c + x] = r;
            if mask[c + x] && r > max_r {
                max_r = r;
            }
        }
    }
    if max_r <= 0.0 {
        return Vec::new();
    }
    let threshold = QUALITY * max_r;
    let mut candidates = Vec::new();
    for y in 2..h - 2 {
        for x in 2..w - 2 {
            let k = y * w + x;
            let r = response[k];
            if !mask[k] || r < threshold {
                continue;
            }
            let is_max = (-1i32..=1).all(|dy| {
                (-1i32..=1).all(|dx| {
                    response[(y as i32 + dy) as usize * w + (x as i32 + dx) as usize] <= r
                })
            });
            if is_max {
                candidates.push((r, x, y));
            }
        }
    }
    candidates.sort_by(|a, b| b.0.total_cmp(&a.0));
    let cell = MIN_DISTANCE as usize;
    let (gw, gh) = (w / cell + 1, h / cell + 1);
    let mut grid: Vec<Vec<(f32, f32)>> = vec![Vec::new(); gw * gh];
    let mut out = Vec::new();
    for (_, x, y) in candidates {
        let (gx, gy) = (x / cell, y / cell);
        let (fx, fy) = (x as f32, y as f32);
        let mut near = false;
        'check: for yy in gy.saturating_sub(1)..=(gy + 1).min(gh - 1) {
            for xx in gx.saturating_sub(1)..=(gx + 1).min(gw - 1) {
                if grid[yy * gw + xx].iter().any(|&(px, py)| {
                    (px - fx).powi(2) + (py - fy).powi(2) < MIN_DISTANCE * MIN_DISTANCE
                }) {
                    near = true;
                    break 'check;
                }
            }
        }
        if near {
            continue;
        }
        grid[gy * gw + gx].push((fx, fy));
        out.push((fx, fy));
        if out.len() >= MAX_CORNERS {
            break;
        }
    }
    out
}

const LK_SIDE: usize = (2 * LK_HALF_WINDOW + 1) as usize;
const LK_AREA: usize = LK_SIDE * LK_SIDE;

/// Ventana 21x21 centrada en (x, y) con interpolacion bilineal. Como todos los
/// pixeles de la ventana comparten la misma parte fraccionaria, los pesos se
/// calculan una sola vez; fuera de la imagen se repite el borde.
fn window(img: &Gray, x: f32, y: f32, out: &mut [f32; LK_AREA]) {
    let (x0, y0) = (x - LK_HALF_WINDOW as f32, y - LK_HALF_WINDOW as f32);
    let (bx, by) = (x0.floor(), y0.floor());
    let (fx, fy) = (x0 - bx, y0 - by);
    let (bx, by) = (bx as i64, by as i64);
    let (w, h) = (img.width as i64, img.height as i64);
    let (w00, w10, w01, w11) = (
        (1.0 - fx) * (1.0 - fy),
        fx * (1.0 - fy),
        (1.0 - fx) * fy,
        fx * fy,
    );
    let inside = bx >= 0 && by >= 0 && bx + LK_SIDE as i64 + 1 <= w && by + LK_SIDE as i64 + 1 <= h;
    for r in 0..LK_SIDE {
        for c in 0..LK_SIDE {
            let (xx, yy) = (bx + c as i64, by + r as i64);
            let v = if inside {
                let k = yy as usize * img.width + xx as usize;
                w00 * img.data[k]
                    + w10 * img.data[k + 1]
                    + w01 * img.data[k + img.width]
                    + w11 * img.data[k + img.width + 1]
            } else {
                let get = |x: i64, y: i64| {
                    img.data[y.clamp(0, h - 1) as usize * img.width + x.clamp(0, w - 1) as usize]
                };
                w00 * get(xx, yy)
                    + w10 * get(xx + 1, yy)
                    + w01 * get(xx, yy + 1)
                    + w11 * get(xx + 1, yy + 1)
            };
            out[r * LK_SIDE + c] = v;
        }
    }
}

/// Gradientes por diferencias centrales (se calculan una vez por imagen).
fn gradients(img: &Gray) -> (Gray, Gray) {
    let (w, h) = (img.width, img.height);
    let mut gx = vec![0.0f32; w * h];
    let mut gy = vec![0.0f32; w * h];
    for y in 0..h {
        for x in 0..w {
            let l = img.at(x.saturating_sub(1), y);
            let r = img.at((x + 1).min(w - 1), y);
            let u = img.at(x, y.saturating_sub(1));
            let d = img.at(x, (y + 1).min(h - 1));
            gx[y * w + x] = (r - l) * 0.5;
            gy[y * w + x] = (d - u) * 0.5;
        }
    }
    (
        Gray {
            data: gx,
            width: w,
            height: h,
        },
        Gray {
            data: gy,
            width: w,
            height: h,
        },
    )
}

fn track_point(
    prev: &[Gray],
    grads: &[(Gray, Gray)],
    next: &[Gray],
    px: f32,
    py: f32,
) -> Option<(f32, f32)> {
    let levels = prev.len();
    let mut i0 = [0.0f32; LK_AREA];
    let mut gx = [0.0f32; LK_AREA];
    let mut gy = [0.0f32; LK_AREA];
    let mut i1 = [0.0f32; LK_AREA];
    let mut g = (0.0f32, 0.0f32); // desplazamiento acumulado al nivel actual
    for level in (0..levels).rev() {
        let scale = (1u32 << level) as f32;
        let (ux, uy) = (px / scale, py / scale);
        window(&prev[level], ux, uy, &mut i0);
        window(&grads[level].0, ux, uy, &mut gx);
        window(&grads[level].1, ux, uy, &mut gy);
        let (mut gxx, mut gxy, mut gyy) = (0.0f32, 0.0f32, 0.0f32);
        for k in 0..LK_AREA {
            gxx += gx[k] * gx[k];
            gxy += gx[k] * gy[k];
            gyy += gy[k] * gy[k];
        }
        let det = gxx * gyy - gxy * gxy;
        let min_eig =
            ((gxx + gyy) - ((gxx - gyy).powi(2) + 4.0 * gxy * gxy).sqrt()) / 2.0 / LK_AREA as f32;
        if det.abs() < 1e-6 || min_eig < 1e-4 {
            return None;
        }
        let mut v = (0.0f32, 0.0f32);
        for _ in 0..LK_ITERATIONS {
            window(&next[level], ux + g.0 + v.0, uy + g.1 + v.1, &mut i1);
            let (mut bx, mut by) = (0.0f32, 0.0f32);
            for k in 0..LK_AREA {
                let diff = i0[k] - i1[k];
                bx += diff * gx[k];
                by += diff * gy[k];
            }
            let dx = (gyy * bx - gxy * by) / det;
            let dy = (gxx * by - gxy * bx) / det;
            v.0 += dx;
            v.1 += dy;
            if dx * dx + dy * dy < 1e-4 {
                break;
            }
        }
        g = (g.0 + v.0, g.1 + v.1);
        if level > 0 {
            g = (g.0 * 2.0, g.1 * 2.0);
        }
    }
    let (qx, qy) = (px + g.0, py + g.1);
    let (w, h) = (next[0].width as f32, next[0].height as f32);
    if qx < 0.0 || qy < 0.0 || qx >= w || qy >= h || !qx.is_finite() || !qy.is_finite() {
        return None;
    }
    Some((qx, qy))
}

/// Flujo optico piramidal de Lucas-Kanade, repartido entre los nucleos. `None` si se perdio el punto.
fn lucas_kanade(prev: &[Gray], next: &[Gray], points: &[(f32, f32)]) -> Vec<Option<(f32, f32)>> {
    let grads: Vec<(Gray, Gray)> = prev.iter().map(gradients).collect();
    let threads = std::thread::available_parallelism()
        .map_or(4, |n| n.get())
        .clamp(1, 8);
    let chunk = points.len().div_ceil(threads).max(1);
    let mut out = vec![None; points.len()];
    std::thread::scope(|s| {
        for (pts, res) in points.chunks(chunk).zip(out.chunks_mut(chunk)) {
            let grads = &grads;
            s.spawn(move || {
                for (&(px, py), r) in pts.iter().zip(res.iter_mut()) {
                    *r = track_point(prev, grads, next, px, py);
                }
            });
        }
    });
    out
}

fn solve_3x3(mut a: [[f64; 3]; 3], mut b: [f64; 3]) -> Option<[f64; 3]> {
    for column in 0..3 {
        let pivot = (column..3)
            .max_by(|&left, &right| a[left][column].abs().total_cmp(&a[right][column].abs()))?;
        if a[pivot][column].abs() < 1.0e-9 {
            return None;
        }
        a.swap(column, pivot);
        b.swap(column, pivot);
        let divisor = a[column][column];
        for value in &mut a[column][column..] {
            *value /= divisor;
        }
        b[column] /= divisor;
        for row in 0..3 {
            if row == column {
                continue;
            }
            let factor = a[row][column];
            for index in column..3 {
                a[row][index] -= factor * a[column][index];
            }
            b[row] -= factor * b[column];
        }
    }
    b.iter().all(|value| value.is_finite()).then_some(b)
}

/// Afin `[a b tx; c d ty]` que lleva `src` a `dst`, por minimos cuadrados.
///
/// Una similitud no basta para una cancha en perspectiva: al panear o hacer
/// zoom, la geometria proyectada puede cambiar de escala de forma distinta en
/// cada eje y adquirir una pequena cizalla. La afin captura esa variacion sin
/// introducir los ocho grados de libertad (y la inestabilidad) de una
/// homografia calculada solo con textura de fondo.
fn fit_affine(src: &[(f32, f32)], dst: &[(f32, f32)]) -> Option<[f64; 6]> {
    if src.len() < 3 || src.len() != dst.len() {
        return None;
    }
    let mut normal = [[0.0; 3]; 3];
    let (mut target_x, mut target_y) = ([0.0; 3], [0.0; 3]);
    for (s, d) in src.iter().zip(dst) {
        let row = [f64::from(s.0), f64::from(s.1), 1.0];
        for i in 0..3 {
            for j in 0..3 {
                normal[i][j] += row[i] * row[j];
            }
            target_x[i] += row[i] * f64::from(d.0);
            target_y[i] += row[i] * f64::from(d.1);
        }
    }
    let x = solve_3x3(normal, target_x)?;
    let y = solve_3x3(normal, target_y)?;
    Some([x[0], x[1], x[2], y[0], y[1], y[2]])
}

fn ransac_affine(src: &[(f32, f32)], dst: &[(f32, f32)]) -> Option<([f64; 6], Vec<usize>)> {
    let n = src.len();
    if n < 3 {
        return None;
    }
    let inliers_of = |m: &[f64; 6]| -> Vec<usize> {
        (0..n)
            .filter(|&i| {
                let (x, y) = (f64::from(src[i].0), f64::from(src[i].1));
                let px = m[0] * x + m[1] * y + m[2];
                let py = m[3] * x + m[4] * y + m[5];
                (px - f64::from(dst[i].0)).powi(2) + (py - f64::from(dst[i].1)).powi(2)
                    <= f64::from(RANSAC_THRESHOLD * RANSAC_THRESHOLD)
            })
            .collect()
    };
    let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut next = |m: usize| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state % m as u64) as usize
    };
    let mut best: Option<Vec<usize>> = None;
    for it in 0..RANSAC_ITERATIONS {
        let i = next(n);
        let j = next(n);
        let k = next(n);
        if i == j || i == k || j == k {
            continue;
        }
        let Some(m) = fit_affine(&[src[i], src[j], src[k]], &[dst[i], dst[j], dst[k]]) else {
            continue;
        };
        let inl = inliers_of(&m);
        if best.as_ref().is_none_or(|b| inl.len() > b.len()) {
            best = Some(inl);
        }
        // Con 3 puntos por intento y una fraccion buena de inliers, unos pocos cientos bastan (99,9 %).
        let frac = best.as_ref().map_or(0.0, |b| b.len() as f64 / n as f64);
        if frac > 0.0 {
            let needed = ((1.0f64 - 0.999).ln() / (1.0 - frac.powi(3)).max(1e-12).ln()).ceil();
            if needed.is_finite() && (it + 1) as f64 >= needed.max(50.0) {
                break;
            }
        }
    }
    let inl = best?;
    let s: Vec<_> = inl.iter().map(|&i| src[i]).collect();
    let d: Vec<_> = inl.iter().map(|&i| dst[i]).collect();
    fit_affine(&s, &d).map(|m| (m, inl))
}

fn has_spatial_support(
    points: &[(f32, f32)],
    inliers: &[usize],
    width: usize,
    height: usize,
) -> bool {
    let (mut min_x, mut max_x) = (f32::INFINITY, f32::NEG_INFINITY);
    let (mut min_y, mut max_y) = (f32::INFINITY, f32::NEG_INFINITY);
    for &index in inliers {
        min_x = min_x.min(points[index].0);
        max_x = max_x.max(points[index].0);
        min_y = min_y.min(points[index].1);
        max_y = max_y.max(points[index].1);
    }
    max_x - min_x >= width as f32 * MIN_MOTION_SPAN_X
        && max_y - min_y >= height as f32 * MIN_MOTION_SPAN_Y
}

/// Escalas principales de la parte lineal de una afin. Permiten rechazar una
/// cizalla extrema aunque su determinante (escala de area) parezca normal.
fn affine_principal_scales(m: &[f64; 6]) -> Option<(f64, f64)> {
    let trace = m[0].powi(2) + m[1].powi(2) + m[3].powi(2) + m[4].powi(2);
    let determinant_sq = (m[0] * m[4] - m[1] * m[3]).powi(2);
    let discriminant = (trace * trace - 4.0 * determinant_sq).max(0.0).sqrt();
    let minimum = ((trace - discriminant) * 0.5).max(0.0).sqrt();
    let maximum = ((trace + discriminant) * 0.5).max(0.0).sqrt();
    (minimum.is_finite() && maximum.is_finite() && minimum > 0.0).then_some((minimum, maximum))
}

/// Estima el movimiento de camara cuadro a cuadro.
pub struct CameraEstimator {
    prev_pyramid: Option<Vec<Gray>>,
    prev_hsv: Option<Vec<[u8; 3]>>,
    scene_cut_threshold: f64,
    work_height: usize,
}

/// Resultado de un cuadro.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FrameMotion {
    pub camera: CameraMotion,
    pub scene_change: f64,
    /// Hay suficientes referencias coherentes para propagar geometria.
    pub reliable: bool,
}

impl CameraEstimator {
    pub fn new(scene_cut_threshold: f64) -> Self {
        Self::with_work_height(scene_cut_threshold, WORK_HEIGHT)
    }

    /// Permite que procesos fuera de linea elijan un equilibrio explicito
    /// entre precision y velocidad. La deteccion de cortes conserva siempre
    /// su resolucion reducida independiente.
    pub fn with_work_height(scene_cut_threshold: f64, work_height: usize) -> Self {
        Self {
            prev_pyramid: None,
            prev_hsv: None,
            scene_cut_threshold,
            work_height: work_height.clamp(180, WORK_HEIGHT),
        }
    }

    /// `boxes`: detecciones del cuadro (se excluyen del fondo), en pixeles originales.
    pub fn step(&mut self, img: &RgbImage, boxes: &[BoxPx]) -> FrameMotion {
        let gray = gray_resized(img, self.work_height);
        let scale = self.work_height as f64 / img.height as f64;
        let mut mask = vec![true; gray.width * gray.height];
        for b in boxes {
            let x0 = ((b.x1 * scale) as i64 - 4).max(0) as usize;
            let y0 = ((b.y1 * scale) as i64 - 4).max(0) as usize;
            let x1 = (((b.x2 * scale) as i64 + 4).max(0) as usize).min(gray.width);
            let y1 = (((b.y2 * scale) as i64 + 4).max(0) as usize).min(gray.height);
            for y in y0..y1 {
                for m in &mut mask[y * gray.width + x0.min(gray.width)..y * gray.width + x1] {
                    *m = false;
                }
            }
        }
        let top = (0.06 * self.work_height as f64) as usize; // marcador / reloj de la transmision
        for m in &mut mask[..top * gray.width] {
            *m = false;
        }
        let hsv = small_hsv(img);
        let change = self
            .prev_hsv
            .as_ref()
            .map_or(0.0, |p| scene_change(p, &hsv));
        let mut pyramid = vec![gray];
        for _ in 0..LK_LEVELS {
            let next = pyramid.last().unwrap().downsample();
            pyramid.push(next);
        }
        let mut camera = CameraMotion::IDENTITY;
        let mut reliable = false;
        if let Some(prev) = &self.prev_pyramid {
            if change < self.scene_cut_threshold {
                if let Some(estimated) = estimate(prev, &pyramid, &mask_for(prev, &pyramid, &mask))
                {
                    camera = estimated;
                    // A pixeles originales y control de valores imposibles.
                    camera.m[2] /= scale;
                    camera.m[5] /= scale;
                    let scales = affine_principal_scales(&camera.m);
                    let (w, h) = (img.width as f64, img.height as f64);
                    reliable = scales.is_some_and(|(minimum, maximum)| {
                        0.82 < minimum && maximum < 1.22 && maximum / minimum < 1.25
                    }) && camera.m[2].abs() <= 0.25 * w
                        && camera.m[5].abs() <= 0.25 * h;
                    if !reliable {
                        camera = CameraMotion::IDENTITY;
                    }
                }
            }
        }
        self.prev_pyramid = Some(pyramid);
        self.prev_hsv = Some(hsv);
        FrameMotion {
            camera,
            scene_change: change,
            reliable,
        }
    }
}

// La mascara de fondo se calcula sobre el cuadro actual (como el prototipo).
fn mask_for<'a>(_prev: &[Gray], _cur: &[Gray], mask: &'a [bool]) -> &'a [bool] {
    mask
}

fn estimate(prev: &[Gray], cur: &[Gray], mask: &[bool]) -> Option<CameraMotion> {
    let points = good_features(&prev[0], mask);
    if points.len() < 12 {
        return None;
    }
    let tracked_forward = lucas_kanade(prev, cur, &points);
    let forward_points: Vec<_> = tracked_forward.iter().flatten().copied().collect();
    if forward_points.len() < MIN_MOTION_INLIERS {
        return None;
    }
    // La comprobacion ida-vuelta evita aceptar una esquina que LK encontro en
    // otra textura parecida durante un paneo, una oclusion o desenfoque.
    let tracked_backward = lucas_kanade(cur, prev, &forward_points);
    let mut backward_index = 0;
    let (src, dst): (Vec<_>, Vec<_>) = points
        .iter()
        .zip(&tracked_forward)
        .filter_map(|(&p, q)| {
            let q = (*q)?;
            let back = tracked_backward.get(backward_index).copied().flatten();
            backward_index += 1;
            let back = back?;
            let error_sq = (back.0 - p.0).powi(2) + (back.1 - p.1).powi(2);
            (error_sq <= FORWARD_BACKWARD_THRESHOLD.powi(2)).then_some((p, q))
        })
        .unzip();
    if src.len() < MIN_MOTION_INLIERS {
        return None;
    }
    let (m, inliers) = ransac_affine(&src, &dst)?;
    if inliers.len() < MIN_MOTION_INLIERS
        || inliers.len() as f64 / (src.len() as f64) < MIN_MOTION_INLIER_RATIO
    {
        return None;
    }
    // Un grupo pequeno localizado en una sola tribuna o jugador puede ser
    // internamente coherente y aun asi no describir el movimiento de cámara.
    if !has_spatial_support(&src, &inliers, prev[0].width, prev[0].height) {
        return None;
    }
    Some(CameraMotion { m })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Textura de prueba con esquinas (tablero suavizado con ruido determinista).
    fn texture(w: usize, h: usize, shift_x: f32, shift_y: f32) -> Vec<u8> {
        let mut out = Vec::with_capacity(w * h * 3);
        for y in 0..h {
            for x in 0..w {
                let (fx, fy) = (x as f32 - shift_x, y as f32 - shift_y);
                let v = 128.0
                    + 60.0 * ((fx / 9.0).sin() * (fy / 7.0).cos())
                    + 40.0 * ((fx / 23.0 + fy / 17.0).sin());
                let v = v.clamp(0.0, 255.0) as u8;
                out.extend_from_slice(&[v, v, v]);
            }
        }
        out
    }

    #[test]
    fn mide_un_paneo_horizontal() {
        let (w, h) = (640, 540);
        let a = texture(w, h, 0.0, 0.0);
        let b = texture(w, h, 6.0, 0.0); // el contenido se movio 6 px a la derecha
        let mut est = CameraEstimator::new(30.0);
        est.step(
            &RgbImage {
                data: &a,
                width: w,
                height: h,
            },
            &[],
        );
        let r = est.step(
            &RgbImage {
                data: &b,
                width: w,
                height: h,
            },
            &[],
        );
        assert!((r.camera.m[2] - 6.0).abs() < 0.5, "tx {}", r.camera.m[2]);
        assert!(r.camera.m[5].abs() < 0.5, "ty {}", r.camera.m[5]);
        assert!((r.camera.scale() - 1.0).abs() < 0.01);
        assert!(r.reliable);
    }

    #[test]
    fn un_cuadro_distinto_es_corte() {
        let (w, h) = (320, 270);
        let a = texture(w, h, 0.0, 0.0);
        let b: Vec<u8> = vec![20; w * h * 3];
        let mut est = CameraEstimator::new(30.0);
        est.step(
            &RgbImage {
                data: &a,
                width: w,
                height: h,
            },
            &[],
        );
        let r = est.step(
            &RgbImage {
                data: &b,
                width: w,
                height: h,
            },
            &[],
        );
        assert!(r.scene_change > 30.0);
        assert_eq!(r.camera, CameraMotion::IDENTITY);
        assert!(!r.reliable);
    }

    /// Tiempos por parte con un cuadro 1080p (cargo test --release -- --ignored --nocapture).
    #[test]
    #[ignore]
    fn tiempos_por_parte() {
        use std::time::Instant;
        let (w, h) = (1920, 1080);
        let a = texture(w, h, 0.0, 0.0);
        let b = texture(w, h, 7.0, 2.0);
        let (ia, ib) = (
            RgbImage {
                data: &a,
                width: w,
                height: h,
            },
            RgbImage {
                data: &b,
                width: w,
                height: h,
            },
        );
        let t = Instant::now();
        let ga = gray_resized(&ia, WORK_HEIGHT);
        let gb = gray_resized(&ib, WORK_HEIGHT);
        eprintln!("gris x2 {:?}", t.elapsed());
        let t = Instant::now();
        let _ = small_hsv(&ia);
        eprintln!("hsv {:?}", t.elapsed());
        let t = Instant::now();
        let mut pa = vec![ga];
        let mut pb = vec![gb];
        for _ in 0..LK_LEVELS {
            let n = pa.last().unwrap().downsample();
            pa.push(n);
            let n = pb.last().unwrap().downsample();
            pb.push(n);
        }
        eprintln!("piramides {:?}", t.elapsed());
        let mask = vec![true; pa[0].width * pa[0].height];
        let t = Instant::now();
        let pts = good_features(&pa[0], &mask);
        eprintln!("esquinas {:?} ({} puntos)", t.elapsed(), pts.len());
        let t = Instant::now();
        let tr = lucas_kanade(&pa, &pb, &pts);
        eprintln!("flujo {:?}", t.elapsed());
        let (src, dst): (Vec<_>, Vec<_>) = pts
            .iter()
            .zip(&tr)
            .filter_map(|(&p, q)| q.map(|q| (p, q)))
            .unzip();
        let t = Instant::now();
        let r = ransac_affine(&src, &dst);
        eprintln!("ransac {:?} {:?}", t.elapsed(), r.map(|x| x.0));
    }

    #[test]
    fn afin_exacta_con_tres_puntos() {
        let m = fit_affine(
            &[(0.0, 0.0), (10.0, 0.0), (0.0, 10.0)],
            &[(5.0, 5.0), (5.0, 15.0), (-5.0, 5.0)],
        )
        .unwrap();
        // Rotacion de 90 grados y traslacion (5, 5).
        assert!(
            m[0].abs() < 1e-9
                && (m[1] + 1.0).abs() < 1e-9
                && (m[2] - 5.0).abs() < 1e-9
                && (m[3] - 1.0).abs() < 1e-9
                && m[4].abs() < 1e-9
                && (m[5] - 5.0).abs() < 1e-9
        );
    }

    #[test]
    fn recupera_escala_por_eje_y_cizalla() {
        let src = vec![
            (0.0, 0.0),
            (100.0, 0.0),
            (0.0, 80.0),
            (100.0, 80.0),
            (40.0, 25.0),
        ];
        let expected: [f64; 6] = [1.03, 0.04, 7.0, -0.02, 0.97, 3.0];
        let dst: Vec<_> = src
            .iter()
            .map(|&(x, y)| {
                (
                    (expected[0] * f64::from(x) + expected[1] * f64::from(y) + expected[2]) as f32,
                    (expected[3] * f64::from(x) + expected[4] * f64::from(y) + expected[5]) as f32,
                )
            })
            .collect();
        let (actual, inliers) = ransac_affine(&src, &dst).unwrap();
        assert_eq!(inliers.len(), src.len());
        for (actual, expected) in actual.iter().zip(expected) {
            assert!(
                (*actual - expected).abs() < 1.0e-5,
                "{actual} != {expected}"
            );
        }
    }

    #[test]
    fn rechaza_una_cizalla_extrema_con_area_aparentemente_normal() {
        let matrix = [1.0, 1.5, 0.0, 0.0, 1.0, 0.0];
        let (minimum, maximum) = affine_principal_scales(&matrix).unwrap();
        assert!(maximum / minimum > 1.25);
    }

    #[test]
    fn rechaza_referencias_concentradas_en_una_sola_zona() {
        let localized: Vec<_> = (0..18)
            .map(|index| (100.0 + index as f32, 100.0 + (index % 3) as f32))
            .collect();
        let indices: Vec<_> = (0..localized.len()).collect();
        assert!(!has_spatial_support(&localized, &indices, 960, 540));

        let distributed = vec![(40.0, 50.0), (920.0, 60.0), (60.0, 480.0), (900.0, 490.0)];
        let distributed_indices: Vec<_> = (0..distributed.len()).collect();
        assert!(has_spatial_support(
            &distributed,
            &distributed_indices,
            960,
            540
        ));
    }
}
