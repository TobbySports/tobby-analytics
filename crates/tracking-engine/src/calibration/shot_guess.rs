//! Hacia donde puede mirar la camara segun los puntos que dio la red.
//!
//! Una homografia libre necesita al menos cuatro puntos bien repartidos y se tuerce con los
//! dudosos. Una camara real tiene mucha menos libertad: si se sabe donde esta (la del partido no
//! se mueve de sitio), dos puntos dicen hacia donde mira y con que zoom. La red a veces confunde
//! unas marcas con otras (la medialuna con el circulo central), asi que cada pareja propone lo
//! suyo y la pintura decide (`paint_map`).

use shared_types::models::field_calibration::FootballLandmark;

use super::shot_camera::{
    FieldMarks, Pose, ShotOptics, Vec3, compose, cross, dot, rotate, transpose, unit,
};
use super::{DecodedLandmark, FootballFieldGeometry, ImageSize, Lens};

/// Error habitual de la red (px de un video de 720p).
const TOLERANCE_PX: f64 = 10.0;
/// Las prolongaciones son cruces imaginarios, sin pintura: valen menos y fallan mas.
const VIRTUAL_WEIGHT: f64 = 0.3;
const VIRTUAL_TOLERANCE: f64 = 2.5;
/// Focal en medios anchos del video: de un gran angular a un primer plano.
const FOCALS: std::ops::RangeInclusive<f64> = 0.8..=30.0;
/// Una camara de partido esta casi a nivel (tangente de la inclinacion lateral).
const MOST_ROLL: f64 = 0.27;
/// Puntos con los que se arman las parejas.
const PAIRED: usize = 14;

/// Un punto de la red: donde esta en la cancha y donde se ve.
#[derive(Debug, Clone, Copy)]
pub(super) struct Sight {
    pub field: [f64; 2],
    pub px: [f64; 2],
    pub weight: f64,
    /// Error que se le perdona (px).
    pub tolerance: f64,
}

/// Los puntos de la red, los mas seguros primero.
pub(super) fn sights(
    points: &[DecodedLandmark],
    geometry: &FootballFieldGeometry,
    unit: f64,
) -> Vec<Sight> {
    let mut out: Vec<Sight> = points
        .iter()
        .map(|point| {
            let field = geometry.point(point.landmark);
            let imaginary = point.landmark as usize >= FootballLandmark::LEGACY_COUNT;
            let confidence = f64::from(point.confidence);
            Sight {
                field: [field.x, field.y],
                px: [point.position_px.x, point.position_px.y],
                weight: confidence * if imaginary { VIRTUAL_WEIGHT } else { 1.0 },
                tolerance: TOLERANCE_PX * unit * if imaginary { VIRTUAL_TOLERANCE } else { 1.0 },
            }
        })
        .collect();
    out.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    out
}

/// Todas las miradas en las que dos de los puntos caen donde se ven, para una camara de posicion
/// conocida.
pub(super) fn poses_from_sights(
    marks: &FieldMarks,
    video: ImageSize,
    optics: &ShotOptics,
    sights: &[Sight],
) -> Vec<Pose> {
    let lens = Lens::with_terms(optics.k, optics.k2, video);
    let known: Vec<(Vec3, [f64; 2])> = sights
        .iter()
        .take(PAIRED)
        .map(|sight| {
            let [x, y] = sight.field;
            let c = optics.center;
            let z = marks.sag(optics.crown, sight.field);
            let ideal = lens.straighten(lens.normalize(sight.px));
            let pp = optics.principal;
            (
                unit([x - c[0], y - c[1], z - c[2]]),
                [ideal[0] - pp[0], ideal[1] - pp[1]],
            )
        })
        .collect();
    let mut out = Vec::new();
    for (i, first) in known.iter().enumerate() {
        for second in &known[i + 1..] {
            out.extend(poses_from_pair(*first, *second).into_iter().flatten());
        }
    }
    out
}

/// Dos poses que en el video se diferencian en menos de unos 50 px.
pub(super) fn looks_alike(a: &Pose, b: &Pose) -> bool {
    let ([_, _, za], [_, _, zb]) = (a.rotation, b.rotation);
    let turn = dot(za, zb).clamp(-1.0, 1.0).acos() * a.log_focal.exp();
    turn + 0.5 * (a.log_focal - b.log_focal).abs() < 0.08
}

pub(super) fn distance(a: [f64; 3], b: [f64; 3]) -> f64 {
    let d = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    dot(d, d).sqrt()
}

