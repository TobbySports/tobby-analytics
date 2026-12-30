//! Busca la cancha mirando solo la pintura, sin la red.
//!
//! Primero se marcan las rayas claras con cesped a los dos lados, sin saber que linea es cada
//! una. Despues se comparan con la cancha vista desde muchas miradas posibles y gana la que
//! explica mas pintura sin inventar lineas que no estan. Sirve cuando la red confunde unas marcas
//! con otras, y tambien para desconfiar de una cancha que deja rayas sin explicar.

use super::shot_camera::{FieldMarks, Mat3, Pose, ShotOptics, View, cross, unit};
use super::shot_guess::{Sight, distance, looks_alike, poses_from_sights};
use super::paint::PaintFrame;
use super::{ImageSize, Lens};

/// La imagen se mira con unas 360 filas: alcanza para las lineas del fondo.
const ROWS: usize = 360;
/// Cuanto resalta una raya sobre el cesped de los lados (0..255).
const CONTRAST: i32 = 7;
/// Lo que resalta una linea cercana y limpia.
const CLEAR: f64 = 40.0;
/// Celdas por medio ancho del video en el mapa de distancias, y su margen.
const CELLS: f64 = 160.0;
const SPAN: [f64; 2] = [1.2, 0.75];
/// Lejos de la pintura todo vale lo mismo (celdas): al buscar por toda la cancha y al afinar.
const WIDE: f32 = 18.0;
const NEAR: f32 = 8.0;
/// Menos pintura que esta no alcanza para reconocer una cancha (px de la imagen chica).
const LEAST_PAINT: usize = 220;
/// Separacion entre los puntos de la cancha que se comparan (m): al buscar y al afinar.
const SPACING_M: [f64; 2] = [8.0, 4.0];
/// Respuestas distintas que se entregan.
const ANSWERS: usize = 4;
/// Cuanto pesan los puntos de la red frente a la pintura. Pueden estar todos mal nombrados.
const AGREEMENT: f64 = 0.3;

/// Las rayas claras de un cuadro.
#[derive(Debug, Clone, Default)]
pub(super) struct PaintMap {
    points: Vec<Stroke>,
}

#[derive(Debug, Clone, Copy)]
struct Stroke {
    /// En pixeles del video.
    at: [f64; 2],
    /// Cuanto cuenta, segun lo que resalta (hasta 1). El ruido del cesped apenas se ve.
    weight: f64,
}

impl PaintMap {
    pub fn new(frame: &PaintFrame) -> Self {
        let (full_width, full_height) = frame.dimensions();
        let factor = (full_height / ROWS).max(1);
        let (width, height) = (full_width / factor, full_height / factor);
        let small = shrink(frame.luma(), full_width, factor, width, height);
        let grass = |x: usize, y: usize| {
            frame.is_grass([(x * factor) as f64, (y * factor) as f64])
        };
        const REACH: usize = 6;
        let mut mask = vec![0_u8; width * height];
        for y in REACH..height.saturating_sub(REACH) {
            for x in REACH..width.saturating_sub(REACH) {
                let at = y * width + x;
                let value = i32::from(small[at]);
                for (dx, dy) in [(1_isize, 0_isize), (0, 1), (1, 1), (1, -1)] {
                    let step = dy * width as isize + dx;
                    let pick = |n: isize| i32::from(small[(at as isize + n * step) as usize]);
                    if value < pick(1) || value < pick(-1) {
                        continue;
                    }
                    let side = |s: isize| (pick(4 * s) + pick(5 * s)) / 2;
                    let height = value - side(1).max(side(-1));
                    let green = |s: isize| {
                        let (x, y) = (x as isize + 5 * s * dx, y as isize + 5 * s * dy);
                        grass(x as usize, y as usize)
                    };
                    if height >= CONTRAST && height > i32::from(mask[at]) && green(1) && green(-1) {
                        mask[at] = height as u8;
                    }
                }
            }
        }
        let points = clear_strokes(long_runs(&mask, width, height), width, height)
            .into_iter()
            .map(|(x, y)| Stroke {
                at: [x, y].map(|v| (v as f64 + 0.5) * factor as f64 - 0.5),
                weight: (f64::from(mask[y * width + x]) / CLEAR).min(1.0),
            })
            .collect();
        Self { points }
    }

