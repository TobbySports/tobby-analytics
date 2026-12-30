//! Centro de la pintura de las lineas, el circulo y las medialunas, con precision menor a un
//! pixel. Alrededor de donde deberia pasar cada marca se mira un corte perpendicular de la
//! imagen: la pintura es una franja clara y angosta con cesped a los dos lados.

use crate::player_tracking::RgbImage;

use super::shot_camera::{MARKS, Mark, PaintPoint, View};

/// Separacion entre cortes a lo largo de la marca (px en 720p, como todo lo demas).
const SPACING: f64 = 7.0;
/// Paso del corte. No crece con la resolucion.
const STEP: f64 = 0.5;
/// El cesped se mira entre 4 y 10 px mas alla de la pintura.
const NEAR: f64 = 4.0;
const FAR: f64 = 10.0;
/// Cuanto tiene que resaltar la pintura sobre el lado mas claro (0..255).
const MINIMUM_CONTRAST: f32 = 8.0;
/// Ancho de pintura con el que se calcula cuanto ocupa en la imagen (m).
const PAINT_WIDTH_M: f64 = 0.12;

/// Lo encontrado en un cuadro.
#[derive(Debug, Clone, Default)]
pub(super) struct PaintSearch {
    pub points: Vec<PaintPoint>,
    /// Cortes que cabian enteros en la imagen: cuantos puntos se podian encontrar.
    pub expected: usize,
}

/// Un cuadro preparado para buscar pintura: su brillo y donde hay cesped (cada 2x2 px, que es
/// la resolucion con la que el video guarda el color).
#[derive(Debug, Clone, Default)]
pub(super) struct PaintFrame {
    width: usize,
    height: usize,
    luma: Vec<u8>,
    grass: Vec<bool>,
}

impl PaintFrame {
    pub fn load(&mut self, image: &RgbImage<'_>) {
        (self.width, self.height) = (image.width, image.height);
        self.luma.clear();
        self.luma.extend(image.data.chunks_exact(3).map(|p| {
            ((77 * u32::from(p[0]) + 150 * u32::from(p[1]) + 29 * u32::from(p[2])) >> 8) as u8
        }));
        self.grass.clear();
        let stride = image.width * 3;
        for rows in image.data.chunks_exact(stride * 2) {
            let (top, bottom) = rows.split_at(stride);
            self.grass
                .extend(top.chunks_exact(6).zip(bottom.chunks_exact(6)).map(|(a, b)| {
                    let sum = |c: usize| {
                        i32::from(a[c]) + i32::from(a[c + 3]) + i32::from(b[c]) + i32::from(b[c + 3])
                    };
                    let (r, g, b) = (sum(0), sum(1), sum(2));
                    // A la sombra el cesped se ve gris azulado: ahi se exige menos verde.
                    let green = if g < 240 { g + 8 > b } else { g * 100 > b * 112 };
                    g + 8 >= r && green
                }));
        }
    }

    /// Memoria que ocupa (bytes).
    pub fn size(&self) -> usize {
        self.luma.len() + self.grass.len()
    }

    pub fn dimensions(&self) -> (usize, usize) {
        (self.width, self.height)
    }

    pub fn luma(&self) -> &[u8] {
        &self.luma
    }

    pub fn is_grass(&self, at: [f64; 2]) -> bool {
        let (x, y) = ((at[0] + 0.5) as usize / 2, (at[1] + 0.5) as usize / 2);
        let (columns, rows) = (self.width / 2, self.height / 2);
        self.grass[y.min(rows - 1) * columns + x.min(columns - 1)]
    }
}

/// Busca pintura en un cuadro. Conserva la memoria de un cuadro al siguiente.
#[derive(Debug, Default)]
pub(super) struct PaintFinder {
    profile: Vec<f32>,
    sums: Vec<f32>,
}

/// Un corte: por donde pasa la marca y hacia donde se mira.
struct Cut {
    at: [f64; 2],
    normal: [f64; 2],
    /// Ancho aparente de la pintura (px).
    width: f64,
}