/// Las poses (una o dos) con las que dos puntos caen justo donde se ven. Cada punto es su
/// direccion desde la camara y su sitio en la imagen ideal, en medios anchos.
fn poses_from_pair(first: (Vec3, [f64; 2]), second: (Vec3, [f64; 2])) -> [Option<Pose>; 2] {
    let ((a, u), (b, v)) = (first, second);
    let angle = dot(a, b);
    let square = angle * angle;
    let mixed = u[0] * v[0] + u[1] * v[1];
    let (uu, vv) = (u[0] * u[0] + u[1] * u[1], v[0] * v[0] + v[1] * v[1]);
    if (u[0] - v[0]).hypot(u[1] - v[1]) < 0.03 || square > 1.0 - 1.0e-9 {
        return [None, None];
    }
    // El angulo entre los dos rayos no depende del giro: solo del zoom. Con g = 1 / focal²:
    // (1 + g·mixed)² = angle² (1 + g·uu)(1 + g·vv)
    let (p, q, r) = (
        mixed * mixed - square * uu * vv,
        2.0 * mixed - square * (uu + vv),
        1.0 - square,
    );
    let roots = if p.abs() < 1.0e-14 {
        [-r / q, f64::NAN]
    } else {
        let inside = q * q - 4.0 * p * r;
        if inside < 0.0 {
            return [None, None];
        }
        let root = inside.sqrt();
        [(-q + root) / (2.0 * p), (-q - root) / (2.0 * p)]
    };
    roots.map(|g| {
        let focal = (1.0 / g).sqrt();
        if !FOCALS.contains(&focal) || (1.0 + g * mixed) * angle <= 0.0 {
            return None;
        }
        let rays = [u, v].map(|w| unit([w[0] / focal, w[1] / focal, 1.0]));
        let rotation = compose(&frame(rays[0], rays[1]), &transpose(&frame(a, b)));
        let down = rotate(&rotation, [0.0, 0.0, 1.0]);
        (down[1] > 0.0 && down[0].abs() < MOST_ROLL * down[1]).then_some(Pose {
            rotation,
            log_focal: focal.ln(),
        })
    })
}

/// Ejes (en columnas) apoyados en dos direcciones.
fn frame(a: Vec3, b: Vec3) -> [[f64; 3]; 3] {
    let middle = unit([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
    let normal = unit(cross(a, b));
    transpose(&[middle, cross(normal, middle), normal])
}

#[cfg(test)]
pub(super) mod tests {
    use shared_types::models::field_calibration::CalibrationSource;

    use super::*;
    use crate::calibration::VideoPointPixels;
    use crate::calibration::shot_camera::{View, level_pose};

    const VIDEO: ImageSize = ImageSize {
        width: 1280,
        height: 720,
    };

    /// Puntos vistos por la camara, con el error `miss` alternado y los nombres cambiados.
    pub(crate) fn seen(
        optics: ShotOptics,
        pose: Pose,
        names: &[(FootballLandmark, FootballLandmark)],
        miss: f64,
    ) -> Vec<DecodedLandmark> {
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let marks = FieldMarks::new(&geometry);
        let view = View::new(&marks, VIDEO, optics, pose);
        names
            .iter()
            .enumerate()
            .map(|(i, &(real, called))| {
                let p = geometry.point(real);
                let [x, y] = view.project([p.x, p.y]).unwrap();
                let side = if i % 2 == 0 { miss } else { -miss };
                DecodedLandmark {
                    landmark: called,
                    position_px: VideoPointPixels {
                        x: x + side,
                        y: y - side,
                    },
                    confidence: 0.9,
                    source: CalibrationSource::Automatic,
                }
            })
            .collect()
    }

    #[test]
    fn dos_puntos_bastan_si_se_sabe_donde_esta_la_camara() {
        use FootballLandmark::{CenterCircleRight, HalfwayTop};
        let optics = ShotOptics {
            center: [52.4, 102.9, -18.0],
            k: -0.02,
            k2: -0.007,
            principal: [-0.05, -0.1],
            crown: [0.18, 0.02],
        };
        let pose = level_pose(optics.center, [60.0, 30.0], 2.4);
        let points = seen(optics, pose, &[(HalfwayTop, HalfwayTop), (CenterCircleRight, CenterCircleRight)], 0.0);
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let marks = FieldMarks::new(&geometry);
        let found = poses_from_sights(&marks, VIDEO, &optics, &sights(&points, &geometry, 1.0));
        let spot = |pose: Pose| View::new(&marks, VIDEO, optics, pose).project([70.0, 10.0]).unwrap();
        let [x, y] = spot(pose);
        let gap = found
            .into_iter()
            .map(|found| {
                let [u, v] = spot(found);
                (u - x).hypot(v - y)
            })
            .fold(f64::INFINITY, f64::min);
        assert!(gap < 1.0e-3, "{gap}");
    }
}