    /// Hay pintura de sobra para reconocer una cancha.
    pub fn is_rich(&self) -> bool {
        self.points.len() >= LEAST_PAINT
    }

    /// Parte de las rayas que caen sobre una marca de la cancha.
    pub fn explained(&self, view: &View<'_>, video: ImageSize) -> f64 {
        const CELL: f64 = 4.0;
        let unit = (f64::from(video.height) / 720.0).max(1.0);
        let cell = CELL * unit;
        let (columns, rows) = (
            (f64::from(video.width) / cell) as usize + 1,
            (f64::from(video.height) / cell) as usize + 1,
        );
        let mut near = vec![false; columns * rows];
        let place = |p: [f64; 2]| -> Option<(usize, usize)> {
            let (x, y) = (p[0] / cell, p[1] / cell);
            (x >= 0.0 && y >= 0.0 && (x as usize) < columns && (y as usize) < rows)
                .then_some((x as usize, y as usize))
        };
        for mark in &view.marks.marks {
            let steps = (mark.length() * 4.0).ceil() as usize;
            let mut previous: Option<[f64; 2]> = None;
            for i in 0..=steps {
                let here = view.project(mark.at(i as f64 / steps as f64).0);
                if let (Some(a), Some(b)) = (previous, here) {
                    let parts = ((b[0] - a[0]).hypot(b[1] - a[1]) / cell).ceil().min(64.0) as usize;
                    for part in 0..parts.max(1) {
                        let t = part as f64 / parts.max(1) as f64;
                        let p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
                        if let Some((x, y)) = place(p) {
                            for y in y.saturating_sub(1)..(y + 2).min(rows) {
                                for x in x.saturating_sub(1)..(x + 2).min(columns) {
                                    near[y * columns + x] = true;
                                }
                            }
                        }
                    }
                }
                previous = here;
            }
        }
        let (mut found, mut total) = (0.0, 1.0e-6);
        for stroke in &self.points {
            total += stroke.weight;
            if place(stroke.at).is_some_and(|(x, y)| near[y * columns + x]) {
                found += stroke.weight;
            }
        }
        found / total
    }

    /// Hacia donde mira una camara conocida, la mejor respuesta primero. Prueba lo que proponen los
    /// puntos de la red y, con `everywhere`, todas las miradas posibles.
    pub fn poses(
        &self,
        marks: &FieldMarks,
        video: ImageSize,
        optics: &ShotOptics,
        sights: &[Sight],
        everywhere: bool,
    ) -> Vec<Pose> {
        let search = Search::new(self, marks, video, optics, sights);
        let found = if everywhere {
            search.sweep(optics.center, 0.08, 1.12)
        } else {
            search.rate(optics.center, poses_from_sights(marks, video, optics, sights))
        };
        let found = found.into_iter().map(|(pose, score)| (optics.center, pose, score));
        let best = search.best(found.collect(), ANSWERS, false);
        best.into_iter().map(|(_, pose)| pose).collect()
    }

    /// Donde esta una camara desconocida y hacia donde mira, como `poses`.
    pub fn cameras(
        &self,
        marks: &FieldMarks,
        video: ImageSize,
        sights: &[Sight],
        everywhere: bool,
    ) -> Vec<([f64; 3], Pose)> {
        let [length, width] = marks.size();
        let mut places = Vec::new();
        // La camara principal, las de la altura de cada area y las que estan entre medio.
        for along in [0.16, 0.33, 0.5, 0.67, 0.84] {
            for behind in [14.0, 32.0, 58.0] {
                for height in [8.0, 16.0, 28.0] {
                    places.push([length * along, width + behind, -height]);
                }
            }
        }
        let search = Search::new(self, marks, video, &plain(places[0]), sights);
        let threads = std::thread::available_parallelism().map_or(2, |n| (n.get() / 2).clamp(1, 4));
        let priority = crate::pacing::Priority::current();
        let found = std::thread::scope(|scope| {
            let workers: Vec<_> = (0..threads)
                .map(|worker| {
                    let (places, search) = (&places, &search);
                    scope.spawn(move || {
                        priority.apply();
                        let mut out = Vec::new();
                        for &place in places.iter().skip(worker).step_by(threads) {
                            let mut found = if everywhere {
                                search.sweep(place, 0.11, 1.16)
                            } else {
                                let poses = poses_from_sights(marks, video, &plain(place), sights);
                                search.rate(place, poses)
                            };
                            found.sort_by(|a, b| b.1.total_cmp(&a.1));
                            found.truncate(200);
                            out.extend(found.into_iter().map(|(pose, score)| (place, pose, score)));
                        }
                        out
                    })
                })
                .collect();
            workers.into_iter().flat_map(|worker| worker.join().unwrap_or_default()).collect()
        });
        search.best(found, ANSWERS, true)
    }
}

