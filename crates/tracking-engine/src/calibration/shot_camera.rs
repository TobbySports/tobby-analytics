//! Una sola camara para todo el plano.
//!
//! La camara de un partido no se mueve de su sitio: solo gira y hace zoom. Cada cuadro se
//! explica con 4 numeros (giro y zoom) y el plano entero comparte el resto: donde esta la
//! camara, como curva la lente y cuanto baja el cesped hacia los bordes (las canchas son
//! abombadas para que escurra el agua). Con cientos de puntos de pintura por cuadro, el error
//! de una linea ya no se puede esconder moviendo otra.

use serde::{Deserialize, Serialize};
use shared_types::models::field_calibration::CameraCalibration;

use super::{FootballFieldGeometry, ImageSize, Lens, VideoPointPixels};

pub(super) type Vec3 = [f64; 3];
pub(super) type Mat3 = [[f64; 3]; 3];

/// El reglamento mide hasta el borde exterior de la pintura; lo que se ve en el video es el
/// centro de la linea. En cuatro estadios medidos, medio ancho salio entre 5,1 y 5,7 cm.
const HALF_LINE_M: f64 = 0.055;
const CIRCLE_RADIUS_M: f64 = 9.15;
/// Numero de marcas: 17 rectas (en el orden de `field_lines`), el circulo y las dos medialunas.
pub(super) const MARKS: usize = 20;
/// Parametros de la camara: posicion (3), lente (2), centro optico (2) y bombeo (2).
const OPTICS: usize = 9;
/// Lo comun del plano: la camara y, al final, el largo y el ancho de la cancha.
pub(super) const SHARED: usize = OPTICS + 2;

pub(super) fn dot(a: Vec3, b: Vec3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

pub(super) fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

pub(super) fn rotate(m: &Mat3, v: Vec3) -> Vec3 {
    [dot(m[0], v), dot(m[1], v), dot(m[2], v)]
}

/// La rotacion inversa.
pub(super) fn unrotate(m: &Mat3, v: Vec3) -> Vec3 {
    std::array::from_fn(|i| m[0][i] * v[0] + m[1][i] * v[1] + m[2][i] * v[2])
}

pub(super) fn compose(a: &Mat3, b: &Mat3) -> Mat3 {
    std::array::from_fn(|i| std::array::from_fn(|j| (0..3).map(|k| a[i][k] * b[k][j]).sum()))
}

pub(super) fn transpose(m: &Mat3) -> Mat3 {
    std::array::from_fn(|i| std::array::from_fn(|j| m[j][i]))
}

/// Giro de `w` radianes alrededor de su propio eje.
pub(super) fn rotation(w: Vec3) -> Mat3 {
    let angle = dot(w, w).sqrt();
    let (a, b) = if angle < 1.0e-9 {
        (1.0, 0.5)
    } else {
        (angle.sin() / angle, (1.0 - angle.cos()) / (angle * angle))
    };
    let k = [[0.0, -w[2], w[1]], [w[2], 0.0, -w[0]], [-w[1], w[0], 0.0]];
    let k2 = compose(&k, &k);
    std::array::from_fn(|i| {
        std::array::from_fn(|j| f64::from(u8::from(i == j)) + a * k[i][j] + b * k2[i][j])
    })
}

pub(super) fn rotation_vector(r: &Mat3) -> Vec3 {
    let skew = [
        r[2][1] - r[1][2],
        r[0][2] - r[2][0],
        r[1][0] - r[0][1],
    ];
    let cosine = ((r[0][0] + r[1][1] + r[2][2] - 1.0) * 0.5).clamp(-1.0, 1.0);
    let angle = cosine.acos();
    let factor = if angle < 1.0e-6 {
        0.5
    } else {
        angle / (2.0 * angle.sin())
    };
    skew.map(|value| value * factor)
}

pub(super) fn unit(v: Vec3) -> Vec3 {
    let length = dot(v, v).sqrt().max(1.0e-300);
    v.map(|value| value / length)
}

/// Quita el error que se acumula al componer miles de giros.
fn orthonormal(r: &Mat3) -> Mat3 {
    let z = unit(r[2]);
    let x = unit(cross(r[1], z));
    [x, cross(z, x), z]
}

/// Lo que comparte todo el plano.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ShotOptics {
    /// Posicion de la camara (m): x a lo largo, y a lo ancho, z hacia abajo (arriba es negativo).
    pub center: [f64; 3],
    /// Curvatura de la lente (ver `Lens`).
    pub k: f64,
    pub k2: f64,
    /// Centro optico respecto al centro del video, en medios anchos.
    pub principal: [f64; 2],
    /// Cuanto bajan las lineas de meta y las bandas respecto al centro de la cancha (m).
    pub crown: [f64; 2],
}

impl ShotOptics {
    fn to_array(self) -> [f64; OPTICS] {
        let [x, y, z] = self.center;
        let ([px, py], [cx, cy]) = (self.principal, self.crown);
        [x, y, z, self.k, self.k2, px, py, cx, cy]
    }

    fn from_array(v: [f64; OPTICS]) -> Self {
        Self {
            center: [v[0], v[1], v[2]],
            k: v[3],
            k2: v[4],
            principal: [v[5], v[6]],
            crown: [v[7], v[8]],
        }
    }
}

/// Lo propio de cada cuadro.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pose {
    pub rotation: [[f64; 3]; 3],
    /// Logaritmo de la distancia focal, en medios anchos del video.
    pub log_focal: f64,
}

impl Pose {
    /// Aplica un giro pequeno y un cambio de zoom.
    pub(super) fn moved(&self, step: [f64; 4]) -> Self {
        let turn = rotation([step[0], step[1], step[2]]);
        Self {
            rotation: orthonormal(&compose(&turn, &self.rotation)),
            log_focal: self.log_focal + step[3],
        }
    }
}

/// Un punto en el centro de la pintura, en pixeles del video.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PaintPoint {
    pub mark: u8,
    pub x: f32,
    pub y: f32,
}

/// Una marca de la cancha, por el centro de su pintura.
#[derive(Debug, Clone, Copy)]
pub(super) enum Mark {
    Line {
        from: [f64; 2],
        along: [f64; 2],
        length: f64,
    },
    Arc {
        center: [f64; 2],
        radius: f64,
        start: f64,
        span: f64,
    },
}

impl Mark {
    fn line(a: [f64; 2], b: [f64; 2]) -> Self {
        let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
        let length = dx.hypot(dy);
        Self::Line {
            from: a,
            along: [dx / length, dy / length],
            length,
        }
    }

    pub(super) fn length(&self) -> f64 {
        match *self {
            Self::Line { length, .. } => length,
            Self::Arc { radius, span, .. } => radius * span,
        }
    }

    /// Punto a la fraccion `t` (0..1) del recorrido y direccion de la marca ahi.
    pub(super) fn at(&self, t: f64) -> ([f64; 2], [f64; 2]) {
        match *self {
            Self::Line {
                from,
                along,
                length,
            } => (
                [from[0] + along[0] * length * t, from[1] + along[1] * length * t],
                along,
            ),
            Self::Arc {
                center,
                radius,
                start,
                span,
            } => {
                let (sin, cos) = (start + span * t).sin_cos();
                (
                    [center[0] + radius * cos, center[1] + radius * sin],
                    [-sin, cos],
                )
            }
        }
    }

    /// La misma recta corrida hacia un lado (m). Una curva no se corre.
    pub(super) fn shifted(self, by: f64) -> Self {
        match self {
            Self::Line { from, along, length } => Self::Line {
                from: [from[0] - along[1] * by, from[1] + along[0] * by],
                along,
                length,
            },
            Self::Arc { .. } => self,
        }
    }

