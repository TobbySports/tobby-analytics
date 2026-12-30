//! Sigue la cancha por todo el video a partir de unas pocas detecciones.
//!
//! La red solo hace falta para saber donde mirar al empezar un plano o si la cancha se pierde.
//! Despues, cada cuadro parte del anterior con el movimiento del fondo y se ajusta a la pintura
//! que se ve, asi que el error no se acumula. Al final se resuelve cada plano entero de una vez:
//! una camara comun y todas las poses juntas.

use std::collections::VecDeque;

use serde::{Deserialize, Serialize};
use shared_types::models::field_calibration::CameraCalibration;

use crate::player_tracking::RgbImage;
use crate::player_tracking::camera::PointMatch;

use super::paint::{PaintFinder, PaintFrame};
use super::paint_map::PaintMap;
use super::shot_camera::{
    ChainFrame, MARKS, Mark, Observed, SHARED, SharedPrior, Turn, View, camera_of, compose, fit_chain,
    fit_pose, fit_shared, pose_weight, rotation, rotation_vector, transpose, turns_between,
};
use super::shot_guess::{Sight, distance, sights};
use super::{
    DecodedLandmark, FieldMarks, FootballFieldGeometry, Homography, ImageSize, LineAlignment,
    PaintPoint, PitchOptics, Pose, ShotOptics,
};

/// Todo en pixeles de un video de 720p.
const SEARCH_PX: f64 = 6.0;
/// Cuanto puede moverse la pose respecto a la esperada donde las lineas no dicen nada.
const HOLD_PX: f64 = 21.0;
const SCALE_PX: f64 = 0.6;
/// Error tipico maximo de una cancha bien puesta.
const GOOD_ERROR_PX: f64 = 1.2;
const MINIMUM_POINTS: usize = 20;
/// Con menos cortes posibles no se puede juzgar si la cancha esta donde se cree.
const JUDGE_CUTS: usize = 40;
/// Parte de la pintura esperada que tiene que aparecer. Una cancha bien puesta encuentra entre
/// 0,6 y 0,95; una que coincide por casualidad se queda en 0,4 (medido en varios partidos).
const GOOD_SHARE: f64 = 0.45;
const LOST_SHARE: f64 = 0.35;
/// Cuadros seguidos sin encontrar la pintura para darla por perdida (medio segundo).
const LOST_FRAMES: usize = 6;
/// Cuadros que se sostienen solo con el movimiento del fondo (3 s).
const COAST_FRAMES: usize = 38;
/// Un paneo asi de rapido (px por cuadro) deja la imagen movida.
const BLUR_PX: f64 = 25.0;
/// Parte de los puntos del fondo que tiene que girar junta para fiarse del giro.
const SURE_TURN: f64 = 0.35;
/// Memoria para los cuadros que esperan a que aparezca la cancha.
const WAITING_BYTES: usize = 64 << 20;
const WAITING_FRAMES: usize = 750;
/// Memoria para los puntos de pintura de todo el clip.
const POINTS_BYTES: usize = 60 << 20;
/// Camaras distintas que se prueban al volver a buscar la cancha.
const KNOWN_CAMERAS: usize = 4;
/// Lo que hay que sumar para fiarse de una cancha nueva: pintura encontrada (hasta 1), rayas
/// explicadas (hasta 1) y marcas que la sujetan (hasta 0,2). En 120 cuadros de cinco partidos las
/// buenas suman de 1,48 para arriba (salvo una, 1,41) y las falsas hasta 1,37.
const SURE_NEW: f64 = 1.43;
/// Con una camara conocida es mucho mas dificil que algo encaje por casualidad.
const SURE_KNOWN: f64 = 1.3;
/// Con bastante menos pintura que de costumbre, la cancha puede haberse corrido.
const FIRM_PART: f64 = 0.75;
const KEYFRAMES: usize = 60;
/// Cuanto puede apartarse la cancha de las medidas indicadas, y entre que medidas se juega.
const SIZE_SIGMA_M: f64 = 2.5;
/// Lo mismo si las midio el recorrido previo. Con mas holgura, un clip con pocas lineas a la vista
/// se las lleva lejos (1,3 m en un tramo real).
const SURVEYED_SIGMA_M: f64 = 0.04;
const LENGTHS_M: std::ops::RangeInclusive<f64> = 90.0..=120.0;
const WIDTHS_M: std::ops::RangeInclusive<f64> = 55.0..=80.0;
/// Un partido se filma desde arriba y no muy lejos. Con pocas lineas a la vista, una camara a ras
/// de suelo puede encajar por casualidad.
const CAMERA_HEIGHT_M: std::ops::RangeInclusive<f64> = 2.0..=150.0;
const CAMERA_REACH_M: f64 = 300.0;
/// Ningun termino de la lente de una transmision se acerca a esto (los vistos llegan a 0,16).
const WILDEST_LENS: f64 = 0.5;
/// Resuelto el plano, un cuadro asi de lejos de su pintura no sirve (los buenos quedan a 0,3).
const LOOSE_PX: f64 = 2.0;

/// Un cuadro del video con lo que se sabe de el.
#[derive(Debug, Clone)]
struct Record {
    shot: Option<usize>,
    pose: Pose,
    points: Vec<PaintPoint>,
    expected: usize,
    /// Giro desde el cuadro anterior, medido con el fondo.
    turn: Option<Turn>,
}

/// Un cuadro sin cancha conocida, a la espera de una deteccion.
struct Waiting {
    index: usize,
    matches: Vec<PointMatch>,
    paint: Option<PaintFrame>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Shot {
    optics: ShotOptics,
    /// Posicion de la camara segun la primera deteccion.
    center: [f64; 3],
    frames: usize,
    /// Este plano dice cuanto mide la cancha: no es la medida indicada (`one_camera`).
    measures: bool,
}

/// Lo que se agrega a un guardado parcial para retomar el video otro dia (`ShotTracker::save`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackerState {
    /// Primer cuadro que trae.
    start: usize,
    /// El plano que seguia puede haber cambiado desde el guardado anterior: se repite.
    first_shot: usize,
    shots: Vec<Shot>,
    /// Largo y ancho de la cancha con los que se siguio.
    size: [f64; 2],
    frames: Vec<SavedFrame>,
}

impl TrackerState {
    pub fn len(&self) -> usize {
        self.frames.len()
    }

    pub fn is_empty(&self) -> bool {
        self.frames.is_empty()
    }

