use std::fmt;

use shared_types::models::field_calibration::CalibrationFrameQuality;

use super::{FieldPointMeters, ImageSize, VideoPointPixels};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Correspondence {
    pub field_m: FieldPointMeters,
    pub video_px: VideoPointPixels,
    pub confidence: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Homography {
    /// Matriz 3x3 en orden de filas, de metros de cancha a pixeles de video.
    pub field_to_video: [f64; 9],
}

impl Homography {
    pub fn project(self, point: FieldPointMeters) -> Result<VideoPointPixels, HomographyError> {
        let h = self.field_to_video;
        let denominator = h[6] * point.x + h[7] * point.y + h[8];
        if !denominator.is_finite() || denominator.abs() < 1.0e-12 {
            return Err(HomographyError::PointAtInfinity);
        }
        let projected = VideoPointPixels {
            x: (h[0] * point.x + h[1] * point.y + h[2]) / denominator,
            y: (h[3] * point.x + h[4] * point.y + h[5]) / denominator,
        };
        if !projected.x.is_finite() || !projected.y.is_finite() {
            return Err(HomographyError::NonFiniteResult);
        }
        Ok(projected)
    }

    /// Horizonte de la cancha en la imagen: la recta `a·x + b·y + c = 0` donde
    /// caen los puntos del infinito del plano (`H^-T · [0, 0, 1]`).
    pub fn horizon(self) -> [f64; 3] {
        let h = self.field_to_video;
        // La tercera fila de H^-1 es proporcional a columna 1 × columna 2.
        let (c1, c2) = ([h[0], h[3], h[6]], [h[1], h[4], h[7]]);
        [
            c1[1] * c2[2] - c1[2] * c2[1],
            c1[2] * c2[0] - c1[0] * c2[2],
            c1[0] * c2[1] - c1[1] * c2[0],
        ]
    }

    /// Una cámara de fútbol real ve el césped debajo del horizonte y no se
    /// gira de lado. Con puntos casi alineados (planos cerrados) el ajuste
    /// puede dar una cancha que cruza el horizonte dentro de la imagen y se
    /// dibuja doblada: eso se rechaza. Un horizonte muy lejos de la imagen
    /// (vista cenital de dron) no se exige.
    pub fn horizon_is_plausible(self, video: ImageSize, detected: &[VideoPointPixels]) -> bool {
        let [a, b, c] = self.horizon();
        if ![a, b, c].iter().all(|value| value.is_finite()) {
            return false;
        }
        let (width, height) = (f64::from(video.width), f64::from(video.height));
        let norm = a.hypot(b);
        let distance = (a * width * 0.5 + b * height * 0.5 + c).abs();
        if norm == 0.0 || distance > norm * FAR_HORIZON_IMAGES * width.hypot(height) {
            return true;
        }
        if a.abs() > MAXIMUM_HORIZON_TILT_DEG.to_radians().tan() * b.abs() {
            return false;
        }
        // Con la Y hacia abajo, el horizonte debe quedar por encima de cada punto.
        detected
            .iter()
            .all(|point| -(a * point.x + c) / b < point.y)
    }
}

/// Inclinación máxima del horizonte de la cancha (las anclas reales quedan en ±2°).
const MAXIMUM_HORIZON_TILT_DEG: f64 = 10.0;
/// Más lejos que esto (en diagonales de imagen), el horizonte no cuenta.
const FAR_HORIZON_IMAGES: f64 = 5.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RansacConfig {
    pub reprojection_threshold_px: f64,
    pub maximum_iterations: u32,
    pub minimum_inliers: usize,
    pub seed: u64,
}

impl RansacConfig {
    pub fn for_video(video: ImageSize) -> Self {
        Self {
            reprojection_threshold_px: (3.0 * f64::from(video.height) / 1080.0).clamp(1.5, 8.0),
            maximum_iterations: 2_000,
            minimum_inliers: 4,
            seed: 0x544f_4242_5943_414c,
        }
    }

    /// Mantiene 3 px en el espacio de entrada del modelo y convierte ese
    /// margen a pixeles del video original.
    pub fn for_model(video: ImageSize, model_input: ImageSize) -> Self {
        let scale_x = f64::from(video.width) / f64::from(model_input.width);
        let scale_y = f64::from(video.height) / f64::from(model_input.height);
        Self {
            reprojection_threshold_px: 3.0 * scale_x.max(scale_y),
            ..Self::for_video(video)
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct HomographyEstimate {
    pub homography: Homography,
    pub inlier_indices: Vec<usize>,
    pub quality: CalibrationFrameQuality,
}

pub fn estimate_homography_ransac(
    points: &[Correspondence],
    video: ImageSize,
    config: RansacConfig,
) -> Result<HomographyEstimate, HomographyError> {
    estimate_homography_ransac_where(points, video, config, |_, _| true)
}

/// Como [`estimate_homography_ransac`], pero solo compiten las soluciones que
/// `accept` da por posibles (recibe la homografía y los índices de sus inliers).
/// Con puntos falsos, una cancha imposible puede reunir más coincidencias que la
/// buena: si se comprueba al final, se pierde el cuadro entero.
pub fn estimate_homography_ransac_where(
    points: &[Correspondence],
    video: ImageSize,
    config: RansacConfig,
    accept: impl Fn(Homography, &[usize]) -> bool,
) -> Result<HomographyEstimate, HomographyError> {
    if points.len() < 4 || config.minimum_inliers < 4 || config.minimum_inliers > points.len() {
        return Err(HomographyError::InsufficientPoints);
    }
    if !config.reprojection_threshold_px.is_finite()
        || config.reprojection_threshold_px <= 0.0
        || config.maximum_iterations == 0
        || points.iter().any(|point| {
            !point.field_m.x.is_finite()
                || !point.field_m.y.is_finite()
                || !point.video_px.x.is_finite()
                || !point.video_px.y.is_finite()
                || !point.confidence.is_finite()
        })
    {
        return Err(HomographyError::InvalidInput);
    }

    let mut rng = XorShift64::new(config.seed ^ points.len() as u64);
    let mut best_indices = Vec::new();
    let mut best_median = f64::INFINITY;
    // Corte adaptativo: con una fraccion w de inliers, ln(1-0,999)/ln(1-w^4) muestras
    // de 4 puntos encuentran una sin outliers con 99,9 % de confianza. Antes se
    // hacian siempre las 2000 (solo cortaba si todos los puntos eran inliers). El
    // piso de 100 deja margen para el desempate por mediana.
    let mut needed = config.maximum_iterations;
    for iteration in 0..config.maximum_iterations {
        if iteration >= needed {
            break;
        }
        let sample = sample_four(points.len(), &mut rng);
        let sample_points = [
            points[sample[0]],
            points[sample[1]],
            points[sample[2]],
            points[sample[3]],
        ];
        let Ok((candidate, _)) = fit_homography(&sample_points) else {
            continue;
        };
        let (indices, errors) =
            classify_inliers(candidate, points, config.reprojection_threshold_px);
        if indices.len() < config.minimum_inliers {
            continue;
        }
        let median = percentile(&errors, 0.5);
        let improves = indices.len() > best_indices.len()
            || (indices.len() == best_indices.len() && median < best_median);
        if improves && accept(candidate, &indices) {
            best_indices = indices;
            best_median = median;
            if best_indices.len() == points.len() {
                break;
            }
            needed = adaptive_iterations(best_indices.len(), points.len(), config.maximum_iterations);
        }
    }
    if best_indices.len() < config.minimum_inliers {
        return Err(HomographyError::NoConsensus);
    }

    let inliers: Vec<_> = best_indices.iter().map(|&index| points[index]).collect();
    let (mut homography, condition_number) = fit_homography(&inliers)?;
    let (refined_indices, _) =
        classify_inliers(homography, points, config.reprojection_threshold_px);
    if refined_indices.len() >= config.minimum_inliers && refined_indices != best_indices {
        let refined: Vec<_> = refined_indices.iter().map(|&index| points[index]).collect();
        homography = fit_homography(&refined)?.0;
        best_indices = refined_indices;
    }

    let mut errors = Vec::with_capacity(best_indices.len());
    for &index in &best_indices {
        errors.push(reprojection_error(homography, points[index])?);
    }
    let orientation_valid = local_orientation_is_preserved(homography, &inliers);
    let physically_valid = points
        .iter()
        .all(|point| homography.project(point.field_m).is_ok());
    let quality = CalibrationFrameQuality {
        candidate_count: points.len() as u32,
        inlier_count: best_indices.len() as u32,
        inlier_ratio: best_indices.len() as f64 / points.len() as f64,
        median_reprojection_px: percentile(&errors, 0.5),
        p95_reprojection_px: percentile(&errors, 0.95),
        spatial_coverage: spatial_coverage(points, &best_indices, video),
        condition_number,
        orientation_valid,
        physically_valid,
    };
    Ok(HomographyEstimate {
        homography,
        inlier_indices: best_indices,
        quality,
    })
}

/// Iteraciones de RANSAC que alcanzan (99,9 %) con esa fraccion de inliers, entre 100 y `maximum`.
fn adaptive_iterations(inliers: usize, total: usize, maximum: u32) -> u32 {
    let w = inliers as f64 / total.max(1) as f64;
    let all_good = w.powi(4);
    if all_good <= 0.0 {
        return maximum;
    }
    if all_good >= 1.0 {
        return 100.min(maximum);
    }
    let needed = ((1.0_f64 - 0.999).ln() / (1.0 - all_good).ln()).ceil();
    if !needed.is_finite() {
        return maximum;
    }
    (needed as u32).clamp(100.min(maximum), maximum)
}

pub(super) fn fit_homography(points: &[Correspondence]) -> Result<(Homography, f64), HomographyError> {
    if points.len() < 4 {
        return Err(HomographyError::InsufficientPoints);
    }
    let field = normalization(points.iter().map(|p| (p.field_m.x, p.field_m.y)))?;
    let video = normalization(points.iter().map(|p| (p.video_px.x, p.video_px.y)))?;
    let mut ata = [[0.0_f64; 8]; 8];
    let mut atb = [0.0_f64; 8];
    for point in points {
        let (x, y) = field.apply(point.field_m.x, point.field_m.y);
        let (u, v) = video.apply(point.video_px.x, point.video_px.y);
        let rows = [
            ([x, y, 1.0, 0.0, 0.0, 0.0, -u * x, -u * y], u),
            ([0.0, 0.0, 0.0, x, y, 1.0, -v * x, -v * y], v),
        ];
        let weight = point.confidence.clamp(0.05, 1.0);
        for (row, target) in rows {
            for i in 0..8 {
                atb[i] += weight * row[i] * target;
                for j in 0..8 {
                    ata[i][j] += weight * row[i] * row[j];
                }
            }
        }
    }
    let (h, condition_number) = solve_8x8(ata, atb)?;
    let normalized = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1.0];
    let denormalized = multiply_3x3(
        video.inverse_matrix(),
        multiply_3x3(normalized, field.matrix()),
    );
    let scale = denormalized[8];
    if !scale.is_finite() || scale.abs() < 1.0e-12 {
        return Err(HomographyError::Singular);
    }
    let mut result = [0.0; 9];
    for (target, value) in result.iter_mut().zip(denormalized) {
        *target = value / scale;
    }
    if !result.iter().all(|value| value.is_finite()) {
        return Err(HomographyError::NonFiniteResult);
    }
    Ok((
        Homography {
            field_to_video: result,
        },
        condition_number,
    ))
}

fn classify_inliers(
    model: Homography,
    points: &[Correspondence],
    threshold: f64,
) -> (Vec<usize>, Vec<f64>) {
    let mut indices = Vec::new();
    let mut errors = Vec::new();
    for (index, point) in points.iter().copied().enumerate() {
        if let Ok(error) = reprojection_error(model, point) {
            if error <= threshold {
                indices.push(index);
                errors.push(error);
            }
        }
    }
    (indices, errors)
}

fn reprojection_error(model: Homography, point: Correspondence) -> Result<f64, HomographyError> {
    let projected = model.project(point.field_m)?;
    Ok((projected.x - point.video_px.x).hypot(projected.y - point.video_px.y))
}

#[derive(Debug, Clone, Copy)]
struct Normalization {
    center_x: f64,
    center_y: f64,
    scale: f64,
}

impl Normalization {
    fn apply(self, x: f64, y: f64) -> (f64, f64) {
        (
            (x - self.center_x) * self.scale,
            (y - self.center_y) * self.scale,
        )
    }
    fn matrix(self) -> [f64; 9] {
        [
            self.scale,
            0.0,
            -self.scale * self.center_x,
            0.0,
            self.scale,
            -self.scale * self.center_y,
            0.0,
            0.0,
            1.0,
        ]
    }
    fn inverse_matrix(self) -> [f64; 9] {
        [
            1.0 / self.scale,
            0.0,
            self.center_x,
            0.0,
            1.0 / self.scale,
            self.center_y,
            0.0,
            0.0,
            1.0,
        ]
    }
}

fn normalization(
    points: impl Iterator<Item = (f64, f64)> + Clone,
) -> Result<Normalization, HomographyError> {
    let values: Vec<_> = points.collect();
    if values.is_empty() {
        return Err(HomographyError::InsufficientPoints);
    }
    let center_x = values.iter().map(|p| p.0).sum::<f64>() / values.len() as f64;
    let center_y = values.iter().map(|p| p.1).sum::<f64>() / values.len() as f64;
    let mean_distance = values
        .iter()
        .map(|p| (p.0 - center_x).hypot(p.1 - center_y))
        .sum::<f64>()
        / values.len() as f64;
    if !mean_distance.is_finite() || mean_distance < 1.0e-9 {
        return Err(HomographyError::DegeneratePoints);
    }
    Ok(Normalization {
        center_x,
        center_y,
        scale: 2.0_f64.sqrt() / mean_distance,
    })
}

fn solve_8x8(mut a: [[f64; 8]; 8], mut b: [f64; 8]) -> Result<([f64; 8], f64), HomographyError> {
    let mut largest_pivot: f64 = 0.0;
    let mut smallest_pivot = f64::INFINITY;
    for column in 0..8 {
        let pivot_row = (column..8)
            .max_by(|&l, &r| a[l][column].abs().total_cmp(&a[r][column].abs()))
            .unwrap();
        let pivot = a[pivot_row][column].abs();
        if !pivot.is_finite() || pivot < 1.0e-11 {
            return Err(HomographyError::Singular);
        }
        a.swap(column, pivot_row);
        b.swap(column, pivot_row);
        largest_pivot = largest_pivot.max(pivot);
        smallest_pivot = smallest_pivot.min(pivot);
        let diagonal = a[column][column];
        for value in &mut a[column][column..] {
            *value /= diagonal;
        }
        b[column] /= diagonal;
        for row in 0..8 {
            if row == column {
                continue;
            }
            let factor = a[row][column];
            let pivot_values = a[column];
            for (value, pivot_value) in a[row][column..].iter_mut().zip(&pivot_values[column..]) {
                *value -= factor * pivot_value;
            }
            b[row] -= factor * b[column];
        }
    }
    Ok((b, largest_pivot / smallest_pivot))
}

pub(super) fn multiply_3x3(left: [f64; 9], right: [f64; 9]) -> [f64; 9] {
    let mut result = [0.0; 9];
    for row in 0..3 {
        for column in 0..3 {
            for k in 0..3 {
                result[row * 3 + column] += left[row * 3 + k] * right[k * 3 + column];
            }
        }
    }
    result
}

pub(super) fn local_orientation_is_preserved(model: Homography, points: &[Correspondence]) -> bool {
    let x = points.iter().map(|p| p.field_m.x).sum::<f64>() / points.len() as f64;
    let y = points.iter().map(|p| p.field_m.y).sum::<f64>() / points.len() as f64;
    let p = FieldPointMeters { x, y };
    let Ok(origin) = model.project(p) else {
        return false;
    };
    let Ok(dx) = model.project(FieldPointMeters { x: x + 0.01, y }) else {
        return false;
    };
    let Ok(dy) = model.project(FieldPointMeters { x, y: y + 0.01 }) else {
        return false;
    };
    (dx.x - origin.x) * (dy.y - origin.y) - (dx.y - origin.y) * (dy.x - origin.x) > 0.0
}

fn spatial_coverage(points: &[Correspondence], indices: &[usize], video: ImageSize) -> f64 {
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for &index in indices {
        let p = points[index].video_px;
        min_x = min_x.min(p.x);
        min_y = min_y.min(p.y);
        max_x = max_x.max(p.x);
        max_y = max_y.max(p.y);
    }
    (((max_x - min_x).max(0.0) * (max_y - min_y).max(0.0))
        / (f64::from(video.width) * f64::from(video.height)))
    .clamp(0.0, 1.0)
}

fn percentile(values: &[f64], fraction: f64) -> f64 {
    if values.is_empty() {
        return f64::INFINITY;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    sorted[((sorted.len() - 1) as f64 * fraction).round() as usize]
}

fn sample_four(length: usize, rng: &mut XorShift64) -> [usize; 4] {
    let mut sample = [0; 4];
    for position in 0..4 {
        loop {
            let candidate = rng.next() as usize % length;
            if !sample[..position].contains(&candidate) {
                sample[position] = candidate;
                break;
            }
        }
    }
    sample
}

struct XorShift64(u64);
impl XorShift64 {
    fn new(seed: u64) -> Self {
        Self(if seed == 0 { 1 } else { seed })
    }
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HomographyError {
    InsufficientPoints,
    InvalidInput,
    DegeneratePoints,
    Singular,
    NoConsensus,
    PointAtInfinity,
    NonFiniteResult,
}
impl fmt::Display for HomographyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "cannot estimate field homography: {self:?}")
    }
}
impl std::error::Error for HomographyError {}

#[cfg(test)]
mod tests {
    use super::{Correspondence, Homography, RansacConfig, adaptive_iterations, estimate_homography_ransac};
    use crate::calibration::{FieldPointMeters, ImageSize, VideoPointPixels};

    fn pixels(points: &[[f64; 2]]) -> Vec<VideoPointPixels> {
        points
            .iter()
            .map(|&[x, y]| VideoPointPixels { x, y })
            .collect()
    }

    // Homografías y puntos detectados reales (prueba de clips del 2026-12-11).
    #[test]
    fn el_horizonte_rechaza_canchas_dobladas_de_planos_cerrados() {
        let full_hd = ImageSize {
            width: 1920,
            height: 1080,
        };
        // Manchester City–Chelsea, plano cerrado: horizonte inclinado 16°.
        let tilted = Homography {
            field_to_video: [
                -54.845_910,
                20.851_500,
                2634.999_882,
                -3.229_888,
                -1.207_980,
                120.242_623,
                -0.027_647_856,
                0.015_790_688,
                1.0,
            ],
        };
        assert!(!tilted.horizon_is_plausible(
            full_hd,
            &pixels(&[[540.9, 108.5], [224.3, 717.4], [1841.5, 391.8]])
        ));
        // Mismo plano, cuadro siguiente: poco inclinado, pero el horizonte pasa por debajo de un punto detectado.
        let below = Homography {
            field_to_video: [
                51.912_782,
                -103.065_724,
                352.567_274,
                1.137_981,
                -7.919_582,
                382.327_203,
                0.024_391_572,
                -0.066_172_204,
                1.0,
            ],
        };
        assert!(!below.horizon_is_plausible(
            full_hd,
            &pixels(&[
                [192.0, 721.6],
                [522.3, 119.7],
                [1276.6, 104.0],
                [1843.0, 404.5]
            ])
        ));
        // PSG–Barcelona táctica: ancla buena.
        let tactical = Homography {
            field_to_video: [
                14.556_587,
                -7.873_069,
                152.083_962,
                0.338_368,
                1.501_047,
                135.986_180,
                -0.001_345_481,
                -0.008_063_265,
                1.0,
            ],
        };
        let tactical_points = pixels(&[
            [151.5, 136.1],
            [45.7, 175.2],
            [770.0, 302.9],
            [985.1, 166.1],
            [997.9, 673.5],
            [1222.6, 323.1],
        ]);
        assert!(tactical.horizon_is_plausible(
            ImageSize {
                width: 1280,
                height: 720
            },
            &tactical_points
        ));
        // Vista cenital (dron): el horizonte queda en el infinito y no se exige.
        let top_down = Homography {
            field_to_video: [10.0, 0.0, 100.0, 0.0, 10.0, 50.0, 0.0, 0.0, 1.0],
        };
        assert!(top_down.horizon_is_plausible(full_hd, &pixels(&[[100.0, 50.0], [1150.0, 730.0]])));
    }

    #[test]
    fn ransac_corta_segun_la_fraccion_de_inliers() {
        // 90 % de inliers: unas pocas muestras bastan, pero nunca menos de 100.
        assert_eq!(adaptive_iterations(27, 30, 2_000), 100);
        // 50 %: hacen falta ~107 muestras.
        let half = adaptive_iterations(15, 30, 2_000);
        assert!((100..=120).contains(&half), "{half}");
        // 20 % o nada: el tope.
        assert_eq!(adaptive_iterations(6, 30, 2_000), 2_000);
        assert_eq!(adaptive_iterations(0, 30, 2_000), 2_000);
    }

    fn truth() -> Homography {
        Homography {
            field_to_video: [12.0, 1.5, 120.0, 0.8, 8.0, 80.0, 0.002, 0.001, 1.0],
        }
    }
    fn correspondence(x: f64, y: f64) -> Correspondence {
        let field_m = FieldPointMeters { x, y };
        Correspondence {
            field_m,
            video_px: truth().project(field_m).unwrap(),
            confidence: 1.0,
        }
    }

    #[test]
    fn recovers_a_perspective_transform_with_subpixel_error() {
        let points = [
            correspondence(0.0, 0.0),
            correspondence(105.0, 0.0),
            correspondence(105.0, 68.0),
            correspondence(0.0, 68.0),
            correspondence(52.5, 0.0),
            correspondence(52.5, 68.0),
        ];
        let estimate = estimate_homography_ransac(
            &points,
            ImageSize::new(1920, 1080).unwrap(),
            RansacConfig {
                reprojection_threshold_px: 1.0,
                maximum_iterations: 200,
                minimum_inliers: 4,
                seed: 7,
            },
        )
        .unwrap();
        assert_eq!(estimate.inlier_indices.len(), points.len());
        assert!(estimate.quality.median_reprojection_px < 1.0e-6);
        let projected = estimate
            .homography
            .project(FieldPointMeters { x: 30.0, y: 20.0 })
            .unwrap();
        let expected = truth()
            .project(FieldPointMeters { x: 30.0, y: 20.0 })
            .unwrap();
        assert!((projected.x - expected.x).hypot(projected.y - expected.y) < 1.0e-5);
    }

    #[test]
    fn ransac_removes_an_incompatible_model_point() {
        let mut points = vec![
            correspondence(0.0, 0.0),
            correspondence(105.0, 0.0),
            correspondence(105.0, 68.0),
            correspondence(0.0, 68.0),
            correspondence(52.5, 0.0),
            correspondence(52.5, 68.0),
            correspondence(16.5, 13.84),
            correspondence(88.5, 54.16),
        ];
        points.push(Correspondence {
            field_m: FieldPointMeters { x: 11.0, y: 34.0 },
            video_px: VideoPointPixels { x: 50.0, y: 1000.0 },
            confidence: 1.0,
        });
        let estimate = estimate_homography_ransac(
            &points,
            ImageSize::new(1920, 1080).unwrap(),
            RansacConfig {
                reprojection_threshold_px: 2.0,
                maximum_iterations: 500,
                minimum_inliers: 4,
                seed: 42,
            },
        )
        .unwrap();
        assert_eq!(estimate.inlier_indices.len(), 8);
        assert!(!estimate.inlier_indices.contains(&8));
        assert!(estimate.quality.inlier_ratio > 0.88);
    }

    #[test]
    fn threshold_scales_for_4k_without_becoming_unbounded() {
        assert_eq!(
            RansacConfig::for_video(ImageSize::new(1920, 1080).unwrap()).reprojection_threshold_px,
            3.0
        );
        assert_eq!(
            RansacConfig::for_video(ImageSize::new(3840, 2160).unwrap()).reprojection_threshold_px,
            6.0
        );
        assert_eq!(
            RansacConfig::for_model(
                ImageSize::new(1920, 1080).unwrap(),
                ImageSize::new(384, 384).unwrap()
            )
            .reprojection_threshold_px,
            15.0
        );
    }
}