impl PaintFinder {
    /// Busca todas las marcas a la vista, hasta `radius` px a cada lado de donde las pone `view`.
    pub fn find(&mut self, image: &PaintFrame, view: &View<'_>, radius: f64) -> PaintSearch {
        let unit = (image.height as f64 / 720.0).max(1.0);
        let mut result = PaintSearch::default();
        for id in 0..MARKS {
            let mark = view.marks.marks[id];
            for t in visible_cuts(view, &mark, image, SPACING * unit) {
                let Some(cut) = cut_at(view, &mark, t) else {
                    continue;
                };
                match self.center(image, &cut, radius, unit) {
                    Found::Outside => {}
                    Found::Nothing => result.expected += 1,
                    Found::At([x, y]) => {
                        result.expected += 1;
                        result.points.push(PaintPoint {
                            mark: id as u8,
                            x: x as f32,
                            y: y as f32,
                        });
                    }
                }
            }
        }
        result
    }

    /// Rayas paralelas a una recta de la cancha, hasta `reach` metros a cada lado de ella. En cada
    /// franja de un metro queda la que mas resalta.
    pub fn beside(
        &mut self,
        image: &PaintFrame,
        view: &View<'_>,
        id: usize,
        reach: f64,
    ) -> Vec<PaintPoint> {
        let unit = (image.height as f64 / 720.0).max(1.0);
        let mark = view.marks.marks[id];
        let mut points = Vec::new();
        for strip in -(reach as i32)..=reach as i32 {
            let shifted = mark.shifted(f64::from(strip));
            for t in visible_cuts(view, &shifted, image, SPACING * unit) {
                let Some(cut) = cut_at(view, &shifted, t) else {
                    continue;
                };
                // Un ancho de pintura son 12 cm: medio metro son unos cuatro anchos.
                let radius = (cut.width / PAINT_WIDTH_M / 2.0).max(2.0 * unit);
                if let Found::At([x, y]) = self.center(image, &cut, radius, unit) {
                    points.push(PaintPoint {
                        mark: id as u8,
                        x: x as f32,
                        y: y as f32,
                    });
                }
            }
        }
        points
    }

