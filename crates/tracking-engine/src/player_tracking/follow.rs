//! Seguimiento de pocos jugadores elegidos (el «Tracking de Jugadores» de Metrica,
//! sin OpenCV): desde la caja que dio el usuario, cuadro a cuadro.
//!
//! Por jugador, en cada cuadro:
//! 1. Predice la caja con su filtro de Kalman y el movimiento de la cámara.
//! 2. Busca personas con el detector solo en un recorte alrededor de la predicción
//!    (`CROP_HEIGHTS` alturas de cuerpo): ampliado a 416 px, un jugador lejano se ve grande
//!    y la pasada es barata.
//! 3. Elige la detección que mejor coincide con la predicción (distancia de los pies en
//!    alturas de cuerpo, tamaño parecido), con su color de camiseta y con su imagen del
//!    cuadro anterior (postura, pantalón, piel: distingue a dos compañeros pegados).
//! 4. **Si duda** entre dos personas parecidas (compañeros juntos, uno encima de otro), no
//!    elige a ciegas ni se detiene enseguida: sigue a todos los candidatos («hipótesis») hasta
//!    que se separan y entonces decide mirando lo que pasó (la ventaja de no ir en vivo como
//!    Metrica): quién siguió la dirección y velocidad que traía, quién se parece más en color
//!    e imagen. El tramo del cruce se completa con el camino del elegido.
//! 5. Solo si después de separarse siguen igual de parecidos, o no se separan en
//!    `AMBIGUITY_FRAMES`, **se detiene** en el cuadro donde empezó la duda y avisa. Si no lo
//!    encuentra durante `LOST_FRAMES` cuadros, se detiene como perdido.

use super::appearance::{self, GrassColor, RgbImage, Signature};
use super::camera::CameraEstimator;
use super::detector::{Detection, DetectorError, YoloxDetector};
use super::geometry::BoxPx;
use super::kalman::BoxKalman;

/// Lado del recorte, en alturas de cuerpo (Metrica busca en 3× la caja).
const CROP_HEIGHTS: f64 = 4.0;
/// Recorte mínimo en píxeles (jugadores muy chicos).
const CROP_MIN: f64 = 96.0;
/// Distancia máxima de los pies a la predicción, en alturas de cuerpo.
const MAX_DISTANCE: f64 = 0.9;
/// Alto de la detección respecto del jugador: fuera de este rango no es él.
const SIZE_RANGE: (f64, f64) = (0.6, 1.6);
/// Parecido mínimo de la camiseta (Bhattacharyya) para aceptar una detección.
const MIN_SIMILARITY: f64 = 0.45;
/// Cuadros seguidos sin encontrarlo para darlo por perdido.
const LOST_FRAMES: usize = 3;
/// Si la segunda candidata cuesta menos que esto más que la mejor, es una duda.
const DOUBT_MARGIN: f64 = 0.12;
/// Dos personas parecidas a menos de esto (alturas de cuerpo) de la predicción: duda.
const DOUBT_DISTANCE: f64 = 0.5;
/// Diferencia mínima de distancia a la predicción (alturas) para que no sea duda.
const DOUBT_SEPARATION: f64 = 0.25;
/// Si la imagen de la mejor se parece al cuadro anterior esto más que la otra, no hay duda.
const TEMPLATE_CLEAR: f64 = 0.15;
/// Caja más ancha que esto por el ancho habitual del jugador: abarca a dos personas.
const MERGED_WIDTH: f64 = 1.5;
/// Otra persona que se solapa con la caja elegida (IoU en este rango): alguien encima.
const OVERLAP_IOU: (f64, f64) = (0.15, 0.7);
/// Cuánto se actualiza la firma de color con cada caja nueva.
const SIGNATURE_BLEND: f32 = 0.1;
/// Equipo fijo (como XFlagCV): una caja solo es del jugador si su camiseta se parece a la
/// de su equipo al menos esto más que a la del rival (coeficiente de Bhattacharyya).
const TEAM_MARGIN: f64 = 0.1;
/// Si los colores medios de los dos equipos se parecen más que esto, no se distinguen por
/// color y la regla no se aplica (se confía en el resto).
const TEAM_SEPARATION: f64 = 0.8;
/// Jugadores mínimos por equipo en el primer cuadro para fiarse de su color.
const TEAM_MIN_MEMBERS: usize = 3;
/// Cuánto se actualiza la imagen del jugador con cada caja nueva.
const PATCH_BLEND: f32 = 0.3;
/// Sin nadie a menos de esto (alturas de cuerpo), el jugador está solo: se detecta un cuadro
/// de cada dos (en el otro vale la predicción).
const ALONE_DISTANCE: f64 = 1.5;
/// Peso de la diferencia de imagen en el costo.
const TEMPLATE_WEIGHT: f64 = 0.5;
/// Imagen del jugador: muestras a lo ancho y a lo alto de la caja.
const PATCH_W: usize = 8;
const PATCH_H: usize = 16;

