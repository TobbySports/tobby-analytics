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

/// Lente radial: `ideal = centro + v (1 + k |v|^2 + k2 |v|^4)`, con `v` la posicion en el
/// video respecto al centro, en medios anchos. Con `k = k2 = 0` es una lente perfecta.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Lens {
    pub k: f64,
    pub k2: f64,
    center: [f64; 2],
    half_width: f64,
    /// Desde esta distancia (al cuadrado) la curva dejaria de crecer y un punto lejano
    /// volveria hacia el centro: mas alla se sigue en proporcion.
    limit: f64,
}

impl Lens {
    pub fn new(k: f64, video: ImageSize) -> Self {
        Self::with_terms(k, 0.0, video)
    }

    /// Lente de gran angular: el segundo termino corrige lo que el primero no alcanza.
    pub fn with_terms(k: f64, k2: f64, video: ImageSize) -> Self {
        let half_width = f64::from(video.width) / 2.0;
        Self {
            k,
            k2,
            center: [half_width, f64::from(video.height) / 2.0],
            half_width,
            limit: growth_limit(k, k2),
        }
    }

    pub(super) fn half_width(&self) -> f64 {
        self.half_width
    }

    pub(super) fn center(&self) -> [f64; 2] {
        self.center
    }

    fn factor(&self, squared: f64) -> f64 {
        let r = squared.min(self.limit);
        1.0 + r * (self.k + r * self.k2)
    }

    /// De lo que se ve a la camara perfecta, en medios anchos desde el centro.
    pub(super) fn straighten(&self, [x, y]: [f64; 2]) -> [f64; 2] {
        let factor = self.factor(x * x + y * y);
        [x * factor, y * factor]
    }

    /// Lo inverso de `straighten`.
    pub(super) fn bend(&self, [x, y]: [f64; 2]) -> [f64; 2] {
        let ideal = x.hypot(y);
        if (self.k == 0.0 && self.k2 == 0.0) || ideal < 1.0e-12 {
            return [x, y];
        }
        let edge = self.limit.sqrt();
        let farthest = edge * self.factor(self.limit);
        let ratio = if ideal >= farthest {
            edge / farthest
        } else {
            let mut radius = ideal.min(edge);
            for _ in 0..20 {
                let r = radius * radius;
                let step = (radius * (1.0 + r * (self.k + r * self.k2)) - ideal)
                    / (1.0 + r * (3.0 * self.k + 5.0 * r * self.k2)).max(0.05);
                radius = (radius - step).clamp(0.0, edge);
                if step.abs() < 1.0e-13 {
                    break;
                }
            }
            radius / ideal
        };
        [x * ratio, y * ratio]
    }

    pub(super) fn normalize(&self, point: [f64; 2]) -> [f64; 2] {
        [
            (point[0] - self.center[0]) / self.half_width,
            (point[1] - self.center[1]) / self.half_width,
        ]
    }

    pub(super) fn denormalize(&self, point: [f64; 2]) -> [f64; 2] {
        [
            point[0] * self.half_width + self.center[0],
            point[1] * self.half_width + self.center[1],
        ]
    }

    /// Del pixel que se ve al que daria una camara perfecta.
    pub fn undistort(&self, point: VideoPointPixels) -> VideoPointPixels {
        let [x, y] = self.denormalize(self.straighten(self.normalize([point.x, point.y])));
        VideoPointPixels { x, y }
    }

    /// Lo inverso: donde se ve en el video un punto de la camara perfecta.
    pub fn distort(&self, point: VideoPointPixels) -> VideoPointPixels {
        let [x, y] = self.denormalize(self.bend(self.normalize([point.x, point.y])));
        VideoPointPixels { x, y }
    }
}