    fn center(&mut self, image: &PaintFrame, cut: &Cut, radius: f64, unit: f64) -> Found {
        let (width, height) = (image.width, image.height);
        let extent = radius + FAR * unit + 2.0;
        let place = |offset: f64| {
            [
                cut.at[0] + cut.normal[0] * offset,
                cut.at[1] + cut.normal[1] * offset,
            ]
        };
        // Se promedia un poco a lo largo de la linea: menos ruido sin perder nitidez a lo ancho.
        let along = (2.0 * unit).round() as i32;
        let reach = f64::from(along) + 1.0;
        for end in [place(-extent), place(extent)] {
            if end[0] < reach
                || end[1] < reach
                || end[0] > width as f64 - 1.0 - reach
                || end[1] > height as f64 - 1.0 - reach
            {
                return Found::Outside;
            }
        }
        let count = (2.0 * extent / STEP).round() as usize + 1;
        self.profile.clear();
        self.profile.resize(count, 0.0);
        let first = place(-extent);
        let (nx, ny) = (cut.normal[0] * STEP, cut.normal[1] * STEP);
        for side in -along..=along {
            let (ox, oy) = (
                first[0] + cut.normal[1] * f64::from(side),
                first[1] - cut.normal[0] * f64::from(side),
            );
            for (i, value) in self.profile.iter_mut().enumerate() {
                let (x, y) = (ox + nx * i as f64, oy + ny * i as f64);
                *value += bilinear(&image.luma, width, x as f32, y as f32);
            }
        }
        let share = 1.0 / (2 * along + 1) as f32;
        self.sums.clear();
        self.sums.push(0.0);
        let mut sum = 0.0;
        for value in &mut self.profile {
            *value *= share;
            sum += *value;
            self.sums.push(sum);
        }
        let (profile, sums) = (&self.profile, &self.sums);
        let half = cut.width / 2.0;
        let inner = half.min(3.0 * unit);
        let near = ((inner + NEAR * unit - 1.0) / STEP).round() as usize;
        let far = ((inner + FAR * unit - 1.0) / STEP).round() as usize;
        // Media de `profile[from..to]`, recortada a lo que hay.
        let mean = |from: usize, to: usize| {
            let (from, to) = (from.min(count), to.min(count));
            (sums[to] - sums[from]) / (to.saturating_sub(from)).max(1) as f32
        };
        let grass = |i: usize| {
            (
                mean(i.saturating_sub(far), (i + 1).saturating_sub(near)),
                mean(i + near, i + far + 1),
            )
        };
        let from = ((extent - radius) / STEP).ceil() as usize + 1;
        let mut best: Option<(usize, f32)> = None;
        for i in from..count - from {
            let value = profile[i];
            if value < profile[i - 1] || value <= profile[i + 1] {
                continue;
            }
            let (left, right) = grass(i);
            let contrast = value - left.max(right);
            if contrast >= MINIMUM_CONTRAST && best.is_none_or(|(_, most)| contrast > most) {
                best = Some((i, contrast));
            }
        }
        let Some((peak, _)) = best else {
            return Found::Nothing;
        };
        let (left, right) = grass(peak);
        let offset = |i: usize| i as f64 * STEP - extent;
        // Centro de masa de lo que sobresale del cesped, que puede ser mas claro de un lado.
        let window = (half + 1.8 * unit).clamp(2.2 * unit, 5.0 * unit);
        let mut center = offset(peak);
        for _ in 0..3 {
            let (mut mass, mut moment) = (0.0, 0.0);
            let from = ((center - window - 1.0 + extent) / STEP).max(0.0) as usize;
            let to = (((center + window + 1.0 + extent) / STEP) as usize + 1).min(count - 1);
            for i in from..=to {
                let away = offset(i) - center;
                let slope = ((away / unit + 6.0) / 12.0).clamp(0.0, 1.0) as f32;
                let above = (profile[i] - (left + (right - left) * slope)).max(0.0);
                let weight = f64::from(above) * (window - away.abs() + 0.5).clamp(0.0, 1.0);
                mass += weight;
                moment += weight * away;
            }
            if mass <= 0.0 {
                return Found::Nothing;
            }
            center += moment / mass;
        }
        if (center - offset(peak)).abs() >= 1.5 * unit {
            return Found::Nothing;
        }
        // Mas ancho que una linea es un jugador, un letrero o una franja de cesped clara.
        let level = (profile[peak] + left.max(right)) / 2.0;
        let longest = (17.0 * unit) as usize;
        let after = (1..longest)
            .take_while(|&i| peak + i < count && profile[peak + i] > level)
            .count();
        let before = (1..longest)
            .take_while(|&i| i <= peak && profile[peak - i] > level)
            .count();
        let thickness = (before + after + 1) as f64 * STEP;
        if thickness > (cut.width * 1.8).max(2.0) + 3.5 * unit {
            return Found::Nothing;
        }
        let beside = inner + 4.5 * unit;
        let green = [-beside, beside]
            .into_iter()
            .all(|side| image.is_grass(place(center + side)));
        if green {
            Found::At(place(center))
        } else {
            Found::Nothing
        }
    }
}

enum Found {
    /// El corte no cabe en la imagen.
    Outside,
    Nothing,
    At([f64; 2]),
}

fn bilinear(luma: &[u8], width: usize, x: f32, y: f32) -> f32 {
    let (x0, y0) = (x as usize, y as usize);
    let (fx, fy) = (x - x0 as f32, y - y0 as f32);
    let row = y0 * width + x0;
    let (top, bottom) = (&luma[row..row + 2], &luma[row + width..row + width + 2]);
    let a = f32::from(top[0]) + (f32::from(top[1]) - f32::from(top[0])) * fx;
    let b = f32::from(bottom[0]) + (f32::from(bottom[1]) - f32::from(bottom[0])) * fx;
    a + (b - a) * fy
}

