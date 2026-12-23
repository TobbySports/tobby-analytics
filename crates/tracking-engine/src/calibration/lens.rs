//! Curvatura de la lente. La homografia supone una camara perfecta, donde las rectas se
//! ven rectas; las lentes de gran angular las comban y la cancha encajaba en el centro
//! pero se separaba hasta 2 m en los bordes. Aqui se mide una sola curvatura por clip con
//! las lineas blancas y se reajusta la cancha con ella. Si no mejora, no se toca nada.

use super::line_alignment::{CIRCLE, FieldLine, LineSample, apply, field_lines, invert};
use super::{FootballFieldGeometry, ImageSize, VideoPointPixels};

/// Menos que esto no se distingue del ruido de la medicion.
const MINIMUM_CURVATURE: f64 = 0.01;
const MAXIMUM_CURVATURE: f64 = 0.2;
/// La lente es una sola: si cada cuadro da una curvatura distinta, no se esta midiendo.
const MAXIMUM_SPREAD: f64 = 0.015;
const MINIMUM_FRAMES: usize = 5;
const FRAMES_TO_MEASURE: usize = 60;
const FRAMES_TO_VALIDATE: usize = 12;
/// Lineas (o circulo) para medir la curvatura y para reajustar un cuadro.
const LINES_TO_MEASURE: usize = 6;
const LINES_TO_REFINE: usize = 4;
/// Las lineas que el ajuste no vio tienen que mejorar al menos un 10 %.
const REQUIRED_GAIN: f64 = 0.9;
/// Escala robusta (m): mas lejos, un punto pesa cada vez menos.
const ROBUST_SCALE_M: f64 = 0.15;
/// Cuanto cuesta apartarse de la cancha original: 10 px equivalen a `ROBUST_SCALE_M`.
const PRIOR_PX: f64 = 10.0;
/// Un cuadro toma la correccion de sus vecinos medidos hasta esta distancia.
const MAXIMUM_REACH_FRAMES: usize = 40;

/// Lente radial de un termino: `ideal = centro + v (1 + k |v|^2)`, con `v` la posicion en
/// el video respecto al centro, en medios anchos. `k = 0` es una lente perfecta.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Lens {
    pub k: f64,
    center: [f64; 2],
    half_width: f64,
}

impl Lens {
    pub fn new(k: f64, video: ImageSize) -> Self {
        let half_width = f64::from(video.width) / 2.0;
        Self {
            k,
            center: [half_width, f64::from(video.height) / 2.0],
            half_width,
        }
    }

    fn normalize(&self, point: [f64; 2]) -> [f64; 2] {
        [
            (point[0] - self.center[0]) / self.half_width,
            (point[1] - self.center[1]) / self.half_width,
        ]
    }

    fn denormalize(&self, point: [f64; 2]) -> [f64; 2] {
        [
            point[0] * self.half_width + self.center[0],
            point[1] * self.half_width + self.center[1],
        ]
    }

    /// Del pixel que se ve al que daria una camara perfecta.
    pub fn undistort(&self, point: VideoPointPixels) -> VideoPointPixels {
        let [x, y] = self.normalize([point.x, point.y]);
        let factor = 1.0 + self.k * (x * x + y * y);
        let [x, y] = self.denormalize([x * factor, y * factor]);
        VideoPointPixels { x, y }
    }

    /// Lo inverso: donde se ve en el video un punto de la camara perfecta.
    pub fn distort(&self, point: VideoPointPixels) -> VideoPointPixels {
        let [x, y] = self.normalize([point.x, point.y]);
        let factor = distorted_ratio(self.k, x.hypot(y));
        let [x, y] = self.denormalize([x * factor, y * factor]);
        VideoPointPixels { x, y }
    }
}

/// `r_video / r_ideal`. Con `k < 0` la curva deja de crecer lejos de la imagen: desde ahi
/// se sigue con la misma proporcion, para que un punto muy lejano no vuelva hacia el centro.
fn distorted_ratio(k: f64, ideal: f64) -> f64 {
    if k == 0.0 || ideal < 1.0e-12 {
        return 1.0;
    }
    let mut target = ideal;
    if k < 0.0 {
        let turn = (-1.0 / (3.0 * k)).sqrt() * 0.95;
        target = target.min(turn * (1.0 + k * turn * turn));
    }
    let mut radius = target;
    for _ in 0..20 {
        let step = (radius * (1.0 + k * radius * radius) - target)
            / (1.0 + 3.0 * k * radius * radius);
        radius -= step;
        if step.abs() < 1.0e-12 {
            break;
        }
    }
    radius / target
}