    /// El punto de la marca mas cercano y su direccion.
    fn nearest(&self, p: [f64; 2]) -> ([f64; 2], [f64; 2]) {
        match *self {
            Self::Line { from, along, .. } => {
                let run = (p[0] - from[0]) * along[0] + (p[1] - from[1]) * along[1];
                ([from[0] + along[0] * run, from[1] + along[1] * run], along)
            }
            Self::Arc { center, radius, .. } => {
                let (dx, dy) = (p[0] - center[0], p[1] - center[1]);
                let distance = dx.hypot(dy).max(1.0e-9);
                let (cos, sin) = (dx / distance, dy / distance);
                (
                    [center[0] + radius * cos, center[1] + radius * sin],
                    [-sin, cos],
                )
            }
        }
    }
}

/// Las marcas de una cancha de futbol, por el centro de la pintura.
#[derive(Debug, Clone)]
pub struct FieldMarks {
    pub(super) marks: [Mark; MARKS],
    middle: [f64; 2],
    half: [f64; 2],
}

impl FieldMarks {
    pub fn new(geometry: &FootballFieldGeometry) -> Self {
        let field = geometry.dimensions();
        Self::of_size([field.length_m, field.width_m])
    }

    /// Solo cambian el largo y el ancho: el reglamento fija las areas y los circulos.
    pub(super) fn of_size([length, width]: [f64; 2]) -> Self {
        let g = HALF_LINE_M;
        let middle = [length / 2.0, width / 2.0];
        let mut marks = vec![
            Mark::line([middle[0], 0.0], [middle[0], width]),
            Mark::line([0.0, g], [length, g]),
            Mark::line([0.0, width - g], [length, width - g]),
        ];
        for right in [false, true] {
            let x = |distance: f64| if right { length - distance } else { distance };
            marks.push(Mark::line([x(g), 0.0], [x(g), width]));
            for (depth, box_width) in [(16.5, 40.32), (5.5, 18.32)] {
                let (top, bottom) = (
                    middle[1] - box_width / 2.0 + g,
                    middle[1] + box_width / 2.0 - g,
                );
                marks.push(Mark::line([x(depth - g), top], [x(depth - g), bottom]));
                marks.push(Mark::line([x(0.0), top], [x(depth), top]));
                marks.push(Mark::line([x(0.0), bottom], [x(depth), bottom]));
            }
        }
        let radius = CIRCLE_RADIUS_M - g;
        // La medialuna termina donde el circulo del penal cruza el frente del area.
        let half = (5.5 / CIRCLE_RADIUS_M).acos();
        let mut arc = |center, start, span| {
            marks.push(Mark::Arc {
                center,
                radius,
                start,
                span,
            });
        };
        arc(middle, 0.0, std::f64::consts::TAU);
        arc([11.0, middle[1]], -half, 2.0 * half);
        arc(
            [length - 11.0, middle[1]],
            std::f64::consts::PI - half,
            2.0 * half,
        );
        Self {
            marks: marks.try_into().expect("20 marcas"),
            middle,
            half: middle,
        }
    }

    /// Largo y ancho de la cancha (m).
    pub(super) fn size(&self) -> [f64; 2] {
        self.middle.map(|half| 2.0 * half)
    }

    /// Cuanto se corre cada marca por cada metro mas de largo y de ancho, desde la esquina donde
    /// empiezan a contar: las del centro la mitad y las del otro extremo el metro entero.
    pub(super) fn growth(mark: usize) -> [f64; 2] {
        match mark {
            1 => [0.5, 0.0],
            2 => [0.5, 1.0],
            3..=9 | 18 => [0.0, 0.5],
            10..=16 | 19 => [1.0, 0.5],
            _ => [0.5, 0.5],
        }
    }

    /// Cuadrados de la distancia al centro, en medias canchas (el perfil del bombeo).
    fn profile(&self, p: [f64; 2]) -> [f64; 2] {
        std::array::from_fn(|i| ((p[i] - self.middle[i]) / self.half[i]).clamp(-1.3, 1.3).powi(2))
    }

    /// Cuanto mas abajo que el centro esta el cesped en `p` (m).
    pub(super) fn sag(&self, crown: [f64; 2], p: [f64; 2]) -> f64 {
        let [x, y] = self.profile(p);
        crown[0] * x + crown[1] * y
    }
}

/// Error de un punto (px) y como cambia con el cuadro y con lo comun del plano.
#[derive(Debug, Clone, Copy)]
pub(super) struct Row {
    pub residual: f64,
    pub pose: [f64; 4],
    pub shared: [f64; SHARED],
}

/// La cancha vista en un cuadro.
#[derive(Debug, Clone, Copy)]
pub(super) struct View<'a> {
    pub marks: &'a FieldMarks,
    pub optics: ShotOptics,
    pub pose: Pose,
    lens: Lens,
    focal: f64,
}

impl<'a> View<'a> {
    pub fn new(marks: &'a FieldMarks, video: ImageSize, optics: ShotOptics, pose: Pose) -> Self {
        Self {
            marks,
            optics,
            pose,
            lens: Lens::with_terms(optics.k, optics.k2, video),
            focal: pose.log_focal.exp(),
        }
    }

    /// Punto del cesped respecto a la camara, en sus ejes.
    fn camera_point(&self, p: [f64; 2]) -> Vec3 {
        let c = self.optics.center;
        let z = self.marks.sag(self.optics.crown, p);
        rotate(&self.pose.rotation, [p[0] - c[0], p[1] - c[1], z - c[2]])
    }

    fn seen(&self, q: Vec3) -> [f64; 2] {
        let pp = self.optics.principal;
        self.lens.bend([
            self.focal * q[0] / q[2] + pp[0],
            self.focal * q[1] / q[2] + pp[1],
        ])
    }

    /// Donde se ve en el video un punto del cesped (px).
    pub fn project(&self, p: [f64; 2]) -> Option<[f64; 2]> {
        let q = self.camera_point(p);
        (q[2] > 0.5).then(|| self.lens.denormalize(self.seen(q)))
    }

    /// Donde toca el cesped un rayo que baja desde la camara.
    fn ground(&self, ray: Vec3) -> [f64; 2] {
        let c = self.optics.center;
        let (mut ground, mut z) = ([0.0; 2], 0.0);
        for _ in 0..3 {
            let t = (z - c[2]) / ray[2];
            ground = [c[0] + t * ray[0], c[1] + t * ray[1]];
            z = self.marks.sag(self.optics.crown, ground);
        }
        ground
    }

    /// Punto de la cancha (m) que se ve en un lugar del video. `None` por encima del horizonte.
    pub fn field_point(&self, px: [f64; 2]) -> Option<[f64; 2]> {
        let ideal = self.lens.straighten(self.lens.normalize(px));
        let pp = self.optics.principal;
        let ray = unrotate(
            &self.pose.rotation,
            [
                (ideal[0] - pp[0]) / self.focal,
                (ideal[1] - pp[1]) / self.focal,
                1.0,
            ],
        );
        (ray[2] >= 1.0e-4).then(|| self.ground(ray))
    }

    /// Distancia en la cancha (m) entre un punto de pintura y su marca.
    pub fn offset_m(&self, point: &PaintPoint) -> Option<f64> {
        let ground = self.field_point([f64::from(point.x), f64::from(point.y)])?;
        let mark = self.marks.marks[usize::from(point.mark)].nearest(ground).0;
        Some((ground[0] - mark[0]).hypot(ground[1] - mark[1]))
    }

