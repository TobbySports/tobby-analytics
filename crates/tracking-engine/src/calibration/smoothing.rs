use shared_types::models::field_calibration::{CalibrationFrame, CalibrationFrameState};

use super::{
    Correspondence, FootballFieldGeometry, Homography, ImageSize, RansacConfig,
    estimate_homography_ransac,
};

/// Suaviza la trayectoria de la cámara en puntos proyectados, nunca
/// promediando los nueve coeficientes de la homografía. Las anclas confirmadas
/// permanecen bit a bit iguales y ninguna ventana cruza un corte de escena.
pub fn smooth_projected_homographies(
    frames: &mut [CalibrationFrame],
    geometry: &FootballFieldGeometry,
    video: ImageSize,
    radius: usize,
) {
    if radius == 0 || frames.len() < 3 {
        return;
    }
    let original: Vec<_> = frames
        .iter()
        .map(|frame| frame.field_to_video_homography)
        .collect();
    let landmarks = [
        shared_types::models::field_calibration::FootballLandmark::TopLeftCorner,
        shared_types::models::field_calibration::FootballLandmark::TopRightCorner,
        shared_types::models::field_calibration::FootballLandmark::BottomRightCorner,
        shared_types::models::field_calibration::FootballLandmark::BottomLeftCorner,
        shared_types::models::field_calibration::FootballLandmark::HalfwayTop,
        shared_types::models::field_calibration::FootballLandmark::HalfwayBottom,
        shared_types::models::field_calibration::FootballLandmark::CenterCircleLeft,
        shared_types::models::field_calibration::FootballLandmark::CenterCircleRight,
    ];
    for index in 0..frames.len() {
        if frames[index].state != CalibrationFrameState::Propagated {
            continue;
        }
        let scene = frames[index].scene_id;
        let start = index.saturating_sub(radius);
        let end = (index + radius + 1).min(frames.len());
        let correspondences: Vec<_> = landmarks
            .into_iter()
            .filter_map(|landmark| {
                let field_m = geometry.point(landmark);
                let mut x = 0.0;
                let mut y = 0.0;
                let mut weight = 0.0;
                for neighbour in start..end {
                    if frames[neighbour].scene_id != scene {
                        continue;
                    }
                    if frames[index]
                        .frame_index
                        .abs_diff(frames[neighbour].frame_index)
                        > radius as u32
                    {
                        continue;
                    }
                    let Some(matrix) = original[neighbour] else {
                        continue;
                    };
                    let distance = index.abs_diff(neighbour) as f64;
                    let current_weight = (radius + 1) as f64 - distance;
                    let Ok(point) = (Homography {
                        field_to_video: matrix,
                    })
                    .project(field_m) else {
                        continue;
                    };
                    x += point.x * current_weight;
                    y += point.y * current_weight;
                    weight += current_weight;
                }
                (weight > 0.0).then_some(Correspondence {
                    field_m,
                    video_px: super::VideoPointPixels {
                        x: x / weight,
                        y: y / weight,
                    },
                    confidence: 1.0,
                })
            })
            .collect();
        let config = RansacConfig {
            reprojection_threshold_px: RansacConfig::for_video(video)
                .reprojection_threshold_px
                .max(2.0),
            maximum_iterations: 200,
            minimum_inliers: 6,
            seed: 0x544f_4242_5953_4d54,
        };
        if let Ok(estimate) = estimate_homography_ransac(&correspondences, video, config) {
            frames[index].field_to_video_homography = Some(estimate.homography.field_to_video);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::smooth_projected_homographies;
    use crate::calibration::{FootballFieldGeometry, ImageSize};
    use shared_types::models::field_calibration::{
        CalibrationFrame, CalibrationFrameState, CalibrationSource,
    };

    fn frame(index: u32, tx: f64, state: CalibrationFrameState) -> CalibrationFrame {
        CalibrationFrame {
            frame_index: index,
            timestamp_ms: index * 40,
            scene_id: 0,
            state,
            source: if state == CalibrationFrameState::Confirmed {
                CalibrationSource::Manual
            } else {
                CalibrationSource::Propagated
            },
            observations: vec![],
            field_to_video_homography: Some([10.0, 0.0, tx, 0.0, 10.0, 20.0, 0.0, 0.0, 1.0]),
            camera: None,
            quality: None,
        }
    }

    #[test]
    fn reduces_point_jitter_without_moving_manual_anchors() {
        let mut frames = vec![
            frame(0, 0.0, CalibrationFrameState::Confirmed),
            frame(1, 9.0, CalibrationFrameState::Propagated),
            frame(2, 0.0, CalibrationFrameState::Confirmed),
        ];
        let anchors = [
            frames[0].field_to_video_homography,
            frames[2].field_to_video_homography,
        ];
        smooth_projected_homographies(
            &mut frames,
            &FootballFieldGeometry::new(105.0, 68.0).unwrap(),
            ImageSize::new(1920, 1080).unwrap(),
            1,
        );
        let smoothed = frames[1].field_to_video_homography.unwrap()[2];
        assert!(smoothed > 3.0 && smoothed < 6.0, "tx={smoothed}");
        assert_eq!(frames[0].field_to_video_homography, anchors[0]);
        assert_eq!(frames[2].field_to_video_homography, anchors[1]);
    }
}
