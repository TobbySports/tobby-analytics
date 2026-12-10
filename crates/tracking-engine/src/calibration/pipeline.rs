use std::fmt;

use shared_types::models::field_calibration::{
    CalibrationFrame, CalibrationFrameState, LandmarkObservation,
};

use super::{
    CalibrationDecision, CalibrationModelManifest, CalibrationPolicy, Correspondence, DecodeError,
    FootballFieldGeometry, HeatmapTensor, HomographyError, ImageSize, RansacConfig,
    camera_from_homography, decode_heatmaps, estimate_homography_ransac,
};

#[derive(Debug, Clone, PartialEq)]
pub struct CalibrationAttempt {
    pub frame: CalibrationFrame,
    pub decision: CalibrationDecision,
    pub inlier_observation_indices: Vec<usize>,
}

#[allow(clippy::too_many_arguments)]
pub fn calibrate_heatmaps(
    tensor: HeatmapTensor<'_>,
    manifest: &CalibrationModelManifest,
    geometry: &FootballFieldGeometry,
    video: ImageSize,
    frame_index: u32,
    timestamp_ms: u32,
    scene_id: u32,
    ransac: RansacConfig,
    policy: CalibrationPolicy,
) -> Result<CalibrationAttempt, CalibrationPipelineError> {
    let decoded =
        decode_heatmaps(tensor, manifest, video).map_err(CalibrationPipelineError::Decode)?;
    calibrate_landmarks(
        &decoded,
        geometry,
        video,
        frame_index,
        timestamp_ms,
        scene_id,
        ransac,
        policy,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn calibrate_landmarks(
    decoded: &[super::DecodedLandmark],
    geometry: &FootballFieldGeometry,
    video: ImageSize,
    frame_index: u32,
    timestamp_ms: u32,
    scene_id: u32,
    ransac: RansacConfig,
    policy: CalibrationPolicy,
) -> Result<CalibrationAttempt, CalibrationPipelineError> {
    if decoded.len() < 4 {
        return Err(CalibrationPipelineError::InsufficientDecodedPoints(
            decoded.len(),
        ));
    }
    let correspondences: Vec<_> = decoded
        .iter()
        .map(|point| Correspondence {
            field_m: geometry.point(point.landmark),
            video_px: point.position_px,
            confidence: f64::from(point.confidence),
        })
        .collect();
    let estimate = estimate_homography_ransac(&correspondences, video, ransac)
        .map_err(CalibrationPipelineError::Homography)?;
    let decision = policy.decide(&estimate.quality);
    let state = match decision {
        CalibrationDecision::Preview => CalibrationFrameState::Candidate,
        CalibrationDecision::Confirm => CalibrationFrameState::Confirmed,
        CalibrationDecision::Reject(_) => CalibrationFrameState::Rejected,
    };
    let source = decoded[0].source;
    let observations = decoded
        .iter()
        .map(|point| LandmarkObservation {
            landmark: point.landmark,
            position_px: [point.position_px.x, point.position_px.y],
            confidence: f64::from(point.confidence),
            source: point.source,
        })
        .collect();
    let field_to_video_homography = (!matches!(decision, CalibrationDecision::Reject(_)))
        .then_some(estimate.homography.field_to_video);
    let camera = field_to_video_homography.and_then(|homography| {
        camera_from_homography(
            homography,
            video,
            geometry.dimensions(),
            estimate.quality.inlier_ratio,
        )
    });
    Ok(CalibrationAttempt {
        frame: CalibrationFrame {
            frame_index,
            timestamp_ms,
            scene_id,
            state,
            source,
            observations,
            field_to_video_homography,
            camera,
            quality: Some(estimate.quality),
        },
        decision,
        inlier_observation_indices: estimate.inlier_indices,
    })
}

#[derive(Debug)]
pub enum CalibrationPipelineError {
    Decode(DecodeError),
    InsufficientDecodedPoints(usize),
    Homography(HomographyError),
}

impl fmt::Display for CalibrationPipelineError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "calibration pipeline failed: {self:?}")
    }
}

impl std::error::Error for CalibrationPipelineError {}

#[cfg(test)]
mod tests {
    use super::calibrate_heatmaps;
    use crate::calibration::{
        CalibrationDecision, CalibrationModelManifest, CalibrationPolicy, ChannelLandmark,
        ColorOrder, FootballFieldGeometry, HeatmapTensor, ImageSize, ModelRole, RansacConfig,
        ResizeMode, TensorNormalization,
    };
    use shared_types::models::field_calibration::{CalibrationFrameState, FootballLandmark};

    fn manifest() -> CalibrationModelManifest {
        CalibrationModelManifest {
            format_version: 1,
            model_id: "synthetic-40".into(),
            model_version: "1".into(),
            role: ModelRole::Proposal,
            input_width: 100,
            input_height: 100,
            heatmap_stride: 1,
            output_channels: 40,
            color_order: ColorOrder::Rgb,
            resize_mode: ResizeMode::Stretch,
            padding_rgb: [0, 0, 0],
            normalization: TensorNormalization {
                mean: [0.0; 3],
                std: [1.0; 3],
            },
            minimum_confidence: 0.3,
            channels: [
                FootballLandmark::TopLeftCorner,
                FootballLandmark::TopRightCorner,
                FootballLandmark::BottomRightCorner,
                FootballLandmark::BottomLeftCorner,
                FootballLandmark::HalfwayTop,
                FootballLandmark::HalfwayBottom,
            ]
            .into_iter()
            .enumerate()
            .map(|(channel, landmark)| ChannelLandmark {
                channel: channel as u32,
                landmark,
            })
            .collect(),
            sha256: "a".repeat(64),
            training_data: "synthetic".into(),
            license: "test".into(),
        }
    }

    #[test]
    fn rejected_geometry_is_not_exposed_for_drawing() {
        let mut data = vec![0.0_f32; 40 * 100 * 100];
        let peaks = [(10, 10), (90, 10), (90, 70), (10, 70), (50, 10), (50, 70)];
        for (channel, (x, y)) in peaks.into_iter().enumerate() {
            data[channel * 10_000 + y * 100 + x] = 1.0;
        }
        let policy = CalibrationPolicy {
            minimum_spatial_coverage: 0.9,
            ..CalibrationPolicy::default()
        };
        let attempt = calibrate_heatmaps(
            HeatmapTensor {
                data: &data,
                channels: 40,
                height: 100,
                width: 100,
            },
            &manifest(),
            &FootballFieldGeometry::new(105.0, 68.0).unwrap(),
            ImageSize::new(100, 100).unwrap(),
            5,
            200,
            0,
            RansacConfig {
                reprojection_threshold_px: 1.0,
                maximum_iterations: 100,
                minimum_inliers: 4,
                seed: 1,
            },
            policy,
        )
        .unwrap();
        assert!(matches!(attempt.decision, CalibrationDecision::Reject(_)));
        assert_eq!(attempt.frame.state, CalibrationFrameState::Rejected);
        assert!(attempt.frame.field_to_video_homography.is_none());
    }
}
