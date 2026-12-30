//! Control de calidad de la calibracion contra lo que se ve: busca las lineas
//! blancas de la cancha alrededor de donde la calibracion dice que estan y mide,
//! en metros, cuanto se apartan. Sirve para no dar por buena una cancha corrida.

use crate::player_tracking::RgbImage;

use super::{FootballFieldGeometry, Homography, Lens, VideoPointPixels};

/// Puntos que se prueban en cada linea.
const SAMPLES_PER_LINE: usize = 48;
/// Un punto se acepta en la recta de su linea si queda a menos de esto (m).
const LINE_TOLERANCE_M: f64 = 0.4;
const MINIMUM_POINTS: usize = 12;
/// Con menos lineas a la vista el dato no representa a toda la cancha.
const MINIMUM_LINES: usize = 3;
/// Cuanto tiene que resaltar la linea sobre el cesped de los dos lados (0..255).
const MINIMUM_CONTRAST: f32 = 12.0;
/// Mas lejos que esto es otra linea, no la buscada.
const MAXIMUM_OFFSET_M: f64 = 2.5;

/// Un punto de linea blanca encontrado en la imagen.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LineSample {
    pub(super) line: u8,
    pub(super) position_px: [f32; 2],
}

/// El circulo central, que no es una recta de `field_lines`.
pub(super) const CIRCLE: u8 = u8::MAX;
pub(super) const LEFT_ARC: u8 = 254;
pub(super) const RIGHT_ARC: u8 = 253;
const CIRCLE_RADIUS_M: f64 = 9.15;

pub(super) fn arc_center(id: u8, middle: [f64; 2]) -> Option<[f64; 2]> {
    match id {
        CIRCLE => Some(middle),
        LEFT_ARC => Some([11.0, middle[1]]),
        RIGHT_ARC => Some([2.0 * middle[0] - 11.0, middle[1]]),
        _ => None,
    }
}

/// Cuanto se aparta la calibracion de las lineas reales, en metros.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LineAlignment {
    /// Promedio de las lineas a la vista.
    pub mean_m: f64,
    /// La linea que peor encaja.
    pub worst_line_m: f64,
    pub lines: usize,
}

/// Recta de la cancha en metros: origen, direccion unitaria y largo.
#[derive(Debug, Clone, Copy)]
pub(super) struct FieldLine {
    origin: [f64; 2],
    direction: [f64; 2],
    pub(super) length: f64,
}

impl FieldLine {
    fn new(from: [f64; 2], to: [f64; 2]) -> Self {
        let (dx, dy) = (to[0] - from[0], to[1] - from[1]);
        let length = dx.hypot(dy);
        Self {
            origin: from,
            direction: [dx / length, dy / length],
            length,
        }
    }

    pub(super) fn at(&self, distance: f64) -> [f64; 2] {
        [
            self.origin[0] + self.direction[0] * distance,
            self.origin[1] + self.direction[1] * distance,
        ]
    }

    /// Posicion a lo largo de la recta y separacion con signo.
    pub(super) fn coordinates(&self, point: [f64; 2]) -> (f64, f64) {
        let (dx, dy) = (point[0] - self.origin[0], point[1] - self.origin[1]);
        (
            dx * self.direction[0] + dy * self.direction[1],
            dy * self.direction[0] - dx * self.direction[1],
        )
    }
}

pub(super) fn field_lines(geometry: &FootballFieldGeometry) -> Vec<FieldLine> {
    let field = geometry.dimensions();
    let (length, width) = (field.length_m, field.width_m);
    let mut lines = vec![
        FieldLine::new([length / 2.0, 0.0], [length / 2.0, width]),
        FieldLine::new([0.0, 0.0], [length, 0.0]),
        FieldLine::new([0.0, width], [length, width]),
    ];
    for right in [false, true] {
        let x = |distance: f64| if right { length - distance } else { distance };
        lines.push(FieldLine::new([x(0.0), 0.0], [x(0.0), width]));
        for (depth, box_width) in [(16.5, 40.32), (5.5, 18.32)] {
            let (top, bottom) = ((width - box_width) / 2.0, (width + box_width) / 2.0);
            lines.push(FieldLine::new([x(depth), top], [x(depth), bottom]));
            lines.push(FieldLine::new([x(0.0), top], [x(depth), top]));
            lines.push(FieldLine::new([x(0.0), bottom], [x(depth), bottom]));
        }
    }
    lines
}