/// Hipótesis a la vez como máximo durante una duda.
const MAX_HYPOTHESES: usize = 4;
/// Cuadros sin encontrar a una hipótesis para descartarla (tapada del todo).
const HYPOTHESIS_LOST_FRAMES: usize = 12;
/// Cuadros seguidos con las hipótesis separadas para decidir.
const SEPARATE_FRAMES: usize = 3;
/// Separación de los pies (alturas de cuerpo) para que dos hipótesis cuenten como separadas.
const SEPARATE_DISTANCE: f64 = 0.6;
/// Cuadros como máximo en duda (≈ 2,5 s a 12,5 cps): si no se resuelve, se detiene.
const AMBIGUITY_FRAMES: usize = 31;
/// Cuadros del camino de cada hipótesis para medir su dirección y velocidad.
const MOTION_FRAMES: usize = 6;
/// Peso de la diferencia de velocidad (alturas por cuadro) al decidir.
const MOTION_WEIGHT: f64 = 4.0;
/// Diferencia mínima de puntaje entre la mejor hipótesis y la segunda para decidir.
const DECIDE_MARGIN: f64 = 0.15;
/// Por debajo de esta diferencia la decisión queda marcada «revisar».
const REVIEW_MARGIN: f64 = 0.35;

/// Un jugador a seguir, con su caja en el primer cuadro (píxeles del video).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FollowTarget {
    pub id: u32,
    pub bbox: BoxPx,
}

/// Por qué se dejó de seguir a un jugador.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopReason {
    /// No se lo encontró durante varios cuadros (tapado o fuera de la imagen).
    Lost,
    /// Dos personas parecidas que no se pudieron distinguir: podría cambiar de persona.
    Doubt,
}

/// Lo que pasó con un jugador en un cuadro.
#[derive(Debug, Clone, PartialEq)]
pub enum FollowResult {
    /// Encontrado en esta caja.
    Found(BoxPx),
    /// No encontrado en este cuadro, o en duda (todavía se lo busca).
    Missing,
    /// Se resolvió una duda: sus cajas desde que empezó (cuadro, caja), incluido este cuadro.
    /// `review`: la decisión fue ajustada y conviene revisarla.
    Decided { frames: Vec<(usize, BoxPx)>, review: bool },
    /// Se dejó de seguir (no se lo buscará más); `frame`: cuadro desde el que no hay datos fiables.
    Stopped { reason: StopReason, frame: usize },
}

/// Imagen chica del jugador (RGB normalizado) para compararla de un cuadro a otro.
type Patch = Vec<f32>;

#[derive(Clone)]
struct Hypothesis {
    kalman: BoxKalman,
    /// Cajas encontradas desde que empezó la duda.
    path: Vec<(usize, BoxPx)>,
    /// Costo de la candidata con la que empezó (distancia a la predicción y parecido).
    entry_cost: f64,
    missed: usize,
    /// Encontrada en el cuadro actual.
    found: bool,
}

struct Ambiguity {
    since: usize,
    hypotheses: Vec<Hypothesis>,
    separated: usize,
    /// Imagen y firma del jugador antes de la duda (no se aprenden de nadie mientras dura).
    patch: Patch,
    signature: Signature,
    /// Velocidad de los pies antes de la duda (píxeles por cuadro).
    velocity: [f64; 2],
}

/// Colores medios de los equipos en el primer cuadro: el del jugador y el rival.
#[derive(Debug, Clone, Copy)]
struct Teams {
    own: Signature,
    rival: Signature,
}

struct Player {
    id: u32,
    kalman: BoxKalman,
    signature: Signature,
    /// Camiseta en la caja que dio el usuario (no se aprende de nadie).
    initial: Signature,
    teams: Option<Teams>,
    patch: Patch,
    height: f64,
    width: f64,
    missed: usize,
    active: bool,
    /// Pies en los últimos cuadros encontrados (para su velocidad).
    recent: Vec<(usize, [f64; 2])>,
    ambiguity: Option<Ambiguity>,
    /// Nadie cerca en la última detección.
    alone: bool,
    /// En el cuadro anterior no se detectó (se usó la predicción).
    skipped: bool,
}

/// Región del cuadro donde buscar (x0, y0, ancho, alto).
type Region = (usize, usize, usize, usize);

/// Qué necesita cada jugador en un cuadro antes de detectar.
enum Plan {
    /// Está solo y en el cuadro anterior se detectó: vale la predicción.
    Skip(BoxPx),
    /// Buscar en esta región (`None`: fuera de la imagen).
    Search(Option<Region>),
}

/// Una detección candidata con su costo.
#[derive(Debug, Clone, Copy)]
struct Scored {
    cost: f64,
    bbox: BoxPx,
    distance: f64,
    template: f64,
}

