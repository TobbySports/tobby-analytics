mod camera_calibration;
mod cascade;
mod coordinates;
mod football_geometry;
mod heatmap_decoder;
mod homography;
mod inference;
mod lens;
mod line_alignment;
mod model_manifest;
mod pipeline;
mod projection;
mod propagation;
mod quality_gate;
mod smoothing;
mod timeline;

pub use camera_calibration::{align_camera_projection_to_homography, camera_from_homography};
pub use cascade::{
    CalibrationModelUsed, CascadeCalibration, CascadeError, RefinementSource, calibrate_with_fallback,
};
pub use coordinates::{
    ImageSize, LetterboxTransform, ModelPoint, VideoPointNormalized, VideoPointPixels,
};
pub use football_geometry::{
    FieldPointMeters, FootballFieldGeometry, GeometryError, LandmarkPoint,
};
pub use heatmap_decoder::{DecodeError, DecodedLandmark, HeatmapTensor, decode_heatmaps};
pub use homography::{
    Correspondence, Homography, HomographyError, HomographyEstimate, RansacConfig,
    estimate_homography_ransac, estimate_homography_ransac_where,
};
pub use inference::{CalibrationDevice, FieldDetector, FieldDetectorError};
pub use lens::{Lens, LensFrame, LensRefinement, homography_without_lens, refine_with_lens};
pub use line_alignment::{LineAlignment, LineSample, find_line_samples, measure_alignment, undistort_samples};
pub use model_manifest::{
    CalibrationModelManifest, ChannelLandmark, ColorOrder, ManifestError, ModelRole, ResizeMode,
    TensorNormalization, small_v2_manifest, w18_manifest,
};
pub use pipeline::{
    CalibrationAttempt, CalibrationPipelineError, calibrate_heatmaps, calibrate_landmarks,
};
pub use projection::clip_segment_to_image;
pub use propagation::{PropagationError, PropagationInput, PropagationPolicy, propagate_frame};
pub use quality_gate::{CalibrationDecision, CalibrationPolicy, RejectionReason};
pub use smoothing::smooth_projected_homographies;
pub use timeline::{CalibrationTimeline, UpsertResult};