/// Busca en la imagen las lineas blancas cerca de donde las ubica `homography`.
pub fn find_line_samples(
    image: &RgbImage<'_>,
    homography: [f64; 9],
    geometry: &FootballFieldGeometry,
) -> Vec<LineSample> {
    let Some(to_field) = invert(homography) else {
        return Vec::new();
    };
    let homography = Homography {
        field_to_video: homography,
    };
    let radius = (image.height as f64 * 0.02).max(6.0);
    let mut samples = Vec::new();
    for (id, line) in field_lines(geometry).iter().enumerate() {
        let mut found = Vec::with_capacity(SAMPLES_PER_LINE);
        for step in 0..SAMPLES_PER_LINE {
            let along = line.length * (step as f64 + 0.5) / SAMPLES_PER_LINE as f64;
            let Some(position) = peak_between(
                image,
                &homography,
                [line.at(along), line.at(along + 0.05)],
                radius,
            ) else {
                continue;
            };
            let Some(field) = apply(&to_field, position) else {
                continue;
            };
            let (along, offset) = line.coordinates(field);
            if offset.abs() <= MAXIMUM_OFFSET_M {
                found.push((along, offset, position));
            }
        }
        samples.extend(straight_subset(&found).into_iter().map(|index| {
            let position = found[index].2;
            LineSample {
                line: id as u8,
                position_px: [position[0] as f32, position[1] as f32],
            }
        }));
    }
    for id in [CIRCLE, LEFT_ARC, RIGHT_ARC] {
        samples.extend(circle_samples(image, &homography, &to_field, geometry, radius, id));
    }
    samples
}

fn circle_samples(
    image: &RgbImage<'_>,
    homography: &Homography,
    to_field: &[f64; 9],
    geometry: &FootballFieldGeometry,
    radius: f64,
    id: u8,
) -> Vec<LineSample> {
    let field = geometry.dimensions();
    let middle = [field.length_m / 2.0, field.width_m / 2.0];
    let Some(center) = arc_center(id,middle) else {return Vec::new()};
    // El arco termina donde el círculo de penal cruza el frente del área.
    let half = (5.5 / CIRCLE_RADIUS_M).acos();
    let (start, span, steps) = match id {
        CIRCLE => (0.0, std::f64::consts::TAU, 96),
        LEFT_ARC => (-half,2.0*half,32),
        _ => (std::f64::consts::PI-half,2.0*half,32),
    };
    let at = |angle: f64| {
        [
            center[0] + CIRCLE_RADIUS_M * angle.cos(),
            center[1] + CIRCLE_RADIUS_M * angle.sin(),
        ]
    };
    let mut sectors = [0usize;8];
    let found: Vec<LineSample> = (0..steps)
        .filter_map(|step| {
            let angle = start + (step as f64 + 0.5) * span / steps as f64;
            let position = peak_between(image, homography, [at(angle), at(angle + 0.01)], radius)?;
            let point = apply(to_field, position)?;
            let offset = (point[0] - center[0]).hypot(point[1] - center[1]) - CIRCLE_RADIUS_M;
            if offset.abs() > 1.2 { return None; }
            sectors[step*8/steps]+=1;
            Some(LineSample {
                line: id,
                position_px: [position[0] as f32, position[1] as f32],
            })
        })
        .collect();
    // Con menos de medio circulo no se distingue de otra linea curva.
    if found.len()*2 < steps || sectors.iter().filter(|&&n| n>=2).count()<4 { Vec::new() } else { found }
}

/// Linea blanca cerca del segmento corto `field`, buscando en perpendicular.
fn peak_between(
    image: &RgbImage<'_>,
    homography: &Homography,
    field: [[f64; 2]; 2],
    radius: f64,
) -> Option<[f64; 2]> {
    let (center, ahead) = (project(homography, field[0])?, project(homography, field[1])?);
    let (dx, dy) = (ahead[0] - center[0], ahead[1] - center[1]);
    let norm = dx.hypot(dy);
    if norm < 1.0e-6 {
        return None;
    }
    line_peak(image, center, [-dy / norm, dx / norm], radius)
}

/// Los mismos puntos como los veria una camara sin curvatura.
pub fn undistort_samples(samples: &[LineSample], lens: Lens) -> Vec<LineSample> {
    samples
        .iter()
        .map(|sample| {
            let ideal = lens.undistort(VideoPointPixels {
                x: f64::from(sample.position_px[0]),
                y: f64::from(sample.position_px[1]),
            });
            LineSample {
                line: sample.line,
                position_px: [ideal.x as f32, ideal.y as f32],
            }
        })
        .collect()
}

/// Separacion entre la calibracion y las lineas encontradas; `None` si se ven muy pocas.
pub fn measure_alignment(
    samples: &[LineSample],
    homography: [f64; 9],
    geometry: &FootballFieldGeometry,
) -> Option<LineAlignment> {
    let to_field = invert(homography)?;
    let mut errors = Vec::new();
    for (id, line) in field_lines(geometry).iter().enumerate() {
        let mut offsets: Vec<f64> = samples
            .iter()
            .filter(|sample| usize::from(sample.line) == id)
            .filter_map(|sample| {
                let field = apply(&to_field, sample.position_px.map(f64::from))?;
                Some(line.coordinates(field).1.abs())
            })
            .collect();
        if offsets.len() < MINIMUM_POINTS {
            continue;
        }
        offsets.sort_by(f64::total_cmp);
        errors.push(offsets[offsets.len() / 2]);
    }
    (errors.len() >= MINIMUM_LINES).then(|| LineAlignment {
        mean_m: errors.iter().sum::<f64>() / errors.len() as f64,
        worst_line_m: errors.iter().copied().fold(0.0, f64::max),
        lines: errors.len(),
    })
}