/// Sigue a los jugadores elegidos desde el primer cuadro.
pub struct Follower {
    detector: YoloxDetector,
    camera: CameraEstimator,
    grass: Option<GrassColor>,
    players: Vec<Player>,
    frame: usize,
    /// `TOBBY_SEGUIR_DEPURAR`: escribe el margen de equipo de cada caja aceptada.
    debug: bool,
    /// `TOBBY_SEGUIR_SIN_SALTOS`: detectar en todos los cuadros (para comparar).
    no_skip: bool,
    /// Colores de los dos equipos del primer cuadro (para sumar jugadores después).
    split: Option<(Signature, Signature)>,
}

/// Separa las camisetas del primer cuadro en grupos (k-medias con el parecido de Bhattacharyya,
/// arranque por el más distinto) y toma los dos más grandes como equipos: árbitros, arqueros y
/// cajas raras quedan en los otros grupos. `None` si no hay dos equipos claros.
fn split_teams(signatures: &[Signature]) -> Option<(Signature, Signature)> {
    const GROUPS: usize = 4;
    let sigs: Vec<&Signature> = signatures.iter().filter(|s| !appearance::is_empty(s)).collect();
    if sigs.len() < 2 * TEAM_MIN_MEMBERS {
        return None;
    }
    let mut centers: Vec<Signature> = vec![*sigs[0]];
    while centers.len() < GROUPS.min(sigs.len()) {
        // El que menos se parece a todos los centros elegidos.
        let next = sigs
            .iter()
            .min_by(|x, y| {
                let fx = centers.iter().map(|c| appearance::similarity(x, c)).fold(0.0, f64::max);
                let fy = centers.iter().map(|c| appearance::similarity(y, c)).fold(0.0, f64::max);
                fx.total_cmp(&fy)
            })
            .copied()?;
        centers.push(*next);
    }
    let mut groups: Vec<Vec<&Signature>> = Vec::new();
    for _ in 0..10 {
        groups = vec![Vec::new(); centers.len()];
        for s in &sigs {
            let k = (0..centers.len()).max_by(|&a, &b| appearance::similarity(s, &centers[a]).total_cmp(&appearance::similarity(s, &centers[b]))).unwrap_or(0);
            groups[k].push(s);
        }
        for (c, g) in centers.iter_mut().zip(&groups) {
            if !g.is_empty() {
                *c = appearance::mean_signature(g.iter().copied());
            }
        }
    }
    let mut order: Vec<usize> = (0..centers.len()).collect();
    order.sort_by_key(|&k| std::cmp::Reverse(groups[k].len()));
    let (a, b) = (order[0], order[1]);
    if groups[b].len() < TEAM_MIN_MEMBERS {
        return None;
    }
    (appearance::similarity(&centers[a], &centers[b]) <= TEAM_SEPARATION).then_some((centers[a], centers[b]))
}

fn new_player(img: &RgbImage, t: &FollowTarget, grass: Option<&GrassColor>, split: Option<(Signature, Signature)>, frame: usize) -> Player {
    let signature = appearance::torso_signature(img, &t.bbox, grass);
    let teams = split.map(|(a, b)| {
        if appearance::similarity(&signature, &a) >= appearance::similarity(&signature, &b) {
            Teams { own: a, rival: b }
        } else {
            Teams { own: b, rival: a }
        }
    });
    Player {
        id: t.id,
        kalman: BoxKalman::new(&t.bbox, 0.05, 0.00625),
        signature,
        initial: signature,
        teams,
        patch: patch(img, &t.bbox),
        height: t.bbox.height().max(1.0),
        width: t.bbox.width().max(1.0),
        missed: 0,
        active: true,
        recent: vec![(frame, t.bbox.feet())],
        ambiguity: None,
        alone: false,
        skipped: false,
    }
}

pub(crate) fn feet_distance(a: &BoxPx, b: &BoxPx) -> f64 {
    let (fa, fb) = (a.feet(), b.feet());
    (fa[0] - fb[0]).hypot(fa[1] - fb[1])
}

/// Imagen de la caja muestreada en una grilla, sin el brillo medio y con norma 1.
fn patch(img: &RgbImage, b: &BoxPx) -> Patch {
    let mut out = Vec::with_capacity(PATCH_W * PATCH_H * 3);
    let (w, h) = (b.width().max(1.0), b.height().max(1.0));
    for j in 0..PATCH_H {
        let y = (b.y1 + (j as f64 + 0.5) / PATCH_H as f64 * h).clamp(0.0, img.height as f64 - 1.0) as usize;
        for i in 0..PATCH_W {
            let x = (b.x1 + (i as f64 + 0.5) / PATCH_W as f64 * w).clamp(0.0, img.width as f64 - 1.0) as usize;
            let k = (y * img.width + x) * 3;
            out.extend_from_slice(&[img.data[k] as f32, img.data[k + 1] as f32, img.data[k + 2] as f32]);
        }
    }
    normalize_patch(&mut out);
    out
}

