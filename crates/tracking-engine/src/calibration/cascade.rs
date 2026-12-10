use std::fmt;

use crate::player_tracking::RgbImage;

use super::{
    CalibrationAttempt, CalibrationDecision, CalibrationPipelineError, CalibrationPolicy,
    FieldDetector, FieldDetectorError, FootballFieldGeometry, ImageSize, RansacConfig,
    calibrate_landmarks,
};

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
    let video = ImageSize::new(image.width as u32, image.height as u32)
        .map_err(|_| CascadeError::InvalidImage)?;
    let proposal = run_detector(
        proposal_detector,
        image,
        geometry,
        video,
        frame_index,
        timestamp_ms,
        scene_id,
    );
    if proposal
        .as_ref()
        .is_ok_and(|attempt| attempt.decision == CalibrationDecision::Confirm)
    {
        let selected = proposal.expect("checked above");
        return Ok(CascadeCalibration {
            selected: selected.clone(),
            selected_model: CalibrationModelUsed::Proposal,
            proposal: Some(selected),
            refinement: None,
        });
    }

    let refinement = match refinement_detector.refinement() {
        Ok(detector) => run_detector(
            detector,
            image,
            geometry,
            video,
            frame_index,
            timestamp_ms,
            scene_id,
        ),
        Err(error) => Err(CascadeStageError::Manifest(format!("W18 no disponible: {error}"))),
    };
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

#[allow(clippy::too_many_arguments)]
fn run_detector(
    detector: &mut FieldDetector,
    image: &RgbImage<'_>,
    geometry: &FootballFieldGeometry,
    video: ImageSize,
    frame_index: u32,
    timestamp_ms: u32,
    scene_id: u32,
) -> Result<CalibrationAttempt, CascadeStageError> {
    let points = detector.infer(image).map_err(CascadeStageError::Detector)?;
    let model_input = detector
        .manifest()
        .input_size()
        .map_err(|error| CascadeStageError::Manifest(error.to_string()))?;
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
}

impl std::fmt::Display for CascadeStageError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Detector(error) => write!(formatter, "detector: {error}"),
            Self::Pipeline(error) => write!(formatter, "geometry: {error}"),
            Self::Manifest(error) => write!(formatter, "manifest: {error}"),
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
    use super::is_better;
    use crate::calibration::{CalibrationAttempt, CalibrationDecision};
    use shared_types::models::field_calibration::{
        CalibrationFrame, CalibrationFrameQuality, CalibrationFrameState, CalibrationSource,
    };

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