    /// Error perpendicular entre un punto de pintura y su marca. `None` si el punto queda por
    /// encima del horizonte.
    pub fn row(&self, point: &PaintPoint) -> Option<Row> {
        let ShotOptics {
            k,
            k2,
            principal: pp,
            ..
        } = self.optics;
        let r = &self.pose.rotation;
        let m = self.lens.normalize([f64::from(point.x), f64::from(point.y)]);
        let ideal = self.lens.straighten(m);
        let ray = unrotate(
            r,
            [
                (ideal[0] - pp[0]) / self.focal,
                (ideal[1] - pp[1]) / self.focal,
                1.0,
            ],
        );
        if ray[2] < 1.0e-4 {
            return None;
        }
        let ground = self.ground(ray);
        let (on_mark, along) = self.marks.marks[usize::from(point.mark)].nearest(ground);
        let q = self.camera_point(on_mark);
        if q[2] < 0.5 {
            return None;
        }
        let expected = self.seen(q);
        let ahead = self.seen(self.camera_point([
            on_mark[0] + along[0] * 0.02,
            on_mark[1] + along[1] * 0.02,
        ]));
        let (tx, ty) = (ahead[0] - expected[0], ahead[1] - expected[1]);
        let length = tx.hypot(ty);
        if length.is_nan() || length < 1.0e-12 {
            return None;
        }
        let n = [-ty / length, tx / length];
        let scale = self.lens.half_width();
        let residual = ((m[0] - expected[0]) * n[0] + (m[1] - expected[1]) * n[1]) * scale;
        // Lo que se mueve el punto ideal por cada unidad que se mueve el visto.
        let [ex, ey] = expected;
        let rr = ex * ex + ey * ey;
        let a = 1.0 + k * rr + k2 * rr * rr;
        let b = 2.0 * k + 4.0 * k2 * rr;
        let (a00, a11, a01) = (a + b * ex * ex, a + b * ey * ey, b * ex * ey);
        let determinant = a00 * a11 - a01 * a01;
        let g = [
            (n[0] * a11 - n[1] * a01) / determinant * scale,
            (n[1] * a00 - n[0] * a01) / determinant * scale,
        ];
        let flat = [self.focal * q[0] / q[2], self.focal * q[1] / q[2]];
        let zoom = g[0] * flat[0] + g[1] * flat[1];
        let by_point = [
            g[0] * self.focal / q[2],
            g[1] * self.focal / q[2],
            -zoom / q[2],
        ];
        let turn = cross(q, by_point);
        let center = unrotate(r, by_point);
        let bend = (g[0] * ex + g[1] * ey) * rr;
        let profile = self.marks.profile(on_mark);
        let growth = FieldMarks::growth(usize::from(point.mark));
        let row = Row {
            residual,
            pose: [-turn[0], -turn[1], -turn[2], -zoom],
            shared: [
                center[0],
                center[1],
                center[2],
                bend,
                bend * rr,
                -g[0],
                -g[1],
                -center[2] * profile[0],
                -center[2] * profile[1],
                -center[0] * growth[0],
                -center[1] * growth[1],
            ],
        };
        row.residual.is_finite().then_some(row)
    }

    /// La camara con las unidades de `CameraCalibration` (pixeles y metros).
    pub fn camera(&self, confidence: f64) -> CameraCalibration {
        let r = &self.pose.rotation;
        let (s, [cx, cy]) = (self.lens.half_width(), self.lens.center());
        let principal = [
            cx + self.optics.principal[0] * s,
            cy + self.optics.principal[1] * s,
        ];
        let focal = self.focal * s;
        let translation = rotate(r, self.optics.center).map(|value| -value);
        let mut projection = [0.0; 12];
        for j in 0..4 {
            let v = if j < 3 {
                [r[0][j], r[1][j], r[2][j]]
            } else {
                translation
            };
            projection[j] = (focal * v[0] + principal[0] * v[2]) / translation[2];
            projection[4 + j] = (focal * v[1] + principal[1] * v[2]) / translation[2];
            projection[8 + j] = v[2] / translation[2];
        }
        CameraCalibration {
            translation,
            rotation_rodrigues: rotation_vector(r),
            focal: [focal; 2],
            principal_point: principal,
            distortion: [0.0; 5],
            projection_matrix: Some(projection),
            confidence,
        }
    }

    /// Cancha (metros, plano que toca el centro) a pixeles de una camara sin curvatura.
    pub fn homography(&self) -> [f64; 9] {
        let r = &self.pose.rotation;
        let (s, [cx, cy]) = (self.lens.half_width(), self.lens.center());
        let (px, py) = (
            cx + self.optics.principal[0] * s,
            cy + self.optics.principal[1] * s,
        );
        let t = rotate(r, self.optics.center).map(|value| -value);
        let columns = [
            [r[0][0], r[1][0], r[2][0]],
            [r[0][1], r[1][1], r[2][1]],
            t,
        ];
        let f = self.focal * s;
        let mut h = [0.0; 9];
        for (j, v) in columns.iter().enumerate() {
            h[j] = f * v[0] + px * v[2];
            h[3 + j] = f * v[1] + py * v[2];
            h[6 + j] = v[2];
        }
        let last = h[8];
        if last.abs() > 1.0e-9 {
            h.iter_mut().for_each(|value| *value /= last);
        }
        h
    }
}

/// Camara fija a partir de una homografia: posicion, giro y zoom. El centro optico se supone
/// en el centro del video. Se vuelve a ajustar despues con la pintura.
pub(super) fn camera_of(
    homography: [f64; 9],
    video: ImageSize,
    middle: [f64; 2],
) -> Option<([f64; 3], Pose)> {
    let (w, h) = (f64::from(video.width), f64::from(video.height));
    let s = w / 2.0;
    let column = |j: usize| -> Vec3 {
        let (x, y, z) = (homography[j], homography[3 + j], homography[6 + j]);
        [(x - s * z) / s, (y - h / 2.0 * z) / s, z]
    };
    let (a, b, c) = (column(0), column(1), column(2));
    let mut focal = Vec::with_capacity(2);
    let d = a[2] * b[2];
    if d.abs() > 1.0e-15 {
        focal.push((-(a[0] * b[0] + a[1] * b[1]) / d, d.abs()));
    }
    let e = a[2] * a[2] - b[2] * b[2];
    if e.abs() > 1.0e-15 {
        focal.push((
            -(a[0] * a[0] + a[1] * a[1] - b[0] * b[0] - b[1] * b[1]) / e,
            e.abs(),
        ));
    }
    focal.retain(|(value, _)| value.is_finite() && *value > 0.0);
    let weight: f64 = focal.iter().map(|(_, weight)| weight).sum();
    let f = if focal.is_empty() {
        2.4
    } else {
        (focal.iter().map(|(value, weight)| value * weight).sum::<f64>() / weight).sqrt()
    };
    if !(0.4..=25.0).contains(&f) {
        return None;
    }
    let ray = |v: Vec3| [v[0] / f, v[1] / f, v[2]];
    let (a, b, c) = (ray(a), ray(b), ray(c));
    let mut factor = 2.0 / (dot(a, a).sqrt() + dot(b, b).sqrt());
    if (a[2] * middle[0] + b[2] * middle[1] + c[2]) < 0.0 {
        factor = -factor;
    }
    let (r1, r2, t) = (
        a.map(|v| v * factor),
        b.map(|v| v * factor),
        c.map(|v| v * factor),
    );
    // La rotacion mas parecida a unas columnas que no salen exactamente perpendiculares.
    let r3 = unit(cross(r1, r2));
    let bisector = unit([
        unit(r1)[0] + unit(r2)[0],
        unit(r1)[1] + unit(r2)[1],
        unit(r1)[2] + unit(r2)[2],
    ]);
    let side = cross(r3, bisector);
    let x_axis: Vec3 =
        std::array::from_fn(|i| (bisector[i] - side[i]) * std::f64::consts::FRAC_1_SQRT_2);
    let y_axis = cross(r3, x_axis);
    let r = transpose(&[x_axis, y_axis, r3]);
    let center = unrotate(&r, t).map(|value| -value);
    // La camara esta arriba del cesped y no a kilometros de la cancha.
    let plausible = center.iter().all(|value| value.is_finite())
        && (-120.0..-2.0).contains(&center[2])
        && (center[0] - middle[0]).hypot(center[1] - middle[1]) < 300.0;
    plausible.then_some((
        center,
        Pose {
            rotation: r,
            log_focal: f.ln(),
        },
    ))
}

