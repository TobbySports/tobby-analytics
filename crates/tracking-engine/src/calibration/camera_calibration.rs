use shared_types::models::field_calibration::{CameraCalibration, FieldDimensions};

use super::ImageSize;

fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn norm(value: [f64; 3]) -> f64 {
    dot(value, value).sqrt()
}

fn scale(value: [f64; 3], factor: f64) -> [f64; 3] {
    [value[0] * factor, value[1] * factor, value[2] * factor]
}

fn subtract(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

fn rodrigues(rotation: [[f64; 3]; 3]) -> [f64; 3] {
    let cosine = ((rotation[0][0] + rotation[1][1] + rotation[2][2] - 1.0) * 0.5).clamp(-1.0, 1.0);
    let angle = cosine.acos();
    let skew = [
        rotation[2][1] - rotation[1][2],
        rotation[0][2] - rotation[2][0],
        rotation[1][0] - rotation[0][1],
    ];
    if angle < 1.0e-8 {
        return scale(skew, 0.5);
    }
    let denominator = 2.0 * angle.sin();
    if denominator.abs() < 1.0e-8 {
        return [0.0; 3];
    }
    scale(skew, angle / denominator)
}

/// Descompone una homografia del plano Z=0 en una camara pinhole propia de
/// Tobby. El centro principal se fija al centro del video y la distorsion se
/// deja en cero; la focal se estima con las restricciones de ortogonalidad de
/// las dos primeras columnas de la rotacion.
/// Cuánto se aparta la homografía de lo que puede ver una cámara real (píxel
/// cuadrado, centro óptico en el centro). Los ejes X e Y de la cancha deben
/// quedar perpendiculares y con la misma escala para alguna distancia focal: 0
/// es una cámara perfecta. En cuadros reales las canchas buenas quedan casi
/// siempre por debajo de 0,3 y las inventadas con 4 o 5 puntos, por encima de 0,4.
pub fn camera_mismatch(homography: [f64; 9], video: ImageSize) -> f64 {
    const STEPS: u32 = 120;
    let (width, height) = (f64::from(video.width), f64::from(video.height));
    let column = |index: usize| {
        let w = homography[index + 6];
        [
            homography[index] - width * 0.5 * w,
            homography[index + 3] - height * 0.5 * w,
            w,
        ]
    };
    let (x_axis, y_axis) = (column(0), column(1));
    (0..STEPS)
        .map(|step| {
            // Focales de 0,4 a 12 anchos de imagen, en escala logarítmica.
            let focal = width * 0.4 * 30.0_f64.powf(f64::from(step) / f64::from(STEPS - 1));
            let ray = |h: [f64; 3]| [h[0] / focal, h[1] / focal, h[2]];
            let (a, b) = (ray(x_axis), ray(y_axis));
            let (norm_a, norm_b) = (norm(a), norm(b));
            let angle = (dot(a, b) / (norm_a * norm_b)).abs();
            let scale = (norm_a / norm_b).ln().abs();
            // `f64::max` ignora los NaN: una homografía degenerada no debe pasar.
            if angle.is_finite() && scale.is_finite() {
                angle.max(scale)
            } else {
                f64::INFINITY
            }
        })
        .fold(f64::INFINITY, f64::min)
}

pub fn camera_from_homography(
    homography: [f64; 9],
    video: ImageSize,
    field: FieldDimensions,
    confidence: f64,
) -> Option<CameraCalibration> {
    if !homography.iter().all(|value| value.is_finite()) {
        return None;
    }
    let principal = [f64::from(video.width) * 0.5, f64::from(video.height) * 0.5];
    let h1 = [homography[0], homography[3], homography[6]];
    let h2 = [homography[1], homography[4], homography[7]];
    let h3 = [homography[2], homography[5], homography[8]];
    let centered = |h: [f64; 3]| [h[0] - principal[0] * h[2], h[1] - principal[1] * h[2]];
    let (c1, c2) = (centered(h1), centered(h2));
    let mut focal_squared = Vec::with_capacity(2);
    let orthogonal_denominator = h1[2] * h2[2];
    if orthogonal_denominator.abs() > 1.0e-12 {
        let value = -(c1[0] * c2[0] + c1[1] * c2[1]) / orthogonal_denominator;
        if value.is_finite() && value > 0.0 {
            focal_squared.push(value);
        }
    }
    let equal_norm_denominator = h1[2].powi(2) - h2[2].powi(2);
    if equal_norm_denominator.abs() > 1.0e-12 {
        let value = -(c1[0].powi(2) + c1[1].powi(2) - c2[0].powi(2) - c2[1].powi(2))
            / equal_norm_denominator;
        if value.is_finite() && value > 0.0 {
            focal_squared.push(value);
        }
    }
    let reference = f64::from(video.width.max(video.height));
    let focal = if focal_squared.is_empty() {
        reference * 1.2
    } else {
        (focal_squared.iter().sum::<f64>() / focal_squared.len() as f64).sqrt()
    };
    if !focal.is_finite() || focal < reference * 0.25 || focal > reference * 12.0 {
        return None;
    }
    let normalize = |h: [f64; 3]| {
        [
            (h[0] - principal[0] * h[2]) / focal,
            (h[1] - principal[1] * h[2]) / focal,
            h[2],
        ]
    };
    let (v1, v2, v3) = (normalize(h1), normalize(h2), normalize(h3));
    let factor = 2.0 / (norm(v1) + norm(v2));
    if !factor.is_finite() || factor <= 0.0 {
        return None;
    }
    let mut r1 = scale(v1, factor);
    let mut r2 = scale(v2, factor);
    let mut translation = scale(v3, factor);
    let r1_norm = norm(r1);
    if r1_norm < 1.0e-9 {
        return None;
    }
    r1 = scale(r1, 1.0 / r1_norm);
    r2 = subtract(r2, scale(r1, dot(r1, r2)));
    let r2_norm = norm(r2);
    if r2_norm < 1.0e-9 {
        return None;
    }
    r2 = scale(r2, 1.0 / r2_norm);
    if translation[2] < 0.0 {
        r1 = scale(r1, -1.0);
        r2 = scale(r2, -1.0);
        translation = scale(translation, -1.0);
    }
    let r3 = cross(r1, r2);
    let homography_project = |point: [f64; 2]| {
        let denominator = homography[6] * point[0] + homography[7] * point[1] + homography[8];
        (denominator.abs() > 1.0e-12).then_some([
            (homography[0] * point[0] + homography[1] * point[1] + homography[2]) / denominator,
            (homography[3] * point[0] + homography[4] * point[1] + homography[5]) / denominator,
        ])
    };
    let camera_project = |point: [f64; 2]| {
        let camera = [
            r1[0] * point[0] + r2[0] * point[1] + translation[0],
            r1[1] * point[0] + r2[1] * point[1] + translation[1],
            r1[2] * point[0] + r2[2] * point[1] + translation[2],
        ];
        (camera[2].abs() > 1.0e-12).then_some([
            focal * camera[0] / camera[2] + principal[0],
            focal * camera[1] / camera[2] + principal[1],
        ])
    };
    let samples = [
        [0.0, 0.0],
        [field.length_m, 0.0],
        [0.0, field.width_m],
        [field.length_m, field.width_m],
        [field.length_m * 0.5, field.width_m * 0.5],
    ];
    let errors: Vec<_> = samples
        .into_iter()
        .filter_map(|point| {
            let expected = homography_project(point)?;
            let actual = camera_project(point)?;
            Some(((actual[0] - expected[0]).powi(2) + (actual[1] - expected[1]).powi(2)).sqrt())
        })
        .collect();
    if errors.len() != samples.len() {
        return None;
    }
    let reprojection_rms =
        (errors.iter().map(|error| error * error).sum::<f64>() / errors.len() as f64).sqrt();
    let maximum_error = f64::from(video.width).hypot(f64::from(video.height)) * 0.01;
    if !reprojection_rms.is_finite() {
        return None;
    }
    let rotation = [
        [r1[0], r2[0], r3[0]],
        [r1[1], r2[1], r3[1]],
        [r1[2], r2[2], r3[2]],
    ];
    let mut projection = [0.0; 12];
    let columns = [r1, r2, r3, translation];
    for row in 0..3 {
        for column in 0..4 {
            projection[row * 4 + column] = if row < 2 {
                focal * columns[column][row] + principal[row] * columns[column][2]
            } else {
                columns[column][2]
            };
        }
    }
    let projection_scale = homography[8] / projection[11];
    if !projection_scale.is_finite() {
        return None;
    }
    projection
        .iter_mut()
        .for_each(|value| *value *= projection_scale);
    // Una sola homografia no determina de forma unica todos los intrinsecos de
    // la camara. La descomposicion anterior aporta una direccion vertical
    // fisicamente plausible, pero el plano Z=0 debe conservar exactamente la
    // homografia validada incluso cuando el centro principal real no coincide
    // con el centro supuesto. La confianza informa ese desacuerdo; no se
    // descarta la camara y se evita dejar sin proyeccion 3D los cuadros vecinos.
    let fit_confidence = if reprojection_rms <= maximum_error {
        1.0 - reprojection_rms / maximum_error
    } else {
        maximum_error / reprojection_rms
    };
    let camera = CameraCalibration {
        translation,
        rotation_rodrigues: rodrigues(rotation),
        focal: [focal, focal],
        principal_point: principal,
        distortion: [0.0; 5],
        projection_matrix: Some(projection),
        confidence: (confidence * fit_confidence).clamp(0.0, 1.0),
    };
    camera
        .is_finite()
        .then(|| align_camera_projection_to_homography(camera, homography))
}

/// Sincroniza las columnas del plano Z=0 con una homografia suavizada y
/// conserva la direccion vertical estimada por la ancla.
pub fn align_camera_projection_to_homography(
    mut camera: CameraCalibration,
    homography: [f64; 9],
) -> CameraCalibration {
    if let Some(projection) = camera.projection_matrix.as_mut() {
        for (target, source) in [
            (0, 0),
            (4, 3),
            (8, 6),
            (1, 1),
            (5, 4),
            (9, 7),
            (3, 2),
            (7, 5),
            (11, 8),
        ] {
            projection[target] = homography[source];
        }
    }
    camera
}

#[cfg(test)]
mod tests {
    use super::camera_from_homography;
    use crate::calibration::ImageSize;

    #[test]
    fn recovers_a_camera_that_reprojects_the_same_field_plane() {
        let video = ImageSize::new(1920, 1080).unwrap();
        let focal = 1500.0;
        let principal = [960.0, 540.0];
        // Rotacion valida con columnas ortonormales y camara delante del plano.
        let r1 = [0.984807753, 0.0, -0.173648178];
        let r2 = [0.059391175, 0.939692621, 0.336824089];
        let translation = [-45.0, -20.0, 120.0];
        let project_column = |r: [f64; 3]| {
            [
                focal * r[0] + principal[0] * r[2],
                focal * r[1] + principal[1] * r[2],
                r[2],
            ]
        };
        let (h1, h2, h3) = (
            project_column(r1),
            project_column(r2),
            project_column(translation),
        );
        let homography = [
            h1[0], h2[0], h3[0], h1[1], h2[1], h3[1], h1[2], h2[2], h3[2],
        ];
        let field = shared_types::models::field_calibration::FieldDimensions {
            field_type: shared_types::models::field_calibration::field_type::FieldType::Football,
            length_m: 105.0,
            width_m: 68.0,
        };
        let camera = camera_from_homography(homography, video, field, 0.8).unwrap();
        assert!((camera.focal[0] - focal).abs() < 1.0e-3);
        assert!((camera.translation[2] - translation[2]).abs() < 1.0e-3);
        assert!((camera.confidence - 0.8).abs() < 1.0e-6);
        let projection = camera.projection_matrix.unwrap();
        assert!((projection[0] - homography[0]).abs() < 1.0e-3);
        assert!((projection[5] - homography[4]).abs() < 1.0e-3);
        assert!((projection[11] - homography[8]).abs() < 1.0e-9);
    }

    #[test]
    fn keeps_an_exact_ground_plane_when_single_view_intrinsics_are_ambiguous() {
        let homography = [
            14.556_587_228_984_14,
            -7.873_069_194_136_71,
            152.083_962_334_037_9,
            0.338_367_516_551_903_06,
            1.501_047_359_849_320_6,
            135.986_179_995_786_2,
            -0.001_345_480_971_988_057_8,
            -0.008_063_264_998_571_932,
            1.0,
        ];
        let field = shared_types::models::field_calibration::FieldDimensions {
            field_type: shared_types::models::field_calibration::field_type::FieldType::Football,
            length_m: 105.0,
            width_m: 68.0,
        };
        let camera =
            camera_from_homography(homography, ImageSize::new(1280, 720).unwrap(), field, 0.9)
                .expect("una vista plana valida debe conservar una proyeccion 3D");
        let projection = camera.projection_matrix.unwrap();
        assert_eq!(
            [
                projection[0],
                projection[1],
                projection[3],
                projection[4],
                projection[5],
                projection[7],
                projection[8],
                projection[9],
                projection[11]
            ],
            homography
        );
        assert!(camera.confidence.is_finite() && camera.confidence > 0.0);
    }
}