fn normalize_patch(p: &mut Patch) {
    let mean = p.iter().sum::<f32>() / p.len().max(1) as f32;
    p.iter_mut().for_each(|v| *v -= mean);
    let norm = p.iter().map(|v| v * v).sum::<f32>().sqrt();
    if norm > 1e-6 {
        p.iter_mut().for_each(|v| *v /= norm);
    }
}

/// Diferencia de imagen en 0..1 (0 = iguales): (1 − correlación) / 2.
fn template_distance(a: &Patch, b: &Patch) -> f64 {
    if a.len() != b.len() || a.is_empty() {
        return 0.5;
    }
    let ncc: f32 = a.iter().zip(b).map(|(x, y)| x * y).sum();
    ((1.0 - ncc as f64) / 2.0).clamp(0.0, 1.0)
}

fn blend_patch(a: &Patch, b: &Patch, alpha: f32) -> Patch {
    let mut out: Patch = a.iter().zip(b).map(|(x, y)| (1.0 - alpha) * x + alpha * y).collect();
    normalize_patch(&mut out);
    out
}

/// Velocidad media de los pies (píxeles por cuadro) en esos puntos.
fn velocity_of(points: &[(usize, [f64; 2])]) -> Option<[f64; 2]> {
    let (first, last) = (points.first()?, points.last()?);
    let frames = last.0.checked_sub(first.0).filter(|&n| n > 0)? as f64;
    Some([(last.1[0] - first.1[0]) / frames, (last.1[1] - first.1[1]) / frames])
}

impl Follower {
    /// `first`: el cuadro donde están las cajas de `targets`.
    pub fn new(mut detector: YoloxDetector, first: &RgbImage, targets: &[FollowTarget]) -> Self {
        let grass = appearance::estimate_grass(first);
        // Colores de los dos equipos: todos los jugadores del primer cuadro (sin árbitros).
        let everyone: Vec<Signature> = detector
            .detect_mosaic(first)
            .unwrap_or_default()
            .iter()
            .filter(|d| !d.referee)
            .map(|d| appearance::torso_signature(first, &d.bbox, grass.as_ref()))
            .collect();
        let split = split_teams(&everyone);
        let mut camera = CameraEstimator::new(f64::INFINITY);
        let boxes: Vec<BoxPx> = targets.iter().map(|t| t.bbox).collect();
        camera.step(first, &boxes);
        let players = targets.iter().map(|t| new_player(first, t, grass.as_ref(), split, 0)).collect();
        let debug = std::env::var_os("TOBBY_SEGUIR_DEPURAR").is_some();
        if debug {
            eprintln!("equipos: {}", split.map_or("sin separar".into(), |(a, b)| format!("parecido entre equipos {:.3}", appearance::similarity(&a, &b))));
        }
        let no_skip = std::env::var_os("TOBBY_SEGUIR_SIN_SALTOS").is_some();
        Self { detector, camera, grass, players, frame: 0, debug, no_skip, split }
    }

    /// Suma un jugador a seguir desde el cuadro actual (`img`: el último cuadro dado a `step`).
    pub fn add_target(&mut self, img: &RgbImage, target: &FollowTarget) {
        let player = new_player(img, target, self.grass.as_ref(), self.split, self.frame);
        self.players.push(player);
    }

    /// Cuadros avanzados desde el primero.
    pub fn frame(&self) -> usize {
        self.frame
    }

    /// Devuelve el detector (para otra pasada, por ejemplo hacia atrás).
    pub fn into_detector(self) -> YoloxDetector {
        self.detector
    }

    /// Cuántos jugadores se siguen todavía.
    pub fn active(&self) -> usize {
        self.players.iter().filter(|p| p.active).count()
    }

    /// Avanza un cuadro. Devuelve, por jugador (en el orden de los objetivos), qué pasó.
    pub fn step(&mut self, img: &RgbImage) -> Result<Vec<(u32, FollowResult)>, DetectorError> {
        self.frame += 1;
        let predicted: Vec<BoxPx> = self.players.iter().filter(|p| p.active).map(|p| p.kalman.predicted_box()).collect();
        let motion = self.camera.step(img, &predicted);
        // 1. Cada jugador predice y dice dónde buscar.
        let plans: Vec<Option<Plan>> = (0..self.players.len())
            .map(|i| self.players[i].active.then(|| self.prepare(i, img, &motion.camera)))
            .collect();
        // 2. Una sola pasada del detector para todos (recortes en mosaico).
        let regions: Vec<Region> = plans.iter().filter_map(|p| match p {
            Some(Plan::Search(Some(r))) => Some(*r),
            _ => None,
        }).collect();
        let mut found = self.detector.detect_regions(img, &regions)?.into_iter();
        // 3. Cada uno elige su caja (en orden: las ya tomadas no se repiten).
        let mut claimed: Vec<BoxPx> = Vec::new();
        let mut out = Vec::with_capacity(self.players.len());
        for (i, plan) in plans.into_iter().enumerate() {
            let Some(plan) = plan else { continue };
            let result = match plan {
                Plan::Skip(guess) => {
                    claimed.push(guess);
                    FollowResult::Found(guess)
                }
                Plan::Search(region) => {
                    let detections = if region.is_some() { found.next().unwrap_or_default() } else { Vec::new() };
                    if self.players[i].ambiguity.is_some() {
                        self.finish_ambiguous(i, img, &detections)
                    } else {
                        self.finish_normal(i, img, &detections, &mut claimed)
                    }
                }
            };
            out.push((self.players[i].id, result));
        }
        Ok(out)
    }

