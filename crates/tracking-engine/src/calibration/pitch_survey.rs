//! Recorrido previo: cuanto mide la cancha de un partido.
//!
//! Un clip corto puede no mostrar nunca una banda, y entonces la cancha de 105 x 68 encaja igual de
//! bien que la verdadera: las areas y los circulos miden lo mismo en todas. La camara principal, en
//! cambio, no cambia de sitio en todo el partido. Con cuadros sueltos de muchos momentos se ajustan
//! a la vez su posicion, su lente, el largo y el ancho.

use std::{path::Path, process::Command, sync::mpsc::sync_channel};

use crate::player_tracking::{RgbImage, video::still_frame};

use super::{
    DecodedLandmark, FieldDetector, FootballFieldGeometry, ImageSize,
    cascade::glimpse,
    paint::PaintFinder,
    shot_camera::{
        FieldMarks, Mark, Observed, PaintPoint, Pose, SHARED, SharedPrior, ShotOptics, View,
        fit_shared,
    },
    shot_guess::distance,
    shot_tracker::{ShotTracker, measured, plain_optics, rebased, typical_error},
};

/// Cuadros que se miran: uno por segundo de video, entre estos limites.
const FEWEST_LOOKS: usize = 24;
const MOST_LOOKS: usize = 90;
/// Mas alto que esto el video se reduce: para medir metros no hace falta, y tarda mucho mas.
const MOST_ROWS: usize = 720;
const READERS: usize = 3;
/// Con los momentos mas separados que esto (s) alcanza con el cuadro clave mas cercano. En un video
/// corto varios caerian en el mismo.
const FAR_APART_S: f64 = 6.0;

/// Las dos bandas en `FieldMarks`.
const BANDS: [usize; 2] = [1, 2];
/// Hasta donde se buscan, a cada lado de donde se esperan (m).
const BESIDE_M: f64 = 6.0;
/// Dos cuadros de una misma camara, medidos por separado, la ponen a menos de esto (m).
const PLACE_M: f64 = 15.0;
const FEWEST_FRAMES: usize = 6;
/// Con estos cuadros de la camara principal, y estos de cada extremo, mirar mas no cambia nada.
const ENOUGH_FRAMES: usize = 30;
const ENOUGH_ENDS: usize = 8;
/// Puntos de pintura con los que una zona de la cancha se ve con claridad.
const ZONE_POINTS: usize = 25;
/// Cuanto puede apartarse el largo de lo indicado, y el ancho de la banda que se prueba (m).
const LENGTH_SIGMA_M: f64 = 4.0;
const WIDTH_SIGMA_M: f64 = 1.5;
/// Error tipico con el que un cuadro es de otra camara (px).
const STRANGE_PX: f64 = 1.2;
/// Una raya esta sobre la banda si queda a menos de esto (px).
const ON_BAND_PX: f64 = 1.5;
/// Separacion de los cortes que buscan pintura (px, ver `paint`).
const SPACING_PX: f64 = 7.0;
/// Una diferencia menor con lo indicado es error de la medida (m).
const SAME_M: f64 = 0.6;

/// El video de un partido.
pub struct SurveyVideo<'a> {
    pub ffmpeg: &'a (dyn Fn() -> Command + Sync),
    pub path: &'a Path,
    pub width: usize,
    pub height: usize,
    pub seconds: f64,
}

impl SurveyVideo<'_> {
    fn looks(&self) -> usize {
        (self.seconds as usize).clamp(FEWEST_LOOKS, MOST_LOOKS)
    }

    /// Tamano al que se leen los cuadros.
    fn reading_size(&self) -> [usize; 2] {
        if self.height <= MOST_ROWS {
            return [self.width, self.height];
        }
        let width = self.width as f64 * MOST_ROWS as f64 / self.height as f64;
        [2 * (width / 2.0).round() as usize, MOST_ROWS]
    }

    /// Cuando mirar el cuadro `look`. Con cualquier cantidad de cuadros se cubre todo el partido.
    fn moment(&self, look: usize) -> f64 {
        self.seconds * (0.02 + 0.96 * (0.5 + look as f64 * 0.618_034).fract())
    }
}