fn plain(center: [f64; 3]) -> ShotOptics {
    ShotOptics {
        center,
        k: 0.0,
        k2: 0.0,
        principal: [0.0; 2],
        crown: [0.0; 2],
    }
}

fn shrink(luma: &[u8], stride: usize, factor: usize, width: usize, height: usize) -> Vec<u8> {
    if factor == 1 {
        return luma.to_vec();
    }
    let area = (factor * factor) as u32;
    let mut out = Vec::with_capacity(width * height);
    let mut sums = vec![0_u32; width];
    for y in 0..height {
        sums.fill(0);
        for row in 0..factor {
            let line = &luma[(y * factor + row) * stride..][..width * factor];
            for (sum, group) in sums.iter_mut().zip(line.chunks_exact(factor)) {
                *sum += group.iter().map(|&v| u32::from(v)).sum::<u32>();
            }
        }
        out.extend(sums.iter().map(|&sum| (sum / area) as u8));
    }
    out
}

/// Los puntos que forman una raya: hacia algun lado (o hacia los dos) la pintura sigue derecho por
/// 24 pixeles. El contorno de un jugador o un cartel cambia de rumbo antes.
fn long_runs(mask: &[u8], width: usize, height: usize) -> Vec<u8> {
    const WINDOWS: [[f64; 6]; 3] = [
        [4.0, 8.0, 12.0, 16.0, 20.0, 24.0],
        [-4.0, -8.0, -12.0, -16.0, -20.0, -24.0],
        [-12.0, -8.0, -4.0, 4.0, 8.0, 12.0],
    ];
    const NEEDED: usize = 5;
    let mut thick = vec![false; mask.len()];
    for y in 1..height - 1 {
        for x in 1..width - 1 {
            if mask[y * width + x] > 0 {
                for v in y - 1..=y + 1 {
                    thick[v * width + x - 1..=v * width + x + 1].fill(true);
                }
            }
        }
    }
    let ways: [(f64, f64); 16] = std::array::from_fn(|i| {
        let (sin, cos) = (i as f64 * std::f64::consts::PI / 16.0).sin_cos();
        (cos, sin)
    });
    let painted = |x: isize, y: isize| {
        x >= 0
            && y >= 0
            && (x as usize) < width
            && (y as usize) < height
            && thick[y as usize * width + x as usize]
    };
    let mut out = vec![0; mask.len()];
    for y in 0..height {
        for x in 0..width {
            if mask[y * width + x] == 0 {
                continue;
            }
            let run = ways.iter().any(|&(dx, dy)| {
                WINDOWS.iter().any(|window| {
                    let hit = |&&at: &&f64| {
                        let step = |along: f64| (at * along).round() as isize;
                        painted(x as isize + step(dx), y as isize + step(dy))
                    };
                    window.iter().filter(hit).count() >= NEEDED
                })
            });
            if run {
                out[y * width + x] = mask[y * width + x];
            }
        }
    }
    out
}