    /// Predice dónde está el jugador `i` (o cada hipótesis, si duda) y decide si hace falta detectar.
    fn prepare(&mut self, i: usize, img: &RgbImage, camera: &super::geometry::CameraMotion) -> Plan {
        let no_skip = self.no_skip;
        let p = &mut self.players[i];
        if let Some(amb) = p.ambiguity.as_mut() {
            for hyp in &mut amb.hypotheses {
                hyp.kalman.apply_camera(camera);
                hyp.kalman.predict();
            }
            let guesses: Vec<BoxPx> = amb.hypotheses.iter().map(|x| x.kalman.predicted_box()).collect();
            let h = p.height.max(1.0);
            p.skipped = false;
            return Plan::Search(region_for(img, &guesses, h));
        }
        p.kalman.apply_camera(camera);
        p.kalman.predict();
        let guess = p.kalman.predicted_box();
        // Solo y bien seguido: un cuadro de cada dos alcanza con la predicción.
        if !no_skip && p.alone && !p.skipped && p.missed == 0 {
            p.skipped = true;
            return Plan::Skip(guess);
        }
        p.skipped = false;
        let h = p.height.max(guess.height()).max(1.0);
        Plan::Search(region_for(img, &[guess], h))
    }

    /// Candidatas para el jugador `i` alrededor de `guess`, con su costo (de menor a mayor).
    /// Cuánto más se parece la camiseta a su equipo que al rival (`None`: sin equipos).
    fn team_margin(&self, i: usize, signature: &Signature) -> Option<f64> {
        let p = &self.players[i];
        let t = p.teams?;
        let own = appearance::similarity(signature, &p.initial).max(appearance::similarity(signature, &t.own));
        Some(own - appearance::similarity(signature, &t.rival))
    }

    fn score(&self, i: usize, img: &RgbImage, guess: &BoxPx, h: f64, detections: &[Detection], claimed: &[BoxPx], reference: (&Signature, &Patch)) -> Vec<Scored> {
        let mut scored: Vec<Scored> = detections
            .iter()
            .filter(|d| !claimed.iter().any(|c| c.iou(&d.bbox) > 0.5))
            .filter_map(|d| {
                let ratio = d.bbox.height() / h;
                if ratio < SIZE_RANGE.0 || ratio > SIZE_RANGE.1 {
                    return None;
                }
                let distance = feet_distance(&d.bbox, guess) / h;
                if distance > MAX_DISTANCE {
                    return None;
                }
                let signature = appearance::torso_signature(img, &d.bbox, self.grass.as_ref());
                let sim = appearance::similarity(&signature, reference.0);
                if sim < MIN_SIMILARITY {
                    return None;
                }
                // Nunca alguien con la camiseta del otro equipo.
                if self.team_margin(i, &signature).is_some_and(|m| m < TEAM_MARGIN) {
                    return None;
                }
                let template = template_distance(&patch(img, &d.bbox), reference.1);
                Some(Scored { cost: distance + (1.0 - sim) + TEMPLATE_WEIGHT * template, bbox: d.bbox, distance, template })
            })
            .collect();
        scored.sort_by(|a, b| a.cost.total_cmp(&b.cost));
        scored
    }