/// Donde cortar la marca (fraccion del recorrido): cada `spacing` px, solo lo que se ve.
fn visible_cuts(view: &View<'_>, mark: &Mark, image: &PaintFrame, spacing: f64) -> Vec<f64> {
    const MARGIN: f64 = 40.0;
    let (width, height) = (image.width as f64, image.height as f64);
    let nodes = if matches!(mark, Mark::Arc { .. }) {
        ((mark.length() / 0.8).ceil() as usize).max(16)
    } else {
        ((mark.length() / 1.6).ceil() as usize).clamp(8, 72)
    };
    let place = |i: usize| {
        view.project(mark.at(i as f64 / nodes as f64).0).filter(|p| {
            (-MARGIN..width + MARGIN).contains(&p[0]) && (-MARGIN..height + MARGIN).contains(&p[1])
        })
    };
    let mut cuts = Vec::new();
    let mut previous = place(0);
    let mut pending = spacing / 2.0;
    for i in 0..nodes {
        let next = place(i + 1);
        if let (Some(a), Some(b)) = (previous, next) {
            let length = (b[0] - a[0]).hypot(b[1] - a[1]);
            while pending < length {
                let t = (i as f64 + pending / length) / nodes as f64;
                let part = pending / length;
                let (x, y) = (a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part);
                if (3.0..width - 4.0).contains(&x) && (3.0..height - 4.0).contains(&y) {
                    cuts.push(t);
                }
                pending += spacing;
            }
            pending -= length;
        } else {
            pending = spacing / 2.0;
        }
        previous = next;
    }
    cuts
}

fn cut_at(view: &View<'_>, mark: &Mark, t: f64) -> Option<Cut> {
    let (p, along) = mark.at(t);
    let at = view.project(p)?;
    let ahead = view.project([p[0] + along[0] * 0.05, p[1] + along[1] * 0.05])?;
    let (tx, ty) = (ahead[0] - at[0], ahead[1] - at[1]);
    let length = tx.hypot(ty);
    if length.is_nan() || length < 1.0e-6 {
        return None;
    }
    let normal = [-ty / length, tx / length];
    let half = PAINT_WIDTH_M / 2.0;
    let edge = view.project([p[0] - along[1] * half, p[1] + along[0] * half])?;
    let width = 2.0 * ((edge[0] - at[0]) * normal[0] + (edge[1] - at[1]) * normal[1]).abs();
    Some(Cut { at, normal, width })
}

#[cfg(test)]
pub(super) mod tests {
    use super::super::shot_camera::{FieldMarks, Pose, ShotOptics};
    use super::super::{FootballFieldGeometry, ImageSize};
    use super::*;

    pub const VIDEO: ImageSize = ImageSize {
        width: 1280,
        height: 720,
    };

    pub fn marks() -> FieldMarks {
        FieldMarks::new(&FootballFieldGeometry::new(105.0, 68.0).unwrap())
    }

    pub fn optics() -> ShotOptics {
        ShotOptics {
            center: [51.0, 109.0, -20.0],
            k: -0.037,
            k2: 0.0,
            principal: [0.0; 2],
            crown: [0.0, 0.12],
        }
    }

    /// Dibuja la cancha como la veria la camara: cesped a franjas y lineas de 11 cm con bordes
    /// suaves. `blob` pinta un cuadrado claro (un jugador) en ese lugar.
    pub fn paint(marks: &FieldMarks, optics: ShotOptics, pose: Pose, blob: Option<[f64; 2]>) -> Vec<u8> {
        let view = View::new(marks, VIDEO, optics, pose);
        let (w, h) = (VIDEO.width as usize, VIDEO.height as usize);
        let mut light = vec![0.0_f32; w * h];
        for mark in &marks.marks {
            let steps = (mark.length() / 0.02).ceil() as usize;
            for i in 0..=steps {
                let (p, along) = mark.at(i as f64 / steps as f64);
                for side in -5..=5 {
                    let off = f64::from(side) * 0.011;
                    let Some([x, y]) = view.project([p[0] - along[1] * off, p[1] + along[0] * off])
                    else {
                        continue;
                    };
                    if x < 1.0 || y < 1.0 || x >= (w - 2) as f64 || y >= (h - 2) as f64 {
                        continue;
                    }
                    // Area que cubre en cada pixel, repartida entre los cuatro vecinos.
                    let (x0, y0) = (x as usize, y as usize);
                    let (fx, fy) = ((x - x0 as f64) as f32, (y - y0 as f64) as f32);
                    for (dx, dy, part) in [
                        (0, 0, (1.0 - fx) * (1.0 - fy)),
                        (1, 0, fx * (1.0 - fy)),
                        (0, 1, (1.0 - fx) * fy),
                        (1, 1, fx * fy),
                    ] {
                        light[(y0 + dy) * w + x0 + dx] += part;
                    }
                }
            }
        }
        let mut data = Vec::with_capacity(w * h * 3);
        for y in 0..h {
            for x in 0..w {
                let grass = if (x / 90) % 2 == 0 { 0.0 } else { 9.0 };
                let mut mix = 1.0 - (-light[y * w + x] * 0.35).exp();
                if blob.is_some_and(|[bx, by]| {
                    (x as f64 - bx).abs() < 14.0 && (y as f64 - by).abs() < 14.0
                }) {
                    mix = 1.0;
                }
                for base in [52.0, 104.0, 44.0] {
                    data.push((base + grass + (225.0 - base) * mix) as u8);
                }
            }
        }
        data
    }

