//! Seguimiento en linea, cuadro a cuadro.
//!
//! Por cada cuadro: se aplica el movimiento de camara a cada track y se
//! predice con Kalman; despues tres pasadas de asociacion (algoritmo hungaro):
//!
//! 1. tracks confirmados (vistos o perdidos) x detecciones seguras, por
//!    movimiento x apariencia;
//! 2. tracks vistos en el cuadro anterior que siguen sin pareja x detecciones
//!    dudosas, solo por IoU (un jugador tapado baja la confianza del detector);
//! 3. tracks tentativos x detecciones seguras sobrantes, por IoU.
//!
//! Un track nace solo de una deteccion muy segura, se confirma tras unos
//! cuadros seguidos y se cierra si pasa un tiempo sin verse. Un corte de plano
//! cierra todos los abiertos. La firma de color no se actualiza cuando la caja
//! se solapa con otra (oclusion).

use std::collections::BTreeMap;

use super::appearance::{self, Signature};
use super::assignment::{assign_max, FORBIDDEN};
use super::geometry::{BoxPx, CameraMotion};
use super::kalman::BoxKalman;
use super::params::TrackingParams;

/// Una deteccion del cuadro.
#[derive(Debug, Clone, PartialEq)]
pub struct FrameDetection {
    pub bbox: BoxPx,
    pub confidence: f64,
    /// 1 si el detector la marco como arbitro, 0 si como jugador.
    pub referee: f64,
    pub signature: Signature,
}

/// Lo que se vio de un track en un cuadro. La firma de color no se guarda por
/// observacion (64 valores por deteccion: en un partido de 90 min eran cientos de
/// MB); el track lleva la suma en `signature_sum`, que es lo que usa el promedio.
#[derive(Debug, Clone, PartialEq)]
pub struct Observation {
    pub bbox: BoxPx,
    pub confidence: f64,
    pub referee: f64,
}

/// Cada cuantos cuadros se guarda el color de un track (ver `ColorSample`).
const COLOR_SAMPLE_EVERY: usize = 3;

/// Color de un track en un cuadro, a un byte por valor: sirve para ver si a mitad de camino
/// el numero paso a un jugador del otro equipo.
#[derive(Debug, Clone, PartialEq)]
pub struct ColorSample {
    pub frame: usize,
    values: [u8; appearance::SIGNATURE_LEN],
}

impl ColorSample {
    pub(crate) fn new(frame: usize, signature: &Signature) -> Self {
        Self { frame, values: signature.map(|v| (v * 255.0).round().clamp(0.0, 255.0) as u8) }
    }
    pub fn signature(&self) -> Signature {
        let mut s = self.values.map(f32::from);
        appearance::normalize(&mut s);
        s
    }
}

#[derive(Debug, Clone)]
pub struct Tracklet {
    pub id: u32,
    pub(crate) kalman: BoxKalman,
    pub signature: Signature,
    pub last_frame: usize,
    hits: usize,
    pub confirmed: bool,
    pub observations: BTreeMap<usize, Observation>,
    /// Suma de las firmas no vacias de sus observaciones (ver `mean_signature`).
    pub signature_sum: Signature,
    /// Color cada `COLOR_SAMPLE_EVERY` cuadros, en orden.
    pub colors: Vec<ColorSample>,
    /// Cuadros donde empieza una union dudosa (se llenan en la etapa offline).
    pub review: Vec<usize>,
}

impl Tracklet {
    pub fn first_frame(&self) -> usize {
        *self.observations.keys().next().expect("track sin observaciones")
    }
    pub fn last_observed(&self) -> usize {
        *self.observations.keys().next_back().expect("track sin observaciones")
    }
    pub fn referee_vote(&self) -> f64 {
        self.observations.values().map(|o| o.referee).sum::<f64>() / self.observations.len().max(1) as f64
    }
    /// Promedio normalizado de las firmas vistas (las vacias no cuentan).
    pub fn mean_signature(&self) -> Signature {
        appearance::mean_signature(std::iter::once(&self.signature_sum))
    }