/// Un cuadro calibrado sin tener en cuenta la lente.
#[derive(Debug, Clone, Copy)]
pub struct LensFrame {
    pub index: usize,
    pub scene_id: u32,
    pub homography: [f64; 9],
    /// Ancla puesta a mano: solo se le quita la curvatura, no se reajusta a las lineas.
    pub fixed: bool,
}

#[derive(Debug, Clone)]
pub struct LensRefinement {
    pub lens: Lens,
    /// Una por cuadro de entrada: metros a pixeles de la camara perfecta.
    pub homographies: Vec<[f64; 9]>,
}

/// Puntos de una linea ya en unidades de la lente.
struct Observed {
    line: u8,
    points: Vec<[f64; 2]>,
}

struct Solver<'a> {
    lines: &'a [FieldLine],
    circle: ([f64; 2], f64),
    lens: Lens,
}

/// Los 8 numeros de la correccion `D` (la novena entrada es 1) y la curvatura.
type Parameters = [f64; 9];
const IDENTITY: Parameters = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0];

impl Solver<'_> {
    fn observed(&self, samples: &[LineSample]) -> Vec<Observed> {
        let mut result: Vec<Observed> = Vec::new();
        for sample in samples {
            let point = self
                .lens
                .normalize(sample.position_px.map(f64::from));
            match result.iter_mut().find(|item| item.line == sample.line) {
                Some(item) => item.points.push(point),
                None => result.push(Observed {
                    line: sample.line,
                    points: vec![point],
                }),
            }
        }
        result
    }

    /// Distancia (m) de un punto visto a su linea, con la correccion `p`.
    fn error(&self, line: u8, to_field: &[f64; 9], p: &Parameters, point: [f64; 2]) -> f64 {
        let Some(field) = corrected(p, point).and_then(|ideal| apply(to_field, ideal)) else {
            return 10.0;
        };
        let error = if line == CIRCLE {
            let (center, radius) = self.circle;
            (field[0] - center[0]).hypot(field[1] - center[1]) - radius
        } else {
            self.lines[usize::from(line)].coordinates(field).1
        };
        error.clamp(-10.0, 10.0)
    }

    fn residuals(
        &self,
        observed: &[&Observed],
        to_field: &[f64; 9],
        p: &Parameters,
        output: &mut Vec<f64>,
    ) {
        output.clear();
        for item in observed {
            let weight = (20.0 / item.points.len() as f64).sqrt();
            for &point in &item.points {
                let error = self.error(item.line, to_field, p, point) / ROBUST_SCALE_M;
                // Perdida "soft L1" escrita como un residuo.
                let robust = (2.0 * ((1.0 + error * error).sqrt() - 1.0)).sqrt();
                output.push(weight * robust.copysign(error));
            }
        }
        for x in [-0.9, 0.0, 0.9] {
            for y in [-0.45, 0.0, 0.45] {
                let moved = corrected(p, [x, y]).unwrap_or([10.0, 10.0]);
                let scale = self.lens.half_width / PRIOR_PX;
                output.push((moved[0] - x) * scale);
                output.push((moved[1] - y) * scale);
            }
        }
    }

    /// Levenberg-Marquardt. Con `free_curvature` tambien busca la curvatura.
    fn fit(
        &self,
        observed: &[&Observed],
        homography: &[f64; 9],
        k: f64,
        free_curvature: bool,
    ) -> Option<Parameters> {
        let to_field = self.to_field(homography)?;
        let size = if free_curvature { 9 } else { 8 };
        let mut p = IDENTITY;
        p[8] = k;
        let (mut residuals, mut trial) = (Vec::new(), Vec::new());
        self.residuals(observed, &to_field, &p, &mut residuals);
        let mut cost: f64 = residuals.iter().map(|value| value * value).sum();
        let mut damping = 1.0e-3;
        let mut jacobian: Vec<Vec<f64>> = vec![Vec::new(); size];
        for _ in 0..25 {
            for (column, values) in jacobian.iter_mut().enumerate() {
                let mut moved = p;
                moved[column] += 1.0e-6;
                self.residuals(observed, &to_field, &moved, &mut trial);
                values.clear();
                values.extend(trial.iter().zip(&residuals).map(|(b, a)| (b - a) / 1.0e-6));
            }
            let dot = |a: &[f64], b: &[f64]| a.iter().zip(b).map(|(a, b)| a * b).sum::<f64>();
            let mut normal = [[0.0; 10]; 9];
            for row in 0..size {
                for column in 0..size {
                    normal[row][column] = dot(&jacobian[row], &jacobian[column]);
                }
                normal[row][9] = -dot(&jacobian[row], &residuals);
            }
            let mut gained = 0.0;
            for _ in 0..8 {
                let mut system = normal;
                for (index, row) in system.iter_mut().enumerate().take(size) {
                    row[index] *= 1.0 + damping;
                    row[index] += 1.0e-12;
                }
                let Some(step) = solve(system, size) else {
                    damping *= 10.0;
                    continue;
                };
                let mut candidate = p;
                for index in 0..size {
                    candidate[index] += step[index];
                }
                self.residuals(observed, &to_field, &candidate, &mut trial);
                let next: f64 = trial.iter().map(|value| value * value).sum();
                if next.is_finite() && next < cost {
                    gained = (cost - next) / cost.max(1.0e-12);
                    p = candidate;
                    cost = next;
                    std::mem::swap(&mut residuals, &mut trial);
                    damping = (damping * 0.3).max(1.0e-9);
                    break;
                }
                damping *= 10.0;
            }
            if gained < 1.0e-6 {
                break;
            }
        }
        p.iter().all(|value| value.is_finite()).then_some(p)
    }

    /// Error mediano (m) de una linea.
    fn line_error(&self, item: &Observed, homography: &[f64; 9], p: &Parameters) -> Option<f64> {
        let to_field = self.to_field(homography)?;
        let mut errors: Vec<f64> = item
            .points
            .iter()
            .map(|&point| self.error(item.line, &to_field, p, point).abs())
            .collect();
        errors.sort_by(f64::total_cmp);
        errors.get(errors.len() / 2).copied()
    }

    /// De unidades de la lente a metros.
    fn to_field(&self, homography: &[f64; 9]) -> Option<[f64; 9]> {
        invert(multiply(&self.from_pixels(), homography))
    }

    fn from_pixels(&self) -> [f64; 9] {
        let scale = 1.0 / self.lens.half_width;
        [
            scale,
            0.0,
            -self.lens.center[0] * scale,
            0.0,
            scale,
            -self.lens.center[1] * scale,
            0.0,
            0.0,
            1.0,
        ]
    }

    /// Homografia corregida, con la misma escala que la original: la columna vertical de
    /// la camara 3D se conserva y tiene que seguir siendo comparable.
    fn corrected_homography(
        &self,
        homography: &[f64; 9],
        p: &Parameters,
        middle: [f64; 2],
    ) -> Option<[f64; 9]> {
        let from_pixels = self.from_pixels();
        let correction = [p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], 1.0];
        let result = multiply(
            &invert(from_pixels)?,
            &multiply(&invert(correction)?, &multiply(&from_pixels, homography)),
        );
        let depth = |m: &[f64; 9]| m[6] * middle[0] + m[7] * middle[1] + m[8];
        let scale = depth(homography) / depth(&result);
        let result = result.map(|value| value * scale);
        (scale > 0.0 && result.iter().all(|value| value.is_finite())).then_some(result)
    }
}

