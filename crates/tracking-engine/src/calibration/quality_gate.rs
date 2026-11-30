use shared_types::models::field_calibration::CalibrationFrameQuality;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CalibrationPolicy {
    pub minimum_preview_inliers: u32,
    pub minimum_confirmed_inliers: u32,
    pub minimum_inlier_ratio: f64,
    pub maximum_median_reprojection_px: f64,
    pub maximum_p95_reprojection_px: f64,
    pub minimum_spatial_coverage: f64,
    pub maximum_condition_number: f64,
}

impl Default for CalibrationPolicy {
    fn default() -> Self {
        Self {
            minimum_preview_inliers: 4,
            minimum_confirmed_inliers: 6,
            minimum_inlier_ratio: 0.60,
            maximum_median_reprojection_px: 3.0,
            maximum_p95_reprojection_px: 8.0,
            minimum_spatial_coverage: 0.04,
            maximum_condition_number: 1.0e7,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CalibrationDecision {
    Preview,
    Confirm,
    Reject(RejectionReason),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RejectionReason {
    NonFinite,
    InsufficientPoints,
    LowInlierRatio,
    HighReprojectionError,
    PoorSpatialCoverage,
    IllConditioned,
    InvalidOrientation,
    PhysicallyInvalid,
}

impl CalibrationPolicy {
    pub fn for_model(video: super::ImageSize, model_input: super::ImageSize) -> Self {
        let scale_x = f64::from(video.width) / f64::from(model_input.width);
        let scale_y = f64::from(video.height) / f64::from(model_input.height);
        let scale = scale_x.max(scale_y);
        Self {
            maximum_median_reprojection_px: 3.0 * scale,
            maximum_p95_reprojection_px: 8.0 * scale,
            ..Self::default()
        }
    }

    pub fn decide(&self, quality: &CalibrationFrameQuality) -> CalibrationDecision {
        if !quality.is_finite() {
            return CalibrationDecision::Reject(RejectionReason::NonFinite);
        }
        if quality.inlier_count < self.minimum_preview_inliers {
            return CalibrationDecision::Reject(RejectionReason::InsufficientPoints);
        }
        if !quality.orientation_valid {
            return CalibrationDecision::Reject(RejectionReason::InvalidOrientation);
        }
        if !quality.physically_valid {
            return CalibrationDecision::Reject(RejectionReason::PhysicallyInvalid);
        }
        if quality.inlier_ratio < self.minimum_inlier_ratio {
            return CalibrationDecision::Reject(RejectionReason::LowInlierRatio);
        }
        if quality.median_reprojection_px > self.maximum_median_reprojection_px
            || quality.p95_reprojection_px > self.maximum_p95_reprojection_px
        {
            return CalibrationDecision::Reject(RejectionReason::HighReprojectionError);
        }
        if quality.spatial_coverage < self.minimum_spatial_coverage {
            return CalibrationDecision::Reject(RejectionReason::PoorSpatialCoverage);
        }
        if quality.condition_number > self.maximum_condition_number {
            return CalibrationDecision::Reject(RejectionReason::IllConditioned);
        }
        if quality.inlier_count < self.minimum_confirmed_inliers {
            CalibrationDecision::Preview
        } else {
            CalibrationDecision::Confirm
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{CalibrationDecision, CalibrationPolicy, RejectionReason};
    use shared_types::models::field_calibration::CalibrationFrameQuality;

    fn quality(inliers: u32) -> CalibrationFrameQuality {
        CalibrationFrameQuality {
            candidate_count: inliers,
            inlier_count: inliers,
            inlier_ratio: 1.0,
            median_reprojection_px: 1.0,
            p95_reprojection_px: 2.0,
            spatial_coverage: 0.25,
            condition_number: 100.0,
            orientation_valid: true,
            physically_valid: true,
        }
    }

    #[test]
    fn four_points_only_enable_a_preview_and_six_enable_confirmation() {
        let policy = CalibrationPolicy::default();
        assert_eq!(
            policy.decide(&quality(3)),
            CalibrationDecision::Reject(RejectionReason::InsufficientPoints)
        );
        assert_eq!(policy.decide(&quality(4)), CalibrationDecision::Preview);
        assert_eq!(policy.decide(&quality(5)), CalibrationDecision::Preview);
        assert_eq!(policy.decide(&quality(6)), CalibrationDecision::Confirm);
    }

    #[test]
    fn rejects_a_numerically_good_but_spatially_weak_solution() {
        let policy = CalibrationPolicy::default();
        let mut weak = quality(8);
        weak.spatial_coverage = 0.005;
        assert_eq!(
            policy.decide(&weak),
            CalibrationDecision::Reject(RejectionReason::PoorSpatialCoverage)
        );
    }

    #[test]
    fn rejects_wrong_orientation_before_drawing_the_field() {
        let policy = CalibrationPolicy::default();
        let mut reversed = quality(10);
        reversed.orientation_valid = false;
        assert_eq!(
            policy.decide(&reversed),
            CalibrationDecision::Reject(RejectionReason::InvalidOrientation)
        );
    }

    #[test]
    fn model_error_limits_are_converted_to_original_video_pixels() {
        let policy = CalibrationPolicy::for_model(
            crate::calibration::ImageSize::new(1920, 1080).unwrap(),
            crate::calibration::ImageSize::new(384, 384).unwrap(),
        );
        assert_eq!(policy.maximum_median_reprojection_px, 15.0);
        assert_eq!(policy.maximum_p95_reprojection_px, 40.0);
    }
}