/// Separa las rayas (une lo que esta a uno o dos pixeles) y quita las que casi no se distinguen
/// del cesped comparadas con las demas, las muy cortas y los contornos de jugadores.
fn clear_strokes(mut mask: Vec<u8>, width: usize, height: usize) -> Vec<(usize, usize)> {
    const SHORTEST: usize = 24;
    /// Una raya corta tiene que ser fina: puntos por cada pixel de largo.
    const LONG: usize = 70;
    const DENSEST: f64 = 1.8;
    let mut heights: Vec<u8> = mask.iter().copied().filter(|&v| v > 0).collect();
    if heights.is_empty() {
        return Vec::new();
    }
    let top = heights.len() * 9 / 10;
    let clear = f64::from(*heights.select_nth_unstable(top).1);
    let faintest = (0.25 * clear).clamp(f64::from(CONTRAST), 13.0);
    let mut out = Vec::new();
    let mut stroke: Vec<(usize, usize)> = Vec::new();
    for start in 0..mask.len() {
        if mask[start] == 0 {
            continue;
        }
        stroke.clear();
        stroke.push((start % width, start / width));
        let mut sum = f64::from(std::mem::take(&mut mask[start]));
        let mut next = 0;
        while next < stroke.len() {
            let (x, y) = stroke[next];
            next += 1;
            for v in y.saturating_sub(2)..(y + 3).min(height) {
                for u in x.saturating_sub(2)..(x + 3).min(width) {
                    let value = std::mem::take(&mut mask[v * width + u]);
                    if value > 0 {
                        sum += f64::from(value);
                        stroke.push((u, v));
                    }
                }
            }
        }
        let extent = |axis: fn(&(usize, usize)) -> usize| {
            let (low, high) = stroke
                .iter()
                .map(axis)
                .fold((usize::MAX, 0), |(low, high), v| (low.min(v), high.max(v)));
            high - low
        };
        let size = extent(|p| p.0).max(extent(|p| p.1));
        let thin = size >= LONG || stroke.len() as f64 <= DENSEST * size as f64;
        if size >= SHORTEST && thin && sum >= faintest * stroke.len() as f64 {
            out.extend_from_slice(&stroke);
        }
    }
    out
}

/// La comparacion entre las rayas de un cuadro y la cancha vista desde una camara.
struct Search {
    /// Distancia (celdas) desde cada lugar de la imagen ideal hasta la raya mas cercana.
    away: Vec<f32>,
    columns: usize,
    /// Media altura del video, en medios anchos.
    half_height: f64,
    /// Cuanta raya hay en la imagen (celdas).
    painted: f64,
    /// Puntos de la cancha, pocos y todos; `None` separa una marca de la siguiente.
    field: [Vec<Option<[f64; 3]>>; 2],
    seen: Vec<Seen>,
}

/// Un punto de la red en la imagen ideal, en medios anchos.
struct Seen {
    field: [f64; 3],
    at: [f64; 2],
    tolerance: f64,
    /// Su parte del total.
    weight: f64,
}

type Place = ([f64; 3], Pose, f64);

impl Search {
    fn new(
        map: &PaintMap,
        marks: &FieldMarks,
        video: ImageSize,
        optics: &ShotOptics,
        sights: &[Sight],
    ) -> Self {
        let lens = Lens::with_terms(optics.k, optics.k2, video);
        let (columns, rows) = (
            (2.0 * SPAN[0] * CELLS) as usize,
            (2.0 * SPAN[1] * CELLS) as usize,
        );
        let mut away = vec![WIDE; columns * rows];
        let mut painted = 0;
        let ideal = |px: [f64; 2]| {
            let [x, y] = lens.straighten(lens.normalize(px));
            [x - optics.principal[0], y - optics.principal[1]]
        };
        for stroke in &map.points {
            let [x, y] = ideal(stroke.at);
            let (x, y) = ((x + SPAN[0]) * CELLS, (y + SPAN[1]) * CELLS);
            if x >= 0.0 && y >= 0.0 && (x as usize) < columns && (y as usize) < rows {
                let cell = &mut away[y as usize * columns + x as usize];
                painted += usize::from(*cell > 0.0);
                *cell = 0.0;
            }
        }
        spread(&mut away, columns, rows);
        let field = SPACING_M.map(|spacing| {
            let mut field = Vec::new();
            for mark in &marks.marks {
                let steps = (mark.length() / spacing).ceil().max(4.0) as usize;
                for i in 0..=steps {
                    let p = mark.at(i as f64 / steps as f64).0;
                    field.push(Some([p[0], p[1], marks.sag(optics.crown, p)]));
                }
                field.push(None);
            }
            field
        });
        let total: f64 = sights.iter().map(|sight| sight.weight).sum();
        let seen = sights
            .iter()
            .map(|sight| {
                let [x, y] = sight.field;
                Seen {
                    field: [x, y, marks.sag(optics.crown, sight.field)],
                    at: ideal(sight.px),
                    tolerance: sight.tolerance / lens.half_width(),
                    weight: sight.weight / total.max(1.0e-6),
                }
            })
            .collect();
        Self {
            away,
            columns,
            half_height: f64::from(video.height) / f64::from(video.width),
            // Una raya atraviesa unas 1,1 celdas por cada celda de largo.
            painted: painted as f64 / 1.1,
            field,
            seen,
        }
    }