/// Mide la curvatura del clip y reajusta la cancha. `None` si la lente no se nota, si las
/// mediciones no coinciden entre si o si las lineas no usadas en el ajuste no mejoran.
pub fn refine_with_lens(
    frames: &[LensFrame],
    samples: &[(usize, Vec<LineSample>)],
    geometry: &FootballFieldGeometry,
    video: ImageSize,
) -> Option<LensRefinement> {
    let field = geometry.dimensions();
    let middle = [field.length_m / 2.0, field.width_m / 2.0];
    let lines = field_lines(geometry);
    let solver = Solver {
        lines: &lines,
        circle: (middle, 9.15),
        lens: Lens::new(0.0, video),
    };
    // (posicion en `frames`, lineas vistas)
    let measured: Vec<(usize, Vec<Observed>)> = samples
        .iter()
        .filter_map(|(index, samples)| {
            let position = frames.binary_search_by_key(index, |frame| frame.index).ok()?;
            Some((position, solver.observed(samples)))
        })
        .collect();

    let rich: Vec<_> = measured
        .iter()
        .filter(|(_, observed)| observed.len() >= LINES_TO_MEASURE)
        .collect();
    let mut curvatures: Vec<f64> = evenly(&rich, FRAMES_TO_MEASURE)
        .filter_map(|(position, observed)| {
            let all: Vec<&Observed> = observed.iter().collect();
            solver
                .fit(&all, &frames[*position].homography, 0.0, true)
                .map(|p| p[8])
        })
        .collect();
    if curvatures.len() < MINIMUM_FRAMES {
        return None;
    }
    curvatures.sort_by(f64::total_cmp);
    let quantile = |q: f64| curvatures[((curvatures.len() - 1) as f64 * q).round() as usize];
    let k = quantile(0.5);
    if !(MINIMUM_CURVATURE..=MAXIMUM_CURVATURE).contains(&k.abs())
        || quantile(0.75) - quantile(0.25) > MAXIMUM_SPREAD
    {
        return None;
    }

    // Prueba honesta: ajustar sin una linea y medir justo en ella. Tampoco se ajusta a las
    // lineas cuando la lente es recta: en Barcelona-Real Madrid, Napoli-Como y
    // Espana-Inglaterra las lineas no usadas quedaban entre un 16 y un 65 % peor.
    let (mut before, mut after) = (0.0, 0.0);
    for (position, observed) in evenly(&rich, FRAMES_TO_VALIDATE) {
        let homography = &frames[*position].homography;
        for hidden in observed {
            let others: Vec<&Observed> = observed
                .iter()
                .filter(|item| item.line != hidden.line)
                .collect();
            let Some(p) = solver.fit(&others, homography, k, false) else {
                continue;
            };
            if let (Some(old), Some(new)) = (
                solver.line_error(hidden, homography, &IDENTITY),
                solver.line_error(hidden, homography, &p),
            ) {
                before += old.min(2.0);
                after += new.min(2.0);
            }
        }
    }
    if before == 0.0 || after > before * REQUIRED_GAIN {
        return None;
    }

    // Correccion de cada cuadro medido; a las anclas manuales, solo la lente.
    let mut knots: Vec<(usize, Parameters)> = measured
        .iter()
        .filter(|(position, observed)| {
            observed.len() >= LINES_TO_REFINE && !frames[*position].fixed
        })
        .filter_map(|(position, observed)| {
            let all: Vec<&Observed> = observed.iter().collect();
            Some((
                *position,
                solver.fit(&all, &frames[*position].homography, k, false)?,
            ))
        })
        .collect();
    knots = smooth_knots(&knots, frames);
    let lens_only = solver.fit(&[], &frames[0].homography, k, false)?;
    for (position, frame) in frames.iter().enumerate() {
        if frame.fixed {
            knots.retain(|(knot, _)| *knot != position);
            knots.push((position, lens_only));
        }
    }
    knots.sort_by_key(|(position, _)| *position);

    let homographies = frames
        .iter()
        .enumerate()
        .map(|(position, frame)| {
            let p = correction_at(position, frames, &knots, &lens_only);
            solver.corrected_homography(&frame.homography, &p, middle)
        })
        .collect::<Option<Vec<_>>>()?;
    Some(LensRefinement {
        lens: Lens::new(k, video),
        homographies,
    })
}