/// Distancia al centro (al cuadrado) donde a la curva le queda un 10 % de crecimiento.
fn growth_limit(k: f64, k2: f64) -> f64 {
    const LEFT: f64 = 0.9025;
    // 1 + 3 k r + 5 k2 r^2 = 1 - LEFT
    let (a, b) = (5.0 * k2, 3.0 * k);
    let roots = if a.abs() < 1.0e-12 {
        [-LEFT / b, f64::NAN]
    } else {
        let root = (b * b - 4.0 * a * LEFT).sqrt();
        [(-b - root) / (2.0 * a), (-b + root) / (2.0 * a)]
    };
    roots
        .into_iter()
        .filter(|r| r.is_finite() && *r > 0.0)
        .fold(f64::INFINITY, f64::min)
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
    prior_px: f64,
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
            let point = self.lens.normalize(sample.position_px.map(f64::from));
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
        let error = if let Some(center) = super::line_alignment::arc_center(line,self.circle.0) {
            let radius = self.circle.1;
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
            // Una curva cambia de normal y aporta restricciones en dos ejes.
            let mass = if item.line == CIRCLE { 48.0 } else { 20.0 };
            let weight = (mass / item.points.len() as f64).sqrt();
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
                let scale = self.lens.half_width / self.prior_px;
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
        prior_px: PRIOR_PX,
        lines: &lines,
        circle: (middle, 9.15),
        lens: Lens::new(0.0, video),
    };
    // (posicion en `frames`, lineas vistas)
    let measured: Vec<(usize, Vec<Observed>)> = samples
        .iter()
        .filter_map(|(index, samples)| {
            let position = frames
                .binary_search_by_key(index, |frame| frame.index)
                .ok()?;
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

/// Ajuste local sin distorsión. Reserva puntos intercalados de cada marca para
/// rechazar soluciones que mejoran el centro a costa de las bandas o las áreas.
fn painted_correction(
    h: [f64; 9],
    samples: &[LineSample],
    geometry: &FootballFieldGeometry,
    video: ImageSize,
) -> Option<Parameters> {
    let field = geometry.dimensions();
    let center = [field.length_m / 2.0, field.width_m / 2.0];
    let lines = field_lines(geometry);
    let solver = Solver {
        prior_px: video.width as f64 / 320.0,
        lines: &lines,
        circle: (center, 9.15),
        lens: Lens::new(0.0, video),
    };
    let mut train = Vec::new();
    let mut check = Vec::new();
    for item in solver.observed(samples) {
        if item.points.len() < 10 {
            continue;
        }
        let line = item.line;
        train.push(Observed {
            line,
            points: item.points.iter().step_by(2).copied().collect(),
        });
        check.push(Observed {
            line,
            points: item.points.into_iter().skip(1).step_by(2).collect(),
        });
    }
    let circle = train
        .iter()
        .any(|m| m.line == CIRCLE && m.points.len() >= 18);
    if train.len() < 2 {
        return None;
    }
    let p = if circle || train.len() >= 5 {
        solver.fit(&train.iter().collect::<Vec<_>>(), &h, 0.0, false)?
    } else {
        // Sin referencias para estimar perspectiva, sólo corregir el
        // desplazamiento perpendicular a una línea central bien observada.
        let mid = train.iter().find(|m| m.line == 0 && m.points.len() >= 10)?;
        let projection = multiply(&solver.from_pixels(), &h);
        let [x, y] = apply(&projection, [center[0], 0.0])?;
        let [u, v] = apply(&projection, [center[0], field.width_m])?;
        let length = (u - x).hypot(v - y);
        if length < 0.2 {
            return None;
        }
        let (nx, ny) = ((v - y) / length, (x - u) / length);
        let mut offsets: Vec<_> = mid
            .points
            .iter()
            .map(|[a, b]| (x - a) * nx + (y - b) * ny)
            .collect();
        offsets.sort_by(f64::total_cmp);
        let d = offsets[offsets.len() / 2];
        if d.abs() > 0.018
            || offsets.iter().filter(|s| (**s - d).abs() < 0.003).count() * 4 < offsets.len() * 3
        {
            return None;
        }
        let mut shift = IDENTITY;
        shift[2] = nx * d;
        shift[5] = ny * d;
        shift
    };
    // Limitar el desplazamiento incluso en zonas sin referencias.
    for x in [-1.0, 0.0, 1.0] {
        for y in [-1.0 / video.aspect_ratio(), 0.0, 1.0 / video.aspect_ratio()] {
            let [u, v] = corrected(&p, [x, y])?;
            if (u - x).hypot(v - y) > 0.03 {
                return None;
            }
        }
    }
    let (mut before, mut after) = (0.0, 0.0);
    for item in &check {
        let a = solver.line_error(item, &h, &IDENTITY)?;
        let b = solver.line_error(item, &h, &p)?;
        if b > a + 0.04 {
            return None;
        }
        before += a;
        after += b;
    }
    if after >= before * 0.9 {
        return None;
    }
    Some(p)
}

/// Filtra sólo el ajuste residual en el plano de imagen. El movimiento de la
/// cámara no se promedia. No se prolonga una corrección a través de un corte.
pub fn refine_painted_lines(
    frames: &mut [shared_types::models::field_calibration::CalibrationFrame],
    samples: &[(usize, Vec<LineSample>)],
    geometry: &FootballFieldGeometry,
    video: ImageSize,
) -> usize {
    use shared_types::models::field_calibration::CalibrationFrameState::Propagated;
    let field = geometry.dimensions();
    let center = [field.length_m / 2.0, field.width_m / 2.0];
    let lines = field_lines(geometry);
    let solver = Solver {
        prior_px: PRIOR_PX,
        lines: &lines,
        circle: (center, 9.15),
        lens: Lens::new(0.0, video),
    };
    let corrections: Vec<_> = frames
        .iter()
        .map(|f| {
            if f.state != Propagated {
                return None;
            }
            let j = samples
                .binary_search_by_key(&(f.frame_index as usize), |s| s.0)
                .ok()?;
            painted_correction(f.field_to_video_homography?, &samples[j].1, geometry, video)
        })
        .collect();
    let mut count = 0;
    for i in 0..frames.len() {
        let Some(p) = corrections[i] else { continue };
        let mut filtered = p.map(|v| v * 2.0);
        let mut weight = 2.0;
        for j in [i.checked_sub(1), Some(i + 1)].into_iter().flatten() {
            let Some(other) = frames.get(j) else { continue };
            if other.scene_id != frames[i].scene_id
                || other.frame_index.abs_diff(frames[i].frame_index) != 1
            {
                continue;
            }
            let q = corrections[j].unwrap_or(IDENTITY);
            for k in 0..8 {
                filtered[k] += q[k];
            }
            weight += 1.0;
        }
        let frame = &mut frames[i];
        let Some(h) = frame.field_to_video_homography else {
            continue;
        };
        if let Some(m) = solver.corrected_homography(&h, &filtered.map(|v| v / weight), center) {
            frame.field_to_video_homography = Some(m);
            frame.camera = frame
                .camera
                .map(|c| super::align_camera_projection_to_homography(c, m));
            count += 1;
        }
    }
    count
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
    use crate::calibration::PitchOptics;

    const VIDEO: ImageSize = ImageSize {
        width: 1280,
        height: 720,
    };
    /// Camara tactica parecida a una real: banda cercana abajo, lejana arriba.
    const VIEW: [f64; 9] = [9.0, 2.6, 140.0, 0.0, 6.6, 255.0, 0.0, 0.0042, 1.0];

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
            add(
                CIRCLE,
                [52.5 + 9.15 * angle.cos(), 34.0 + 9.15 * angle.sin()],
            );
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
        let curved = PitchOptics {
            lens,
            surface: None,
        };
        let seen_marks = curved.visible_marks(&VIEW, &geometry, VIDEO);
        let start = PitchOptics::plain(VIDEO).fit(&seen_marks).unwrap();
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

    fn adjusted_view(
        start: [f64; 9],
        seen: &[LineSample],
        geometry: &FootballFieldGeometry,
    ) -> [f64; 9] {
        let p = painted_correction(start, seen, geometry, VIDEO).unwrap();
        let center = [52.5, 34.0];
        Solver {
            prior_px: PRIOR_PX,
            lines: &field_lines(geometry),
            circle: (center, 9.15),
            lens: Lens::new(0.0, VIDEO),
        }
        .corrected_homography(&start, &p, center)
        .unwrap()
    }

    #[test]
    fn corrige_desfase_sin_curvatura_y_rechaza_una_sola_recta() {
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let mut seen = seen_through(Lens::new(0.0, VIDEO), &geometry);
        let start = multiply(&[1., 0., 5., 0., 1., 0., 0., 0., 1.], &VIEW);
        for limit in [255, 2] {
            seen.retain(|s| s.line <= limit);
            let h = adjusted_view(start, &seen, &geometry);
            let center = [52.5, 34.0];
            let goal = apply(&VIEW, center).unwrap();
            let actual = apply(&h, center).unwrap();
            assert!((goal[0] - actual[0]).abs() < 2.0);
        }
        seen.retain(|s| s.line == 0);
        assert!(painted_correction(start, &seen, &geometry, VIDEO).is_none());
    }

    #[test]
    fn respeta_anclas_y_no_mezcla_cortes_ni_huecos() {
        use shared_types::models::field_calibration::{
            CalibrationFrame, CalibrationFrameState, CalibrationSource,
        };
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let seen = seen_through(Lens::new(0.0, VIDEO), &geometry);
        let start = multiply(&[1., 0., 5., 0., 1., 0., 0., 0., 1.], &VIEW);
        let expected = adjusted_view(start, &seen, &geometry);
        let mut frames = [0, 1, 3].map(|i| CalibrationFrame {
            frame_index: i,
            timestamp_ms: i * 80,
            scene_id: u32::from(i > 0),
            state: if i == 1 {
                CalibrationFrameState::Propagated
            } else {
                CalibrationFrameState::Confirmed
            },
            source: if i == 1 {
                CalibrationSource::Propagated
            } else {
                CalibrationSource::Manual
            },
            observations: vec![],
            field_to_video_homography: Some(start),
            camera: None,
            quality: None,
        });
        let samples = [0, 1, 3].map(|i| (i, seen.clone()));
        assert_eq!(
            refine_painted_lines(&mut frames, &samples, &geometry, VIDEO),
            1
        );
        assert_eq!(frames[0].field_to_video_homography, Some(start));
        assert_eq!(frames[1].field_to_video_homography, Some(expected));
        assert_eq!(frames[2].field_to_video_homography, Some(start));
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