    fn finish_normal(&mut self, i: usize, img: &RgbImage, candidates: &[Detection], claimed: &mut Vec<BoxPx>) -> FollowResult {
        let guess = self.players[i].kalman.predicted_box();
        let h = self.players[i].height.max(guess.height()).max(1.0);
        self.players[i].alone = false;
        // Compañeros cerca (color parecido): un rival encima no confunde, otro con su camiseta sí.
        let teammates: Vec<BoxPx> = candidates
            .iter()
            .filter(|d| {
                let s = appearance::torso_signature(img, &d.bbox, self.grass.as_ref());
                appearance::similarity(&s, &self.players[i].signature) >= MIN_SIMILARITY && self.team_margin(i, &s).is_none_or(|m| m >= TEAM_MARGIN)
            })
            .map(|d| d.bbox)
            .collect();
        let (signature, reference) = (self.players[i].signature, self.players[i].patch.clone());
        let scored = self.score(i, img, &guess, h, candidates, claimed, (&signature, &reference));
        let frame = self.frame;
        let Some(best) = scored.first().copied() else {
            let p = &mut self.players[i];
            p.missed += 1;
            if p.missed >= LOST_FRAMES {
                p.active = false;
                return FollowResult::Stopped { reason: StopReason::Lost, frame };
            }
            return FollowResult::Missing;
        };
        // Duda: otra persona distinta casi igual de buena, o pegada a donde debería estar y con
        // una imagen igual de parecida; o alguien encima (caja que abarca a dos, compañero solapado).
        let rivals: Vec<Scored> = scored
            .iter()
            .skip(1)
            .filter(|o| o.bbox.iou(&best.bbox) < 0.3)
            .filter(|o| {
                o.cost - best.cost < DOUBT_MARGIN
                    || (o.distance <= DOUBT_DISTANCE && o.distance - best.distance < DOUBT_SEPARATION && o.template - best.template < TEMPLATE_CLEAR)
            })
            .copied()
            .collect();
        let merged = best.bbox.width() > MERGED_WIDTH * self.players[i].width;
        let overlapping: Vec<BoxPx> = teammates
            .iter()
            .filter(|o| {
                let v = o.iou(&best.bbox);
                v > OVERLAP_IOU.0 && v < OVERLAP_IOU.1
            })
            .copied()
            .collect();
        if rivals.is_empty() && !merged && overlapping.is_empty() {
            self.accept(i, img, best.bbox);
            claimed.push(best.bbox);
            // Solo: nadie más (de ningún equipo) cerca de sus pies.
            self.players[i].alone = candidates.iter().all(|d| d.bbox.iou(&best.bbox) > 0.5 || feet_distance(&d.bbox, &best.bbox) / h > ALONE_DISTANCE);
            return FollowResult::Found(best.bbox);
        }
        // Empieza una duda: una hipótesis por persona posible.
        let mut starts: Vec<(BoxPx, f64)> = vec![(best.bbox, best.cost)];
        starts.extend(rivals.iter().map(|o| (o.bbox, o.cost)));
        for o in overlapping {
            if !starts.iter().any(|(b, _)| b.iou(&o) > 0.5) {
                // Fuera de las candidatas (tamaño o distancia): el costo de quedar al límite.
                let cost = scored.iter().find(|s| s.bbox.iou(&o) > 0.9).map_or(MAX_DISTANCE + 1.0, |s| s.cost);
                starts.push((o, cost));
            }
        }
        starts.truncate(MAX_HYPOTHESES);
        let p = &mut self.players[i];
        let hypotheses = starts
            .into_iter()
            .map(|(b, cost)| {
                let mut kalman = p.kalman.clone();
                kalman.update(&b);
                Hypothesis { kalman, path: vec![(frame, b)], entry_cost: cost, missed: 0, found: true }
            })
            .collect();
        let velocity = velocity_of(&p.recent).unwrap_or([0.0, 0.0]);
        p.ambiguity = Some(Ambiguity { since: frame, hypotheses, separated: 0, patch: p.patch.clone(), signature: p.signature, velocity });
        FollowResult::Missing
    }