/// La misma cancha pero vista con la lente puesta: permite volver a usar una ancla
/// guardada en una calibracion que empieza sin conocer la lente.
pub fn homography_without_lens(
    homography: [f64; 9],
    lens: Lens,
    geometry: &FootballFieldGeometry,
    video: ImageSize,
) -> Option<[f64; 9]> {
    let field = geometry.dimensions();
    let lines = field_lines(geometry);
    let middle = [field.length_m / 2.0, field.width_m / 2.0];
    let solver = Solver {
        lines: &lines,
        circle: (middle, 9.15),
        lens: Lens::new(0.0, video),
    };
    let p = solver.fit(&[], &homography, lens.k, false)?;
    let correction = invert([p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], 1.0])?;
    let scale = correction[8];
    let mut inverse = IDENTITY;
    for index in 0..8 {
        inverse[index] = correction[index] / scale;
    }
    solver.corrected_homography(&homography, &inverse, middle)
}

/// Promedia cada correccion con sus vecinas del mismo plano, para que no tiemble.
fn smooth_knots(knots: &[(usize, Parameters)], frames: &[LensFrame]) -> Vec<(usize, Parameters)> {
    let near = |a: usize, b: usize| {
        frames[a].scene_id == frames[b].scene_id
            && frames[a].index.abs_diff(frames[b].index) <= MAXIMUM_REACH_FRAMES
    };
    (0..knots.len())
        .map(|current| {
            let (position, p) = knots[current];
            let (mut sum, mut total) = (p.map(|value| value * 2.0), 2.0);
            for neighbour in [current.checked_sub(1), Some(current + 1)] {
                let neighbour = neighbour
                    .and_then(|index| knots.get(index))
                    .filter(|(other, _)| near(position, *other));
                if let Some((_, q)) = neighbour {
                    for index in 0..9 {
                        sum[index] += q[index];
                    }
                    total += 1.0;
                }
            }
            (position, sum.map(|value| value / total))
        })
        .collect()
}