    /// Agrega una observacion y su firma a la suma.
    pub(crate) fn observe(&mut self, frame: usize, det: &FrameDetection) {
        add_signature(&mut self.signature_sum, &det.signature);
        self.observations.insert(frame, observation(det));
        if !appearance::is_empty(&det.signature) && self.colors.last().is_none_or(|c| frame >= c.frame + COLOR_SAMPLE_EVERY) {
            self.colors.push(ColorSample::new(frame, &det.signature));
        }
    }

    /// Une las observaciones de `other` (otro fragmento del mismo jugador).
    pub(crate) fn absorb(&mut self, other: &mut Tracklet) {
        let moved = std::mem::take(&mut other.observations);
        self.observations.extend(moved);
        self.colors.append(&mut other.colors);
        self.colors.sort_by_key(|c| c.frame);
        let sum = other.signature_sum;
        add_signature(&mut self.signature_sum, &sum);
        other.signature_sum = [0.0; appearance::SIGNATURE_LEN];
    }
}

#[cfg(test)]
impl Tracklet {
    /// Para pruebas: un track ya armado con esas cajas (confianza 0,9, sin firma).
    pub(crate) fn for_test(id: u32, boxes: &[(usize, BoxPx)]) -> Tracklet {
        let first = boxes.first().map(|b| b.1).unwrap_or(BoxPx { x1: 0.0, y1: 0.0, x2: 10.0, y2: 30.0 });
        Tracklet {
            id,
            kalman: BoxKalman::new(&first, 0.05, 0.0125),
            signature: [0.0; appearance::SIGNATURE_LEN],
            last_frame: boxes.last().map_or(0, |b| b.0),
            hits: boxes.len(),
            confirmed: true,
            observations: boxes.iter().map(|&(f, bbox)| (f, Observation { bbox, confidence: 0.9, referee: 0.0 })).collect(),
            signature_sum: [0.0; appearance::SIGNATURE_LEN],
            colors: Vec::new(),
            review: Vec::new(),
        }
    }
}

pub struct OnlineTracker {
    params: TrackingParams,
    fps: f64,
    active: Vec<Tracklet>,
    closed: Vec<Tracklet>,
    next_id: u32,
}

impl OnlineTracker {
    pub fn new(params: TrackingParams, fps: f64) -> Self {
        Self { params, fps, active: Vec::new(), closed: Vec::new(), next_id: 1 }
    }

    fn frames(&self, seconds: f64) -> usize {
        self.params.frames(seconds, self.fps)
    }

    fn close_all(&mut self) {
        let active = std::mem::take(&mut self.active);
        self.closed.extend(active.into_iter().filter(|t| t.confirmed));
    }