    /// Que tan bien explica una mirada la pintura (1 si cada raya es una marca y cada marca se ve)
    /// y los puntos de la red. `rough` es mas rapido y perdona mas distancia.
    fn score(&self, c: [f64; 3], pose: &Pose, rough: bool) -> f64 {
        let (field, far) = if rough { (&self.field[0], WIDE) } else { (&self.field[1], NEAR) };
        let (r, focal) = (&pose.rotation, pose.log_focal.exp());
        let project = |p: [f64; 3]| {
            let p = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
            let depth = r[2][0] * p[0] + r[2][1] * p[1] + r[2][2] * p[2];
            let scale = focal / depth;
            let x = (r[0][0] * p[0] + r[0][1] * p[1] + r[0][2] * p[2]) * scale;
            let y = (r[1][0] * p[0] + r[1][1] * p[1] + r[1][2] * p[2]) * scale;
            (depth > 1.0).then_some([x, y])
        };
        let (mut matched, mut expected) = (0.0, 0.0);
        let mut previous: Option<([f64; 2], f64)> = None;
        for point in field {
            let inside = point
                .and_then(project)
                .filter(|[x, y]| x.abs() < 1.0 && y.abs() < self.half_height);
            let Some([x, y]) = inside else {
                previous = None;
                continue;
            };
            let row = ((y + SPAN[1]).max(0.0) * CELLS) as usize;
            let cell = row * self.columns + ((x + SPAN[0]) * CELLS) as usize;
            // Un video mas alto que 4:3 se sale de la tabla por arriba y por abajo.
            let away = if y + SPAN[1] < 0.0 { WIDE } else { self.away.get(cell).copied().unwrap_or(WIDE) };
            let close = f64::from((1.0 - away / far).max(0.0));
            if let Some(([px, py], before)) = previous {
                let length = (x - px).hypot(y - py) * CELLS;
                expected += length;
                matched += length * (close + before) * 0.5;
            }
            previous = Some(([x, y], close));
        }
        let agreed: f64 = self
            .seen
            .iter()
            .filter_map(|seen| {
                let [x, y] = project(seen.field)?;
                let miss = (x - seen.at[0]).hypot(y - seen.at[1]) / seen.tolerance;
                Some(seen.weight * (1.0 - miss * miss).max(0.0))
            })
            .sum();
        2.0 * matched / (expected + self.painted).max(1.0) + AGREEMENT * agreed
    }

    fn rate(&self, center: [f64; 3], poses: Vec<Pose>) -> Vec<(Pose, f64)> {
        poses.into_iter().map(|pose| (pose, self.score(center, &pose, false))).collect()
    }

    /// Prueba todas las miradas a nivel que ven la cancha. `step`: separacion entre miradas, en
    /// medios anchos del video.
    fn sweep(&self, center: [f64; 3], step: f64, zoom: f64) -> Vec<(Pose, f64)> {
        let (mut low, mut high) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
        for p in self.field[0].iter().flatten() {
            let d = [p[0] - center[0], center[1] - p[1], p[2] - center[2]];
            let angles = [d[0].atan2(d[1]), d[2].atan2(d[0].hypot(d[1]))];
            for i in 0..2 {
                low[i] = low[i].min(angles[i]);
                high[i] = high[i].max(angles[i]);
            }
        }
        let mut found = Vec::new();
        let mut focal: f64 = 1.0;
        while focal < 6.5 {
            let turn = step / focal;
            let wide = (0.6 / focal).atan();
            let mut tilt = (low[1] - 0.3 * wide).max(0.0);
            while tilt < high[1] {
                let mut pan = low[0] + 0.2 * wide;
                while pan < high[0] - 0.2 * wide {
                    let pose = Pose {
                        rotation: level(pan, tilt),
                        log_focal: focal.ln(),
                    };
                    let score = self.score(center, &pose, true);
                    if score > 0.3 {
                        found.push((pose, score));
                    }
                    pan += turn;
                }
                tilt += turn;
            }
            focal *= zoom;
        }
        found
    }