fn correction_at(
    position: usize,
    frames: &[LensFrame],
    knots: &[(usize, Parameters)],
    lens_only: &Parameters,
) -> Parameters {
    let split = knots.partition_point(|(knot, _)| *knot <= position);
    let usable = |index: Option<usize>| {
        index
            .and_then(|index| knots.get(index))
            .filter(|(knot, _)| frames[*knot].scene_id == frames[position].scene_id)
            .map(|(knot, p)| (frames[*knot].index.abs_diff(frames[position].index), p))
            .filter(|(distance, _)| *distance <= MAXIMUM_REACH_FRAMES)
    };
    let mix = |a: &Parameters, b: &Parameters, t: f64| {
        std::array::from_fn(|index| a[index] * (1.0 - t) + b[index] * t)
    };
    match (usable(split.checked_sub(1)), usable(Some(split))) {
        (Some((0, p)), _) => *p,
        (Some((left, a)), Some((right, b))) => {
            mix(a, b, left as f64 / (left + right).max(1) as f64)
        }
        // Al alejarse del ultimo cuadro medido se vuelve poco a poco a corregir solo la lente.
        (Some((distance, p)), None) | (None, Some((distance, p))) => {
            mix(p, lens_only, distance as f64 / MAXIMUM_REACH_FRAMES as f64)
        }
        (None, None) => *lens_only,
    }
}

fn evenly<T>(items: &[T], maximum: usize) -> impl Iterator<Item = &T> {
    let step = items.len().div_ceil(maximum).max(1);
    items.iter().step_by(step)
}

/// Punto visto -> camara perfecta -> donde lo ponia la cancha original.
fn corrected(p: &Parameters, point: [f64; 2]) -> Option<[f64; 2]> {
    let factor = 1.0 + p[8] * (point[0] * point[0] + point[1] * point[1]);
    apply(
        &[p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], 1.0],
        [point[0] * factor, point[1] * factor],
    )
}

fn multiply(a: &[f64; 9], b: &[f64; 9]) -> [f64; 9] {
    std::array::from_fn(|index| {
        let (row, column) = (index / 3, index % 3);
        (0..3).map(|k| a[row * 3 + k] * b[k * 3 + column]).sum()
    })
}