    /// Un cuadro en duda: sigue a cada hipótesis y decide cuando se separan.
    fn finish_ambiguous(&mut self, i: usize, img: &RgbImage, detections: &[Detection]) -> FollowResult {
        let frame = self.frame;
        let mut amb = self.players[i].ambiguity.take().expect("en duda");
        let h = self.players[i].height.max(1.0);
        let guesses: Vec<BoxPx> = amb.hypotheses.iter().map(|x| x.kalman.predicted_box()).collect();
        let mut branches: Vec<Hypothesis> = Vec::new();
        for (k, hyp) in amb.hypotheses.iter_mut().enumerate() {
            let scored = self.score(i, img, &guesses[k], h, detections, &[], (&amb.signature, &amb.patch));
            hyp.found = false;
            let Some(best) = scored.first().copied() else {
                hyp.missed += 1;
                continue;
            };
            // Otra persona casi igual de buena para esta hipótesis: se abre otra rama.
            if let Some(alt) = scored.iter().skip(1).find(|o| o.bbox.iou(&best.bbox) < 0.3 && o.cost - best.cost < DOUBT_MARGIN) {
                let mut branch = hyp.clone();
                branch.kalman.update(&alt.bbox);
                branch.path.push((frame, alt.bbox));
                branch.missed = 0;
                branch.found = true;
                branches.push(branch);
            }
            hyp.kalman.update(&best.bbox);
            hyp.path.push((frame, best.bbox));
            hyp.missed = 0;
            hyp.found = true;
        }
        for b in branches {
            let current = b.path.last().map(|x| x.1);
            let repeated = amb.hypotheses.iter().any(|x| x.found && x.path.last().map(|y| y.1) == current);
            if amb.hypotheses.len() < MAX_HYPOTHESES && !repeated {
                amb.hypotheses.push(b);
            }
        }
        amb.hypotheses.retain(|x| x.missed < HYPOTHESIS_LOST_FRAMES);
        if amb.hypotheses.is_empty() {
            let p = &mut self.players[i];
            p.active = false;
            return FollowResult::Stopped { reason: StopReason::Lost, frame: amb.since };
        }
        // Personas distintas donde están ahora las hipótesis encontradas.
        let mut people: Vec<BoxPx> = Vec::new();
        for hyp in amb.hypotheses.iter().filter(|x| x.found) {
            let b = hyp.path.last().expect("encontrada").1;
            if !people.iter().any(|o| o.iou(&b) > 0.5) {
                people.push(b);
            }
        }
        let width = self.players[i].width;
        let apart = !people.is_empty()
            && people.iter().all(|b| b.width() <= MERGED_WIDTH * width)
            && people.iter().enumerate().all(|(a, x)| people.iter().skip(a + 1).all(|y| x.iou(y) < 0.05 && feet_distance(x, y) / h > SEPARATE_DISTANCE));
        amb.separated = if apart { amb.separated + 1 } else { 0 };
        // Una sola persona a la vista (la otra tapada o lejos): hay que esperar más para fiarse.
        let needed = if people.len() > 1 { SEPARATE_FRAMES } else { 2 * SEPARATE_FRAMES };
        if amb.separated < needed {
            if frame - amb.since >= AMBIGUITY_FRAMES {
                let p = &mut self.players[i];
                p.active = false;
                return FollowResult::Stopped { reason: StopReason::Doubt, frame: amb.since };
            }
            self.players[i].ambiguity = Some(amb);
            return FollowResult::Missing;
        }
        // Decidir: dirección y velocidad que traía, costo al empezar, color e imagen ahora.
        let mut ranked: Vec<(f64, usize)> = amb
            .hypotheses
            .iter()
            .enumerate()
            .filter(|(_, x)| x.found)
            .map(|(k, x)| {
                let b = x.path.last().expect("encontrada").1;
                let feet: Vec<(usize, [f64; 2])> = x.path.iter().take(MOTION_FRAMES).map(|(f, b)| (*f, b.feet())).collect();
                let v = velocity_of(&feet).unwrap_or(amb.velocity);
                let motion = (v[0] - amb.velocity[0]).hypot(v[1] - amb.velocity[1]) / h;
                let sim = appearance::similarity(&appearance::torso_signature(img, &b, self.grass.as_ref()), &amb.signature);
                let template = template_distance(&patch(img, &b), &amb.patch);
                (x.entry_cost + MOTION_WEIGHT * motion + (1.0 - sim) + TEMPLATE_WEIGHT * template, k)
            })
            .collect();
        ranked.sort_by(|a, b| a.0.total_cmp(&b.0));
        let best_k = ranked[0].1;
        let best_box = amb.hypotheses[best_k].path.last().expect("encontrada").1;
        // La segunda que esté en OTRA persona (dos hipótesis en la misma no compiten).
        let second = ranked.iter().skip(1).find(|(_, k)| amb.hypotheses[*k].path.last().expect("encontrada").1.iou(&best_box) <= 0.5);
        let margin = second.map_or(f64::INFINITY, |s| s.0 - ranked[0].0);
        if margin < DECIDE_MARGIN {
            let p = &mut self.players[i];
            p.active = false;
            return FollowResult::Stopped { reason: StopReason::Doubt, frame: amb.since };
        }
        let chosen = amb.hypotheses.swap_remove(best_k);
        let p = &mut self.players[i];
        p.kalman = chosen.kalman;
        p.signature = amb.signature;
        p.patch = amb.patch;
        p.recent = chosen.path.iter().rev().take(MOTION_FRAMES).rev().map(|(f, b)| (*f, b.feet())).collect();
        p.missed = 0;
        self.accept_appearance(i, img, best_box);
        FollowResult::Decided { frames: chosen.path, review: margin < REVIEW_MARGIN }
    }

    /// Acepta la caja de este cuadro: aprende de ella.
    fn accept(&mut self, i: usize, img: &RgbImage, bbox: BoxPx) {
        let frame = self.frame;
        let p = &mut self.players[i];
        p.kalman.update(&bbox);
        p.missed = 0;
        p.recent.push((frame, bbox.feet()));
        if p.recent.len() > MOTION_FRAMES {
            p.recent.remove(0);
        }
        self.accept_appearance(i, img, bbox);
    }