/// Mide la cancha de un video con cuadros sueltos de principio a fin. `notice` recibe cuantos se
/// miraron y de cuantos, y devuelve `false` para dejarlo.
pub fn survey_pitch(
    video: &SurveyVideo<'_>,
    geometry: &FootballFieldGeometry,
    detector: &mut FieldDetector,
    mut notice: impl FnMut(usize, usize) -> bool,
) -> Option<PitchMeasure> {
    let (looks, size) = (video.looks(), video.reading_size());
    let rough = video.seconds / looks as f64 >= FAR_APART_S;
    let [width, height] = size;
    let mut survey = PitchSurvey::new(
        geometry,
        ImageSize::new(width as u32, height as u32).ok()?,
        looks,
    );
    let finished = std::thread::scope(|scope| {
        // Cada lector tiene su fila, y se atienden por turno: siempre salen en el mismo orden.
        let lanes: Vec<_> = (0..READERS)
            .map(|lane| {
                let (send, receive) = sync_channel(1);
                scope.spawn(move || {
                    for look in (lane..looks).step_by(READERS) {
                        let ffmpeg = (video.ffmpeg)();
                        let moment = video.moment(look);
                        let data = still_frame(ffmpeg, video.path, moment, size, rough);
                        if send.send(data).is_err() {
                            return;
                        }
                    }
                });
                receive
            })
            .collect();
        for look in 0..looks {
            if let Ok(Some(data)) = lanes[look % READERS].recv() {
                survey.look(detector, &RgbImage { data: &data, width, height });
            }
            if !notice(look + 1, looks) {
                return false;
            }
            if survey.is_enough() {
                break;
            }
        }
        true
    });
    finished.then(|| survey.measure()).flatten()
}

/// Lo que se sabe de un cuadro donde se encontro la cancha.
struct Sighting {
    optics: ShotOptics,
    pose: Pose,
    points: Vec<PaintPoint>,
    /// Rayas paralelas a las bandas, cerca de donde se esperan.
    beside: Vec<PaintPoint>,
    /// Zonas que se ven con claridad: izquierda, centro y derecha.
    zones: [bool; 3],
}

/// Cuanto mide la cancha segun el recorrido.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PitchMeasure {
    /// Largo y ancho (m).
    pub size: [f64; 2],
    /// Cuadros de la camara principal con los que se midio.
    pub frames: usize,
    /// En cuantos se ve cada zona: izquierda, centro y derecha.
    pub zones: [usize; 3],
    pub band: BandEvidence,
    /// Error tipico contra la pintura (px).
    pub error_px: f64,
}

/// Cuanta banda se vio donde la ponen las medidas.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct BandEvidence {
    pub metres: f64,
    pub frames: usize,
    /// Tramos distintos de cinco metros.
    pub places: usize,
}

impl PitchMeasure {
    /// Si el largo y el ancho se vieron con claridad. El largo hacen falta dos zonas para saberlo:
    /// con una sola, la camara pudo estar un poco mas alla.
    pub fn is_sure(&self) -> [bool; 2] {
        let zones = self.zones.iter().filter(|&&frames| frames >= 3).count();
        [zones >= 2, self.band.frames >= 4 && self.band.places >= 4]
    }

    /// Las medidas que conviene usar: las indicadas, salvo que se vieran con claridad otras.
    pub fn chosen(&self, indicated: [f64; 2]) -> [f64; 2] {
        let sure = self.is_sure();
        std::array::from_fn(|side| {
            let other = sure[side] && (self.size[side] - indicated[side]).abs() > SAME_M;
            if other { (self.size[side] * 10.0).round() / 10.0 } else { indicated[side] }
        })
    }
}

/// La camara, las medidas y las poses que explican varios cuadros a la vez.
#[derive(Clone)]
struct Solution {
    marks: FieldMarks,
    optics: ShotOptics,
    poses: Vec<(usize, Pose)>,
}

struct PitchSurvey {
    geometry: FootballFieldGeometry,
    tracker: ShotTracker,
    marks: FieldMarks,
    video: ImageSize,
    unit: f64,
    finder: PaintFinder,
    sightings: Vec<Sighting>,
}

impl PitchSurvey {
    /// `geometry`: las medidas indicadas. `frames`: cuadros que se van a mirar.
    fn new(geometry: &FootballFieldGeometry, video: ImageSize, frames: usize) -> Self {
        Self {
            geometry: geometry.clone(),
            tracker: ShotTracker::new(geometry, video, frames),
            marks: FieldMarks::new(geometry),
            video,
            unit: (f64::from(video.height) / 720.0).max(1.0),
            finder: PaintFinder::default(),
            sightings: Vec::new(),
        }
    }