    /// Procesa el cuadro `frame`. `camera` lleva del cuadro anterior a este;
    /// `scene_change` es la diferencia de color con el anterior.
    pub fn step(&mut self, frame: usize, detections: &[FrameDetection], camera: &CameraMotion, scene_change: f64) {
        let p = self.params.clone();
        if scene_change >= p.scene_cut_threshold {
            self.close_all();
        }
        for track in self.active.iter_mut() {
            track.kalman.apply_camera(camera);
            track.kalman.predict();
        }
        let n_lost = self.frames(p.lost_seconds);
        let n_confirm = self.frames(p.confirm_seconds);

        let high: Vec<usize> = (0..detections.len()).filter(|&j| detections[j].confidence >= p.high_confidence).collect();
        let low: Vec<usize> = (0..detections.len())
            .filter(|&j| detections[j].confidence >= p.low_confidence && detections[j].confidence < p.high_confidence)
            .collect();
        let occluded: Vec<bool> = (0..detections.len())
            .map(|j| (0..detections.len()).any(|k| k != j && detections[j].bbox.iou(&detections[k].bbox) > p.occlusion_iou))
            .collect();
        let mut used = vec![false; detections.len()];

        let mut matches: Vec<(usize, usize)> = Vec::new(); // (indice de track activo, deteccion)

        // 1) Confirmados x seguras: movimiento x apariencia.
        let confirmed: Vec<usize> = (0..self.active.len()).filter(|&i| self.active[i].confirmed).collect();
        if !confirmed.is_empty() && !high.is_empty() {
            let mut affinity = vec![FORBIDDEN; confirmed.len() * high.len()];
            for (a, &ti) in confirmed.iter().enumerate() {
                let track = &self.active[ti];
                let predicted = track.kalman.predicted_box();
                let predicted_h = track.kalman.predicted_height();
                for (b, &j) in high.iter().enumerate() {
                    let det = &detections[j];
                    let ratio = det.bbox.height() / predicted_h.max(1.0e-6);
                    if !(0.6 < ratio && ratio < 1.6) {
                        continue;
                    }
                    let d2 = track.kalman.center_distance2(&det.bbox);
                    let motion = (-0.5 * d2 / 4.0).exp().max(predicted.iou(&det.bbox));
                    let look = signature_similarity(&track.signature, &det.signature);
                    if look < p.minimum_similarity {
                        continue;
                    }
                    affinity[a * high.len() + b] = motion.powf(1.0 - p.appearance_weight) * look.powf(p.appearance_weight);
                }
            }
            for (a, b) in assign_max(&affinity, confirmed.len(), high.len(), p.high_affinity) {
                matches.push((confirmed[a], high[b]));
                used[high[b]] = true;
            }
        }
        let mut matched_track = vec![false; self.active.len()];
        for &(ti, _) in &matches {
            matched_track[ti] = true;
        }

        // 2) Vistos en el cuadro anterior y sin pareja x dudosas: solo IoU.
        let rest: Vec<usize> = (0..self.active.len())
            .filter(|&i| self.active[i].confirmed && !matched_track[i] && self.active[i].last_frame + 1 == frame)
            .collect();
        if !rest.is_empty() && !low.is_empty() {
            let affinity = iou_matrix(&rest, &low, &self.active, detections);
            for (a, b) in assign_max(&affinity, rest.len(), low.len(), p.low_iou) {
                matches.push((rest[a], low[b]));
                used[low[b]] = true;
                matched_track[rest[a]] = true;
            }
        }

        // 3) Tentativos x seguras sobrantes.
        let tentative: Vec<usize> = (0..self.active.len()).filter(|&i| !self.active[i].confirmed).collect();
        let free: Vec<usize> = high.iter().copied().filter(|&j| !used[j]).collect();
        if !tentative.is_empty() && !free.is_empty() {
            let affinity = iou_matrix(&tentative, &free, &self.active, detections);
            for (a, b) in assign_max(&affinity, tentative.len(), free.len(), p.tentative_iou) {
                matches.push((tentative[a], free[b]));
                used[free[b]] = true;
                matched_track[tentative[a]] = true;
            }
        }

        for &(ti, j) in &matches {
            let det = &detections[j];
            let track = &mut self.active[ti];
            track.kalman.update(&det.bbox);
            if !occluded[j] {
                track.signature = appearance::blend(&track.signature, &det.signature, p.appearance_memory);
            }
            track.last_frame = frame;
            track.hits += 1;
            track.observe(frame, det);
            if track.hits >= n_confirm {
                track.confirmed = true;
            }
        }

        // Cierre: tentativos que fallaron y confirmados perdidos demasiado tiempo.
        let active = std::mem::take(&mut self.active);
        for track in active {
            if !track.confirmed && track.last_frame != frame {
                continue;
            }
            if track.confirmed && frame - track.last_frame > n_lost {
                self.closed.push(track);
                continue;
            }
            self.active.push(track);
        }

        // Nuevos: solo de detecciones muy seguras que no se usaron.
        for (j, det) in detections.iter().enumerate() {
            if used[j] || det.confidence < p.new_track_confidence {
                continue;
            }
            let mut track = Tracklet {
                id: self.next_id,
                kalman: BoxKalman::new(&det.bbox, p.kalman_position_weight, p.kalman_velocity_weight),
                signature: det.signature,
                last_frame: frame,
                hits: 1,
                confirmed: n_confirm <= 1,
                observations: BTreeMap::new(),
                signature_sum: [0.0; appearance::SIGNATURE_LEN],
                colors: Vec::new(),
                review: Vec::new(),
            };
            track.observe(frame, det);
            self.active.push(track);
            self.next_id += 1;
        }
    }