    fn accept_appearance(&mut self, i: usize, img: &RgbImage, bbox: BoxPx) {
        let fresh = appearance::torso_signature(img, &bbox, self.grass.as_ref());
        let fresh_patch = patch(img, &bbox);
        if self.debug {
            let m = self.team_margin(i, &fresh);
            eprintln!("j{} c{} margen {}", self.players[i].id, self.frame, m.map_or("-".into(), |m| format!("{m:.3}")));
        }
        let p = &mut self.players[i];
        if !appearance::is_empty(&fresh) {
            // `blend(a, b, alpha)` = alpha·a + (1 − alpha)·b: se conserva lo aprendido.
            p.signature = appearance::blend(&p.signature, &fresh, 1.0 - SIGNATURE_BLEND);
        }
        p.patch = blend_patch(&p.patch, &fresh_patch, PATCH_BLEND);
        p.height = 0.8 * p.height + 0.2 * bbox.height();
        p.width = 0.8 * p.width + 0.2 * bbox.width();
    }
}

/// Recorte que cubre los pies de `guesses` con margen (`None` si queda fuera de la imagen).
fn region_for(img: &RgbImage, guesses: &[BoxPx], h: f64) -> Option<Region> {
    let half = (CROP_HEIGHTS * h).max(CROP_MIN) / 2.0;
    let feet: Vec<[f64; 2]> = guesses.iter().map(|g| g.feet()).collect();
    let min_x = feet.iter().map(|f| f[0]).fold(f64::INFINITY, f64::min) - half;
    let max_x = feet.iter().map(|f| f[0]).fold(f64::NEG_INFINITY, f64::max) + half;
    let min_y = feet.iter().map(|f| f[1] - 0.5 * h).fold(f64::INFINITY, f64::min) - half;
    let max_y = feet.iter().map(|f| f[1] - 0.5 * h).fold(f64::NEG_INFINITY, f64::max) + half;
    let x0 = min_x.clamp(0.0, (img.width as f64 - 1.0).max(0.0)) as usize;
    let y0 = min_y.clamp(0.0, (img.height as f64 - 1.0).max(0.0)) as usize;
    let x1 = (max_x.max(0.0) as usize).min(img.width);
    let y1 = (max_y.max(0.0) as usize).min(img.height);
    (x1 > x0 + 8 && y1 > y0 + 8).then_some((x0, y0, x1 - x0, y1 - y0))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn image(w: usize, h: usize, paint: impl Fn(usize, usize) -> [u8; 3]) -> Vec<u8> {
        let mut data = Vec::with_capacity(w * h * 3);
        for y in 0..h {
            for x in 0..w {
                data.extend_from_slice(&paint(x, y));
            }
        }
        data
    }

    #[test]
    fn la_imagen_distingue_a_dos_personas_del_mismo_color() {
        // Dos «jugadores» rojos: uno con pantalón negro, otro con pantalón blanco.
        let data = image(100, 60, |x, y| match (x, y) {
            (10..=19, 10..=24) | (60..=69, 10..=24) => [200, 20, 20],
            (10..=19, 25..=40) => [10, 10, 10],
            (60..=69, 25..=40) => [240, 240, 240],
            _ => [30, 120, 30],
        });
        let img = RgbImage { data: &data, width: 100, height: 60 };
        let a = BoxPx { x1: 10.0, y1: 10.0, x2: 20.0, y2: 41.0 };
        let b = BoxPx { x1: 60.0, y1: 10.0, x2: 70.0, y2: 41.0 };
        let (pa, pb) = (patch(&img, &a), patch(&img, &b));
        assert!(template_distance(&pa, &pa) < 1e-4);
        assert!(template_distance(&pa, &pb) > 0.3, "{}", template_distance(&pa, &pb));
    }

    fn sig(bins: &[(usize, f32)]) -> Signature {
        let mut s = [0f32; appearance::SIGNATURE_LEN];
        for &(i, v) in bins {
            s[i] = v;
        }
        appearance::normalize(&mut s);
        s
    }

    #[test]
    fn separa_dos_equipos_aunque_haya_arbitros_y_cajas_raras() {
        let mut all = Vec::new();
        for k in 0..6 {
            all.push(sig(&[(1, 1.0), (2, 0.1 * k as f32)])); // equipo A
            all.push(sig(&[(20, 1.0), (21, 0.1 * k as f32)])); // equipo B
        }
        all.extend((0..3).map(|_| sig(&[(40, 1.0)]))); // árbitros
        all.push(sig(&[(60, 1.0)])); // una caja rara
        let (a, b) = split_teams(&all).expect("dos equipos");
        let (ta, tb) = (sig(&[(1, 1.0)]), sig(&[(20, 1.0)]));
        let la = appearance::similarity(&a, &ta) > appearance::similarity(&a, &tb);
        let (own_a, own_b) = if la { (a, b) } else { (b, a) };
        assert!(appearance::similarity(&own_a, &ta) > 0.9);
        assert!(appearance::similarity(&own_b, &tb) > 0.9);
    }

    #[test]
    fn velocidad_de_los_pies() {
        let v = velocity_of(&[(2, [0.0, 0.0]), (4, [4.0, -2.0])]).unwrap();
        assert_eq!(v, [2.0, -1.0]);
        assert!(velocity_of(&[(3, [1.0, 1.0])]).is_none());
    }
}