    /// Largo y ancho de la cancha en ese momento (m).
    pub fn size(&self) -> [f64; 2] {
        self.size
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct SavedFrame {
    #[serde(rename = "s")]
    shot: Option<usize>,
    /// Giro de la camara y logaritmo de la focal.
    #[serde(rename = "p")]
    pose: [f64; 4],
    /// Giro desde el cuadro anterior, zoom, apoyo y focal con la que se midio.
    #[serde(rename = "t")]
    turn: Option<[f64; 6]>,
    #[serde(rename = "e")]
    expected: usize,
    /// Los puntos de pintura en hexadecimal (`packed`).
    #[serde(rename = "q")]
    points: String,
}

/// El plano que se esta siguiendo.
struct Live {
    shot: usize,
    lost: bool,
    /// Cuadros seguidos con lineas esperadas que no aparecen.
    weak: usize,
    /// Cuadros seguidos sin confirmar la posicion con pintura.
    unseen: usize,
    /// Parte de la pintura que se encuentra de costumbre en este plano.
    usual: f64,
}

impl Live {
    fn new(shot: usize) -> Self {
        Self {
            shot,
            lost: false,
            weak: 0,
            unseen: 0,
            usual: 0.0,
        }
    }
}

/// Resultado de mirar un cuadro.
struct Look {
    pose: Pose,
    points: Vec<PaintPoint>,
    expected: usize,
    error_px: f64,
}

impl Look {
    fn share(&self) -> f64 {
        self.points.len() as f64 / self.expected.max(1) as f64
    }

    fn is_good(&self, unit: f64) -> bool {
        self.points.len() >= MINIMUM_POINTS
            && self.expected >= JUDGE_CUTS
            && self.share() >= GOOD_SHARE
            && self.error_px <= GOOD_ERROR_PX * unit
    }

    /// Las lineas tendrian que verse y no estan donde se esperan.
    fn is_missing(&self) -> bool {
        self.expected >= JUDGE_CUTS && self.share() < LOST_SHARE
    }

    /// Cuanto mejor es una cancha que otra: mas pintura en su sitio y mas cerca.
    fn merit(&self, unit: f64) -> f64 {
        self.share() - 0.5 * self.error_px / unit
    }

    fn is_great(&self, unit: f64) -> bool {
        self.error_px < 0.5 * unit && self.share() >= 0.6
    }
}

/// La cancha en un cuadro, ya resuelta con todo su plano.
#[derive(Debug, Clone)]
pub struct TrackedFrame {
    pub shot: usize,
    /// Metros (plano que toca el centro de la cancha) a pixeles sin curvatura de lente.
    pub homography: [f64; 9],
    pub camera: CameraCalibration,
    /// Puntos de pintura encontrados y los que se podian encontrar.
    pub points: usize,
    pub expected: usize,
    /// Mediana y percentil 95 del error contra la pintura (px del video).
    pub median_px: f64,
    pub p95_px: f64,
    pub alignment: Option<LineAlignment>,
}

/// La cancha en todo el video. Un cuadro sin cancha queda en `None`.
#[derive(Debug, Clone, Default)]
pub struct TrackedPitch {
    /// Largo y ancho de la cancha (m): los indicados, salvo que el video diga otra cosa.
    pub size: [f64; 2],
    pub frames: Vec<Option<TrackedFrame>>,
    /// Camara de cada plano (`TrackedFrame::shot`).
    pub shots: Vec<ShotOptics>,
}

pub struct ShotTracker {
    geometry: FootballFieldGeometry,
    marks: FieldMarks,
    middle: [f64; 2],
    video: ImageSize,
    unit: f64,
    points_per_frame: usize,
    finder: PaintFinder,
    current: PaintFrame,
    records: Vec<Record>,
    shots: Vec<Shot>,
    live: Option<Live>,
    waiting: VecDeque<Waiting>,
    waiting_bytes: usize,
    /// Si el clip corrige las medidas indicadas aunque siga la cancha sin problemas.
    refines_size: bool,
}

impl ShotTracker {
    /// `expected_frames`: cuadros que se van a procesar, para repartir la memoria.
    pub fn new(geometry: &FootballFieldGeometry, video: ImageSize, expected_frames: usize) -> Self {
        let field = geometry.dimensions();
        Self {
            geometry: geometry.clone(),
            marks: FieldMarks::new(geometry),
            middle: [field.length_m / 2.0, field.width_m / 2.0],
            video,
            unit: (f64::from(video.height) / 720.0).max(1.0),
            points_per_frame: (POINTS_BYTES
                / size_of::<PaintPoint>()
                / expected_frames.max(1))
            .clamp(80, 700),
            finder: PaintFinder::default(),
            current: PaintFrame::default(),
            records: Vec::with_capacity(expected_frames),
            shots: Vec::new(),
            live: None,
            waiting: VecDeque::new(),
            waiting_bytes: 0,
            refines_size: false,
        }
    }

    /// Las medidas del recorrido previo son buenas pero no exactas: el plano mas largo las afina
    /// al terminar.
    pub fn refine_size(mut self, refine: bool) -> Self {
        self.refines_size = refine;
        self
    }

    /// La cancha con las medidas que tiene ahora: puede no ser la que se indico.
    pub fn geometry(&self) -> &FootballFieldGeometry {
        &self.geometry
    }

    /// Cuadros recibidos.
    pub fn len(&self) -> usize {
        self.records.len()
    }

    pub fn is_empty(&self) -> bool {
        self.records.is_empty()
    }

    /// Cuadros que ya no van a cambiar. Los demas esperan a que aparezca la cancha.
    pub fn settled(&self) -> usize {
        self.waiting.front().map_or(self.records.len(), |frame| frame.index)
    }

    /// Este cuadro tiene cancha, al menos provisional.
    pub fn has_pitch(&self, index: usize) -> bool {
        self.records.get(index).is_some_and(|record| record.shot.is_some())
    }

    /// Los cuadros firmes (`settled`) desde `from`, para guardarlos.
    pub fn save(&self, from: usize) -> TrackerState {
        let first_shot = self.records[..from]
            .iter()
            .rev()
            .find_map(|record| record.shot)
            .unwrap_or(0);
        TrackerState {
            start: from,
            first_shot,
            shots: self.shots[first_shot..].to_vec(),
            size: self.marks.size(),
            frames: self.records[from..self.settled().max(from)]
                .iter()
                .map(|record| {
                    let [x, y, z] = rotation_vector(&record.pose.rotation);
                    SavedFrame {
                        shot: record.shot,
                        pose: [x, y, z, record.pose.log_focal],
                        turn: record.turn.map(|turn| {
                            let [x, y, z] = rotation_vector(&turn.rotation);
                            [x, y, z, turn.zoom, turn.support, turn.log_focal]
                        }),
                        expected: record.expected,
                        points: packed(&record.points, self.video),
                    }
                })
                .collect(),
        }
    }

    /// Agrega lo que devolvio `save`, en el mismo orden. Un guardado que empieza antes reemplaza
    /// el final. `false` si falta algo en el medio o esta roto.
    pub fn restore(&mut self, state: &TrackerState) -> bool {
        let known = state.first_shot + state.shots.len();
        if state.start > self.records.len()
            || state.first_shot > self.shots.len()
            || state.frames.iter().any(|frame| frame.shot.is_some_and(|shot| shot >= known))
        {
            return false;
        }
        let mut records = Vec::with_capacity(state.frames.len());
        for frame in &state.frames {
            let Some(points) = unpacked(&frame.points, self.video) else {
                return false;
            };
            let [x, y, z, log_focal] = frame.pose;
            records.push(Record {
                shot: frame.shot,
                pose: Pose {
                    rotation: rotation([x, y, z]),
                    log_focal,
                },
                points,
                expected: frame.expected,
                turn: frame.turn.map(|[x, y, z, zoom, support, log_focal]| Turn {
                    rotation: rotation([x, y, z]),
                    zoom,
                    support,
                    log_focal,
                }),
            });
        }
        if state.size != self.marks.size() {
            let Some(geometry) = measured(state.size) else {
                return false;
            };
            match state.shots.first().filter(|_| state.first_shot < self.shots.len()) {
                Some(shot) => self.adopt(state.first_shot, geometry, shot.optics),
                None => self.resize(geometry),
            }
        }
        self.records.truncate(state.start);
        self.shots.truncate(state.first_shot);
        self.shots.extend(state.shots.iter().cloned());
        self.records.extend(records);
        self.stop_waiting();
        self.live = self.records.last().and_then(|record| record.shot).map(Live::new);
        true
    }

    /// Olvida la cancha que se venia siguiendo en este plano: alguien la corrigio a mano y no
    /// coincide.
    pub fn restart(&mut self) {
        let Some(live) = self.live.take() else {
            return;
        };
        for record in &mut self.records {
            if record.shot == Some(live.shot) {
                record.shot = None;
                record.points.clear();
            }
        }
        self.wait(&[]);
    }

    /// El cuadro actual necesita una deteccion: todavia no hay cancha o se perdio.
    pub fn needs_anchor(&self) -> bool {
        self.live.as_ref().is_none_or(|live| live.lost)
    }

    /// Cancha provisional del cuadro actual.
    pub fn homography(&self) -> Option<[f64; 9]> {
        let record = self.records.last()?;
        let optics = self.shots[record.shot?].optics;
        (!self.needs_anchor())
            .then(|| View::new(&self.marks, self.video, optics, record.pose).homography())
    }

    /// Lente y cesped con los que se lee `homography`.
    pub fn optics(&self) -> Option<PitchOptics> {
        let shot = self.live.as_ref().filter(|live| !live.lost)?.shot;
        Some(PitchOptics::of_shot(&self.shots[shot].optics, &self.geometry, self.video))
    }

    /// La pintura del cuadro actual desmiente esta cancha: tendria que verse ahi y no esta.
    pub fn denies(&mut self, homography: [f64; 9]) -> bool {
        let Some((center, pose)) = camera_of(homography, self.video, self.middle) else {
            return false;
        };
        let optics = plain_optics(center);
        let view = View::new(&self.marks, self.video, optics, pose);
        let found = self.finder.find(&self.current, &view, 2.0 * SEARCH_PX * self.unit);
        found.expected >= JUDGE_CUTS
            && (found.points.len() as f64) < GOOD_SHARE * found.expected as f64
    }

    /// Recibe el cuadro siguiente con las parejas del fondo desde el anterior. Devuelve `true`
    /// si la cancha se sigue viendo donde deberia.
    pub fn step(&mut self, image: &RgbImage<'_>, matches: &[PointMatch], cut: bool) -> bool {
        self.current.load(image);
        self.records.push(Record {
            shot: None,
            pose: Pose {
                rotation: transpose(&[[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]),
                log_focal: 0.0,
            },
            points: Vec::new(),
            expected: 0,
            turn: None,
        });
        if cut {
            self.live = None;
            self.stop_waiting();
        }
        if self.live.is_some() {
            self.follow(matches);
        }
        if self.needs_anchor() {
            self.wait(matches);
            return false;
        }
        true
    }

    /// Avanza desde el cuadro anterior.
    fn follow(&mut self, matches: &[PointMatch]) {
        let index = self.records.len() - 1;
        let live = self.live.as_ref().expect("hay plano");
        let (shot, unseen, was_lost) = (live.shot, live.unseen, live.lost);
        let optics = self.shots[shot].optics;
        let previous = self.records[index - 1].pose;
        let turns = turns_between(self.video, &optics, &previous, matches);
        let turn = turns.first().copied();
        let predicted = turn.map_or(previous, |turn| turned(&previous, &turn));
        self.records[index].turn = turn;
        self.records[index].pose = predicted;
        self.records[index].shot = Some(shot);
        if was_lost {
            // Sin cancha solo se sostiene un rato con el fondo; el resto lo rellena la
            // proxima deteccion hacia atras.
            let live = self.live.as_mut().expect("hay plano");
            live.unseen += 1;
            if turn.is_none() || live.unseen > COAST_FRAMES {
                self.records[index].shot = None;
                live.unseen = COAST_FRAMES;
            }
            return;
        }
        let mut radius = SEARCH_PX + (0.4 * unseen as f64).min(14.0);
        if turns.is_empty() {
            radius = radius.max(14.0);
        }
        let (turn, look) = look_ahead(
            &mut self.finder,
            &self.current,
            &self.marks,
            self.video,
            &optics,
            &previous,
            &turns,
            self.records[index - 1].turn,
            radius * self.unit,
        );
        self.records[index].turn = turn;
        let good = look.is_good(self.unit);
        let missing = look.is_missing() && !is_blurred(self.video, &previous, turn);
        let live = self.live.as_mut().expect("hay plano");
        let firm = good && look.share() >= FIRM_PART * live.usual;
        if good {
            live.usual += if firm { 0.1 } else { 0.03 } * (look.share() - live.usual);
        }
        live.weak = if missing { live.weak + 1 } else { 0 };
        live.unseen = if good { 0 } else { live.unseen + 1 };
        if live.weak >= LOST_FRAMES || (turns.is_empty() && !good) {
            // Los cuadros dudosos de antes ya estaban mal: su pintura no es de fiar.
            live.lost = true;
            for frame in &self.waiting {
                self.records[frame.index].points.clear();
            }
            if turns.is_empty() {
                self.records[index].shot = None;
            }
            return;
        }
        self.keep(index, look);
        self.shots[shot].frames += 1;
        self.refine_optics(shot, index);
        if firm {
            self.stop_waiting();
        } else {
            self.wait(matches);
        }
    }

    fn keep(&mut self, index: usize, look: Look) {
        let record = &mut self.records[index];
        record.pose = look.pose;
        record.expected = look.expected;
        record.points = evenly(look.points, self.points_per_frame);
        record.points.shrink_to_fit();
    }

    /// Los cuadros que esperaban ya no hacen falta.
    fn stop_waiting(&mut self) {
        self.waiting.clear();
        self.waiting_bytes = 0;
    }

    /// Guarda el cuadro actual, sin cancha o dudoso, por si una deteccion posterior lo resuelve.
    fn wait(&mut self, matches: &[PointMatch]) {
        let index = self.records.len() - 1;
        if self.waiting.back().is_some_and(|frame| frame.index == index) {
            return;
        }
        let paint = self.current.clone();
        self.waiting_bytes += paint.size();
        self.waiting.push_back(Waiting {
            index,
            matches: matches.to_vec(),
            paint: Some(paint),
        });
        while self.waiting.len() > WAITING_FRAMES {
            if let Some(paint) = self.waiting.pop_front().and_then(|frame| frame.paint) {
                self.waiting_bytes -= paint.size();
            }
        }
        if self.waiting_bytes > WAITING_BYTES {
            let oldest = self.waiting.iter_mut().find_map(|frame| frame.paint.take());
            self.waiting_bytes -= oldest.map_or(0, |paint| paint.size());
        }
    }

    /// Prueba si `homography` (metros a pixeles) pone la cancha sobre la pintura del cuadro
    /// actual. Si es asi, la fija y completa hacia atras los cuadros que esperaban.
    pub fn anchor(&mut self, homography: [f64; 9]) -> bool {
        self.anchor_with(&[], Some(homography))
    }

    /// Como `anchor_with`, en un cuadro suelto que no sigue a ninguno. Con `anywhere` tambien se
    /// prueban camaras que no se vieron antes, que es lo lento. Devuelve la camara, la pose, la
    /// pintura encontrada y la imagen.
    pub(super) fn glance(
        &mut self,
        image: &RgbImage<'_>,
        points: &[DecodedLandmark],
        homography: Option<[f64; 9]>,
        anywhere: bool,
    ) -> Option<(ShotOptics, Pose, &[PaintPoint], &PaintFrame)> {
        self.step(image, &[], true);
        let sights = sights(points, &self.geometry, self.unit);
        let strokes = PaintMap::new(&self.current);
        let known = self.lock_known(&strokes, &sights, homography, false);
        let found = match known {
            Some((shot, look)) => Some((Some(shot), self.shots[shot].optics, look)),
            None if anywhere => {
                let fresh = self.lock_fresh(&strokes, &sights, homography, false);
                fresh.map(|(optics, look)| (None, optics, look))
            }
            None => None,
        };
        if !self.hold(found) {
            return None;
        }
        let record = self.records.last()?;
        let optics = self.shots[record.shot?].optics;
        Some((optics, record.pose, &record.points, &self.current))
    }

    /// Como `anchor`, tambien con los puntos sueltos de la red: sirven aunque sean pocos, o
    /// demasiado dudosos, para una homografia.
    pub fn anchor_with(
        &mut self,
        points: &[DecodedLandmark],
        homography: Option<[f64; 9]>,
    ) -> bool {
        let sights = sights(points, &self.geometry, self.unit);
        let strokes = PaintMap::new(&self.current);
        let found = self.lock(&strokes, &sights, homography, false);
        self.hold(found)
    }

    /// Reconoce la cancha del cuadro actual por sus lineas, mire donde mire la camara. Es mucho
    /// mas lento que `anchor_with`: para cuando la red confunde las marcas.
    pub fn recognize(&mut self, points: &[DecodedLandmark]) -> bool {
        let strokes = PaintMap::new(&self.current);
        if !strokes.is_rich() {
            return false;
        }
        let sights = sights(points, &self.geometry, self.unit);
        let found = self.lock(&strokes, &sights, None, true);
        self.hold(found)
    }

    /// Sigue la cancha encontrada en el cuadro actual y completa hacia atras los que esperaban.
    fn hold(&mut self, found: Option<(Option<usize>, ShotOptics, Look)>) -> bool {
        let Some(index) = self.records.len().checked_sub(1) else {
            return false;
        };
        let Some((known, optics, look)) = found else {
            return false;
        };
        let same_shot = self.live.as_ref().map(|live| live.shot);
        let one = same_shot
            .filter(|_| known.is_none())
            .and_then(|shot| Some((shot, self.one_camera(shot, &optics, &look)?)));
        let (known, look) = match one {
            Some((shot, look)) => (Some(shot), look),
            None => (known, look),
        };
        let shot = match known {
            Some(shot) if same_shot == Some(shot) => shot,
            _ => self.open_shot(optics),
        };
        let turn = self.records[index].turn.filter(|_| same_shot == Some(shot));
        self.keep(index, look);
        self.records[index].shot = Some(shot);
        self.records[index].turn = turn;
        self.live = Some(Live::new(shot));
        self.shots[shot].frames += 1;
        self.fill_backward(shot, index);
        self.refine_optics(shot, index);
        true
    }

    /// En un plano sin cortes la camara gira pero no cambia de sitio. Si para seguirlo hizo falta
    /// otra (`optics` y `look`), se busca una sola que explique lo visto hasta ahora y tambien este
    /// cuadro. Cuando no la hay, es que la cancha no mide lo que se creia, y se prueba con el
    /// largo y el ancho libres.
    fn one_camera(&mut self, shot: usize, optics: &ShotOptics, look: &Look) -> Option<Look> {
        let keys = self.keyframes(shot, 16);
        if keys.len() < 8 {
            return None;
        }
        let before = self.shots[shot].optics;
        let seen: Vec<Observed> = keys
            .iter()
            .map(|&key| Observed {
                pose: self.records[key].pose,
                points: evenly(self.records[key].points.clone(), 120),
            })
            // Es un solo cuadro contra todos los de antes: cuenta varias veces.
            .chain(std::iter::repeat_n(
                Observed {
                    pose: rebased([&self.marks; 2], self.video, [optics, &before], look.pose),
                    points: evenly(look.points.clone(), 120),
                },
                5,
            ))
            .collect();
        let error = |marks: &FieldMarks, optics: ShotOptics, frame: &Observed| {
            typical_error(&View::new(marks, self.video, optics, frame.pose), &frame.points)
        };
        let middle = |mut errors: Vec<f64>| {
            errors.sort_by(f64::total_cmp);
            errors[errors.len() / 2]
        };
        let old = seen[..keys.len()].iter().map(|frame| error(&self.marks, before, frame)).collect();
        let fine = 0.3 * self.unit;
        let most = [1.1 * middle(old).max(fine), 1.25 * look.error_px.max(fine)];
        let mut anywhere = tracking_prior(before.center);
        anywhere.sigma[..3].fill(20.0);
        let mut found = Vec::new();
        for resize in [0.0, SIZE_SIGMA_M] {
            let prior = anywhere.with_size(self.marks.size(), resize);
            let (mut marks, mut one, mut frames) = (self.marks.clone(), before, seen.clone());
            let fit = |marks: &mut FieldMarks, one: &mut ShotOptics, frames: &mut [Observed], scale: f64| {
                fit_shared(marks, self.video, one, frames, &prior, scale * self.unit, 12);
            };
            for scale in [10.0, 3.0, 0.8] {
                fit(&mut marks, &mut one, &mut frames, scale);
            }
            // Los cuadros dudosos de justo antes muestran a la vez lo de antes y lo nuevo: son los
            // que mejor dicen cuanto hay entre una marca y otra.
            let mut pose = frames[keys.len()].pose;
            for after in self.waiting.iter().skip(1).rev().take(16) {
                let reversed: Vec<PointMatch> = after.matches.iter().map(|&(a, b)| (b, a)).collect();
                let Some(back) = turns_between(self.video, &one, &pose, &reversed).first().copied() else {
                    break;
                };
                pose = turned(&pose, &back);
                frames.push(Observed { pose, points: Vec::new() });
            }
            for (radius, scale) in [(20.0, 5.0), (12.0, 2.0), (SEARCH_PX, 0.8)] {
                let doubtful = self.waiting.iter().rev().skip(1);
                for (frame, waiting) in frames[seen.len()..].iter_mut().zip(doubtful) {
                    let view = View::new(&marks, self.video, one, frame.pose);
                    frame.points = waiting.paint.as_ref().map_or(Vec::new(), |paint| {
                        evenly(self.finder.find(paint, &view, radius * self.unit).points, 120)
                    });
                }
                fit(&mut marks, &mut one, &mut frames, scale);
            }
            let errors = [
                middle(frames[..keys.len()].iter().map(|frame| error(&marks, one, frame)).collect()),
                error(&marks, one, &frames[keys.len()]),
            ];
            found.push((marks.size(), one, frames[keys.len()].pose, errors));
        }
        // La medida indicada vale mientras explique los cuadros casi igual de bien.
        let sum = |errors: &[f64; 2]| errors.iter().sum::<f64>();
        if sum(&found[0].3) > 1.25 * sum(&found[1].3) + 0.1 * self.unit {
            found.swap(0, 1);
        }
        for (size, one, pose, errors) in found {
            let Some(geometry) = measured(size) else {
                continue;
            };
            if !self.is_possible(&one) || errors[0] > most[0] || errors[1] > most[1] {
                continue;
            }
            let marks = FieldMarks::new(&geometry);
            let radius = 9.0 * self.unit;
            let again =
                self::look(&mut self.finder, &self.current, &marks, self.video, &one, pose, radius);
            if again.is_good(self.unit) && again.share() >= 0.9 * look.share() {
                self.shots[shot].measures |= size != self.marks.size();
                self.adopt(shot, geometry, one);
                // Con lo nuevo a la vista vuelve a valer la pena afinar la camara a menudo.
                self.shots[shot].frames = 0;
                return Some(again);
            }
        }
        None
    }

    /// Pasa todo lo que ya estaba puesto a otras medidas de la cancha. `optics` es la camara de
    /// `shot` con ellas; las demas siguen donde estaban respecto al centro.
    fn adopt(&mut self, shot: usize, geometry: FootballFieldGeometry, optics: ShotOptics) {
        let before = self.marks.clone();
        let old = self.shots[shot].optics;
        self.resize(geometry);
        self.shots[shot].optics = optics;
        self.shots[shot].center = optics.center;
        for record in &mut self.records {
            if record.shot != Some(shot) {
                continue;
            }
            let pose = rebased([&before, &self.marks], self.video, [&old, &optics], record.pose);
            record.pose = if record.points.len() < MINIMUM_POINTS {
                pose
            } else {
                let scale = 2.0 * self.unit;
                fit_pose(&self.marks, self.video, &optics, pose, &record.points, None, scale)
            };
        }
    }

    /// Cambia las medidas de la cancha. Las camaras quedan donde estaban respecto al centro.
    fn resize(&mut self, geometry: FootballFieldGeometry) {
        let was = self.marks.size();
        self.marks = FieldMarks::new(&geometry);
        self.geometry = geometry;
        let now = self.marks.size();
        self.middle = now.map(|side| side / 2.0);
        for shot in &mut self.shots {
            for center in [&mut shot.optics.center, &mut shot.center] {
                center[0] += (now[0] - was[0]) / 2.0;
                center[1] += (now[1] - was[1]) / 2.0;
            }
        }
    }

    fn open_shot(&mut self, optics: ShotOptics) -> usize {
        self.shots.push(Shot {
            optics,
            center: optics.center,
            frames: 0,
            measures: false,
        });
        self.shots.len() - 1
    }

    /// Una cancha recien encontrada tiene que estar sobre la pintura, explicar las rayas que se
    /// ven (con el area chica en el lugar de la grande sobran lineas) y tener de donde sujetarse.
    fn accepted(&self, strokes: &PaintMap, optics: &ShotOptics, look: &Look, needed: f64) -> bool {
        if !look.is_good(self.unit) || !self.is_possible(optics) {
            return false;
        }
        let view = View::new(&self.marks, self.video, *optics, look.pose);
        let evidence = self.evidence(&view, look).min(20) as f64;
        look.share() + strokes.explained(&view, self.video) + 0.01 * evidence >= needed
    }

    fn is_possible(&self, optics: &ShotOptics) -> bool {
        let ([x, y, z], [middle_x, middle_y]) = (optics.center, self.middle);
        CAMERA_HEIGHT_M.contains(&-z) && (x - middle_x).hypot(y - middle_y) <= CAMERA_REACH_M
    }

    /// Cuanto sujeta la cancha la pintura encontrada. Cada recta fija dos medidas; una curva fija
    /// cinco y ademas casi nada se le parece por casualidad.
    fn evidence(&self, view: &View<'_>, look: &Look) -> usize {
        let mut count = [0_usize; MARKS];
        let mut parts = [0_u8; MARKS];
        for point in &look.points {
            let id = usize::from(point.mark);
            count[id] += 1;
            if let Mark::Arc { center, start, span, .. } = self.marks.marks[id] {
                let at = [f64::from(point.x), f64::from(point.y)];
                if let Some([x, y]) = view.field_point(at) {
                    let turn = (y - center[1]).atan2(x - center[0]) - start;
                    let part = turn.rem_euclid(std::f64::consts::TAU) / span * 8.0;
                    parts[id] |= 1 << (part as usize).min(7);
                }
            }
        }
        (0..MARKS)
            .filter(|&id| count[id] >= 6)
            .map(|id| match self.marks.marks[id] {
                Mark::Arc { span, .. } if parts[id].count_ones() >= 5 => {
                    if span > 3.0 { 7 } else { 4 }
                }
                Mark::Arc { span, .. } if parts[id].count_ones() >= 3 && span > 3.0 => 4,
                _ => 2,
            })
            .sum()
    }

    /// La mejor cancha para el cuadro actual y, si es de una camara conocida, su plano. Con
    /// `everywhere` se mira toda la cancha y no solo donde dicen los puntos de la red.
    fn lock(
        &mut self,
        strokes: &PaintMap,
        sights: &[Sight],
        homography: Option<[f64; 9]>,
        everywhere: bool,
    ) -> Option<(Option<usize>, ShotOptics, Look)> {
        let mut known = self.lock_known(strokes, sights, homography, everywhere);
        let enough = |look: &Look| everywhere || look.is_great(self.unit);
        if let Some((shot, look)) = known.take_if(|(_, look)| enough(look)) {
            return Some((Some(shot), self.shots[shot].optics, look));
        }
        let fresh = self.lock_fresh(strokes, sights, homography, everywhere);
        match (known, fresh) {
            (Some((shot, old)), Some((_, new)))
                if old.error_px <= new.error_px * 1.25 && old.share() >= new.share() * 0.8 =>
            {
                Some((Some(shot), self.shots[shot].optics, old))
            }
            (Some((shot, look)), None) => Some((Some(shot), self.shots[shot].optics, look)),
            (_, Some((optics, look))) => Some((None, optics, look)),
            (None, None) => None,
        }
    }

    /// Las camaras que ya se vieron, sin repetir: la del plano actual y despues las mas usadas.
    fn known_cameras(&self) -> Vec<usize> {
        let current = self.live.as_ref().map(|live| live.shot);
        let mut order: Vec<usize> = (0..self.shots.len()).collect();
        order.sort_by_key(|&shot| {
            (Some(shot) != current, std::cmp::Reverse(self.shots[shot].frames))
        });
        let mut out: Vec<usize> = Vec::new();
        for shot in order {
            let center = self.shots[shot].optics.center;
            let seen = |&other: &usize| distance(self.shots[other].optics.center, center) < 2.5;
            if out.len() < KNOWN_CAMERAS && !out.iter().any(seen) {
                out.push(shot);
            }
        }
        out
    }

    /// Una camara ya conocida: solo falta saber hacia donde mira.
    fn lock_known(
        &mut self,
        strokes: &PaintMap,
        sights: &[Sight],
        homography: Option<[f64; 9]>,
        everywhere: bool,
    ) -> Option<(usize, Look)> {
        let mut best: Option<(usize, Look)> = None;
        for shot in self.known_cameras() {
            let optics = self.shots[shot].optics;
            let guesses = strokes.poses(&self.marks, self.video, &optics, sights, everywhere);
            let drawn = homography.and_then(|homography| self.pose_like(&homography, &optics));
            for start in guesses.into_iter().chain(drawn) {
                let Some(look) = self.settle(strokes, &optics, start) else {
                    continue;
                };
                let great = look.is_great(self.unit);
                let better = |(_, old): &(usize, Look)| {
                    look.merit(self.unit) > old.merit(self.unit)
                };
                if best.as_ref().is_none_or(better) {
                    best = Some((shot, look));
                }
                if great {
                    return best;
                }
            }
        }
        best
    }

    /// La pose de una camara conocida que mas se parece a una homografia.
    fn pose_like(&self, homography: &[f64; 9], optics: &ShotOptics) -> Option<Pose> {
        let (_, mut pose) = camera_of(*homography, self.video, self.middle)?;
        let guide = self.projected_marks(homography);
        if guide.len() < MINIMUM_POINTS {
            return None;
        }
        for scale in [60.0, 20.0] {
            pose = fit_pose(
                &self.marks,
                self.video,
                optics,
                pose,
                &guide,
                None,
                scale * self.unit,
            );
        }
        Some(pose)
    }

    /// Acerca la cancha a la pintura del cuadro actual. `None` si no termina de encajar.
    fn settle(
        &mut self,
        strokes: &PaintMap,
        optics: &ShotOptics,
        mut pose: Pose,
    ) -> Option<Look> {
        let mut best = None;
        for radius in [20.0, 10.0, SEARCH_PX] {
            let found = look(
                &mut self.finder,
                &self.current,
                &self.marks,
                self.video,
                optics,
                pose,
                radius * self.unit,
            );
            pose = found.pose;
            best = Some(found);
        }
        best.filter(|look| self.accepted(strokes, optics, look, SURE_KNOWN))
    }

    /// Camara nueva: posicion y lente tambien salen de este cuadro.
    fn lock_fresh(
        &mut self,
        strokes: &PaintMap,
        sights: &[Sight],
        homography: Option<[f64; 9]>,
        everywhere: bool,
    ) -> Option<(ShotOptics, Look)> {
        let mut best = homography
            .and_then(|homography| camera_of(homography, self.video, self.middle))
            .and_then(|(center, pose)| self.settle_new(strokes, center, pose));
        if best.as_ref().is_some_and(|(_, look)| look.is_great(self.unit)) {
            return best;
        }
        for (center, pose) in strokes.cameras(&self.marks, self.video, sights, everywhere) {
            let Some(new) = self.settle_new(strokes, center, pose) else {
                continue;
            };
            let better = |(_, old): &(ShotOptics, Look)| {
                new.1.merit(self.unit) > old.merit(self.unit)
            };
            if best.as_ref().is_none_or(better) {
                best = Some(new);
            }
        }
        best
    }

    /// Como `settle`, corrigiendo tambien la posicion y la lente.
    fn settle_new(
        &mut self,
        strokes: &PaintMap,
        center: [f64; 3],
        pose: Pose,
    ) -> Option<(ShotOptics, Look)> {
        let mut optics = plain_optics(center);
        let mut frame = [Observed {
            pose,
            points: Vec::new(),
        }];
        let prior = tracking_prior(center);
        let mut expected = 0;
        for radius in [20.0, 14.0, 9.0, SEARCH_PX, SEARCH_PX] {
            let view = View::new(&self.marks, self.video, optics, frame[0].pose);
            let found = self
                .finder
                .find(&self.current, &view, radius * self.unit);
            if found.points.len() < MINIMUM_POINTS {
                return None;
            }
            frame[0].points = found.points;
            expected = found.expected;
            fit_shared(
                &mut self.marks.clone(),
                self.video,
                &mut optics,
                &mut frame,
                &prior,
                (radius / 6.0).max(1.0) * self.unit,
                10,
            );
        }
        let [Observed { pose, points }] = frame;
        let view = View::new(&self.marks, self.video, optics, pose);
        let look = Look {
            pose,
            error_px: typical_error(&view, &points),
            points,
            expected,
        };
        self.accepted(strokes, &optics, &look, SURE_NEW).then_some((optics, look))
    }

    /// La cancha segun una homografia, como si fueran puntos de pintura.
    fn projected_marks(&self, homography: &[f64; 9]) -> Vec<PaintPoint> {
        let homography = Homography {
            field_to_video: *homography,
        };
        let (width, height) = (f64::from(self.video.width), f64::from(self.video.height));
        let mut points = Vec::new();
        for (id, mark) in self.marks.marks.iter().enumerate() {
            let steps = (mark.length() / 2.0).ceil() as usize;
            for step in 0..=steps {
                let ([x, y], _) = mark.at(step as f64 / steps as f64);
                let Ok(p) = homography.project(super::FieldPointMeters { x, y }) else {
                    continue;
                };
                if (0.0..width).contains(&p.x) && (0.0..height).contains(&p.y) {
                    points.push(PaintPoint {
                        mark: id as u8,
                        x: p.x as f32,
                        y: p.y as f32,
                    });
                }
            }
        }
        points
    }

    /// Desde el cuadro recien fijado hacia atras, hasta el corte o hasta donde se conocia.
    fn fill_backward(&mut self, shot: usize, index: usize) {
        let waiting = std::mem::take(&mut self.waiting);
        self.waiting_bytes = 0;
        let mut frames = waiting.into_iter().rev();
        // El primero es el propio cuadro: solo aporta sus parejas con el anterior.
        let Some(mut after) = frames.next().filter(|frame| frame.index == index) else {
            return;
        };
        let optics = self.shots[shot].optics;
        let (mut weak, mut unseen) = (0, 0);
        let (mut same, mut lost) = (None, false);
        loop {
            let next = after.index;
            let reversed: Vec<PointMatch> = after.matches.iter().map(|&(a, b)| (b, a)).collect();
            let pose = self.records[next].pose;
            let turns = turns_between(self.video, &optics, &pose, &reversed);
            let Some(&back) = turns.first() else {
                return;
            };
            // Aunque desde este lado ya no se vean lineas, el fondo lo une con lo de antes.
            self.records[next].turn = Some(opposite(&back));
            let Some(frame) = frames.next().filter(|_| !lost) else {
                return;
            };
            let here = frame.index;
            // Un cuadro anterior con pintura propia ya esta bien puesto.
            if !self.records[here].points.is_empty() {
                return;
            }
            self.records[here].turn = None;
            self.records[here].pose = turned(&pose, &back);
            self.records[here].shot = Some(shot);
            unseen += 1;
            if let Some(paint) = &frame.paint {
                let (back, look) = look_ahead(
                    &mut self.finder,
                    paint,
                    &self.marks,
                    self.video,
                    &optics,
                    &pose,
                    &turns,
                    same,
                    (SEARCH_PX + (0.4 * f64::from(unseen)).min(14.0)) * self.unit,
                );
                self.records[next].turn = back.map(|back| opposite(&back));
                let missing = look.is_missing() && !is_blurred(self.video, &pose, back);
                same = back;
                weak = if missing { weak + 1 } else { 0 };
                if look.is_good(self.unit) {
                    unseen = 0;
                }
                if weak >= LOST_FRAMES {
                    for record in &mut self.records[here..here + weak] {
                        record.points.clear();
                    }
                    lost = true;
                } else {
                    self.keep(here, look);
                    self.shots[shot].frames += 1;
                }
            }
            if unseen as usize > COAST_FRAMES {
                self.records[here].shot = None;
                return;
            }
            after = frame;
        }
    }

    /// Con mas cuadros, mejor se conoce la camara. Se repite cada vez que se duplican.
    fn refine_optics(&mut self, shot: usize, index: usize) {
        let frames = self.shots[shot].frames;
        if frames < 5 || !frames.is_multiple_of(5) || !(frames / 5).is_power_of_two() || frames > 320
        {
            return;
        }
        let keys = self.keyframes(shot, 24);
        let mut observed: Vec<Observed> = keys
            .iter()
            .map(|&key| Observed {
                pose: self.records[key].pose,
                points: evenly(self.records[key].points.clone(), 200),
            })
            .collect();
        let mut optics = self.shots[shot].optics;
        let mut prior = tracking_prior(self.shots[shot].center);
        if self.shots[shot].measures {
            prior = prior.with_size(self.marks.size(), SIZE_SIGMA_M);
        }
        let mut marks = self.marks.clone();
        fit_shared(
            &mut marks,
            self.video,
            &mut optics,
            &mut observed,
            &prior,
            0.8 * self.unit,
            6,
        );
        match measured(marks.size()).filter(|_| self.shots[shot].measures) {
            Some(geometry) => self.adopt(shot, geometry, optics),
            None => self.shots[shot].optics = optics,
        }
        let record = &self.records[index];
        if record.points.len() >= MINIMUM_POINTS {
            let pose = fit_pose(
                &self.marks,
                self.video,
                &optics,
                record.pose,
                &record.points,
                None,
                0.8 * self.unit,
            );
            self.records[index].pose = pose;
        }
    }

    /// Cuadros con pintura de sobra, repartidos por todo el plano.
    fn keyframes(&self, shot: usize, most: usize) -> Vec<usize> {
        let all: Vec<usize> = (0..self.records.len())
            .filter(|&i| {
                self.records[i].shot == Some(shot) && self.records[i].points.len() >= JUDGE_CUTS
            })
            .collect();
        if all.len() <= most {
            return all;
        }
        (0..most)
            .map(|i| all[i * (all.len() - 1) / (most - 1)])
            .collect()
    }

    /// Resuelve cada plano con todos sus cuadros a la vez.
    pub fn finish(mut self) -> TrackedPitch {
        let mut pitch = TrackedPitch {
            size: self.marks.size(),
            frames: vec![None; self.records.len()],
            shots: Vec::with_capacity(self.shots.len()),
        };
        let longest = |all: bool| {
            (0..self.shots.len())
                .filter(|&shot| all || self.shots[shot].measures)
                .max_by_key(|&shot| self.shots[shot].frames)
        };
        let measures = longest(false).map(|shot| (shot, SIZE_SIGMA_M)).or_else(|| {
            self.refines_size.then(|| longest(true)).flatten().map(|shot| (shot, SURVEYED_SIGMA_M))
        });
        if let Some((shot, sigma)) = measures {
            let (optics, size) = self.solve_optics(shot, sigma);
            if let Some(geometry) = measured(size) {
                self.adopt(shot, geometry, optics);
            }
            pitch.size = self.marks.size();
        }
        for shot in 0..self.shots.len() {
            let (optics, _) = self.solve_optics(shot, 0.0);
            pitch.shots.push(optics);
            let members: Vec<usize> = (0..self.records.len())
                .filter(|&i| self.records[i].shot == Some(shot))
                .collect();
            let before = self.shots[shot].optics;
            let mut chain: Vec<ChainFrame> = members
                .iter()
                .enumerate()
                .map(|(place, &i)| {
                    let record = &mut self.records[i];
                    let follows = place > 0 && members[place - 1] + 1 == i;
                    ChainFrame {
                        observed: Observed {
                            pose: rebased(
                                [&self.marks; 2],
                                self.video,
                                [&before, &optics],
                                record.pose,
                            ),
                            points: std::mem::take(&mut record.points),
                        },
                        turn: record.turn.filter(|_| follows),
                    }
                })
                .collect();
            fit_chain(
                &self.marks,
                self.video,
                &optics,
                &mut chain,
                SCALE_PX * self.unit,
                8,
            );
            let loose: Vec<bool> = chain
                .iter()
                .map(|ChainFrame { observed: Observed { pose, points }, .. }| {
                    let view = View::new(&self.marks, self.video, optics, *pose);
                    points.len() >= MINIMUM_POINTS
                        && typical_error(&view, points) > LOOSE_PX * self.unit
                })
                .collect();
            let sure = supported(&chain, &loose);
            let possible = self.is_possible(&optics);
            for ((frame, &i), sure) in chain.iter().zip(&members).zip(sure) {
                if sure && possible {
                    pitch.frames[i] = Some(self.output(shot, optics, frame, self.records[i].expected));
                }
            }
        }
        pitch
    }

    /// Camara, lente y cesped del plano con cuadros de todo su recorrido, y las medidas de la
    /// cancha si pueden cambiar (`size_sigma`).
    fn solve_optics(&self, shot: usize, size_sigma: f64) -> (ShotOptics, [f64; 2]) {
        let mut optics = self.shots[shot].optics;
        let mut marks = self.marks.clone();
        let mut observed: Vec<Observed> = self
            .keyframes(shot, KEYFRAMES)
            .iter()
            .map(|&key| Observed {
                pose: self.records[key].pose,
                points: evenly(self.records[key].points.clone(), 220),
            })
            .collect();
        if observed.is_empty() {
            return (optics, marks.size());
        }
        for frame in &mut observed {
            frame.pose = fit_pose(
                &self.marks,
                self.video,
                &optics,
                frame.pose,
                &frame.points,
                None,
                2.0 * self.unit,
            );
        }
        let [x, y, z] = optics.center;
        let prior = SharedPrior {
            expected: [x, y, z, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
            sigma: [20.0, 20.0, 20.0, 0.1, 0.1, 0.03, 0.03, 0.2, 0.2, 0.0, 0.0],
        }
        .with_size(marks.size(), size_sigma);
        for (scale, rounds) in [(1.5, 8), (SCALE_PX, 14)] {
            fit_shared(
                &mut marks,
                self.video,
                &mut optics,
                &mut observed,
                &prior,
                scale * self.unit,
                rounds,
            );
        }
        // Con pocos cuadros la solucion puede escaparse a un lugar o a una lente que no existen.
        if !self.is_possible(&optics) || optics.k.abs().max(optics.k2.abs()) > WILDEST_LENS {
            return (self.shots[shot].optics, self.marks.size());
        }
        (optics, marks.size())
    }

    fn output(
        &self,
        shot: usize,
        optics: ShotOptics,
        frame: &ChainFrame,
        expected: usize,
    ) -> TrackedFrame {
        let view = View::new(&self.marks, self.video, optics, frame.observed.pose);
        let mut errors: Vec<f64> = frame
            .observed
            .points
            .iter()
            .filter_map(|point| Some(view.row(point)?.residual.abs()))
            .collect();
        errors.sort_by(f64::total_cmp);
        let at = |part: f64| {
            errors
                .get(((errors.len() as f64 * part) as usize).min(errors.len().saturating_sub(1)))
                .copied()
                .unwrap_or(0.0)
        };
        let share = frame.observed.points.len() as f64 / expected.max(1) as f64;
        TrackedFrame {
            shot,
            homography: view.homography(),
            camera: view.camera(share.clamp(0.1, 1.0)),
            points: frame.observed.points.len(),
            expected,
            median_px: at(0.5),
            p95_px: at(0.95),
            alignment: alignment(&view, &frame.observed.points),
        }
    }
}

/// Pone la cancha de una camara ya conocida sobre la pintura de un solo cuadro, a partir de los
/// puntos de la red y de la cancha que sale de ellos.
pub fn settle_frame(
    image: &RgbImage<'_>,
    geometry: &FootballFieldGeometry,
    optics: ShotOptics,
    points: &[DecodedLandmark],
    homography: Option<[f64; 9]>,
) -> Option<[f64; 9]> {
    let video = ImageSize::new(image.width as u32, image.height as u32).ok()?;
    let mut tracker = ShotTracker::new(geometry, video, 1);
    tracker.step(image, &[], true);
    tracker.open_shot(optics);
    let strokes = PaintMap::new(&tracker.current);
    let sights = sights(points, geometry, tracker.unit);
    let (_, look) = tracker.lock_known(&strokes, &sights, homography, false)?;
    Some(View::new(&tracker.marks, video, optics, look.pose).homography())
}

/// Doce cifras por punto: la marca y su lugar en el video, con unas milesimas de pixel.
const PACKED: usize = 12;
const FINEST: f64 = 0xF_FFFF as f64;

fn packed(points: &[PaintPoint], video: ImageSize) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(points.len() * PACKED);
    for point in points {
        let place = |value: f32, size: u32| {
            (f64::from(value) / f64::from(size) * FINEST).round().clamp(0.0, FINEST) as u32
        };
        let (x, y) = (place(point.x, video.width), place(point.y, video.height));
        let _ = write!(out, "{:02x}{x:05x}{y:05x}", point.mark);
    }
    out
}

fn unpacked(text: &str, video: ImageSize) -> Option<Vec<PaintPoint>> {
    if !text.is_ascii() || !text.len().is_multiple_of(PACKED) {
        return None;
    }
    (0..text.len() / PACKED)
        .map(|i| {
            let part = |from: usize, to: usize| {
                u32::from_str_radix(&text[i * PACKED + from..i * PACKED + to], 16).ok()
            };
            let place = |value: u32, size: u32| (f64::from(value) / FINEST * f64::from(size)) as f32;
            let mark = part(0, 2).filter(|&mark| (mark as usize) < MARKS)?;
            Some(PaintPoint {
                mark: mark as u8,
                x: place(part(2, 7)?, video.width),
                y: place(part(7, 12)?, video.height),
            })
        })
        .collect()
}

/// Aplica a una pose el giro medido con el fondo.
fn turned(pose: &Pose, turn: &Turn) -> Pose {
    Pose {
        rotation: compose(&turn.rotation, &pose.rotation),
        log_focal: pose.log_focal + turn.zoom,
    }
}

pub(super) fn plain_optics(center: [f64; 3]) -> ShotOptics {
    ShotOptics {
        center,
        k: 0.0,
        k2: 0.0,
        principal: [0.0; 2],
        crown: [0.0; 2],
    }
}

/// Mientras se sigue el plano solo se afinan la posicion de la camara y la lente.
fn tracking_prior(center: [f64; 3]) -> SharedPrior {
    let mut sigma = [0.0; SHARED];
    sigma[..4].copy_from_slice(&[8.0, 8.0, 4.0, 0.06]);
    let mut expected = [0.0; SHARED];
    expected[..3].copy_from_slice(&center);
    // Sin margen, el tamano de la cancha no se toca.
    SharedPrior { expected, sigma }
}

/// Una cancha de estas medidas, si las hay asi.
pub(super) fn measured([length, width]: [f64; 2]) -> Option<FootballFieldGeometry> {
    (LENGTHS_M.contains(&length) && WIDTHS_M.contains(&width))
        .then(|| FootballFieldGeometry::new(length, width).ok())
        .flatten()
}

pub(super) fn typical_error(view: &View<'_>, points: &[PaintPoint]) -> f64 {
    let mut errors: Vec<f64> = points
        .iter()
        .filter_map(|point| Some(view.row(point)?.residual.abs()))
        .collect();
    if errors.is_empty() {
        return f64::INFINITY;
    }
    let middle = errors.len() / 2;
    *errors.select_nth_unstable_by(middle, f64::total_cmp).1
}

/// Busca la pintura desde una pose esperada y la ajusta.
fn look(
    finder: &mut PaintFinder,
    frame: &PaintFrame,
    marks: &FieldMarks,
    video: ImageSize,
    optics: &ShotOptics,
    predicted: Pose,
    radius: f64,
) -> Look {
    let unit = (f64::from(video.height) / 720.0).max(1.0);
    let near = SEARCH_PX * unit;
    let hold = pose_weight(video, &predicted, HOLD_PX * unit);
    let mut pose = predicted;
    let mut radius = radius.max(near);
    loop {
        let found = finder.find(frame, &View::new(marks, video, *optics, pose), radius);
        if found.points.len() >= MINIMUM_POINTS {
            let scale = (radius / 6.0).max(0.8 * unit);
            let expected = Some((&predicted, hold));
            pose = fit_pose(marks, video, optics, pose, &found.points, expected, scale);
            if radius > near {
                radius = near;
                continue;
            }
        }
        let view = View::new(marks, video, *optics, pose);
        return Look {
            pose,
            error_px: typical_error(&view, &found.points),
            points: found.points,
            expected: found.expected,
        };
    }
}

/// Busca la pintura desde el cuadro de al lado, con el giro de `turns` que mejor la encuentra.
///
/// Con la imagen movida de un paneo el fondo puede medirse mal: si no aparece donde deberia, se
/// prueba tambien si la camara sigue girando como venia (`same`). Ese giro no esta medido, asi que
/// no se devuelve.
#[allow(clippy::too_many_arguments)]
fn look_ahead(
    finder: &mut PaintFinder,
    frame: &PaintFrame,
    marks: &FieldMarks,
    video: ImageSize,
    optics: &ShotOptics,
    beside: &Pose,
    turns: &[Turn],
    same: Option<Turn>,
    radius: f64,
) -> (Option<Turn>, Look) {
    let unit = (f64::from(video.height) / 720.0).max(1.0);
    let mut best: Option<(Option<Turn>, Look)> = None;
    let measured = turns.iter().map(|turn| (Some(*turn), turned(beside, turn), radius));
    let still = turns.is_empty().then_some((None, *beside, radius));
    let going = same.map(|turn| (None, turned(beside, &turn), radius.max(14.0 * unit)));
    for (turn, predicted, radius) in measured.chain(still).chain(going) {
        let look = look(finder, frame, marks, video, optics, predicted, radius);
        let good = look.is_good(unit);
        if best.as_ref().is_none_or(|(_, old)| look.merit(unit) > old.merit(unit)) {
            best = Some((turn, look));
        }
        if good {
            break;
        }
    }
    best.expect("hay al menos una mirada")
}

/// En un paneo rapido la pintura sale movida y puede no encontrarse, pero no es senal de haber
/// perdido la cancha si el fondo dice cuanto giro la camara.
fn is_blurred(video: ImageSize, pose: &Pose, turn: Option<Turn>) -> bool {
    turn.is_some_and(|turn| {
        let [x, y, _] = rotation_vector(&turn.rotation);
        let unit = (f64::from(video.height) / 720.0).max(1.0);
        let focal_px = pose.log_focal.exp() * f64::from(video.width) / 2.0;
        turn.support >= SURE_TURN && x.hypot(y) * focal_px >= BLUR_PX * unit
    })
}

fn opposite(turn: &Turn) -> Turn {
    Turn {
        rotation: transpose(&turn.rotation),
        zoom: -turn.zoom,
        support: turn.support,
        log_focal: turn.log_focal + turn.zoom,
    }
}

/// Hasta `most` puntos, repartidos por igual en todas las marcas.
fn evenly(points: Vec<PaintPoint>, most: usize) -> Vec<PaintPoint> {
    if points.len() <= most {
        return points;
    }
    (0..most).map(|i| points[i * points.len() / most]).collect()
}

/// La misma imagen de la cancha con otras medidas y otra camara (las de antes y las de despues):
/// el giro y el zoom compensan.
pub(super) fn rebased(
    [marks, new_marks]: [&FieldMarks; 2],
    video: ImageSize,
    [before, after]: [&ShotOptics; 2],
    pose: Pose,
) -> Pose {
    let view = View::new(marks, video, *before, pose);
    let (width, height) = (f64::from(video.width), f64::from(video.height));
    let mut points = Vec::new();
    for (id, mark) in marks.marks.iter().enumerate() {
        for step in 0..12 {
            let Some([x, y]) = view.project(mark.at((f64::from(step) + 0.5) / 12.0).0) else {
                continue;
            };
            if (-0.5 * width..1.5 * width).contains(&x) && (-0.5 * height..1.5 * height).contains(&y)
            {
                points.push(PaintPoint {
                    mark: id as u8,
                    x: x as f32,
                    y: y as f32,
                });
            }
        }
    }
    if points.len() < 6 {
        return pose;
    }
    fit_pose(new_marks, video, after, pose, &points, None, width)
}

/// Cuadros con pintura propia o unidos a uno que la tiene por el movimiento del fondo. Los
/// `loose` tienen pintura, pero la cancha no quedo sobre ella.
fn supported(chain: &[ChainFrame], loose: &[bool]) -> Vec<bool> {
    let painted: Vec<bool> = chain
        .iter()
        .zip(loose)
        .map(|(frame, loose)| !loose && frame.observed.points.len() >= MINIMUM_POINTS)
        .collect();
    let linked = |i: usize| chain[i].turn.is_some_and(|turn| turn.support >= SURE_TURN);
    let mut sure = painted.clone();
    let mut since = COAST_FRAMES;
    for i in 0..chain.len() {
        since = match (painted[i], i > 0 && linked(i)) {
            (true, _) => 0,
            (false, true) => since + 1,
            (false, false) => COAST_FRAMES,
        };
        sure[i] |= since < COAST_FRAMES;
    }
    since = COAST_FRAMES;
    for i in (0..chain.len()).rev() {
        since = match (painted[i], i + 1 < chain.len() && linked(i + 1)) {
            (true, _) => 0,
            (false, true) => since + 1,
            (false, false) => COAST_FRAMES,
        };
        sure[i] |= since < COAST_FRAMES;
    }
    for (sure, loose) in sure.iter_mut().zip(loose) {
        *sure &= !loose;
    }
    sure
}

/// Separacion en metros entre la cancha y la pintura, por marca.
fn alignment(view: &View<'_>, points: &[PaintPoint]) -> Option<LineAlignment> {
    let mut by_mark: [Vec<f64>; MARKS] = std::array::from_fn(|_| Vec::new());
    for point in points {
        if let Some(offset) = view.offset_m(point) {
            by_mark[usize::from(point.mark)].push(offset);
        }
    }
    let typical: Vec<f64> = by_mark
        .iter_mut()
        .filter(|offsets| offsets.len() >= 6)
        .map(|offsets| {
            let middle = offsets.len() / 2;
            *offsets.select_nth_unstable_by(middle, f64::total_cmp).1
        })
        .collect();
    (typical.len() >= 3).then(|| LineAlignment {
        mean_m: typical.iter().sum::<f64>() / typical.len() as f64,
        worst_line_m: typical.iter().copied().fold(0.0, f64::max),
        lines: typical.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::super::paint::tests::{VIDEO, marks, optics, paint};
    use super::super::shot_camera::level_pose;
    use super::super::{GroundSurface, Lens, VideoPointPixels};
    use super::*;

    fn looking(target: [f64; 2], focal: f64) -> Pose {
        level_pose(optics().center, target, focal)
    }

    fn view(marks: &FieldMarks, pose: Pose) -> View<'_> {
        View::new(marks, VIDEO, optics(), pose)
    }

    /// Un partido inventado: sabe lo que se ve en cada cuadro.
    struct Match {
        tracker: ShotTracker,
        marks: FieldMarks,
        poses: Vec<Pose>,
    }

    impl Match {
        fn new() -> Self {
            Self::on(marks())
        }

        /// En otra cancha, sin que nadie avise.
        fn on(marks: FieldMarks) -> Self {
            let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
            Self {
                tracker: ShotTracker::new(&geometry, VIDEO, 40),
                marks,
                poses: Vec::new(),
            }
        }

        /// El cuadro siguiente, con el fondo seguido desde el anterior si no hay corte.
        fn show(&mut self, pose: Pose, picture: &[u8], cut: bool) -> bool {
            let mut matches = Vec::new();
            if let Some(&previous) = self.poses.last().filter(|_| !cut) {
                let [before, after] = [previous, pose].map(|pose| view(&self.marks, pose));
                for i in 0..160 {
                    let p = [f64::from(i % 16) * 9.0 - 15.0, f64::from(i / 16) * 10.0 - 20.0];
                    if let (Some(a), Some(b)) = (before.project(p), after.project(p)) {
                        let inside = |[x, y]: [f64; 2]| {
                            (0.0..1280.0).contains(&x) && (0.0..720.0).contains(&y)
                        };
                        if inside(a) && inside(b) {
                            matches.push((a.map(|v| v as f32), b.map(|v| v as f32)));
                        }
                    }
                }
            }
            self.poses.push(pose);
            let image = RgbImage {
                data: picture,
                width: VIDEO.width as usize,
                height: VIDEO.height as usize,
            };
            self.tracker.step(&image, &matches, cut)
        }

        fn film(&mut self, pose: Pose, cut: bool) -> bool {
            let picture = paint(&self.marks, optics(), pose, None);
            self.show(pose, &picture, cut)
        }

        /// Donde queda en el video un punto de la cancha encontrada, con lo que se guarda en el
        /// archivo: homografia, lente y bombeo.
        fn drawn(&self, pitch: &TrackedPitch, index: usize, field: [f64; 2]) -> [f64; 2] {
            let found = pitch.frames[index].as_ref().expect("cuadro con cancha");
            let shot = pitch.shots[found.shot];
            let geometry = FootballFieldGeometry::new(pitch.size[0], pitch.size[1]).unwrap();
            let [x, y] = GroundSurface::new(shot.center, shot.crown, &geometry).flatten(field);
            let homography = Homography {
                field_to_video: found.homography,
            };
            let ideal = homography.project(super::super::FieldPointMeters { x, y }).unwrap();
            let seen = Lens::with_terms(shot.k, shot.k2, VIDEO)
                .distort(VideoPointPixels { x: ideal.x, y: ideal.y });
            [seen.x, seen.y]
        }

        /// Puntos de las marcas que se ven en un cuadro: en la cancha y en el video.
        fn visible(&self, index: usize) -> Vec<([f64; 2], [f64; 2])> {
            let truth = view(&self.marks, self.poses[index]);
            let fields = self
                .marks
                .marks
                .iter()
                .flat_map(|mark| (0..=4).map(|step| mark.at(f64::from(step) / 4.0).0));
            fields
                .filter_map(|field| Some((field, truth.project(field)?)))
                .filter(|(_, [x, y])| (0.0..1280.0).contains(x) && (0.0..720.0).contains(y))
                .collect()
        }

        /// Lo mas que se separa la cancha encontrada de la real en un cuadro (px).
        fn gap(&self, pitch: &TrackedPitch, index: usize) -> f64 {
            self.visible(index).into_iter().fold(0.0, |worst, (field, [x, y])| {
                let [u, v] = self.drawn(pitch, index, field);
                worst.max((u - x).hypot(v - y))
            })
        }

        fn finish(&mut self) -> TrackedPitch {
            let geometry = self.tracker.geometry.clone();
            std::mem::replace(&mut self.tracker, ShotTracker::new(&geometry, VIDEO, 1)).finish()
        }
    }

    #[test]
    fn sigue_un_paneo_y_completa_lo_que_paso_antes_de_encontrar_la_cancha() {
        let mut game = Match::new();
        for i in 0..10 {
            let t = f64::from(i);
            let pose = looking([22.0 + 1.6 * t, 34.0], 2.3 - 0.02 * t);
            let followed = game.film(pose, i == 0);
            assert_eq!(followed, i > 3, "cuadro {i}");
            if i == 3 {
                // La red da la cancha con unos pixeles de error.
                let rough = view(&game.marks, pose.moved([0.002, -0.002, 0.001, 0.01]));
                assert!(game.tracker.anchor(rough.homography()));
            }
        }
        let pitch = game.finish();
        assert_eq!(pitch.shots.len(), 1);
        for i in 0..10 {
            let gap = game.gap(&pitch, i);
            assert!(gap < 0.5, "cuadro {i}: {gap} px");
        }
    }

    #[test]
    fn una_camara_de_partido_esta_sobre_el_cesped_y_no_muy_lejos() {
        let game = Match::new();
        let possible = |center| game.tracker.is_possible(&plain_optics(center));
        assert!(possible([52.5, 110.0, -18.0]));
        assert!(possible([40.0, 71.0, -4.0]));
        // La que se colo en una jugada real, una enterrada y una en otro barrio.
        assert!(!possible([79.2, 70.1, -0.18]));
        assert!(!possible([52.5, 110.0, 18.0]));
        assert!(!possible([52.5, 600.0, -60.0]));
    }

    #[test]
    fn no_guarda_un_cuadro_que_no_cae_sobre_su_pintura() {
        let mut game = Match::new();
        for i in 0..7 {
            let pose = looking([22.0 + 1.6 * f64::from(i), 34.0], 2.3);
            let followed = game.film(pose, i == 0);
            if i == 0 {
                assert!(game.tracker.anchor(view(&game.marks, pose).homography()));
            } else {
                assert!(followed, "cuadro {i}");
            }
        }
        for (i, point) in game.tracker.records[3].points.iter_mut().enumerate() {
            point.y += if i % 2 == 0 { 12.0 } else { -12.0 };
        }
        let pitch = game.finish();
        let found: Vec<bool> = pitch.frames.iter().map(Option::is_some).collect();
        assert_eq!(found, [true, true, true, false, true, true, true]);
        assert!(game.gap(&pitch, 4) < 0.5);
    }

    #[test]
    fn despues_de_un_corte_reconoce_la_cancha_por_sus_lineas() {
        let mut game = Match::new();
        let first = looking([24.0, 34.0], 2.3);
        game.film(first, true);
        assert!(game.tracker.anchor(view(&game.marks, first).homography()));
        assert!(game.film(looking([25.0, 34.0], 2.3), false));
        assert!(!game.film(looking([88.0, 32.0], 2.5), true));
        assert!(game.tracker.recognize(&[]));
        assert!(game.film(looking([87.0, 32.0], 2.5), false));
        let pitch = game.finish();
        assert_eq!(pitch.shots.len(), 2);
        let shots: Vec<_> = pitch.frames.iter().flatten().map(|frame| frame.shot).collect();
        assert_eq!(shots, [0, 0, 1, 1]);
        for i in 0..4 {
            let gap = game.gap(&pitch, i);
            assert!(gap < 1.0, "cuadro {i}: {gap} px");
        }
    }

    #[test]
    fn suelta_la_cancha_cuando_deja_de_verse_la_pintura() {
        let grass = [70_u8, 120, 60].repeat(1280 * 720);
        let mut game = Match::new();
        let pose = looking([24.0, 34.0], 2.3);
        game.film(pose, true);
        assert!(game.tracker.anchor(view(&game.marks, pose).homography()));
        let lost = (0..LOST_FRAMES + 2).position(|_| !game.show(pose, &grass, false));
        assert_eq!(lost, Some(LOST_FRAMES - 1));
        assert!(!game.tracker.recognize(&[]));
        assert!(!game.tracker.anchor(view(&game.marks, pose).homography()));
        // Al volver a verse, la misma camara sigue en el mismo plano.
        game.film(pose, false);
        assert!(game.tracker.anchor(view(&game.marks, pose).homography()));
        assert_eq!(game.finish().shots.len(), 1);
    }

    #[test]
    fn retoma_a_medias_y_llega_a_lo_mismo() {
        // Un paneo que pierde la cancha a la mitad y la vuelve a encontrar.
        let grass = [70_u8, 120, 60].repeat(1280 * 720);
        let film = |game: &mut Match, frames: std::ops::Range<usize>| {
            for i in frames {
                let pose = looking([24.0 + i as f64, 34.0], 2.3);
                if (6..14).contains(&i) {
                    game.show(pose, &grass, i == 0);
                } else {
                    game.film(pose, i == 0);
                }
                if i == 1 || i == 15 {
                    game.tracker.anchor(view(&game.marks, pose).homography());
                }
            }
        };
        let mut whole = Match::new();
        film(&mut whole, 0..20);
        let mut first = Match::new();
        film(&mut first, 0..4);
        let (start, states) = (first.tracker.settled(), [first.tracker.save(0)]);
        assert_eq!((start, states[0].len()), (4, 4));
        film(&mut first, 4..13);
        // Sin cancha desde el cuadro 6: solo lo anterior esta firme.
        let settled = first.tracker.settled();
        assert!((6..13).contains(&settled), "{settled}");
        let states = [&states[0], &first.tracker.save(start)];
        let text = serde_json::to_string(&states).unwrap();
        let states: Vec<TrackerState> = serde_json::from_str(&text).unwrap();
        let mut second = Match::new();
        assert!(states.iter().all(|state| second.tracker.restore(state)));
        assert_eq!(second.tracker.len(), settled);
        second.poses = first.poses[..settled].to_vec();
        film(&mut second, settled..20);
        let (at_once, resumed) = (whole.finish(), second.finish());
        assert_eq!(at_once.shots.len(), resumed.shots.len());
        for i in 0..20 {
            for (field, _) in whole.visible(i) {
                let [[x, y], [u, v]] = [&at_once, &resumed].map(|pitch| whole.drawn(pitch, i, field));
                let gap = (x - u).hypot(y - v);
                assert!(gap < 0.1, "cuadro {i}: {gap} px");
            }
        }
        // Con un hueco en el medio o roto no se usa; el mismo trozo dos veces no estorba.
        let mut other = Match::new();
        assert!(!other.tracker.restore(&states[1]) && other.tracker.is_empty());
        assert!([0, 1, 1].iter().all(|&i| other.tracker.restore(&states[i])));
        assert_eq!(other.tracker.len(), settled);
        let broken = text.replacen("\"q\":\"0", "\"q\":\"z", 1);
        let broken: Vec<TrackerState> = serde_json::from_str(&broken).unwrap();
        assert!(broken.iter().any(|state| !Match::new().tracker.restore(state)));
    }

    #[test]
    fn descubre_cuanto_mide_la_cancha() {
        // Del circulo central al area, sin lineas a la vista a mitad de camino. Con las medidas de
        // siempre el area queda a dos metros de donde se la espera.
        let size = [101.0, 71.5];
        let grass = [70_u8, 120, 60].repeat(1280 * 720);
        let mut game = Match::on(FieldMarks::of_size(size));
        for i in 0..32 {
            let pose = looking([50.0 + 1.4 * f64::from(i.min(26)), 40.0], 2.0);
            let hidden = (11..19).contains(&i);
            let followed = if hidden {
                game.show(pose, &grass, false)
            } else {
                game.film(pose, i == 0)
            };
            assert!(followed || i == 0 || hidden || i == 19, "cuadro {i}");
            if !followed {
                assert_eq!(game.tracker.recognize(&[]), !hidden, "cuadro {i}");
            }
        }
        let near = |[length, width]: [f64; 2]| {
            (length - size[0]).abs() < 0.3 && (width - size[1]).abs() < 0.3
        };
        assert!(near(game.tracker.marks.size()), "{:?}", game.tracker.marks.size());

        // Lo que se guarda para retomar otro dia trae las medidas.
        let mut resumed = Match::on(FieldMarks::of_size(size));
        assert!(resumed.tracker.restore(&game.tracker.save(0)));
        assert_eq!(resumed.tracker.geometry(), game.tracker.geometry());

        let pitch = game.finish();
        assert!(near(pitch.size), "{:?}", pitch.size);
        assert_eq!(pitch.shots.len(), 1);
        let found = FieldMarks::of_size(pitch.size);
        for (i, &pose) in game.poses.iter().enumerate() {
            let truth = view(&game.marks, pose);
            // Los que no tienen lineas se apoyan en el fondo, de un lado y del otro.
            let most = if (11..19).contains(&i) { 1.0 } else { 0.2 };
            for (real, ours) in game.marks.marks.iter().zip(&found.marks) {
                for part in [0.0, 0.25, 0.5, 0.75, 1.0] {
                    let Some([x, y]) = truth.project(real.at(part).0) else {
                        continue;
                    };
                    if (0.0..1280.0).contains(&x) && (0.0..720.0).contains(&y) {
                        let [u, v] = game.drawn(&pitch, i, ours.at(part).0);
                        let gap = (u - x).hypot(v - y);
                        assert!(gap < most, "cuadro {i}: {gap} px");
                    }
                }
            }
        }
    }

    #[test]
    fn el_clip_afina_las_medidas_del_recorrido() {
        // El recorrido previo dijo 105 x 71 y la cancha mide un poco menos: no estorba para
        // seguirla, pero las lineas quedan corridas. Un clip corto se acerca a la medida real sin
        // alejarse de la que dio todo el partido.
        let size = [104.6, 70.7];
        let surveyed = FootballFieldGeometry::new(105.0, 71.0).unwrap();
        let [asked, refined] = [false, true].map(|refine| {
            let mut game = Match::on(FieldMarks::of_size(size));
            game.tracker = ShotTracker::new(&surveyed, VIDEO, 16).refine_size(refine);
            for i in 0..16 {
                let pose = looking([44.0 + 2.8 * f64::from(i), 26.0], 1.7);
                let followed = game.film(pose, i == 0);
                assert!(followed || i == 0 && game.tracker.recognize(&[]), "cuadro {i}");
            }
            let pitch = game.finish();
            let worst = (0..16).map(|i| {
                game.visible(i).into_iter().fold(0.0, |worst: f64, (field, [x, y])| {
                    // El mismo punto de la cancha, en las medidas encontradas.
                    let field = std::array::from_fn(|side| field[side] * pitch.size[side] / size[side]);
                    let [u, v] = game.drawn(&pitch, i, field);
                    worst.max((u - x).hypot(v - y))
                })
            });
            (pitch.size, worst.fold(0.0, f64::max))
        });
        assert_eq!(asked.0, [105.0, 71.0]);
        for side in 0..2 {
            let moved = asked.0[side] - refined.0[side];
            assert!(moved > 0.05 && moved < 0.2, "{refined:?}");
        }
        assert!(refined.1 < 0.8 * asked.1, "{asked:?} {refined:?}");
    }

    #[test]
    fn la_pintura_desmiente_una_cancha_equivocada() {
        let mut game = Match::new();
        let pose = looking([80.0, 34.0], 2.4);
        game.film(pose, true);
        let truth = view(&game.marks, pose).homography();
        assert!(!game.tracker.denies(truth));
        // Un poco corrida todavia es la misma cancha.
        let near = view(&game.marks, pose.moved([0.002, -0.001, 0.0, 0.0])).homography();
        assert!(!game.tracker.denies(near));
        let wrong = view(&game.marks, looking([66.0, 30.0], 2.4)).homography();
        assert!(game.tracker.denies(wrong));
    }

    #[test]
    fn una_correccion_a_mano_descarta_lo_seguido_antes() {
        let mut game = Match::new();
        for i in 0..4 {
            let pose = looking([24.0 + f64::from(i), 34.0], 2.3);
            game.film(pose, i == 0);
            if i == 0 {
                assert!(game.tracker.anchor(view(&game.marks, pose).homography()));
            }
        }
        game.tracker.restart();
        assert!(game.tracker.needs_anchor() && (0..4).all(|i| !game.tracker.has_pitch(i)));
        let pose = *game.poses.last().unwrap();
        assert!(game.tracker.anchor(view(&game.marks, pose).homography()));
        assert!(game.film(pose, false));
        let shots: Vec<_> = game.finish().frames.iter().map(Option::is_some).collect();
        assert_eq!(shots, [false, false, false, true, true]);
    }

    #[test]
    fn mejora_un_cuadro_suelto_con_la_camara_de_su_plano() {
        let (marks, pose) = (marks(), looking([80.0, 34.0], 2.4));
        let picture = paint(&marks, optics(), pose, None);
        let image = RgbImage {
            data: &picture,
            width: VIDEO.width as usize,
            height: VIDEO.height as usize,
        };
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let truth = view(&marks, pose).homography();
        let rough = view(&marks, pose.moved([0.004, -0.003, 0.0, 0.01])).homography();
        let found = settle_frame(&image, &geometry, optics(), &[], Some(rough)).unwrap();
        let at = |h: [f64; 9]| {
            let point = super::super::FieldPointMeters { x: 88.5, y: 34.0 };
            Homography { field_to_video: h }.project(point).unwrap()
        };
        let [found, rough, truth] = [found, rough, truth].map(at);
        let gap = |a: VideoPointPixels| (a.x - truth.x).hypot(a.y - truth.y);
        assert!(gap(rough) > 3.0 && gap(found) < 0.3, "{} {}", gap(rough), gap(found));
    }

    #[test]
    fn no_fija_una_cancha_puesta_en_otro_lado() {
        let mut game = Match::new();
        let pose = looking([80.0, 34.0], 2.4);
        game.film(pose, true);
        // El area chica donde va la grande, y el area corrida quince metros.
        for wrong in [looking([80.0, 34.0], 4.6), looking([64.0, 30.0], 2.4)] {
            assert!(!game.tracker.anchor(view(&game.marks, wrong).homography()));
        }
        assert!(game.tracker.needs_anchor() && game.tracker.homography().is_none());
        assert!(game.tracker.anchor(view(&game.marks, pose).homography()));
    }
}