    /// Las mejores respuestas distintas, ya afinadas. `free`: la camara puede cambiar de lugar.
    fn best(&self, mut found: Vec<Place>, most: usize, free: bool) -> Vec<([f64; 3], Pose)> {
        found.sort_by(|a, b| b.2.total_cmp(&a.2));
        let mut picked: Vec<Place> = Vec::new();
        for (center, pose, _) in found {
            if picked.len() >= 4 * most {
                break;
            }
            let new = |other: &Place| {
                distance(other.0, center) > 1.0 || !looks_alike(&other.1, &pose)
            };
            if picked.iter().all(new) {
                picked.push((center, pose, 0.0));
            }
        }
        for place in &mut picked {
            self.climb(place, free);
        }
        picked.sort_by(|a, b| b.2.total_cmp(&a.2));
        let mut out: Vec<([f64; 3], Pose)> = Vec::new();
        for (center, pose, _) in picked {
            let new = |other: &([f64; 3], Pose)| !looks_alike(&other.1, &pose);
            if out.len() < most && out.iter().all(new) {
                out.push((center, pose));
            }
        }
        out
    }

    /// Mueve la mirada mientras mejore, con pasos cada vez mas cortos.
    fn climb(&self, (center, pose, score): &mut Place, free: bool) {
        let mut size = 0.06;
        let mut rough = true;
        *score = self.score(*center, pose, rough);
        while size > 0.002 {
            let turn = size / pose.log_focal.exp();
            let mut better = false;
            for axis in 0..if free { 7 } else { 4 } {
                for sign in [1.0, -1.0] {
                    let (mut step, mut place) = ([0.0; 4], *center);
                    match axis {
                        0 | 1 => step[axis] = sign * turn,
                        2 | 3 => step[axis] = sign * size,
                        _ => place[axis - 4] += sign * size * 60.0,
                    }
                    let next = pose.moved(step);
                    let value = self.score(place, &next, rough);
                    if value > *score + 1.0e-6 {
                        (*center, *pose, *score, better) = (place, next, value, true);
                    }
                }
            }
            if !better {
                size *= 0.5;
                if rough && size < 0.02 {
                    rough = false;
                    *score = self.score(*center, pose, rough);
                }
            }
        }
    }
}

/// Giro de una camara a nivel: `pan` desde el fondo de la cancha hacia la derecha y `tilt` hacia
/// abajo.
fn level(pan: f64, tilt: f64) -> Mat3 {
    let ((sp, cp), (st, ct)) = (pan.sin_cos(), tilt.sin_cos());
    let forward = [sp * ct, -cp * ct, st];
    let right = unit(cross([0.0, 0.0, 1.0], forward));
    [right, cross(forward, right), forward]
}