    /// Cierra lo que quede abierto y devuelve los fragmentos confirmados.
    pub fn finish(mut self) -> Vec<Tracklet> {
        self.close_all();
        self.closed
    }
}

fn observation(det: &FrameDetection) -> Observation {
    Observation { bbox: det.bbox, confidence: det.confidence, referee: det.referee }
}

/// Suma una firma si no esta vacia (como `appearance::mean_signature`).
fn add_signature(sum: &mut Signature, signature: &Signature) {
    if appearance::is_empty(signature) {
        return;
    }
    for (total, value) in sum.iter_mut().zip(signature.iter()) {
        *total += value;
    }
}

/// Parecido de color; si alguna firma esta vacia (no se pudo medir) no opina.
fn signature_similarity(a: &Signature, b: &Signature) -> f64 {
    if appearance::is_empty(a) || appearance::is_empty(b) {
        1.0
    } else {
        appearance::similarity(a, b)
    }
}

fn iou_matrix(tracks: &[usize], dets: &[usize], active: &[Tracklet], detections: &[FrameDetection]) -> Vec<f64> {
    let mut m = vec![0.0; tracks.len() * dets.len()];
    for (a, &ti) in tracks.iter().enumerate() {
        let predicted = active[ti].kalman.predicted_box();
        for (b, &j) in dets.iter().enumerate() {
            m[a * dets.len() + b] = predicted.iou(&detections[j].bbox);
        }
    }
    m
}

#[cfg(test)]
mod tests {
    use super::*;

    fn detection(x: f64, bins: &[(usize, f32)]) -> FrameDetection {
        let mut signature = [0.0; appearance::SIGNATURE_LEN];
        for &(bin, value) in bins {
            signature[bin] = value;
        }
        appearance::normalize(&mut signature);
        FrameDetection { bbox: BoxPx { x1: x, y1: 0.0, x2: x + 10.0, y2: 30.0 }, confidence: 0.9, referee: 0.0, signature }
    }

    fn tracklet(id: u32) -> Tracklet {
        Tracklet {
            id,
            kalman: BoxKalman::new(&BoxPx { x1: 0.0, y1: 0.0, x2: 10.0, y2: 30.0 }, 0.05, 0.0125),
            signature: [0.0; appearance::SIGNATURE_LEN],
            last_frame: 0,
            hits: 0,
            confirmed: true,
            observations: BTreeMap::new(),
            signature_sum: [0.0; appearance::SIGNATURE_LEN],
            colors: Vec::new(),
            review: Vec::new(),
        }
    }

    /// La firma media con la suma agregada es la misma que el promedio de todas
    /// las firmas vistas (lo que se calculaba antes guardando una por observacion),
    /// tambien despues de unir dos fragmentos; las firmas vacias no cuentan.
    #[test]
    fn la_suma_agregada_da_el_mismo_promedio_que_todas_las_firmas() {
        let a_dets = [detection(0.0, &[(1, 1.0)]), detection(1.0, &[(1, 0.5), (2, 0.5)]), detection(2.0, &[])];
        let b_dets = [detection(3.0, &[(5, 1.0)]), detection(4.0, &[(1, 0.2), (5, 0.8)])];
        let (mut a, mut b) = (tracklet(1), tracklet(2));
        for (frame, det) in a_dets.iter().enumerate() {
            a.observe(frame, det);
        }
        for (frame, det) in b_dets.iter().enumerate() {
            b.observe(frame + 10, det);
        }
        a.absorb(&mut b);
        let expected = appearance::mean_signature(a_dets.iter().chain(b_dets.iter()).map(|d| &d.signature));
        let actual = a.mean_signature();
        for (x, y) in expected.iter().zip(actual.iter()) {
            assert!((x - y).abs() < 1e-6, "{x} vs {y}");
        }
        assert_eq!(a.observations.len(), 5);
        assert!(b.observations.is_empty() && appearance::is_empty(&b.signature_sum));
    }
}