pub(super) fn invert(m: [f64; 9]) -> Option<[f64; 9]> {
    let cofactors = [
        m[4] * m[8] - m[5] * m[7],
        m[2] * m[7] - m[1] * m[8],
        m[1] * m[5] - m[2] * m[4],
        m[5] * m[6] - m[3] * m[8],
        m[0] * m[8] - m[2] * m[6],
        m[2] * m[3] - m[0] * m[5],
        m[3] * m[7] - m[4] * m[6],
        m[1] * m[6] - m[0] * m[7],
        m[0] * m[4] - m[1] * m[3],
    ];
    let determinant = m[0] * cofactors[0] + m[1] * cofactors[3] + m[2] * cofactors[6];
    (determinant.is_finite() && determinant.abs() > f64::EPSILON)
        .then(|| cofactors.map(|value| value / determinant))
}

pub(super) fn apply(m: &[f64; 9], point: [f64; 2]) -> Option<[f64; 2]> {
    let w = m[6] * point[0] + m[7] * point[1] + m[8];
    let result = [
        (m[0] * point[0] + m[1] * point[1] + m[2]) / w,
        (m[3] * point[0] + m[4] * point[1] + m[5]) / w,
    ];
    result.iter().all(|value| value.is_finite()).then_some(result)
}

fn project(homography: &Homography, field: [f64; 2]) -> Option<[f64; 2]> {
    homography
        .project(super::FieldPointMeters {
            x: field[0],
            y: field[1],
        })
        .ok()
        .map(|point| [point.x, point.y])
}

/// Centro de una franja clara y angosta, con cesped a los dos lados, sobre la normal.
fn line_peak(
    image: &RgbImage<'_>,
    center: [f64; 2],
    normal: [f64; 2],
    radius: f64,
) -> Option<[f64; 2]> {
    // A los lados del punto se mira el cesped entre 4 y 9 pixeles mas alla.
    const NEAR: i32 = 4;
    const FAR: i32 = 9;
    let reach = radius.round() as i32;
    let extent = reach + FAR;
    let at = |offset: f64| {
        [
            center[0] + normal[0] * offset,
            center[1] + normal[1] * offset,
        ]
    };
    for edge in [at(f64::from(-extent)), at(f64::from(extent))] {
        if edge[0] < 1.0
            || edge[1] < 1.0
            || edge[0] >= image.width as f64 - 2.0
            || edge[1] >= image.height as f64 - 2.0
        {
            return None;
        }
    }
    let profile: Vec<f32> = (-extent..=extent)
        .map(|offset| luma(image, at(f64::from(offset))))
        .collect();
    let index = |offset: i32| (offset + extent) as usize;
    let mean = |from: i32, to: i32| {
        let values = &profile[index(from)..=index(to)];
        values.iter().sum::<f32>() / values.len() as f32
    };
    let mut best: Option<(i32, f32, f32)> = None;
    for offset in -reach..=reach {
        let grass = mean(offset - FAR, offset - NEAR).max(mean(offset + NEAR, offset + FAR));
        let contrast = profile[index(offset)] - grass;
        if contrast >= MINIMUM_CONTRAST && best.is_none_or(|(_, value, _)| contrast > value) {
            best = Some((offset, contrast, grass));
        }
    }
    let (offset, _, _) = best?;
    // Interpolar ambos cruces de media altura. Cada lado usa su propio nivel
    // de césped para tolerar las bandas de corte y los cambios de iluminación.
    let edge = |sign:i32| {
        let grass=if sign<0 {mean(offset-FAR,offset-NEAR)} else {mean(offset+NEAR,offset+FAR)};
        let half=(profile[index(offset)]+grass)*0.5;
        for step in 1..=6 {
            let outer=offset+sign*step;
            let low=profile[index(outer)];
            if low<half {
                let high=profile[index(outer-sign)];
                return Some(f64::from(outer-sign)+f64::from(sign)*f64::from((high-half)/(high-low)));
            }
        }
        None
    };
    let (left,right)=(edge(-1)?,edge(1)?);
    if !(0.8..=7.0).contains(&(right-left)) {return None;}
    let position=(left+right)*0.5;
    [-7.0, 7.0]
        .iter()
        .all(|side| is_grass(image, at(position + side)))
        .then(|| at(position))
}