    pub fn pose() -> Pose {
        // Camara elevada junto a la banda, apuntando hacia un area.
        super::super::shot_camera::level_pose(optics().center, [28.0, 33.0], 2.2)
    }

    #[test]
    fn encuentra_el_centro_de_la_pintura_con_menos_de_un_cuarto_de_pixel() {
        let marks = marks();
        let data = paint(&marks, optics(), pose(), None);
        let image = RgbImage {
            data: &data,
            width: 1280,
            height: 720,
        };
        // La busqueda parte de una camara corrida unos 3 px.
        let start = View::new(&marks, VIDEO, optics(), pose().moved([0.0015, -0.0015, 0.0, 0.0]));
        let mut frame = PaintFrame::default();
        frame.load(&image);
        let found = PaintFinder::default().find(&frame, &start, 6.0);
        assert!(
            found.points.len() * 10 > found.expected * 8,
            "{} de {}",
            found.points.len(),
            found.expected
        );
        let truth = View::new(&marks, VIDEO, optics(), pose());
        let mut errors: Vec<f64> = found
            .points
            .iter()
            .map(|point| truth.row(point).unwrap().residual)
            .collect();
        let bias = errors.iter().sum::<f64>() / errors.len() as f64;
        errors.iter_mut().for_each(|error| *error = error.abs());
        errors.sort_by(f64::total_cmp);
        assert!(bias.abs() < 0.05, "sesgo {bias}");
        assert!(errors[errors.len() / 2] < 0.12, "mediana {}", errors[errors.len() / 2]);
        assert!(errors[errors.len() * 9 / 10] < 0.25, "p90 {}", errors[errors.len() * 9 / 10]);
        // Tambien el circulo o las medialunas, no solo las rectas.
        assert!(found.points.iter().any(|point| point.mark >= 17));
    }

    #[test]
    fn un_jugador_encima_de_la_linea_no_es_pintura() {
        let marks = marks();
        let view = View::new(&marks, VIDEO, optics(), pose());
        // Sobre el frente del area izquierda.
        let on_line = view.project(marks.marks[4].at(0.5).0).unwrap();
        let data = paint(&marks, optics(), pose(), Some(on_line));
        let image = RgbImage {
            data: &data,
            width: 1280,
            height: 720,
        };
        let mut frame = PaintFrame::default();
        frame.load(&image);
        let found = PaintFinder::default().find(&frame, &view, 6.0);
        assert!(found.points.iter().filter(|point| point.mark == 4).count() > 10);
        for point in &found.points {
            let away = (f64::from(point.x) - on_line[0]).hypot(f64::from(point.y) - on_line[1]);
            assert!(away > 12.0, "punto a {away} px del jugador");
        }
    }

    #[test]
    fn sin_cancha_no_inventa_puntos() {
        let marks = marks();
        let data = [70_u8, 120, 60].repeat(1280 * 720);
        let image = RgbImage {
            data: &data,
            width: 1280,
            height: 720,
        };
        let mut frame = PaintFrame::default();
        frame.load(&image);
        let found = PaintFinder::default().find(&frame, &View::new(&marks, VIDEO, optics(), pose()), 6.0);
        assert!(found.points.is_empty());
        assert!(found.expected > 100);
    }
}