/// Factor de Cholesky de una matriz simetrica; `None` si no es definida positiva.
pub(super) fn cholesky<const N: usize>(a: &[[f64; N]; N]) -> Option<[[f64; N]; N]> {
    let mut l = [[0.0; N]; N];
    for i in 0..N {
        for j in 0..=i {
            let sum: f64 = (0..j).map(|k| l[i][k] * l[j][k]).sum();
            let value = a[i][j] - sum;
            if i == j {
                if !value.is_finite() || value <= 0.0 {
                    return None;
                }
                l[i][i] = value.sqrt();
            } else {
                l[i][j] = value / l[j][j];
            }
        }
    }
    Some(l)
}

pub(super) fn cholesky_solve<const N: usize>(l: &[[f64; N]; N], b: [f64; N]) -> [f64; N] {
    let mut x = b;
    for i in 0..N {
        let sum: f64 = (0..i).map(|k| l[i][k] * x[k]).sum();
        x[i] = (x[i] - sum) / l[i][i];
    }
    for i in (0..N).rev() {
        let sum: f64 = (i + 1..N).map(|k| l[k][i] * x[k]).sum();
        x[i] = (x[i] - sum) / l[i][i];
    }
    x
}

/// Un cuadro con sus puntos de pintura.
#[derive(Debug, Clone)]
pub(super) struct Observed {
    pub pose: Pose,
    pub points: Vec<PaintPoint>,
}

/// Lo que se espera de los parametros comunes antes de medir. `sigma = 0` los deja fijos.
#[derive(Debug, Clone, Copy)]
pub(super) struct SharedPrior {
    pub expected: [f64; SHARED],
    pub sigma: [f64; SHARED],
}

impl SharedPrior {
    /// Con la cancha de `size` metros, con un margen de `sigma`.
    pub(super) fn with_size(mut self, size: [f64; 2], sigma: f64) -> Self {
        self.expected[OPTICS..].copy_from_slice(&size);
        self.sigma[OPTICS..].fill(sigma);
        self
    }
}

/// Un punto lejano pesa cada vez menos (Cauchy): jugadores, sombras y letreros no arrastran.
fn robust_weight(residual: f64, scale: f64) -> f64 {
    1.0 / (1.0 + (residual / scale).powi(2))
}

fn limited(step: [f64; 4]) -> [f64; 4] {
    [
        step[0].clamp(-0.1, 0.1),
        step[1].clamp(-0.1, 0.1),
        step[2].clamp(-0.1, 0.1),
        step[3].clamp(-0.2, 0.2),
    ]
}

/// Ajusta a la vez la camara del plano, la pose de cada cuadro y, si `prior` lo permite, el
/// tamano de la cancha.
pub(super) fn fit_shared(
    marks: &mut FieldMarks,
    video: ImageSize,
    optics: &mut ShotOptics,
    frames: &mut [Observed],
    prior: &SharedPrior,
    scale_px: f64,
    rounds: usize,
) {
    let mut last_cost = f64::INFINITY;
    for _ in 0..rounds {
        let mut cost = 0.0;
        let mut s = [[0.0; SHARED]; SHARED];
        let mut gs = [0.0; SHARED];
        let mut reduced = Vec::with_capacity(frames.len());
        for frame in frames.iter() {
            let view = View::new(marks, video, *optics, frame.pose);
            let mut pp = [[0.0; 4]; 4];
            let mut ps = [[0.0; SHARED]; 4];
            let mut gp = [0.0; 4];
            for row in frame.points.iter().filter_map(|point| view.row(point)) {
                let w = robust_weight(row.residual, scale_px);
                cost += scale_px.powi(2) * (row.residual / scale_px).powi(2).ln_1p();
                for i in 0..4 {
                    let v = w * row.pose[i];
                    gp[i] += v * row.residual;
                    for j in 0..4 {
                        pp[i][j] += v * row.pose[j];
                    }
                    for j in 0..SHARED {
                        ps[i][j] += v * row.shared[j];
                    }
                }
                for i in 0..SHARED {
                    let v = w * row.shared[i];
                    gs[i] += v * row.residual;
                    for j in 0..=i {
                        s[i][j] += v * row.shared[j];
                    }
                }
            }
            for (i, line) in pp.iter_mut().enumerate() {
                line[i] += 1.0e-3;
            }
            let Some(l) = cholesky(&pp) else {
                reduced.push(None);
                continue;
            };
            // Se elimina la pose: lo que queda es lo que el cuadro dice de lo comun.
            let mut solved = [[0.0; 4]; SHARED];
            for (j, column) in solved.iter_mut().enumerate() {
                *column = cholesky_solve(&l, std::array::from_fn(|i| ps[i][j]));
            }
            let own = cholesky_solve(&l, gp);
            for i in 0..SHARED {
                gs[i] -= (0..4).map(|k| solved[i][k] * gp[k]).sum::<f64>();
                for j in 0..=i {
                    s[i][j] -= (0..4).map(|k| solved[i][k] * ps[k][j]).sum::<f64>();
                }
            }
            reduced.push(Some((solved, own)));
        }
        let mut current = [0.0; SHARED];
        current[..OPTICS].copy_from_slice(&optics.to_array());
        current[OPTICS..].copy_from_slice(&marks.size());
        for i in 0..SHARED {
            for j in i + 1..SHARED {
                s[i][j] = s[j][i];
            }
        }
        for i in 0..SHARED {
            if prior.sigma[i] > 0.0 {
                let weight = prior.sigma[i].powi(-2);
                s[i][i] += weight;
                gs[i] += weight * (current[i] - prior.expected[i]);
            } else {
                for j in 0..SHARED {
                    s[i][j] = 0.0;
                    s[j][i] = 0.0;
                }
                s[i][i] = 1.0;
                gs[i] = 0.0;
            }
        }
        let Some(l) = cholesky(&s) else {
            return;
        };
        let step = cholesky_solve(&l, gs).map(|value| -value);
        *optics = ShotOptics::from_array(std::array::from_fn(|i| current[i] + step[i]));
        if prior.sigma[OPTICS..].iter().any(|&sigma| sigma > 0.0) {
            *marks = FieldMarks::of_size(std::array::from_fn(|i| {
                current[OPTICS + i] + step[OPTICS + i]
            }));
        }
        for (frame, solved) in frames.iter_mut().zip(&reduced) {
            if let Some((solved, own)) = solved {
                let move_by = std::array::from_fn(|k| {
                    -own[k] - (0..SHARED).map(|j| solved[j][k] * step[j]).sum::<f64>()
                });
                frame.pose = frame.pose.moved(limited(move_by));
            }
        }
        if (last_cost - cost).abs() < 1.0e-4 * cost {
            break;
        }
        last_cost = cost;
    }
}

/// Normal del ajuste de una pose con sus puntos.
fn pose_system(view: &View<'_>, points: &[PaintPoint], scale_px: f64) -> ([[f64; 4]; 4], [f64; 4]) {
    let (mut a, mut g) = ([[0.0; 4]; 4], [0.0; 4]);
    for row in points.iter().filter_map(|point| view.row(point)) {
        let w = robust_weight(row.residual, scale_px);
        for i in 0..4 {
            let v = w * row.pose[i];
            g[i] += v * row.residual;
            for j in 0..4 {
                a[i][j] += v * row.pose[j];
            }
        }
    }
    (a, g)
}