    /// Mira un cuadro suelto y dice si se ve la cancha.
    fn look(&mut self, detector: &mut FieldDetector, image: &RgbImage<'_>) -> bool {
        let (points, homography) = glimpse(detector, image, &self.geometry, self.video);
        self.look_at(image, &points, homography)
    }

    /// Con los puntos y la cancha que ve la red.
    fn look_at(
        &mut self,
        image: &RgbImage<'_>,
        points: &[DecodedLandmark],
        homography: Option<[f64; 9]>,
    ) -> bool {
        // Con la camara principal ya conocida, buscar otras solo haria perder tiempo.
        let anywhere = self.main_group().len() < FEWEST_FRAMES;
        let Some((optics, pose, points, paint)) =
            self.tracker.glance(image, points, homography, anywhere)
        else {
            return false;
        };
        let view = View::new(&self.marks, self.video, optics, pose);
        let beside = BANDS
            .iter()
            .flat_map(|&band| self.finder.beside(paint, &view, band, BESIDE_M))
            .collect();
        let points: Vec<PaintPoint> = points
            .iter()
            .filter(|point| !BANDS.contains(&usize::from(point.mark)))
            .copied()
            .collect();
        let mut zones = [0; 3];
        for point in &points {
            match point.mark {
                0 | 17 => zones[1] += 1,
                3..=9 | 18 => zones[0] += 1,
                _ => zones[2] += 1,
            }
        }
        let zones = zones.map(|count| count >= ZONE_POINTS);
        self.sightings.push(Sighting { optics, pose, points, beside, zones });
        true
    }

    /// Los cuadros vistos desde el lugar que mas se repite.
    fn main_group(&self) -> Vec<usize> {
        let near = |a: &Sighting| {
            let same = |&i: &usize| {
                distance(self.sightings[i].optics.center, a.optics.center) < PLACE_M
            };
            (0..self.sightings.len()).filter(same).collect::<Vec<_>>()
        };
        self.sightings.iter().map(near).max_by_key(Vec::len).unwrap_or_default()
    }

    fn is_enough(&self) -> bool {
        let group = self.main_group();
        let seen = |zone: usize| group.iter().filter(|&&i| self.sightings[i].zones[zone]).count();
        group.len() >= ENOUGH_FRAMES && seen(0) >= ENOUGH_ENDS && seen(2) >= ENOUGH_ENDS
    }

    /// Cuanto mide la cancha con lo visto hasta ahora.
    fn measure(&self) -> Option<PitchMeasure> {
        let base = self.main_camera()?;
        let mut best = self.with_width(&base, self.marks.size()[1]);
        for width in self.widths(&base) {
            let other = self.with_width(&base, width);
            let (old, new) = (self.judge(&best), self.judge(&other));
            if new.band.metres > 1.3 * old.band.metres + 15.0
                && new.error_px <= 1.15 * old.error_px + 0.05 * self.unit
            {
                best = other;
            }
        }
        measured(best.marks.size())?;
        Some(self.judge(&best))
    }

    /// Los cuadros de la camara con la que mas se vio la cancha, con una sola posicion y lente. El
    /// ancho queda fijo: solo con las bandas se sabe.
    fn main_camera(&self) -> Option<Solution> {
        let group = self.main_group();
        if group.len() < FEWEST_FRAMES {
            return None;
        }
        let middle = |value: &dyn Fn(&ShotOptics) -> f64| {
            let mut all: Vec<f64> =
                group.iter().map(|&i| value(&self.sightings[i].optics)).collect();
            all.sort_by(f64::total_cmp);
            all[all.len() / 2]
        };
        let mut optics = plain_optics(std::array::from_fn(|axis| middle(&|o| o.center[axis])));
        optics.k = middle(&|o| o.k);
        let mut found = Solution { marks: self.marks.clone(), optics, poses: Vec::new() };
        for i in group {
            let Sighting { optics: own, pose, .. } = &self.sightings[i];
            let pose = rebased([&self.marks; 2], self.video, [own, &optics], *pose);
            found.poses.push((i, pose));
        }
        for (scale, rounds) in [(10.0, 20), (3.0, 15), (STRANGE_PX, 15)] {
            self.fit(&mut found, None, scale, rounds);
        }
        let own = |&&(i, pose): &&(usize, Pose)| {
            let view = View::new(&found.marks, self.video, found.optics, pose);
            typical_error(&view, &self.sightings[i].points) <= STRANGE_PX * self.unit
        };
        let poses: Vec<_> = found.poses.iter().filter(own).copied().collect();
        if poses.len() < FEWEST_FRAMES {
            return None;
        }
        found.poses = poses;
        self.fit(&mut found, None, 0.8, 15);
        Some(found)
    }

