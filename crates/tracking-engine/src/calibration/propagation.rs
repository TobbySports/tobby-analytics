use shared_types::models::field_calibration::{
    CalibrationFrame, CalibrationFrameState, CalibrationSource,
};

use crate::player_tracking::CameraMotion;

use super::Homography;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PropagationInput {
    /// Movimiento que lleva pixeles del cuadro anterior al actual.
    pub previous_to_current: CameraMotion,
    pub scene_change: f64,
    /// Falso cuando el estimador no encontro suficientes referencias.
    pub motion_reliable: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PropagationPolicy {
    pub scene_cut_threshold: f64,
    pub observation_confidence_decay: f64,
}

impl Default for PropagationPolicy {
    fn default() -> Self {
        Self {
            scene_cut_threshold: 15.0,
            observation_confidence_decay: 0.995,
        }
    }
}

pub fn propagate_frame(
    previous: &CalibrationFrame,
    input: PropagationInput,
    frame_index: u32,
    timestamp_ms: u32,
    scene_id: u32,
    policy: PropagationPolicy,
) -> Result<CalibrationFrame, PropagationError> {
    if !input.scene_change.is_finite() || input.scene_change >= policy.scene_cut_threshold {
        return Err(PropagationError::SceneCut);
    }
    if !input.motion_reliable {
        return Err(PropagationError::UnreliableMotion);
    }
    if previous.state == CalibrationFrameState::Rejected {
        return Err(PropagationError::RejectedSource);
    }
    let previous_homography = previous
        .field_to_video_homography
        .ok_or(PropagationError::MissingHomography)?;
    let transition = affine_matrix(input.previous_to_current);
    let current_homography = multiply_3x3(transition, previous_homography);
    let homography = Homography {
        field_to_video: current_homography,
    };
    if !homography
        .field_to_video
        .iter()
        .all(|value| value.is_finite())
    {
        return Err(PropagationError::NonFinite);
    }

    let mut observations = previous.observations.clone();
    for observation in &mut observations {
        let moved = input
            .previous_to_current
            .apply_point(observation.position_px);
        if !moved.iter().all(|value| value.is_finite()) {
            return Err(PropagationError::NonFinite);
        }
        observation.position_px = moved;
        observation.confidence =
            (observation.confidence * policy.observation_confidence_decay).clamp(0.0, 1.0);
        observation.source = CalibrationSource::Propagated;
    }

    let camera = previous.camera.map(|mut camera| {
        if let Some(projection) = camera.projection_matrix {
            let mut transformed = [0.0; 12];
            for row in 0..3 {
                for column in 0..4 {
                    for inner in 0..3 {
                        transformed[row * 4 + column] +=
                            transition[row * 3 + inner] * projection[inner * 4 + column];
                    }
                }
            }
            camera.projection_matrix = Some(transformed);
        }
        camera.confidence =
            (camera.confidence * policy.observation_confidence_decay).clamp(0.0, 1.0);
        camera
    });
    Ok(CalibrationFrame {
        frame_index,
        timestamp_ms,
        scene_id,
        state: CalibrationFrameState::Propagated,
        source: CalibrationSource::Propagated,
        observations,
        field_to_video_homography: Some(current_homography),
        camera,
        // La calidad de deteccion del ancla no describe el movimiento actual.
        // Se calculara una calidad temporal cuando LK exponga sus inliers.
        quality: None,
    })
}

fn affine_matrix(motion: CameraMotion) -> [f64; 9] {
    let m = motion.m;
    [m[0], m[1], m[2], m[3], m[4], m[5], 0.0, 0.0, 1.0]
}

fn multiply_3x3(left: [f64; 9], right: [f64; 9]) -> [f64; 9] {
    let mut result = [0.0; 9];
    for row in 0..3 {
        for column in 0..3 {
            for index in 0..3 {
                result[row * 3 + column] += left[row * 3 + index] * right[index * 3 + column];
            }
        }
    }
    result
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PropagationError {
    SceneCut,
    UnreliableMotion,
    RejectedSource,
    MissingHomography,
    NonFinite,
}

#[cfg(test)]
mod tests {
    use super::{PropagationError, PropagationInput, PropagationPolicy, propagate_frame};
    use crate::player_tracking::CameraMotion;
    use shared_types::models::field_calibration::{
        CalibrationFrame, CalibrationFrameState, CalibrationSource, CameraCalibration,
        FootballLandmark, LandmarkObservation,
    };

    fn anchor() -> CalibrationFrame {
        CalibrationFrame {
            frame_index: 10,
            timestamp_ms: 400,
            scene_id: 1,
            state: CalibrationFrameState::Confirmed,
            source: CalibrationSource::Manual,
            observations: vec![LandmarkObservation {
                landmark: FootballLandmark::CenterCircleLeft,
                position_px: [100.0, 200.0],
                confidence: 1.0,
                source: CalibrationSource::Manual,
            }],
            field_to_video_homography: Some([2.0, 0.0, 10.0, 0.0, 3.0, 20.0, 0.0, 0.0, 1.0]),
            camera: None,
            quality: None,
        }
    }

    #[test]
    fn camera_translation_moves_homography_and_observations() {
        let mut source = anchor();
        source.camera = Some(CameraCalibration {
            translation: [0.0, 0.0, 1.0],
            rotation_rodrigues: [0.0; 3],
            focal: [1.0, 1.0],
            principal_point: [0.0, 0.0],
            distortion: [0.0; 5],
            projection_matrix: Some([2.0, 0.0, 0.0, 10.0, 0.0, 3.0, 0.0, 20.0, 0.0, 0.0, 1.0, 1.0]),
            confidence: 1.0,
        });
        let frame = propagate_frame(
            &source,
            PropagationInput {
                previous_to_current: CameraMotion {
                    m: [1.0, 0.0, 5.0, 0.0, 1.0, -2.0],
                },
                scene_change: 2.0,
                motion_reliable: true,
            },
            11,
            440,
            1,
            PropagationPolicy::default(),
        )
        .unwrap();
        assert_eq!(frame.source, CalibrationSource::Propagated);
        assert_eq!(frame.observations[0].position_px, [105.0, 198.0]);
        let h = frame.field_to_video_homography.unwrap();
        assert_eq!(h[2], 15.0);
        assert_eq!(h[5], 18.0);
        let projection = frame.camera.unwrap().projection_matrix.unwrap();
        assert_eq!(projection[3], 15.0);
        assert_eq!(projection[7], 18.0);
    }

    #[test]
    fn never_crosses_a_scene_cut_or_unreliable_transition() {
        let cut = propagate_frame(
            &anchor(),
            PropagationInput {
                previous_to_current: CameraMotion::IDENTITY,
                scene_change: 20.0,
                motion_reliable: true,
            },
            11,
            440,
            2,
            PropagationPolicy::default(),
        );
        assert_eq!(cut, Err(PropagationError::SceneCut));
        let lost = propagate_frame(
            &anchor(),
            PropagationInput {
                previous_to_current: CameraMotion::IDENTITY,
                scene_change: 0.0,
                motion_reliable: false,
            },
            11,
            440,
            1,
            PropagationPolicy::default(),
        );
        assert_eq!(lost, Err(PropagationError::UnreliableMotion));
    }
}