/// Distancia a la celda en cero mas cercana, en dos pasadas.
fn spread(away: &mut [f32], columns: usize, rows: usize) {
    const DIAGONAL: f32 = std::f32::consts::SQRT_2;
    for y in 0..rows {
        for x in 0..columns {
            let at = y * columns + x;
            let mut value = away[at];
            if x > 0 {
                value = value.min(away[at - 1] + 1.0);
            }
            if y > 0 {
                value = value.min(away[at - columns] + 1.0);
                if x > 0 {
                    value = value.min(away[at - columns - 1] + DIAGONAL);
                }
                if x + 1 < columns {
                    value = value.min(away[at - columns + 1] + DIAGONAL);
                }
            }
            away[at] = value;
        }
    }
    for y in (0..rows).rev() {
        for x in (0..columns).rev() {
            let at = y * columns + x;
            let mut value = away[at];
            if x + 1 < columns {
                value = value.min(away[at + 1] + 1.0);
            }
            if y + 1 < rows {
                value = value.min(away[at + columns] + 1.0);
                if x + 1 < columns {
                    value = value.min(away[at + columns + 1] + DIAGONAL);
                }
                if x > 0 {
                    value = value.min(away[at + columns - 1] + DIAGONAL);
                }
            }
            away[at] = value;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::paint::tests::{VIDEO, marks, optics, paint};
    use super::super::shot_camera::level_pose;
    use super::super::shot_guess::{sights, tests::seen};
    use super::*;
    use crate::calibration::FootballFieldGeometry;
    use crate::player_tracking::RgbImage;

    fn map(target: [f64; 2], focal: f64) -> (PaintMap, Pose) {
        let pose = level_pose(optics().center, target, focal);
        let data = paint(&marks(), optics(), pose, Some([700.0, 400.0]));
        let mut frame = PaintFrame::default();
        frame.load(&RgbImage {
            data: &data,
            width: VIDEO.width as usize,
            height: VIDEO.height as usize,
        });
        (PaintMap::new(&frame), pose)
    }

    fn gap(a: (ShotOptics, Pose), b: (ShotOptics, Pose), at: [[f64; 2]; 3]) -> f64 {
        let marks = marks();
        let [a, b] = [a, b].map(|(optics, pose)| View::new(&marks, VIDEO, optics, pose));
        at.into_iter()
            .map(|p| match (a.project(p), b.project(p)) {
                (Some([x, y]), Some([u, v])) => (x - u).hypot(y - v),
                _ => f64::INFINITY,
            })
            .fold(0.0, f64::max)
    }

    #[test]
    fn un_video_mas_alto_que_ancho_no_se_sale_de_la_tabla() {
        let (map, pose) = map([52.5, 10.0], 3.0);
        for (width, height) in [(1_280, 720), (720, 576), (1_080, 1_920)] {
            let video = ImageSize::new(width, height).unwrap();
            let search = Search::new(&map, &marks(), video, &optics(), &[]);
            for step in 0..60 {
                let mut pose = pose;
                pose.log_focal += f64::from(step) * 0.03 - 0.9;
                assert!(search.score(optics().center, &pose, step % 2 == 0).is_finite());
            }
        }
    }

    #[test]
    fn la_cancha_buena_explica_la_pintura_y_otra_no() {
        let (map, pose) = map([92.0, 34.0], 2.2);
        let marks = marks();
        assert!(map.is_rich());
        let good = map.explained(&View::new(&marks, VIDEO, optics(), pose), VIDEO);
        let mut other = pose;
        other.log_focal += 0.4;
        let bad = map.explained(&View::new(&marks, VIDEO, optics(), other), VIDEO);
        assert!(good > 0.97 && bad < 0.6, "{good} {bad}");
    }

    #[test]
    fn encuentra_el_area_sin_la_red_con_una_camara_conocida() {
        let (map, pose) = map([93.0, 32.0], 2.6);
        let found = map.poses(&marks(), VIDEO, &optics(), &[], true);
        let at = [[88.5, 13.9], [88.5, 54.1], [105.0, 34.0]];
        let gap = gap((optics(), pose), (optics(), found[0]), at);
        assert!(gap < 12.0, "{gap}");
    }

    #[test]
    fn y_tambien_con_una_camara_desconocida() {
        let (map, pose) = map([90.0, 34.0], 2.4);
        let found = map.cameras(&marks(), VIDEO, &[], true);
        let at = [[88.5, 13.9], [88.5, 54.1], [105.0, 34.0]];
        let gap = found
            .iter()
            .map(|&(center, guess)| gap((optics(), pose), (plain(center), guess), at))
            .fold(f64::INFINITY, f64::min);
        assert!(gap < 40.0, "{gap}");
    }

    /// La red vio bien dos esquinas del area chica y le puso nombres del centro de la cancha a la
    /// medialuna: por si sola, la mayoria de los puntos lleva a otro lado.
    #[test]
    fn la_pintura_decide_aunque_la_red_confunda_las_marcas() {
        use shared_types::models::field_calibration::FootballLandmark::*;
        let (map, pose) = map([92.0, 32.0], 2.5);
        let points = seen(
            optics(),
            pose,
            &[
                (RightGoalAreaFrontTop, RightGoalAreaFrontTop),
                (RightGoalAreaFrontBottom, RightGoalAreaFrontBottom),
                (RightPenaltyArcTop, CenterCircleTop),
                (RightPenaltyArcBottom, CenterCircleBottom),
                (RightPenaltyAreaFrontTop, HalfwayTop),
                (RightPenaltyAreaFrontBottom, HalfwayBottom),
            ],
            4.0,
        );
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let found = map.poses(&marks(), VIDEO, &optics(), &sights(&points, &geometry, 1.0), false);
        let at = [[88.5, 13.9], [88.5, 54.1], [105.0, 34.0]];
        let gap = gap((optics(), pose), (optics(), found[0]), at);
        assert!(gap < 12.0, "{gap}");
    }
}