/// Peso de una pose esperada: cuantos pixeles se permite apartarse de ella.
pub(super) fn pose_weight(video: ImageSize, pose: &Pose, sigma_px: f64) -> [f64; 4] {
    let s = f64::from(video.width) / 2.0;
    let turn = (s * pose.log_focal.exp() / sigma_px).powi(2);
    let edge = (0.6 * s / sigma_px).powi(2);
    [turn, turn, edge, edge]
}

/// Giro y zoom del cuadro con la camara del plano ya conocida.
pub(super) fn fit_pose(
    marks: &FieldMarks,
    video: ImageSize,
    optics: &ShotOptics,
    start: Pose,
    points: &[PaintPoint],
    expected: Option<(&Pose, [f64; 4])>,
    scale_px: f64,
) -> Pose {
    let mut pose = start;
    for _ in 0..8 {
        let view = View::new(marks, video, *optics, pose);
        let (mut a, mut g) = pose_system(&view, points, scale_px);
        for (i, line) in a.iter_mut().enumerate() {
            line[i] += 1.0e-6;
        }
        if let Some((expected, weight)) = expected {
            let away = rotation_vector(&compose(&pose.rotation, &transpose(&expected.rotation)));
            let away = [
                away[0],
                away[1],
                away[2],
                pose.log_focal - expected.log_focal,
            ];
            for i in 0..4 {
                a[i][i] += weight[i];
                g[i] += weight[i] * away[i];
            }
        }
        let Some(l) = cholesky(&a) else {
            break;
        };
        let step = cholesky_solve(&l, g).map(|value| -value);
        pose = pose.moved(limited(step));
        if step.iter().all(|value| value.abs() < 1.0e-8) {
            break;
        }
    }
    pose
}

/// Movimiento de la camara entre dos cuadros seguidos, medido con el fondo.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Turn {
    pub rotation: Mat3,
    pub zoom: f64,
    /// Fraccion de puntos del fondo que se explican con ese giro.
    pub support: f64,
    /// Focal del cuadro anterior al medirlo (logaritmo).
    pub log_focal: f64,
}

impl Turn {
    /// El fondo se midio en pixeles: si despues se sabe que la focal era otra, el mismo
    /// movimiento es un giro mas grande o mas chico.
    fn seen_with(&self, log_focal: f64) -> Mat3 {
        let scale = (self.log_focal - log_focal).exp();
        let [x, y, z] = rotation_vector(&self.rotation);
        rotation([x * scale, y * scale, z])
    }
}

/// Un punto que se mueve menos que esto entre dos cuadros parece quieto (px en 720p).
const STILL_PX: f64 = 0.7;

/// Los giros que explican el movimiento del fondo, el mas probable primero.
///
/// El marcador y los rotulos de una transmision estan pegados a la pantalla: en un paneo rapido
/// son casi la mitad de los puntos que se siguen y dicen que la camara esta quieta. Si los demas
/// puntos giran juntos se prueba primero ese giro, y despues el de todos por si lo que se mueve es
/// la publicidad.
pub(super) fn turns_between(
    video: ImageSize,
    optics: &ShotOptics,
    previous: &Pose,
    matches: &[([f32; 2], [f32; 2])],
) -> Vec<Turn> {
    let unit_px = f64::from(video.height).max(720.0) / 720.0;
    let moving: Vec<_> = matches
        .iter()
        .filter(|(a, b)| f64::from((a[0] - b[0]).hypot(a[1] - b[1])) > STILL_PX * unit_px)
        .copied()
        .collect();
    let all = turn_between(video, optics, previous, matches);
    let still = matches.len() - moving.len();
    // Con pocos puntos quietos los dos giros son el mismo.
    if still * 10 < matches.len() {
        return all.into_iter().collect();
    }
    let mut turns: Vec<Turn> = all.into_iter().collect();
    if let Some(ours) = turn_between(video, optics, previous, &moving) {
        let place = if ours.support >= 0.5 { 0 } else { turns.len() };
        turns.insert(place, ours);
    }
    turns
}

/// Giro y zoom que llevan los puntos del cuadro anterior a los del actual. Como la camara no se
/// traslada, sirve para todo el fondo (cesped, publicidad y tribuna) sin importar la distancia.
pub(super) fn turn_between(
    video: ImageSize,
    optics: &ShotOptics,
    previous: &Pose,
    matches: &[([f32; 2], [f32; 2])],
) -> Option<Turn> {
    const MINIMUM: usize = 12;
    if matches.len() < MINIMUM {
        return None;
    }
    let unit_px = f64::from(video.height).max(720.0) / 720.0;
    let lens = Lens::with_terms(optics.k, optics.k2, video);
    let s = lens.half_width();
    let ideal = |p: [f32; 2]| {
        let v = lens.straighten(lens.normalize([f64::from(p[0]), f64::from(p[1])]));
        [v[0] - optics.principal[0], v[1] - optics.principal[1]]
    };
    let f0 = previous.log_focal.exp();
    let pairs: Vec<(Vec3, [f64; 2])> = matches
        .iter()
        .map(|(from, to)| {
            let a = ideal(*from);
            ([a[0] / f0, a[1] / f0, 1.0], ideal(*to))
        })
        .collect();
    let mut shifts: Vec<f64> = matches
        .iter()
        .map(|(a, b)| f64::from(a[0] - b[0]).hypot(f64::from(a[1] - b[1])))
        .collect();
    let middle = shifts.len() / 2;
    let typical = *shifts.select_nth_unstable_by(middle, f64::total_cmp).1;
    // En un paneo rapido la imagen sale movida y los puntos se siguen con menos precision.
    let finest = (0.03 * typical / unit_px).max(1.0) * unit_px;
    let fit = TurnFit { pairs: &pairs, f0, s };
    let from_still = [(2.0 * typical).max(4.0), 6.0, 3.0, 2.0, 1.5, 1.0, 1.0, 1.0]
        .map(|scale| (scale * unit_px).max(finest));
    let still = (rotation([0.0; 3]), 0.0);
    let mut best = fit.solve(&pairs, still, &from_still);
    let mut inliers = best.map_or(0, |turn| fit.agreeing(&turn, 2.0 * finest));
    if inliers * 2 < pairs.len() {
        // Muchos puntos dicen otra cosa (jugadores, rotulos, imagen movida): se prueba lo que
        // proponen parejas sueltas y gana lo que mas puntos explican.
        let mut state = 0x9E37_79B9_7F4A_7C15_u64;
        let mut pick = || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            pairs[(state % pairs.len() as u64) as usize]
        };
        let mut most = inliers;
        let mut start = None;
        for _ in 0..PROPOSALS {
            let two = [pick(), pick()];
            let apart = (two[0].1[0] - two[1].1[0]).hypot(two[0].1[1] - two[1].1[1]);
            if apart < 0.3 {
                continue;
            }
            let Some(turn) = fit.solve(&two, still, &[1.0e4; 5]) else {
                continue;
            };
            let count = fit.agreeing(&turn, 2.0 * finest);
            if count > most && turn.1.abs() < 0.2 {
                (most, start) = (count, Some(turn));
            }
        }
        if let Some(turn) = start.and_then(|start| fit.solve(&pairs, start, &[2.0 * finest, finest, finest])) {
            let count = fit.agreeing(&turn, 2.0 * finest);
            if count > inliers {
                (best, inliers) = (Some(turn), count);
            }
        }
    }
    let (rotation, zoom) = best?;
    (inliers >= MINIMUM && zoom.is_finite()).then_some(Turn {
        rotation,
        zoom,
        support: inliers as f64 / pairs.len() as f64,
        log_focal: previous.log_focal,
    })
}

