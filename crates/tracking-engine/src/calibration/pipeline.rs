use std::fmt;

use shared_types::models::field_calibration::{
    CalibrationFrame, CalibrationFrameState, CalibrationSource, LandmarkObservation,
};

use super::{
    CalibrationDecision, CalibrationModelManifest, CalibrationPolicy, Correspondence, DecodeError,
    FootballFieldGeometry, HeatmapTensor, Homography, HomographyError, ImageSize, RansacConfig,
    camera_from_homography, decode_heatmaps, estimate_homography_ransac, estimate_homography_ransac_where,
    camera_calibration::camera_mismatch, homography::local_orientation_is_preserved,
};

/// Con 4 o 5 puntos casi cualquier cancha "coincide": si además no la puede ver
/// una cámara real, no se propone.
const MAXIMUM_PREVIEW_MISMATCH: f64 = 0.4;
/// Siete puntos que coinciden y forman una cámara muy realista valen aunque el
/// modelo haya visto varios puntos falsos (canchas de otra medida, gradas).
const STRONG_INLIERS: u32 = 7;
const STRONG_CAMERA_MISMATCH: f64 = 0.15;
const STRONG_INLIER_RATIO: f64 = 0.55;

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
    let horizon_ok = |homography: Homography, inliers: &[usize]| {
        let detected: Vec<_> = inliers
            .iter()
            .map(|&index| correspondences[index].video_px)
            .collect();
        homography.horizon_is_plausible(video, &detected)
    };
    let possible = |homography: Homography, inliers: &[usize]| {
        let used: Vec<_> = inliers
            .iter()
            .map(|&index| correspondences[index])
            .collect();
        local_orientation_is_preserved(homography, &used) && horizon_ok(homography, inliers)
    };
    // Si ninguna solución es posible, se devuelve la de siempre: el control de
    // calidad la rechaza y deja anotado el motivo.
    let mut estimate = estimate_homography_ransac_where(&correspondences, video, ransac, possible)
        .or_else(|_| estimate_homography_ransac(&correspondences, video, ransac))
        .map_err(CalibrationPipelineError::Homography)?;
    if !horizon_ok(estimate.homography, &estimate.inlier_indices) {
        estimate.quality.physically_valid = false;
    }
    let mut policy = policy;
    // Los puntos que marca el usuario se respetan; esto es para los detectados.
    if decoded[0].source != CalibrationSource::Manual {
        let mismatch = camera_mismatch(estimate.homography.field_to_video, video);
        let inliers = estimate.quality.inlier_count;
        if inliers < policy.minimum_confirmed_inliers && mismatch > MAXIMUM_PREVIEW_MISMATCH {
            estimate.quality.physically_valid = false;
        }
        if inliers >= STRONG_INLIERS && mismatch <= STRONG_CAMERA_MISMATCH {
            policy.minimum_inlier_ratio = policy.minimum_inlier_ratio.min(STRONG_INLIER_RATIO);
        }
    }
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
    use super::{calibrate_heatmaps, calibrate_landmarks, CalibrationAttempt};
    use crate::calibration::{
        CalibrationDecision, CalibrationModelManifest, CalibrationPolicy, ChannelLandmark,
        ColorOrder, DecodedLandmark, RejectionReason, VideoPointPixels, FootballFieldGeometry, HeatmapTensor, ImageSize, ModelRole, RansacConfig,
        ResizeMode, TensorNormalization,
    };
    use shared_types::models::field_calibration::{
        CalibrationFrameState, CalibrationSource, FootballLandmark,
    };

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

    /// Puntos detectados por small-v2 (40 canales) en cuadros reales de 1280×720.
    fn calibrate(points: &[(usize, f64, f64, f32)], source: CalibrationSource) -> CalibrationAttempt {
        let decoded: Vec<_> = points
            .iter()
            .map(|&(number, x, y, confidence)| DecodedLandmark {
                landmark: FootballLandmark::ALL[number - 1],
                position_px: VideoPointPixels { x, y },
                confidence,
                source,
            })
            .collect();
        let video = ImageSize::new(1280, 720).unwrap();
        let input = ImageSize::new(384, 384).unwrap();
        calibrate_landmarks(
            &decoded,
            &FootballFieldGeometry::new(105.0, 68.0).unwrap(),
            video,
            0,
            0,
            0,
            RansacConfig::for_model(video, input),
            CalibrationPolicy::for_model(video, input),
        )
        .unwrap()
    }

    #[test]
    fn una_camara_realista_se_confirma_aunque_haya_varios_puntos_falsos() {
        // Cámara propia en una cancha de otra medida: 7 de 12 puntos coinciden.
        let attempt = calibrate(&[
            (14, 236.3, 357.9, 0.77),
            (15, 465.5, 282.6, 0.87),
            (16, 479.8, 332.0, 0.86),
            (17, 505.4, 398.0, 0.93),
            (18, 575.1, 605.7, 0.92),
            (19, 738.3, 363.7, 0.65),
            (20, 1194.1, 317.7, 0.80),
            (34, 280.6, 277.6, 0.58),
            (35, 612.8, 285.7, 0.82),
            (36, 1149.6, 288.7, 0.76),
            (38, 264.0, 609.1, 0.64),
            (39, 907.0, 601.2, 0.68),
        ], CalibrationSource::Automatic);
        assert!(attempt.frame.quality.as_ref().unwrap().inlier_ratio < 0.6);
        assert_eq!(attempt.decision, CalibrationDecision::Confirm);
    }

    #[test]
    fn cuatro_puntos_que_ninguna_camara_puede_ver_no_se_proponen() {
        // Manchester City–Chelsea, toma detrás del arco: puntos mal identificados.
        let points = [
            (12, 348.8, 312.6, 0.39),
            (14, 412.0, 17.8, 0.56),
            (18, 1127.8, 634.0, 0.90),
            (19, 864.3, 24.3, 0.78),
            (36, 1241.2, 17.8, 0.60),
        ];
        assert_eq!(
            calibrate(&points, CalibrationSource::Automatic).decision,
            CalibrationDecision::Reject(RejectionReason::PhysicallyInvalid)
        );
        // Si los marca el usuario, se respetan.
        assert_eq!(
            calibrate(&points, CalibrationSource::Manual).decision,
            CalibrationDecision::Preview
        );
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