    /// Ajusta todo a la vez. Con `band` (ancho que se prueba y hasta donde se aceptan rayas de
    /// banda, en metros) el ancho queda libre.
    fn fit(&self, found: &mut Solution, band: Option<[f64; 2]>, scale: f64, rounds: usize) {
        let mut frames: Vec<Observed> = found
            .poses
            .iter()
            .map(|&(i, pose)| {
                let seen = &self.sightings[i];
                let mut points = seen.points.clone();
                if let Some([_, reach]) = band {
                    let view = View::new(&found.marks, self.video, found.optics, pose);
                    let width = found.marks.size()[1];
                    points.extend(seen.beside.iter().filter(|point| {
                        implied_width(&view, point)
                            .is_some_and(|other| (other - width).abs() / 2.0 <= reach)
                    }));
                }
                Observed { pose, points }
            })
            .collect();
        let [x, y, z] = found.optics.center;
        let mut prior = SharedPrior {
            expected: [x, y, z, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
            sigma: [20.0, 20.0, 20.0, 0.1, 0.1, 0.03, 0.03, 0.2, 0.2, LENGTH_SIGMA_M, 0.0],
        };
        prior.expected[SHARED - 2] = self.marks.size()[0];
        prior.expected[SHARED - 1] = found.marks.size()[1];
        if let Some([width, _]) = band {
            prior.expected[SHARED - 1] = width;
            prior.sigma[SHARED - 1] = WIDTH_SIGMA_M;
        }
        fit_shared(
            &mut found.marks,
            self.video,
            &mut found.optics,
            &mut frames,
            &prior,
            scale * self.unit,
            rounds,
        );
        for ((_, pose), frame) in found.poses.iter_mut().zip(frames) {
            *pose = frame.pose;
        }
    }

    /// Los anchos con los que mas rayas quedarian sobre una banda.
    fn widths(&self, base: &Solution) -> Vec<f64> {
        const BIN_M: f64 = 0.1;
        const FIRST_M: f64 = 40.0;
        let mut votes = vec![0.0; 600];
        for &(i, pose) in &base.poses {
            let view = View::new(&base.marks, self.video, base.optics, pose);
            for point in &self.sightings[i].beside {
                if let (Some(width), Some(metres)) =
                    (implied_width(&view, point), self.metres(&view, point))
                {
                    let bin = ((width - FIRST_M) / BIN_M).round();
                    if (0.0..votes.len() as f64).contains(&bin) {
                        votes[bin as usize] += metres;
                    }
                }
            }
        }
        let smooth: Vec<f64> = (0..votes.len())
            .map(|i| votes[i.saturating_sub(3)..(i + 4).min(votes.len())].iter().sum())
            .collect();
        let mut order: Vec<usize> = (0..smooth.len()).filter(|&i| smooth[i] > 0.0).collect();
        order.sort_by(|&a, &b| smooth[b].total_cmp(&smooth[a]));
        let mut peaks: Vec<usize> = Vec::new();
        for i in order {
            if peaks.len() < 5 && peaks.iter().all(|&peak| peak.abs_diff(i) > 8) {
                peaks.push(i);
            }
        }
        peaks.into_iter().map(|i| FIRST_M + i as f64 * BIN_M).collect()
    }

    /// `base` con las bandas cerca de `width` metros una de otra.
    fn with_width(&self, base: &Solution, width: f64) -> Solution {
        let mut found = base.clone();
        let [length, before] = base.marks.size();
        found.marks = FieldMarks::of_size([length, width]);
        found.optics.center[1] += (width - before) / 2.0;
        for (reach, scale) in [(0.9, 6.0), (0.6, 3.0), (0.4, 1.2), (0.25, 0.8), (0.25, 0.8)] {
            self.fit(&mut found, Some([width, reach]), scale, 12);
        }
        found
    }

    /// Cuantos metros de banda representa una raya: van de un corte al siguiente.
    fn metres(&self, view: &View<'_>, point: &PaintPoint) -> Option<f64> {
        let [x, y] = view.field_point([f64::from(point.x), f64::from(point.y)])?;
        let ([ax, ay], [bx, by]) = (view.project([x - 0.25, y])?, view.project([x + 0.25, y])?);
        let px_per_metre = 2.0 * (bx - ax).hypot(by - ay);
        Some((SPACING_PX * self.unit / px_per_metre).min(3.0))
    }

    fn judge(&self, found: &Solution) -> PitchMeasure {
        let mut band = BandEvidence::default();
        let mut places = std::collections::BTreeSet::new();
        let mut zones = [0; 3];
        let mut errors = Vec::new();
        for &(i, pose) in &found.poses {
            let view = View::new(&found.marks, self.video, found.optics, pose);
            let seen = &self.sightings[i];
            errors.push(typical_error(&view, &seen.points));
            for (total, seen) in zones.iter_mut().zip(seen.zones) {
                *total += usize::from(seen);
            }
            let mut here = 0.0;
            for point in &seen.beside {
                let on_band = view
                    .row(point)
                    .is_some_and(|row| row.residual.abs() <= ON_BAND_PX * self.unit);
                if !on_band {
                    continue;
                }
                here += self.metres(&view, point).unwrap_or(0.0);
                if let Some([x, _]) = view.field_point([f64::from(point.x), f64::from(point.y)]) {
                    places.insert((point.mark, (x / 5.0).floor() as i32));
                }
            }
            band.metres += here;
            band.frames += usize::from(here >= 4.0);
        }
        band.places = places.len();
        errors.sort_by(f64::total_cmp);
        PitchMeasure {
            size: found.marks.size(),
            frames: found.poses.len(),
            zones,
            band,
            error_px: errors.get(errors.len() / 2).copied().unwrap_or(f64::INFINITY),
        }
    }
}

/// El ancho que tendria la cancha si esa raya fuera una de sus bandas (m).
fn implied_width(view: &View<'_>, point: &PaintPoint) -> Option<f64> {
    let [_, y] = view.field_point([f64::from(point.x), f64::from(point.y)])?;
    let Mark::Line { from, .. } = view.marks.marks[BANDS[0]] else {
        return None;
    };
    // `from` esta en el centro de la pintura, que cuenta como parte de la cancha.
    Some(2.0 * ((y - view.marks.size()[1] / 2.0).abs() + from[1]))
}

#[cfg(test)]
mod tests {
    use super::super::paint::tests::{VIDEO, optics, paint};
    use super::super::shot_camera::level_pose;
    use super::*;