/// Giros que se prueban a partir de dos puntos. Con un 30 % de puntos buenos aciertan varios.
const PROPOSALS: usize = 80;

/// Un punto del fondo: hacia donde se veia en el cuadro anterior y donde se ve ahora.
type Followed = (Vec3, [f64; 2]);

struct TurnFit<'a> {
    pairs: &'a [Followed],
    /// Focal del cuadro anterior y medio ancho del video (px).
    f0: f64,
    s: f64,
}

impl TurnFit<'_> {
    fn place(&self, (turn, zoom): &(Mat3, f64), ray: Vec3) -> (Vec3, [f64; 2], f64) {
        let c = rotate(turn, ray);
        let f = self.f0 * zoom.exp();
        (c, [f * c[0] / c[2], f * c[1] / c[2]], f)
    }

    /// Cuantos puntos quedan a menos de `reach` px de donde los pone el giro.
    fn agreeing(&self, turn: &(Mat3, f64), reach: f64) -> usize {
        self.pairs
            .iter()
            .filter(|(ray, seen)| {
                let (c, u, _) = self.place(turn, *ray);
                c[2] > 0.1 && (seen[0] - u[0]).hypot(seen[1] - u[1]) * self.s < reach
            })
            .count()
    }

    /// Giro y zoom que mejor llevan `pairs`, afinando desde `start` con cada escala (px).
    fn solve(&self, pairs: &[Followed], start: (Mat3, f64), scales: &[f64]) -> Option<(Mat3, f64)> {
        let s = self.s;
        let (mut turn, mut zoom) = start;
        for scale in scales {
            let mut a = [[0.0; 4]; 4];
            let mut g = [0.0; 4];
            for (i, value) in [1.0, 1.0, 1.0, 100.0].into_iter().enumerate() {
                a[i][i] = value;
            }
            for (ray, seen) in pairs {
                let (c, u, f) = self.place(&(turn, zoom), *ray);
                if c[2] < 0.1 {
                    continue;
                }
                let (x, y) = (c[0] / c[2], c[1] / c[2]);
                let r = [(seen[0] - u[0]) * s, (seen[1] - u[1]) * s];
                let w = (1.0 + (r[0] * r[0] + r[1] * r[1]) / (scale * scale)).powi(-2);
                let rows = [
                    [-f * x * y, f * (1.0 + x * x), -f * y, u[0]],
                    [-f * (1.0 + y * y), f * x * y, f * x, u[1]],
                ];
                for (row, r) in rows.iter().zip(r) {
                    for i in 0..4 {
                        g[i] += w * row[i] * s * r;
                        for j in 0..4 {
                            a[i][j] += w * row[i] * row[j] * s * s;
                        }
                    }
                }
            }
            let step = cholesky_solve(&cholesky(&a)?, g);
            turn = compose(&rotation([step[0], step[1], step[2]]), &turn);
            zoom += step[3].clamp(-0.1, 0.1);
        }
        Some((turn, zoom))
    }
}

/// Un cuadro de la cadena final: lo medido con la pintura y el giro desde el cuadro anterior.
#[derive(Debug, Clone)]
pub(super) struct ChainFrame {
    pub observed: Observed,
    pub turn: Option<Turn>,
}

/// Ajusta juntas todas las poses del plano. Donde hay lineas mandan las lineas; donde faltan,
/// el giro medido con el fondo une los cuadros de antes y de despues sin acumular deriva.
pub(super) fn fit_chain(
    marks: &FieldMarks,
    video: ImageSize,
    optics: &ShotOptics,
    frames: &mut [ChainFrame],
    scale_px: f64,
    rounds: usize,
) {
    let unit_px = f64::from(video.height).max(720.0) / 720.0;
    let count = frames.len();
    for _ in 0..rounds {
        let mut diagonal = Vec::with_capacity(count);
        let mut target = Vec::with_capacity(count);
        for frame in frames.iter() {
            let view = View::new(marks, video, *optics, frame.observed.pose);
            let (mut a, g) = pose_system(&view, &frame.observed.points, scale_px);
            for (i, line) in a.iter_mut().enumerate() {
                line[i] += 1.0e-3;
            }
            diagonal.push(a);
            target.push(g.map(|value| -value));
        }
        // Giro medido entre cuadros: `d_j - d_(j-1) = away`.
        let mut links = vec![[0.0; 4]; count];
        for j in 1..count {
            let Some(turn) = frames[j].turn else {
                continue;
            };
            let (before, now) = (&frames[j - 1].observed.pose, &frames[j].observed.pose);
            let predicted = compose(&turn.seen_with(before.log_focal), &before.rotation);
            let away = rotation_vector(&compose(&predicted, &transpose(&now.rotation)));
            let away = [
                away[0],
                away[1],
                away[2],
                before.log_focal + turn.zoom - now.log_focal,
            ];
            let weight = pose_weight(video, now, LINK_SIGMA_PX * unit_px / turn.support.max(0.2));
            for i in 0..4 {
                diagonal[j][i][i] += weight[i];
                diagonal[j - 1][i][i] += weight[i];
                target[j][i] += weight[i] * away[i];
                target[j - 1][i] -= weight[i] * away[i];
            }
            links[j] = weight;
        }
        // Sistema tridiagonal por bloques: eliminacion hacia adelante y sustitucion.
        let mut factors: Vec<[[f64; 4]; 4]> = Vec::with_capacity(count);
        for j in 0..count {
            if j > 0 && links[j] != [0.0; 4] {
                let previous = factors[j - 1];
                let w = links[j];
                let carried = cholesky_solve(&previous, target[j - 1]);
                for i in 0..4 {
                    target[j][i] += w[i] * carried[i];
                    let mut column = [0.0; 4];
                    column[i] = w[i];
                    let solved = cholesky_solve(&previous, column);
                    for k in 0..4 {
                        diagonal[j][k][i] -= w[k] * solved[k];
                    }
                }
            }
            let Some(l) = cholesky(&diagonal[j]) else {
                return;
            };
            factors.push(l);
        }
        let mut largest = 0.0_f64;
        let mut next = [0.0; 4];
        for j in (0..count).rev() {
            let mut right = target[j];
            if j + 1 < count {
                for i in 0..4 {
                    right[i] += links[j + 1][i] * next[i];
                }
            }
            next = cholesky_solve(&factors[j], right);
            largest = next.iter().fold(largest, |most, value| most.max(value.abs()));
            frames[j].observed.pose = frames[j].observed.pose.moved(limited(next));
        }
        if largest < 1.0e-7 {
            break;
        }
    }
}

/// Error del giro medido con el fondo entre dos cuadros, en pixeles de un video de 720p.
const LINK_SIGMA_PX: f64 = 0.7;

/// Camara y cesped de un plano, para pasar de la cancha del reglamento a la imagen y al reves.
/// Desde una camara fija, un punto mas bajo que el centro se ve igual que otro punto del plano
/// un poco mas cerca de la camara: el bombeo es una deformacion fija de la cancha.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GroundSurface {
    pub center: [f64; 3],
    pub crown: [f64; 2],
    half: [f64; 2],
}

impl GroundSurface {
    pub fn new(center: [f64; 3], crown: [f64; 2], geometry: &FootballFieldGeometry) -> Self {
        let field = geometry.dimensions();
        Self {
            center,
            crown,
            half: [field.length_m / 2.0, field.width_m / 2.0],
        }
    }

    fn pull(&self, p: [f64; 2]) -> f64 {
        let v: [f64; 2] =
            std::array::from_fn(|i| ((p[i] - self.half[i]) / self.half[i]).clamp(-1.3, 1.3));
        let sag = self.crown[0] * v[0] * v[0] + self.crown[1] * v[1] * v[1];
        sag / (sag - self.center[2])
    }

