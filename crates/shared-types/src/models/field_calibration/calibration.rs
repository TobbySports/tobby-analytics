use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::field_type::FieldType;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FieldDimensions {
    pub field_type: FieldType,
    pub length_m: f64,
    pub width_m: f64,
}

impl FieldDimensions {
    pub fn is_valid(self) -> bool {
        if !self.length_m.is_finite() || !self.width_m.is_finite() {
            return false;
        }
        let size = self.field_type.size();
        (size.min[0]..=size.max[0]).contains(&self.length_m)
            && (size.min[1]..=size.max[1]).contains(&self.width_m)
    }
}

/// Origen de una calibracion. El orden no expresa prioridad; use `priority`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum CalibrationSource {
    Empty,
    Propagated,
    Automatic,
    Improved,
    Manual,
}

impl CalibrationSource {
    pub const fn priority(self) -> u8 {
        match self {
            Self::Empty => 0,
            Self::Propagated => 1,
            Self::Automatic => 2,
            Self::Improved => 3,
            Self::Manual => 4,
        }
    }

    pub const fn may_replace(self, current: Self) -> bool {
        self.priority() >= current.priority()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CalibrationFrameQuality {
    pub candidate_count: u32,
    pub inlier_count: u32,
    pub inlier_ratio: f64,
    pub median_reprojection_px: f64,
    pub p95_reprojection_px: f64,
    pub spatial_coverage: f64,
    pub condition_number: f64,
    pub orientation_valid: bool,
    pub physically_valid: bool,
}

impl CalibrationFrameQuality {
    pub fn is_finite(&self) -> bool {
        [
            self.inlier_ratio,
            self.median_reprojection_px,
            self.p95_reprojection_px,
            self.spatial_coverage,
            self.condition_number,
        ]
        .into_iter()
        .all(f64::is_finite)
    }
}

/// Parametros de una camara para un cuadro.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CameraCalibration {
    pub translation: [f64; 3],
    pub rotation_rodrigues: [f64; 3],
    pub focal: [f64; 2],
    pub principal_point: [f64; 2],
    pub distortion: [f64; 5],
    /// Matriz proyectiva 3 x 4, por filas. Conserva exactamente la proyeccion
    /// del plano durante la propagacion temporal.
    #[serde(default)]
    pub projection_matrix: Option<[f64; 12]>,
    pub confidence: f64,
}

impl CameraCalibration {
    pub fn is_finite(&self) -> bool {
        self.translation
            .iter()
            .chain(self.rotation_rodrigues.iter())
            .chain(self.focal.iter())
            .chain(self.principal_point.iter())
            .chain(self.distortion.iter())
            .copied()
            .chain([self.confidence])
            .all(f64::is_finite)
            && self
                .projection_matrix
                .is_none_or(|matrix| matrix.into_iter().all(f64::is_finite))
    }
}

#[cfg(test)]
mod tests {
    use super::{CalibrationSource, FieldDimensions};
    use crate::models::field_calibration::field_type::FieldType;

    #[test]
    fn manual_data_cannot_be_replaced_by_automatic_data() {
        assert!(!CalibrationSource::Automatic.may_replace(CalibrationSource::Manual));
        assert!(CalibrationSource::Manual.may_replace(CalibrationSource::Automatic));
        assert!(CalibrationSource::Improved.may_replace(CalibrationSource::Automatic));
    }

    #[test]
    fn football_dimensions_follow_supported_limits() {
        assert!(
            FieldDimensions {
                field_type: FieldType::Football,
                length_m: 105.0,
                width_m: 68.0,
            }
            .is_valid()
        );
        assert!(
            !FieldDimensions {
                field_type: FieldType::Football,
                length_m: 89.9,
                width_m: 68.0,
            }
            .is_valid()
        );
    }
}