    const USUAL: [f64; 2] = [105.0, 68.0];

    /// Un partido inventado en una cancha de `size`, que se mira creyendo que es la de siempre.
    /// Cada cuadro: hacia donde apunta la camara, en metros desde el centro, y su zoom.
    fn watch(size: [f64; 2], looks: &[([f64; 2], f64)]) -> PitchSurvey {
        let marks = FieldMarks::of_size(size);
        let usual = FootballFieldGeometry::new(USUAL[0], USUAL[1]).unwrap();
        let mut survey = PitchSurvey::new(&usual, VIDEO, looks.len());
        for &([x, y], focal) in looks {
            let target = [size[0] / 2.0 + x, size[1] / 2.0 + y];
            let pose = level_pose(optics().center, target, focal);
            let data = paint(&marks, optics(), pose, None);
            // La red reconoce las marcas de esa zona, y las pone donde irian en la de siempre.
            let end = if x.abs() < 18.0 { 0.0 } else { x.signum() };
            let moved = [0, 1].map(|side| (size[side] - USUAL[side]) / 2.0);
            let moved = [moved[0] * (1.0 + end), moved[1]];
            let mut seen = View::new(&marks, VIDEO, optics(), pose).homography();
            for row in 0..3 {
                seen[row * 3 + 2] += seen[row * 3] * moved[0] + seen[row * 3 + 1] * moved[1];
            }
            let image = RgbImage { data: &data, width: 1280, height: 720 };
            assert!(survey.look_at(&image, &[], Some(seen)), "hacia {target:?}");
        }
        survey
    }

