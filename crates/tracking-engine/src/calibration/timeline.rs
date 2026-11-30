use std::collections::BTreeMap;

use shared_types::models::field_calibration::{CalibrationFrame, CalibrationSource};

#[derive(Debug, Default)]
pub struct CalibrationTimeline {
    frames: BTreeMap<u32, CalibrationFrame>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UpsertResult {
    Inserted,
    Replaced,
    IgnoredLowerPriority,
    RejectedInvalid,
}

impl CalibrationTimeline {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn len(&self) -> usize {
        self.frames.len()
    }
    pub fn is_empty(&self) -> bool {
        self.frames.is_empty()
    }
    pub fn get(&self, frame_index: u32) -> Option<&CalibrationFrame> {
        self.frames.get(&frame_index)
    }

    pub fn upsert(&mut self, frame: CalibrationFrame) -> UpsertResult {
        if !frame.is_numerically_valid() {
            return UpsertResult::RejectedInvalid;
        }
        match self.frames.get(&frame.frame_index) {
            None => {
                self.frames.insert(frame.frame_index, frame);
                UpsertResult::Inserted
            }
            Some(current) if current.may_be_replaced_by(frame.source) => {
                self.frames.insert(frame.frame_index, frame);
                UpsertResult::Replaced
            }
            Some(_) => UpsertResult::IgnoredLowerPriority,
        }
    }

    pub fn manual_anchor_indices(&self) -> impl Iterator<Item = u32> + '_ {
        self.frames.iter().filter_map(|(index, frame)| {
            (frame.source == CalibrationSource::Manual).then_some(*index)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{CalibrationTimeline, UpsertResult};
    use shared_types::models::field_calibration::{
        CalibrationFrame, CalibrationFrameState, CalibrationSource,
    };

    fn frame(frame_index: u32, source: CalibrationSource) -> CalibrationFrame {
        CalibrationFrame {
            frame_index,
            timestamp_ms: frame_index * 40,
            scene_id: 0,
            state: CalibrationFrameState::Confirmed,
            source,
            observations: vec![],
            field_to_video_homography: Some([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]),
            camera: None,
            quality: None,
        }
    }

    #[test]
    fn redetection_never_overwrites_a_manual_anchor() {
        let mut timeline = CalibrationTimeline::new();
        assert_eq!(
            timeline.upsert(frame(100, CalibrationSource::Manual)),
            UpsertResult::Inserted
        );
        assert_eq!(
            timeline.upsert(frame(100, CalibrationSource::Improved)),
            UpsertResult::IgnoredLowerPriority
        );
        assert_eq!(
            timeline.upsert(frame(100, CalibrationSource::Automatic)),
            UpsertResult::IgnoredLowerPriority
        );
        assert_eq!(timeline.get(100).unwrap().source, CalibrationSource::Manual);
    }

    #[test]
    fn improved_detection_replaces_an_automatic_anchor() {
        let mut timeline = CalibrationTimeline::new();
        timeline.upsert(frame(25, CalibrationSource::Automatic));
        assert_eq!(
            timeline.upsert(frame(25, CalibrationSource::Improved)),
            UpsertResult::Replaced
        );
        assert_eq!(
            timeline.get(25).unwrap().source,
            CalibrationSource::Improved
        );
    }

    #[test]
    fn invalid_numeric_data_never_enters_the_timeline() {
        let mut timeline = CalibrationTimeline::new();
        let mut invalid = frame(1, CalibrationSource::Automatic);
        invalid.field_to_video_homography.as_mut().unwrap()[0] = f64::NAN;
        assert_eq!(timeline.upsert(invalid), UpsertResult::RejectedInvalid);
        assert!(timeline.is_empty());
    }
}
