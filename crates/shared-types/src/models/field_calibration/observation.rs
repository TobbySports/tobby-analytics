use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{CalibrationFrameQuality, CalibrationSource, CameraCalibration, FootballLandmark};

/// Un punto semantico observado en un cuadro de video.
///
/// Las coordenadas se guardan en pixeles del video original, nunca en la
/// entrada redimensionada del modelo ni en coordenadas del lienzo.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LandmarkObservation {
    pub landmark: FootballLandmark,
    pub position_px: [f64; 2],
    pub confidence: f64,
    pub source: CalibrationSource,
}

impl LandmarkObservation {
    pub fn is_valid(&self) -> bool {
        self.position_px.iter().copied().all(f64::is_finite)
            && self.confidence.is_finite()
            && (0.0..=1.0).contains(&self.confidence)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum CalibrationFrameState {
    Empty,
    Candidate,
    Confirmed,
    Propagated,
    Rejected,
}

/// Resultado persistible de calibrar un cuadro.
///
/// La homografia transforma metros de cancha `[x, y, 1]` a pixeles del video.
/// Se serializa en orden de filas para compartir exactamente el mismo contrato
/// entre Rust, TypeScript y la exportacion.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CalibrationFrame {
    pub frame_index: u32,
    pub timestamp_ms: u32,
    pub scene_id: u32,
    pub state: CalibrationFrameState,
    pub source: CalibrationSource,
    pub observations: Vec<LandmarkObservation>,
    pub field_to_video_homography: Option<[f64; 9]>,
    pub camera: Option<CameraCalibration>,
    pub quality: Option<CalibrationFrameQuality>,
}

impl CalibrationFrame {
    pub fn may_be_replaced_by(&self, source: CalibrationSource) -> bool {
        source.may_replace(self.source)
    }

    pub fn is_numerically_valid(&self) -> bool {
        self.observations.iter().all(LandmarkObservation::is_valid)
            && self
                .field_to_video_homography
                .as_ref()
                .is_none_or(|matrix| matrix.iter().copied().all(f64::is_finite))
            && self
                .camera
                .as_ref()
                .is_none_or(CameraCalibration::is_finite)
            && self
                .quality
                .as_ref()
                .is_none_or(CalibrationFrameQuality::is_finite)
    }
}

#[cfg(test)]
mod tests {
    use super::{CalibrationFrame, CalibrationFrameState, LandmarkObservation};
    use crate::models::field_calibration::{CalibrationSource, FootballLandmark};

    fn frame(source: CalibrationSource) -> CalibrationFrame {
        CalibrationFrame {
            frame_index: 12,
            timestamp_ms: 480,
            scene_id: 1,
            state: CalibrationFrameState::Confirmed,
            source,
            observations: vec![LandmarkObservation {
                landmark: FootballLandmark::CenterCircleLeft,
                position_px: [640.0, 360.0],
                confidence: 0.95,
                source,
            }],
            field_to_video_homography: Some([1.0, 0.0, 20.0, 0.0, 1.0, 10.0, 0.0, 0.0, 1.0]),
            camera: None,
            quality: None,
        }
    }

    #[test]
    fn automatic_result_cannot_overwrite_manual_anchor() {
        let manual = frame(CalibrationSource::Manual);
        assert!(!manual.may_be_replaced_by(CalibrationSource::Automatic));
        assert!(manual.may_be_replaced_by(CalibrationSource::Manual));
    }

    #[test]
    fn rejects_invalid_confidence_and_matrix() {
        let mut result = frame(CalibrationSource::Automatic);
        assert!(result.is_numerically_valid());
        result.observations[0].confidence = 1.1;
        assert!(!result.is_numerically_valid());
        result.observations[0].confidence = 1.0;
        result.field_to_video_homography.as_mut().unwrap()[4] = f64::NAN;
        assert!(!result.is_numerically_valid());
    }
}