/// Gauss con pivoteo sobre las primeras `size` filas; el termino independiente va en la 9.
fn solve(mut system: [[f64; 10]; 9], size: usize) -> Option<[f64; 9]> {
    for column in 0..size {
        let pivot = (column..size)
            .max_by(|&a, &b| system[a][column].abs().total_cmp(&system[b][column].abs()))?;
        if system[pivot][column].abs() < 1.0e-15 {
            return None;
        }
        system.swap(column, pivot);
        for row in column + 1..size {
            let factor = system[row][column] / system[column][column];
            for index in (column..size).chain([9]) {
                system[row][index] -= factor * system[column][index];
            }
        }
    }
    let mut result = [0.0; 9];
    for row in (0..size).rev() {
        let known: f64 = (row + 1..size).map(|c| system[row][c] * result[c]).sum();
        result[row] = (system[row][9] - known) / system[row][row];
    }
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    const VIDEO: ImageSize = ImageSize {
        width: 1280,
        height: 720,
    };
    /// Camara tactica parecida a una real: banda cercana abajo, lejana arriba.
    const VIEW: [f64; 9] = [
        9.0, 2.6, 140.0, 0.0, 6.6, 255.0, 0.0, 0.0042, 1.0,
    ];

    fn seen_through(lens: Lens, geometry: &FootballFieldGeometry) -> Vec<LineSample> {
        let mut samples = Vec::new();
        let mut add = |line: u8, field: [f64; 2]| {
            let Some([x, y]) = apply(&VIEW, field) else {
                return;
            };
            let seen = lens.distort(VideoPointPixels { x, y });
            if (0.0..1280.0).contains(&seen.x) && (0.0..720.0).contains(&seen.y) {
                samples.push(LineSample {
                    line,
                    position_px: [seen.x as f32, seen.y as f32],
                });
            }
        };
        for (id, line) in field_lines(geometry).iter().enumerate() {
            for step in 0..40 {
                add(id as u8, line.at(line.length * f64::from(step) / 39.0));
            }
        }
        for step in 0..48 {
            let angle = f64::from(step) * std::f64::consts::TAU / 48.0;
            add(CIRCLE, [52.5 + 9.15 * angle.cos(), 34.0 + 9.15 * angle.sin()]);
        }
        samples
    }

    fn frames(count: usize, homography: [f64; 9]) -> Vec<LensFrame> {
        (0..count)
            .map(|index| LensFrame {
                index: index * 5,
                scene_id: 0,
                homography,
                fixed: false,
            })
            .collect()
    }

    #[test]
    fn quitar_y_poner_la_curvatura_son_inversas() {
        for k in [-0.08, -0.035, 0.0, 0.05] {
            let lens = Lens::new(k, VIDEO);
            for (x, y) in [(0.0, 0.0), (1279.0, 719.0), (640.0, 360.0), (100.0, 600.0)] {
                let back = lens.distort(lens.undistort(VideoPointPixels { x, y }));
                assert!((back.x - x).hypot(back.y - y) < 1.0e-6, "{k} {back:?}");
            }
        }
        // Muy lejos de la imagen un punto no puede volver hacia el centro.
        let lens = Lens::new(-0.08, VIDEO);
        let far = |x| lens.distort(VideoPointPixels { x, y: 360.0 }).x;
        assert!(far(9_000.0) > far(3_000.0) && far(3_000.0) > far(1_500.0));
    }

    #[test]
    fn mide_la_lente_y_deja_la_cancha_sobre_las_lineas() {
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let lens = Lens::new(-0.035, VIDEO);
        let seen = seen_through(lens, &geometry);
        // Punto de partida: la mejor cancha posible para quien no conoce la lente.
        let start = homography_without_lens(VIEW, lens, &geometry, VIDEO).unwrap();
        let frames = frames(12, start);
        let samples: Vec<_> = frames.iter().map(|f| (f.index, seen.clone())).collect();
        let refined = refine_with_lens(&frames, &samples, &geometry, VIDEO).unwrap();
        assert!((refined.lens.k + 0.035).abs() < 0.003, "{:?}", refined.lens);
        for field in [[0.0, 0.0], [52.5, 34.0], [105.0, 68.0], [16.5, 13.84]] {
            let expected = apply(&VIEW, field).unwrap();
            let actual = apply(&refined.homographies[3], field).unwrap();
            let distance = (expected[0] - actual[0]).hypot(expected[1] - actual[1]);
            assert!(distance < 2.0, "{field:?}: {distance}");
        }
    }

    #[test]
    fn con_una_lente_recta_no_toca_la_cancha() {
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let seen = seen_through(Lens::new(0.0, VIDEO), &geometry);
        let frames = frames(12, VIEW);
        let samples: Vec<_> = frames.iter().map(|f| (f.index, seen.clone())).collect();
        assert!(refine_with_lens(&frames, &samples, &geometry, VIDEO).is_none());
        assert!(refine_with_lens(&[], &[], &geometry, VIDEO).is_none());
    }
}