fn pixel(image: &RgbImage<'_>, x: usize, y: usize) -> [f32; 3] {
    let start = (y * image.width + x) * 3;
    [
        f32::from(image.data[start]),
        f32::from(image.data[start + 1]),
        f32::from(image.data[start + 2]),
    ]
}

fn luma(image: &RgbImage<'_>, point: [f64; 2]) -> f32 {
    let (x, y) = (point[0].floor(), point[1].floor());
    let (fx, fy) = ((point[0] - x) as f32, (point[1] - y) as f32);
    let (x, y) = (x as usize, y as usize);
    let gray = |x: usize, y: usize| {
        let [r, g, b] = pixel(image, x, y);
        0.299 * r + 0.587 * g + 0.114 * b
    };
    let top = gray(x, y) * (1.0 - fx) + gray(x + 1, y) * fx;
    let bottom = gray(x, y + 1) * (1.0 - fx) + gray(x + 1, y + 1) * fx;
    top * (1.0 - fy) + bottom * fy
}

fn is_grass(image: &RgbImage<'_>, point: [f64; 2]) -> bool {
    let [r, g, b] = pixel(image, point[0].round() as usize, point[1].round() as usize);
    g >= r && g > b * 1.15
}

/// Los puntos `(a lo largo, separacion)` que forman una misma recta casi paralela a la
/// linea buscada. Descarta jugadores, letreros y lineas vecinas.
fn straight_subset(found: &[(f64, f64, [f64; 2])]) -> Vec<usize> {
    const MAXIMUM_SLOPE: f64 = 0.14;
    let mut best: Vec<usize> = Vec::new();
    for first in 0..found.len() {
        for second in first + 1..found.len() {
            let run = found[second].0 - found[first].0;
            if run.abs() < 1.5 {
                continue;
            }
            let slope = (found[second].1 - found[first].1) / run;
            if slope.abs() > MAXIMUM_SLOPE {
                continue;
            }
            let fits = |point: &(f64, f64, [f64; 2])| {
                let expected = found[first].1 + slope * (point.0 - found[first].0);
                (point.1 - expected).abs() <= LINE_TOLERANCE_M
            };
            if found.iter().filter(|point| fits(point)).count() > best.len() {
                best = (0..found.len()).filter(|&i| fits(&found[i])).collect();
            }
        }
    }
    if best.len() < MINIMUM_POINTS || best.len() * 10 < found.len() * 6 {
        return Vec::new();
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    const WIDTH: usize = 1280;
    const HEIGHT: usize = 720;
    /// Vista cenital: 12 pixeles por metro.
    const VIEW: [f64; 9] = [12.0, 0.0, 10.0, 0.0, 10.0, 15.0, 0.0, 0.0, 1.0];

    fn painted_field(geometry: &FootballFieldGeometry) -> Vec<u8> {
        let mut data: Vec<u8> = [40, 110, 35].repeat(WIDTH * HEIGHT);
        let view = Homography {
            field_to_video: VIEW,
        };
        for line in field_lines(geometry) {
            for step in 0..4000 {
                let point = project(&view, line.at(line.length * f64::from(step) / 4000.0)).unwrap();
                for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                    let (x, y) = (point[0].round() as usize + dx, point[1].round() as usize + dy);
                    if x < WIDTH && y < HEIGHT {
                        data[(y * WIDTH + x) * 3..][..3].fill(230);
                    }
                }
            }
        }
        data
    }

    #[test]
    fn mide_en_metros_cuanto_se_corre_la_cancha() {
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let data = painted_field(&geometry);
        let image = RgbImage {
            data: &data,
            width: WIDTH,
            height: HEIGHT,
        };
        let samples = find_line_samples(&image, VIEW, &geometry);
        let exact = measure_alignment(&samples, VIEW, &geometry).unwrap();
        assert!(exact.lines >= 10, "{exact:?}");
        assert!(exact.worst_line_m < 0.1, "{exact:?}");

        // Un metro a la derecha: las lineas que cruzan el ancho quedan a 1 m.
        let mut shifted = VIEW;
        shifted[2] += 12.0;
        let samples = find_line_samples(&image, shifted, &geometry);
        let wrong = measure_alignment(&samples, shifted, &geometry).unwrap();
        assert!((wrong.worst_line_m - 1.0).abs() < 0.1, "{wrong:?}");
    }

    #[test]
    fn sin_lineas_a_la_vista_no_opina() {
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let data = [40, 110, 35].repeat(WIDTH * HEIGHT);
        let image = RgbImage {
            data: &data,
            width: WIDTH,
            height: HEIGHT,
        };
        let samples = find_line_samples(&image, VIEW, &geometry);
        assert!(samples.is_empty());
        assert!(measure_alignment(&samples, VIEW, &geometry).is_none());
    }
}