    /// Un paseo por las tres zonas, con ese zoom.
    fn tour(focal: f64) -> Vec<([f64; 2], f64)> {
        let across = [-34.0, 2.0, 33.0, -35.0, -4.0, 35.0, -36.0, 5.0, 36.0, -33.0];
        across.iter().map(|&x| ([x, 14.0], focal)).collect()
    }

    fn is_near([length, width]: [f64; 2], size: [f64; 2]) -> bool {
        (length - size[0]).abs() < 0.15 && (width - size[1]).abs() < 0.15
    }

    #[test]
    fn mide_una_cancha_que_no_es_la_habitual() {
        let size = [101.0, 71.5];
        let found = watch(size, &tour(1.6)).measure().unwrap();
        assert!(is_near(found.size, size), "{found:?}");
        assert_eq!(found.is_sure(), [true, true], "{found:?}");
        assert!(is_near(found.chosen(USUAL), size));
    }

    #[test]
    fn no_inventa_el_ancho_si_no_se_ve_ninguna_banda() {
        // Tan de cerca que las dos quedan fuera de la imagen.
        let found = watch([101.0, 71.5], &tour(6.0)).measure().unwrap();
        assert_eq!(found.is_sure(), [true, false], "{found:?}");
        let [length, width] = found.chosen(USUAL);
        assert!((length - 101.0).abs() < 0.15 && width == USUAL[1], "{found:?}");
    }

    #[test]
    fn con_pocos_cuadros_no_mide() {
        assert_eq!(watch(USUAL, &tour(1.6)[..FEWEST_FRAMES - 1]).measure(), None);
    }

    #[test]
    fn solo_cambia_lo_indicado_si_vio_con_claridad_otra_cosa() {
        let band = BandEvidence { metres: 200.0, frames: 9, places: 12 };
        let seen = PitchMeasure {
            size: [101.32, 71.44],
            frames: 30,
            zones: [9, 20, 9],
            band,
            error_px: 0.3,
        };
        assert_eq!(seen.chosen(USUAL), [101.3, 71.4]);
        // Diferencias del tamano de lo que se equivoca la medida.
        let usual = PitchMeasure { size: [105.24, 67.74], ..seen };
        assert_eq!(usual.chosen(USUAL), USUAL);
        // Solo se vio un lado de la cancha.
        let one_end = PitchMeasure { zones: [30, 2, 0], ..seen };
        assert_eq!(one_end.chosen(USUAL), [105.0, 71.4]);
        // Una raya suelta parecida a una banda.
        let few = PitchMeasure { band: BandEvidence { places: 2, ..band }, ..seen };
        assert_eq!(few.chosen(USUAL), [101.3, 68.0]);
    }

    #[test]
    fn mira_todo_el_partido_sin_tardar_mas_cuanto_mas_dura() {
        let ffmpeg = || Command::new("ffmpeg");
        let video = |seconds, width, height| SurveyVideo {
            ffmpeg: &ffmpeg,
            path: Path::new("partido.mp4"),
            width,
            height,
            seconds,
        };
        let looks = [5.0, 34.0, 5_800.0].map(|seconds| video(seconds, 1280, 720).looks());
        assert_eq!(looks, [FEWEST_LOOKS, 34, MOST_LOOKS]);
        let size = |width, height| video(60.0, width, height).reading_size();
        assert_eq!(size(1280, 720), [1280, 720]);
        assert_eq!(size(640, 480), [640, 480]);
        assert_eq!(size(3840, 2160), [1280, 720]);
        assert_eq!(size(2538, 1080), [1692, 720]);
        // Los primeros cuadros ya se reparten por todo el partido, y ninguno se repite.
        let video = video(5_800.0, 1280, 720);
        for count in [12, 30, MOST_LOOKS] {
            let mut moments: Vec<f64> = (0..count).map(|look| video.moment(look)).collect();
            moments.sort_by(f64::total_cmp);
            assert!(moments[0] > 0.0 && moments[count - 1] < video.seconds);
            let gaps: Vec<f64> = moments.windows(2).map(|pair| pair[1] - pair[0]).collect();
            let even = video.seconds / count as f64;
            assert!(gaps.iter().all(|gap| (0.3 * even..2.0 * even).contains(gap)), "{gaps:?}");
        }
    }
}
