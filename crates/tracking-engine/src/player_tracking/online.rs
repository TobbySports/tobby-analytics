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

/// Lo que se vio de un track en un cuadro.
#[derive(Debug, Clone, PartialEq)]
pub struct Observation {
    pub bbox: BoxPx,
    pub confidence: f64,
    pub referee: f64,
    pub signature: Signature,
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
    pub fn mean_signature(&self) -> Signature {
        appearance::mean_signature(self.observations.values().map(|o| &o.signature))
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
            track.observations.insert(frame, observation(det));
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
            let mut observations = BTreeMap::new();
            observations.insert(frame, observation(det));
            self.active.push(Tracklet {
                id: self.next_id,
                kalman: BoxKalman::new(&det.bbox, p.kalman_position_weight, p.kalman_velocity_weight),
                signature: det.signature,
                last_frame: frame,
                hits: 1,
                confirmed: n_confirm <= 1,
                observations,
                review: Vec::new(),
            });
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
    Observation { bbox: det.bbox, confidence: det.confidence, referee: det.referee, signature: det.signature }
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