    /// Punto del plano donde se ve el cesped que esta en `field`.
    pub fn flatten(&self, field: [f64; 2]) -> [f64; 2] {
        let pull = self.pull(field);
        std::array::from_fn(|i| field[i] - (field[i] - self.center[i]) * pull)
    }

    /// El punto de la cancha que se ve en `flat` (inverso de `flatten`).
    pub fn raise(&self, flat: [f64; 2]) -> [f64; 2] {
        let mut field = flat;
        for _ in 0..5 {
            let pull = self.pull(field);
            field = std::array::from_fn(|i| flat[i] + (field[i] - self.center[i]) * pull);
        }
        field
    }
}

/// Un punto del video en la cancha (m), con la lente y el bombeo.
pub fn field_point(
    seen: VideoPointPixels,
    video_to_field: &[f64; 9],
    lens: Lens,
    surface: Option<&GroundSurface>,
) -> Option<[f64; 2]> {
    let ideal = lens.undistort(seen);
    let flat = super::line_alignment::apply(video_to_field, [ideal.x, ideal.y])?;
    Some(surface.map_or(flat, |surface| surface.raise(flat)))
}

/// Camara en `center` que mira a `target` con la horizontal nivelada.
#[cfg(test)]
pub(super) fn level_pose(center: [f64; 3], target: [f64; 2], focal: f64) -> Pose {
    let z = unit([target[0] - center[0], target[1] - center[1], -center[2]]);
    let x = unit(cross([0.0, 0.0, 1.0], z));
    Pose {
        rotation: [x, cross(z, x), z],
        log_focal: focal.ln(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const VIDEO: ImageSize = ImageSize {
        width: 1280,
        height: 720,
    };

    fn marks() -> FieldMarks {
        FieldMarks::new(&FootballFieldGeometry::new(105.0, 68.0).unwrap())
    }

    /// Camara tactica parecida a la de un partido real.
    fn optics() -> ShotOptics {
        ShotOptics {
            center: [51.0, 109.0, -20.0],
            k: -0.037,
            k2: 0.004,
            principal: [0.012, -0.03],
            crown: [0.11, 0.13],
        }
    }

    fn looking(target: [f64; 2], focal: f64) -> Pose {
        level_pose(optics().center, target, focal)
    }

    fn random(state: &mut u64) -> f64 {
        *state ^= *state << 13;
        *state ^= *state >> 7;
        *state ^= *state << 17;
        (*state >> 11) as f64 / (1_u64 << 53) as f64 - 0.5
    }

    /// Puntos exactos de todas las marcas a la vista, con ruido uniforme de `noise` px.
    fn painted(optics: ShotOptics, pose: Pose, noise: f64, state: &mut u64) -> Vec<PaintPoint> {
        let marks = marks();
        let view = View::new(&marks, VIDEO, optics, pose);
        let mut points = Vec::new();
        for (id, mark) in marks.marks.iter().enumerate() {
            let steps = (mark.length() / 1.5).ceil() as usize;
            for step in 0..steps {
                let Some([x, y]) = view.project(mark.at((step as f64 + 0.5) / steps as f64).0)
                else {
                    continue;
                };
                if (0.0..1280.0).contains(&x) && (0.0..720.0).contains(&y) {
                    points.push(PaintPoint {
                        mark: id as u8,
                        x: (x + noise * random(state)) as f32,
                        y: (y + noise * random(state)) as f32,
                    });
                }
            }
        }
        points
    }

    #[test]
    fn sin_error_los_puntos_caen_sobre_sus_marcas() {
        let (marks, pose) = (marks(), looking([30.0, 34.0], 2.2));
        let view = View::new(&marks, VIDEO, optics(), pose);
        let points = painted(optics(), pose, 0.0, &mut 7);
        assert!(points.len() > 150, "{}", points.len());
        for point in &points {
            assert!(view.row(point).unwrap().residual.abs() < 2.0e-3);
        }
    }

    #[test]
    fn las_derivadas_coinciden_con_las_diferencias() {
        let (marks, pose) = (marks(), looking([62.0, 30.0], 2.0));
        let base = optics();
        let row = |optics: ShotOptics, pose: Pose, point: &PaintPoint| {
            View::new(&marks, VIDEO, optics, pose).row(point).unwrap()
        };
        let mut state = 99;
        for point in painted(base, pose, 0.2, &mut state).iter().step_by(7) {
            let exact = row(base, pose, point);
            for i in 0..4 {
                let step = |size: f64| {
                    let mut by = [0.0; 4];
                    by[i] = size;
                    row(base, pose.moved(by), point).residual
                };
                let slope = (step(1.0e-6) - step(-1.0e-6)) / 2.0e-6;
                let tolerance = 1.0e-2 * slope.abs().max(20.0);
                assert!(
                    (slope - exact.pose[i]).abs() < tolerance,
                    "pose {i}, marca {}: {slope} {}",
                    point.mark,
                    exact.pose[i]
                );
            }
            for i in 0..SHARED {
                let size = if (3..OPTICS).contains(&i) { 1.0e-5 } else { 1.0e-3 };
                let step = |size: f64| {
                    let (mut by, mut field) = (base.to_array(), marks.size());
                    if i < OPTICS {
                        by[i] += size;
                    } else {
                        field[i - OPTICS] += size;
                    }
                    let marks = FieldMarks::of_size(field);
                    View::new(&marks, VIDEO, ShotOptics::from_array(by), pose)
                        .row(point)
                        .unwrap()
                        .residual
                };
                let slope = (step(size) - step(-size)) / (2.0 * size);
                // Con las medidas cambia tambien, apenas, donde empieza a bajar el cesped.
                let small = [0.2, 20.0, 2.0][usize::from(i >= 3) + usize::from(i >= OPTICS)];
                let tolerance = 2.0e-2 * slope.abs().max(small);
                assert!(
                    (slope - exact.shared[i]).abs() < tolerance,
                    "comun {i}: {slope} {}",
                    exact.shared[i]
                );
            }
        }
    }

    fn free_prior(center: [f64; 3]) -> SharedPrior {
        SharedPrior {
            expected: [
                center[0], center[1], center[2], 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 105.0, 68.0,
            ],
            sigma: [20.0, 20.0, 20.0, 0.1, 0.1, 0.03, 0.03, 0.2, 0.2, 0.0, 0.0],
        }
    }

    #[test]
    fn recupera_la_camara_y_el_bombeo_de_un_paneo() {
        let mut marks = marks();
        let mut state = 5;
        let poses: Vec<Pose> = (0..16)
            .map(|i| {
                let t = f64::from(i) / 15.0;
                looking([18.0 + 70.0 * t, 30.0 + 6.0 * t], 1.7 + 0.8 * t)
            })
            .collect();
        let mut frames: Vec<Observed> = poses
            .iter()
            .map(|&pose| Observed {
                points: painted(optics(), pose, 0.6, &mut state),
                pose: pose.moved([0.004, -0.003, 0.002, 0.02]),
            })
            .collect();
        // Jugadores y letreros: un punto de cada doce esta en otro lado.
        for frame in &mut frames {
            for point in frame.points.iter_mut().step_by(12) {
                point.y += 5.0;
            }
        }
        let start = [53.0, 105.0, -18.5];
        let mut found = ShotOptics {
            center: start,
            k: 0.0,
            k2: 0.0,
            principal: [0.0; 2],
            crown: [0.0; 2],
        };
        fit_shared(
            &mut marks,
            VIDEO,
            &mut found,
            &mut frames,
            &free_prior(start),
            0.6,
            30,
        );
        // Lo que importa: que la cancha caiga donde se ve, en toda la imagen.
        let mut worst = 0.0_f64;
        for (frame, pose) in frames.iter().zip(&poses) {
            let (ours, truth) = (
                View::new(&marks, VIDEO, found, frame.pose),
                View::new(&marks, VIDEO, optics(), *pose),
            );
            for mark in &marks.marks {
                for step in 0..20 {
                    let p = mark.at(f64::from(step) / 19.0).0;
                    let (Some(a), Some(b)) = (ours.project(p), truth.project(p)) else {
                        continue;
                    };
                    if (0.0..1280.0).contains(&b[0]) && (0.0..720.0).contains(&b[1]) {
                        worst = worst.max((a[0] - b[0]).hypot(a[1] - b[1]));
                    }
                }
            }
        }
        assert!(worst < 0.35, "peor punto {worst} px, {found:?}");
        assert!((found.crown[1] - 0.13).abs() < 0.04, "{:?}", found.crown);
    }

    #[test]
    fn descompone_una_homografia_en_su_camara() {
        let (marks, pose) = (marks(), looking([40.0, 32.0], 2.1));
        let flat = ShotOptics {
            k: 0.0,
            k2: 0.0,
            principal: [0.0; 2],
            crown: [0.0; 2],
            ..optics()
        };
        let homography = View::new(&marks, VIDEO, flat, pose).homography();
        let (center, found) = camera_of(homography, VIDEO, [52.5, 34.0]).unwrap();
        for i in 0..3 {
            assert!((center[i] - flat.center[i]).abs() < 1.0e-6, "{center:?}");
        }
        assert!((found.log_focal - pose.log_focal).abs() < 1.0e-9);
        let again = View::new(&marks, VIDEO, flat, found).homography();
        for (a, b) in again.iter().zip(homography) {
            assert!((a - b).abs() < 1.0e-6 * b.abs().max(1.0));
        }
    }

    #[test]
    fn mide_el_giro_entre_cuadros_aunque_haya_jugadores_moviendose() {
        let marks = marks();
        let (a, step) = (
            looking([50.0, 30.0], 2.0),
            [0.002, -0.011, 0.0004, 0.006],
        );
        let b = a.moved(step);
        let (from, to) = (
            View::new(&marks, VIDEO, optics(), a),
            View::new(&marks, VIDEO, optics(), b),
        );
        let mut state = 21;
        let mut matches = Vec::new();
        for i in 0..200 {
            let p = [
                52.5 + 70.0 * random(&mut state),
                34.0 + 50.0 * random(&mut state),
            ];
            let (Some(p), Some(q)) = (from.project(p), to.project(p)) else {
                continue;
            };
            let own = if i % 5 == 0 { 9.0 } else { 0.0 };
            matches.push((p.map(|v| v as f32), [(q[0] + own) as f32, q[1] as f32]));
        }
        let turn = turn_between(VIDEO, &optics(), &a, &matches).unwrap();
        let found = rotation_vector(&turn.rotation);
        for i in 0..3 {
            assert!((found[i] - step[i]).abs() < 4.0e-5, "{found:?}");
        }
        assert!((turn.zoom - step[3]).abs() < 1.0e-4);
        assert!((0.7..0.9).contains(&turn.support), "{}", turn.support);
    }

    #[test]
    fn mide_un_paneo_aunque_la_mayoria_de_los_puntos_diga_otra_cosa() {
        // De cada diez puntos, tres son del marcador, tres se siguieron mal y cuatro son del fondo.
        let marks = marks();
        let a = looking([50.0, 30.0], 2.6);
        let step = [0.001, -0.045, 0.0, 0.004];
        let [from, to] = [a, a.moved(step)].map(|pose| View::new(&marks, VIDEO, optics(), pose));
        let mut state = 33;
        let mut matches = Vec::new();
        while matches.len() < 200 {
            let p = [105.0, 68.0].map(|side| side * (0.5 + random(&mut state)));
            let (Some(p), Some(q)) = (from.project(p), to.project(p)) else {
                continue;
            };
            let q = match matches.len() % 10 {
                0..=2 => p,
                3..=5 => [p[0] + 160.0 * random(&mut state), p[1] + 120.0 * random(&mut state)],
                _ => q,
            };
            matches.push((p.map(|v| v as f32), q.map(|v| v as f32)));
        }
        let turn = turns_between(VIDEO, &optics(), &a, &matches)[0];
        let found = rotation_vector(&turn.rotation);
        for i in 0..3 {
            // Medio pixel.
            assert!((found[i] - step[i]).abs() < 3.0e-4, "{found:?}");
        }
        assert!((0.4..0.75).contains(&turn.support), "{}", turn.support);
    }

    #[test]
    fn un_tramo_sin_lineas_se_une_con_los_de_los_lados() {
        let marks = marks();
        let mut state = 3;
        let poses: Vec<Pose> = (0..60)
            .map(|i| looking([30.0 + 0.4 * f64::from(i), 32.0], 2.0))
            .collect();
        let mut frames: Vec<ChainFrame> = poses
            .iter()
            .enumerate()
            .map(|(i, &pose)| ChainFrame {
                observed: Observed {
                    pose: if (20..40).contains(&i) { poses[19] } else { pose },
                    points: if (20..40).contains(&i) {
                        Vec::new()
                    } else {
                        painted(optics(), pose, 0.4, &mut state)
                    },
                },
                turn: (i > 0).then(|| {
                    // El fondo mide el giro con un poco de deriva.
                    let exact = compose(&pose.rotation, &transpose(&poses[i - 1].rotation));
                    Turn {
                        rotation: compose(&rotation([0.0, 0.0002, 0.0]), &exact),
                        zoom: 0.0,
                        support: 0.9,
                        log_focal: pose.log_focal,
                    }
                }),
            })
            .collect();
        fit_chain(&marks, VIDEO, &optics(), &mut frames, 0.6, 6);
        for (i, (frame, pose)) in frames.iter().zip(&poses).enumerate() {
            let (ours, truth) = (
                View::new(&marks, VIDEO, optics(), frame.observed.pose),
                View::new(&marks, VIDEO, optics(), *pose),
            );
            let p = [40.0, 30.0];
            let (a, b) = (ours.project(p).unwrap(), truth.project(p).unwrap());
            let error = (a[0] - b[0]).hypot(a[1] - b[1]);
            assert!(error < 0.2, "cuadro {i}: {error} px");
        }
    }

    #[test]
    fn el_bombeo_equivale_a_mover_puntos_en_el_plano() {
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let (marks, pose) = (marks(), looking([45.0, 30.0], 2.0));
        let view = View::new(&marks, VIDEO, optics(), pose);
        let surface = GroundSurface::new(optics().center, optics().crown, &geometry);
        let lens = Lens::with_terms(optics().k, optics().k2, VIDEO);
        let homography = view.homography();
        for p in [[20.0, 3.0], [52.5, 34.0], [80.0, 1.0], [40.0, 66.0]] {
            let flat = super::super::line_alignment::apply(&homography, surface.flatten(p)).unwrap();
            let seen = lens.distort(VideoPointPixels {
                x: flat[0],
                y: flat[1],
            });
            let expected = view.project(p).unwrap();
            assert!((seen.x - expected[0]).hypot(seen.y - expected[1]) < 1.0e-6);
            let back = surface.raise(surface.flatten(p));
            assert!((back[0] - p[0]).hypot(back[1] - p[1]) < 1.0e-6);
            let inverse = super::super::line_alignment::invert(homography).unwrap();
            let point = field_point(seen, &inverse, lens, Some(&surface)).unwrap();
            assert!((point[0] - p[0]).hypot(point[1] - p[1]) < 1.0e-5);
        }
    }
}
