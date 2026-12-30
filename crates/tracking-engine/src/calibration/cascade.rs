use std::fmt;

use crate::player_tracking::RgbImage;

use super::{
    CalibrationAttempt, CalibrationDecision, CalibrationPipelineError, CalibrationPolicy,
    DecodedLandmark, FieldDetector, FieldDetectorError, FootballFieldGeometry, ImageSize,
    RansacConfig, ShotTracker, calibrate_landmarks,
};

/// Con menos puntos del modelo chico no vale la pena preguntarle al grande: en un primer plano
/// tampoco ve la cancha.
const WORTH_REFINING: usize = 4;
/// Busquedas a fondo en un plano antes de empezar a ahorrarlas.
const PATIENCE: usize = 3;
const SLOW_RETRY_S: f64 = 4.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CalibrationModelUsed {
    Proposal,
    Refinement,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CascadeCalibration {
    pub selected: CalibrationAttempt,
    pub selected_model: CalibrationModelUsed,
    pub proposal: Option<CalibrationAttempt>,
    pub refinement: Option<CalibrationAttempt>,
}

/// De dónde sale el modelo de refinamiento (W18). Permite abrirlo recién la
/// primera vez que el modelo chico no confirma: si el clip se calibra bien con
/// el chico, W18 nunca ocupa memoria ni tiempo de arranque.
pub trait RefinementSource {
    fn refinement(&mut self) -> Result<&mut FieldDetector, String>;
}

impl RefinementSource for FieldDetector {
    fn refinement(&mut self) -> Result<&mut FieldDetector, String> {
        Ok(self)
    }
}

/// Lo que salio de buscar la cancha en un cuadro.
#[derive(Debug, Clone, PartialEq)]
pub struct PitchSearch {
    /// El seguidor de planos la fijo sobre la pintura.
    pub locked: bool,
    /// Puntos de la cancha que vio el modelo chico.
    pub points: usize,
    /// Tambien se probo con el modelo grande y reconociendola por sus lineas.
    pub thorough: bool,
    /// Lo que dicen los modelos por si solos.
    pub calibration: Result<CascadeCalibration, CascadeError>,
}

/// Cuando volver a buscar la cancha en un plano donde no aparece. En un primer plano o una
/// repeticion no hay nada que encontrar, y buscar a fondo cuesta mas de un segundo cada vez.
#[derive(Debug, Clone, Default)]
pub struct SearchPace {
    /// Busquedas seguidas sin cancha, y cuantas fueron a fondo.
    misses: usize,
    thorough: usize,
    /// Lo mas que vio el modelo chico en una busqueda a fondo que fallo.
    seen: usize,
    last_thorough: usize,
    next: usize,
}

impl SearchPace {
    /// Plano nuevo o cancha recien perdida: se vuelve a buscar desde el cuadro `next`.
    pub fn restart(&mut self, next: usize) {
        *self = Self {
            next,
            ..Self::default()
        };
    }

    pub fn is_due(&self, index: usize) -> bool {
        index >= self.next
    }

    /// Puntos que tiene que ver el modelo chico para buscar a fondo (`find_pitch`).
    pub fn worth(&self, index: usize, fps: f64) -> usize {
        let rested = index as f64 >= self.last_thorough as f64 + SLOW_RETRY_S * fps;
        if self.thorough < PATIENCE || rested {
            WORTH_REFINING
        } else {
            (self.seen + 1).max(WORTH_REFINING)
        }
    }

    /// No aparecio en el cuadro `index`. Las primeras veces se insiste enseguida; despues, cada
    /// segundo. Los cuadros saltados se completan hacia atras cuando aparece.
    pub fn missed(&mut self, index: usize, fps: f64, search: &PitchSearch) {
        self.misses += 1;
        self.next = index
            + match self.misses {
                0..=2 => 1,
                3..=5 => 5,
                _ => (fps.round() as usize).max(5),
            };
        if search.thorough {
            self.thorough += 1;
            self.seen = self.seen.max(search.points);
            self.last_thorough = index;
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub fn calibrate_with_fallback(
    proposal_detector: &mut FieldDetector,
    refinement_detector: &mut dyn RefinementSource,
    image: &RgbImage<'_>,
    geometry: &FootballFieldGeometry,
    frame_index: u32,
    timestamp_ms: u32,
    scene_id: u32,
) -> Result<CascadeCalibration, CascadeError> {
    let frame = [frame_index, timestamp_ms, scene_id];
    search(proposal_detector, refinement_detector, image, geometry, frame, None, 0).calibration
}

/// Busca la cancha en el cuadro que acaba de recibir `tracker`. Solo se busca a fondo si el
/// modelo chico ve al menos `worth` puntos (`SearchPace::worth`) y no alcanzan para fijarla.
#[allow(clippy::too_many_arguments)]
pub fn find_pitch(
    tracker: &mut ShotTracker,
    proposal_detector: &mut FieldDetector,
    refinement_detector: &mut dyn RefinementSource,
    image: &RgbImage<'_>,
    frame_index: u32,
    timestamp_ms: u32,
    scene_id: u32,
    worth: usize,
) -> PitchSearch {
    let frame = [frame_index, timestamp_ms, scene_id];
    let geometry = tracker.geometry().clone();
    search(proposal_detector, refinement_detector, image, &geometry, frame, Some(tracker), worth)
}

/// Los puntos de la cancha que ve un solo modelo y, si alcanzan, donde la ponen.
pub(super) fn glimpse(
    detector: &mut FieldDetector,
    image: &RgbImage<'_>,
    geometry: &FootballFieldGeometry,
    video: ImageSize,
) -> (Vec<DecodedLandmark>, Option<[f64; 9]>) {
    let seen = run_detector(detector, image, geometry, video, [0; 3]);
    let homography = seen.attempt.ok().and_then(|found| found.frame.field_to_video_homography);
    (seen.points, homography)
}

/// Lo que dice un modelo: sus puntos y la cancha que sale solo de ellos.
struct Stage {
    points: Vec<DecodedLandmark>,
    attempt: Result<CalibrationAttempt, CascadeStageError>,
}

impl Stage {
    fn lock(&self, tracker: Option<&mut ShotTracker>) -> bool {
        let attempt = self.attempt.as_ref().ok();
        let homography = attempt.and_then(|attempt| attempt.frame.field_to_video_homography);
        tracker.is_some_and(|tracker| tracker.anchor_with(&self.points, homography))
    }
}

fn search(
    proposal_detector: &mut FieldDetector,
    refinement_detector: &mut dyn RefinementSource,
    image: &RgbImage<'_>,
    geometry: &FootballFieldGeometry,
    frame: [u32; 3],
    mut tracker: Option<&mut ShotTracker>,
    worth: usize,
) -> PitchSearch {
    let Ok(video) = ImageSize::new(image.width as u32, image.height as u32) else {
        return PitchSearch {
            locked: false,
            points: 0,
            thorough: false,
            calibration: Err(CascadeError::InvalidImage),
        };
    };
    let proposal = run_detector(proposal_detector, image, geometry, video, frame);
    let points = proposal.points.len();
    let locked = proposal.lock(tracker.as_deref_mut());
    let enough = match tracker {
        Some(_) => locked || points < worth,
        None => proposal
            .attempt
            .as_ref()
            .is_ok_and(|attempt| attempt.decision == CalibrationDecision::Confirm),
    };
    if enough {
        return PitchSearch {
            locked,
            points,
            thorough: false,
            calibration: select(proposal.attempt, Err(CascadeStageError::Unused)),
        };
    }
    let refinement = match refinement_detector.refinement() {
        Ok(detector) => run_detector(detector, image, geometry, video, frame),
        Err(error) => Stage {
            points: Vec::new(),
            attempt: Err(CascadeStageError::Manifest(format!("W18 no disponible: {error}"))),
        },
    };
    let mut locked = refinement.lock(tracker.as_deref_mut());
    if let Some(tracker) = tracker.filter(|_| !locked) {
        // Los dos modelos confunden las marcas: queda reconocer la cancha por sus lineas.
        let refined = refinement.points.len() >= WORTH_REFINING;
        locked = tracker.recognize(if refined { &refinement.points } else { &proposal.points });
    }
    PitchSearch {
        locked,
        points,
        thorough: true,
        calibration: select(proposal.attempt, refinement.attempt),
    }
}

fn select(
    proposal: Result<CalibrationAttempt, CascadeStageError>,
    refinement: Result<CalibrationAttempt, CascadeStageError>,
) -> Result<CascadeCalibration, CascadeError> {
    match (proposal, refinement) {
        (Ok(proposal), Ok(refinement)) => {
            let use_refinement = is_better(&refinement, &proposal);
            let (selected, selected_model) = if use_refinement {
                (refinement.clone(), CalibrationModelUsed::Refinement)
            } else {
                (proposal.clone(), CalibrationModelUsed::Proposal)
            };
            Ok(CascadeCalibration {
                selected,
                selected_model,
                proposal: Some(proposal),
                refinement: Some(refinement),
            })
        }
        (Ok(proposal), Err(_)) => Ok(CascadeCalibration {
            selected: proposal.clone(),
            selected_model: CalibrationModelUsed::Proposal,
            proposal: Some(proposal),
            refinement: None,
        }),
        (Err(_), Ok(refinement)) => Ok(CascadeCalibration {
            selected: refinement.clone(),
            selected_model: CalibrationModelUsed::Refinement,
            proposal: None,
            refinement: Some(refinement),
        }),
        (Err(proposal), Err(refinement)) => Err(CascadeError::BothFailed {
            proposal: proposal.to_string(),
            refinement: refinement.to_string(),
        }),
    }
}

fn run_detector(
    detector: &mut FieldDetector,
    image: &RgbImage<'_>,
    geometry: &FootballFieldGeometry,
    video: ImageSize,
    [frame_index, timestamp_ms, scene_id]: [u32; 3],
) -> Stage {
    let points = match detector.infer(image) {
        Ok(points) => points,
        Err(error) => {
            return Stage {
                points: Vec::new(),
                attempt: Err(CascadeStageError::Detector(error)),
            };
        }
    };
    let attempt = detector
        .manifest()
        .input_size()
        .map_err(|error| CascadeStageError::Manifest(error.to_string()))
        .and_then(|model_input| {
            calibrate_landmarks(
                &points,
                geometry,
                video,
                frame_index,
                timestamp_ms,
                scene_id,
                RansacConfig::for_model(video, model_input),
                CalibrationPolicy::for_model(video, model_input),
            )
            .map_err(CascadeStageError::Pipeline)
        });
    Stage { points, attempt }
}

fn is_better(candidate: &CalibrationAttempt, current: &CalibrationAttempt) -> bool {
    let rank = |decision| match decision {
        CalibrationDecision::Confirm => 2_u8,
        CalibrationDecision::Preview => 1,
        CalibrationDecision::Reject(_) => 0,
    };
    let candidate_rank = rank(candidate.decision);
    let current_rank = rank(current.decision);
    if candidate_rank != current_rank {
        return candidate_rank > current_rank;
    }
    let candidate_quality = candidate.frame.quality.as_ref();
    let current_quality = current.frame.quality.as_ref();
    match (candidate_quality, current_quality) {
        (Some(candidate), Some(current)) => {
            candidate.inlier_count > current.inlier_count
                || (candidate.inlier_count == current.inlier_count
                    && (candidate.inlier_ratio > current.inlier_ratio
                        || (candidate.inlier_ratio == current.inlier_ratio
                            && candidate.median_reprojection_px < current.median_reprojection_px)))
        }
        (Some(_), None) => true,
        _ => false,
    }
}

#[derive(Debug)]
enum CascadeStageError {
    Detector(FieldDetectorError),
    Pipeline(CalibrationPipelineError),
    Manifest(String),
    Unused,
}

impl std::fmt::Display for CascadeStageError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Detector(error) => write!(formatter, "detector: {error}"),
            Self::Pipeline(error) => write!(formatter, "geometry: {error}"),
            Self::Manifest(error) => write!(formatter, "manifest: {error}"),
            Self::Unused => write!(formatter, "not needed"),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CascadeError {
    InvalidImage,
    BothFailed {
        proposal: String,
        refinement: String,
    },
}

impl fmt::Display for CascadeError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "field calibration cascade failed: {self:?}")
    }
}

impl std::error::Error for CascadeError {}

#[cfg(test)]
mod tests {
    use super::{CascadeError, PitchSearch, SearchPace, WORTH_REFINING, is_better};
    use crate::calibration::{CalibrationAttempt, CalibrationDecision};
    use shared_types::models::field_calibration::{
        CalibrationFrame, CalibrationFrameQuality, CalibrationFrameState, CalibrationSource,
    };

    #[test]
    fn insiste_al_principio_y_despues_ahorra() {
        let search = |points, thorough| PitchSearch {
            locked: false,
            points,
            thorough,
            calibration: Err(CascadeError::InvalidImage),
        };
        let mut pace = SearchPace::default();
        pace.restart(103);
        assert!(!pace.is_due(102) && pace.is_due(103));
        let mut index = 103;
        let mut asked = Vec::new();
        for _ in 0..8 {
            assert!(pace.is_due(index));
            asked.push(index);
            let worth = pace.worth(index, 12.5);
            pace.missed(index, 12.5, &search(5, 5 >= worth));
            index = (index + 1..).find(|&index| pace.is_due(index)).unwrap();
        }
        assert_eq!(asked, [103, 104, 105, 110, 115, 120, 133, 146]);
        // Tres busquedas a fondo; despues solo si se ve algo mas o tras cuatro segundos.
        assert_eq!((pace.worth(106, 12.5), pace.worth(154, 12.5)), (6, 6));
        assert_eq!(pace.worth(155, 12.5), WORTH_REFINING);
        pace.restart(160);
        assert!(pace.is_due(160) && pace.worth(160, 12.5) == WORTH_REFINING);
    }

    fn attempt(decision: CalibrationDecision, inliers: u32, ratio: f64) -> CalibrationAttempt {
        CalibrationAttempt {
            frame: CalibrationFrame {
                frame_index: 0,
                timestamp_ms: 0,
                scene_id: 0,
                state: CalibrationFrameState::Candidate,
                source: CalibrationSource::Automatic,
                observations: vec![],
                field_to_video_homography: None,
                camera: None,
                quality: Some(CalibrationFrameQuality {
                    candidate_count: 10,
                    inlier_count: inliers,
                    inlier_ratio: ratio,
                    median_reprojection_px: 2.0,
                    p95_reprojection_px: 3.0,
                    spatial_coverage: 0.2,
                    condition_number: 10.0,
                    orientation_valid: true,
                    physically_valid: true,
                }),
            },
            decision,
            inlier_observation_indices: vec![],
        }
    }

    #[test]
    fn confirmed_proposal_beats_a_rejected_refinement() {
        let proposal = attempt(CalibrationDecision::Confirm, 7, 0.7);
        let refinement = attempt(
            CalibrationDecision::Reject(crate::calibration::RejectionReason::LowInlierRatio),
            4,
            0.4,
        );
        assert!(!is_better(&refinement, &proposal));
    }

    #[test]
    fn refinement_wins_only_when_geometric_result_is_better() {
        let proposal = attempt(CalibrationDecision::Preview, 4, 0.5);
        let refinement = attempt(CalibrationDecision::Confirm, 6, 0.75);
        assert!(is_better(&refinement, &proposal));
    }
}
