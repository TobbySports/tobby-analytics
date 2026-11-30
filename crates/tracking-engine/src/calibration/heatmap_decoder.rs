use std::fmt;

use shared_types::models::field_calibration::{CalibrationSource, FootballLandmark};

use super::{
    CalibrationModelManifest, ImageSize, LetterboxTransform, ManifestError, ModelPoint, ModelRole,
    ResizeMode, VideoPointPixels,
};

#[derive(Debug, Clone, Copy)]
pub struct HeatmapTensor<'a> {
    pub data: &'a [f32],
    pub channels: usize,
    pub height: usize,
    pub width: usize,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DecodedLandmark {
    pub landmark: FootballLandmark,
    pub position_px: VideoPointPixels,
    pub confidence: f32,
    pub source: CalibrationSource,
}

pub fn decode_heatmaps(
    tensor: HeatmapTensor<'_>,
    manifest: &CalibrationModelManifest,
    video: ImageSize,
) -> Result<Vec<DecodedLandmark>, DecodeError> {
    manifest.validate().map_err(DecodeError::InvalidManifest)?;
    let expected_len = tensor
        .channels
        .checked_mul(tensor.height)
        .and_then(|value| value.checked_mul(tensor.width))
        .ok_or(DecodeError::InvalidShape)?;
    if tensor.width == 0 || tensor.height == 0 || tensor.data.len() != expected_len {
        return Err(DecodeError::InvalidShape);
    }
    if tensor.channels != manifest.output_channels as usize {
        return Err(DecodeError::ChannelCountMismatch {
            expected: manifest.output_channels as usize,
            actual: tensor.channels,
        });
    }
    let expected_width = manifest.input_width / manifest.heatmap_stride;
    let expected_height = manifest.input_height / manifest.heatmap_stride;
    if tensor.width != expected_width as usize || tensor.height != expected_height as usize {
        return Err(DecodeError::SpatialShapeMismatch {
            expected: [expected_width, expected_height],
            actual: [tensor.width as u32, tensor.height as u32],
        });
    }

    let input = manifest
        .input_size()
        .map_err(DecodeError::InvalidManifest)?;
    let transform = LetterboxTransform::new(video, input);
    let channel_len = tensor.width * tensor.height;
    let step_x = f64::from(input.width) / tensor.width as f64;
    let step_y = f64::from(input.height) / tensor.height as f64;
    let source = match manifest.role {
        ModelRole::Proposal => CalibrationSource::Automatic,
        ModelRole::Refinement => CalibrationSource::Improved,
    };
    let mut decoded = Vec::with_capacity(manifest.channels.len());

    for mapping in &manifest.channels {
        let start = mapping.channel as usize * channel_len;
        let map = &tensor.data[start..start + channel_len];
        let Some((peak_index, peak)) = map
            .iter()
            .copied()
            .enumerate()
            .filter(|(_, value)| value.is_finite())
            .max_by(|left, right| left.1.total_cmp(&right.1))
        else {
            continue;
        };
        if peak < manifest.minimum_confidence {
            continue;
        }

        let peak_y = peak_index / tensor.width;
        let peak_x = peak_index % tensor.width;
        let x0 = peak_x.saturating_sub(3);
        let y0 = peak_y.saturating_sub(3);
        let x1 = (peak_x + 4).min(tensor.width);
        let y1 = (peak_y + 4).min(tensor.height);
        let mut weight_sum = 0.0_f64;
        let mut weighted_x = 0.0_f64;
        let mut weighted_y = 0.0_f64;
        for y in y0..y1 {
            for x in x0..x1 {
                let value = f64::from(map[y * tensor.width + x].max(0.0));
                let weight = value * value;
                weight_sum += weight;
                weighted_x += weight * x as f64;
                weighted_y += weight * y as f64;
            }
        }
        let (heatmap_x, heatmap_y) = if weight_sum > 1.0e-12 {
            (weighted_x / weight_sum, weighted_y / weight_sum)
        } else {
            (peak_x as f64, peak_y as f64)
        };
        let model_point = ModelPoint {
            x: heatmap_x * step_x,
            y: heatmap_y * step_y,
        };
        let position_px = match manifest.resize_mode {
            ResizeMode::Letterbox => transform
                .model_to_video(model_point)
                .map_err(|_| DecodeError::NonFinitePoint)?,
            ResizeMode::Stretch => VideoPointPixels {
                x: model_point.x * f64::from(video.width) / f64::from(input.width),
                y: model_point.y * f64::from(video.height) / f64::from(input.height),
            },
        };
        if position_px.x < 0.0
            || position_px.y < 0.0
            || position_px.x > f64::from(video.width)
            || position_px.y > f64::from(video.height)
        {
            continue;
        }
        decoded.push(DecodedLandmark {
            landmark: mapping.landmark,
            position_px,
            confidence: peak.clamp(0.0, 1.0),
            source,
        });
    }
    Ok(decoded)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DecodeError {
    InvalidManifest(ManifestError),
    InvalidShape,
    ChannelCountMismatch {
        expected: usize,
        actual: usize,
    },
    SpatialShapeMismatch {
        expected: [u32; 2],
        actual: [u32; 2],
    },
    NonFinitePoint,
}

impl fmt::Display for DecodeError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "cannot decode calibration heatmaps: {self:?}")
    }
}

impl std::error::Error for DecodeError {}

#[cfg(test)]
mod tests {
    use super::{DecodeError, HeatmapTensor, decode_heatmaps};
    use crate::calibration::{
        CalibrationModelManifest, ChannelLandmark, ColorOrder, ImageSize, ModelRole, ResizeMode,
        TensorNormalization,
    };
    use shared_types::models::field_calibration::{CalibrationSource, FootballLandmark};

    fn manifest(output_channels: u32) -> CalibrationModelManifest {
        CalibrationModelManifest {
            format_version: 1,
            model_id: "field-40".into(),
            model_version: "1".into(),
            role: ModelRole::Proposal,
            input_width: 8,
            input_height: 8,
            heatmap_stride: 2,
            output_channels,
            color_order: ColorOrder::Rgb,
            resize_mode: ResizeMode::Letterbox,
            padding_rgb: [0, 0, 0],
            normalization: TensorNormalization {
                mean: [0.0; 3],
                std: [1.0; 3],
            },
            minimum_confidence: 0.3,
            channels: vec![ChannelLandmark {
                channel: 0,
                landmark: FootballLandmark::CenterCircleLeft,
            }],
            sha256: "a".repeat(64),
            training_data: "test".into(),
            license: "test".into(),
        }
    }

    #[test]
    fn accepts_a_40_channel_tensor_and_decodes_known_semantics() {
        let mut data = vec![0.0_f32; 40 * 4 * 4];
        data[2 * 4 + 2] = 0.9;
        let result = decode_heatmaps(
            HeatmapTensor {
                data: &data,
                channels: 40,
                height: 4,
                width: 4,
            },
            &manifest(40),
            ImageSize::new(16, 8).unwrap(),
        )
        .unwrap();
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].landmark, FootballLandmark::CenterCircleLeft);
        assert_eq!(result[0].source, CalibrationSource::Automatic);
        assert!((result[0].position_px.x - 8.0).abs() < 1.0e-9);
        assert!((result[0].position_px.y - 4.0).abs() < 1.0e-9);
    }

    #[test]
    fn ignores_peaks_that_fall_inside_letterbox_padding() {
        let mut data = vec![0.0_f32; 40 * 4 * 4];
        data[0] = 0.9;
        let result = decode_heatmaps(
            HeatmapTensor {
                data: &data,
                channels: 40,
                height: 4,
                width: 4,
            },
            &manifest(40),
            ImageSize::new(16, 8).unwrap(),
        )
        .unwrap();
        assert!(result.is_empty());
    }

    #[test]
    fn rejects_a_tensor_with_the_wrong_number_of_channels() {
        let data = vec![0.0_f32; 32 * 4 * 4];
        assert_eq!(
            decode_heatmaps(
                HeatmapTensor {
                    data: &data,
                    channels: 32,
                    height: 4,
                    width: 4
                },
                &manifest(40),
                ImageSize::new(16, 8).unwrap(),
            ),
            Err(DecodeError::ChannelCountMismatch {
                expected: 40,
                actual: 32
            })
        );
    }

    #[test]
    fn legacy_stretch_mode_matches_the_current_training_notebook() {
        let mut data = vec![0.0_f32; 32 * 4 * 4];
        data[3 * 4 + 2] = 0.9;
        let mut model = manifest(32);
        model.resize_mode = ResizeMode::Stretch;
        let result = decode_heatmaps(
            HeatmapTensor {
                data: &data,
                channels: 32,
                height: 4,
                width: 4,
            },
            &model,
            ImageSize::new(16, 8).unwrap(),
        )
        .unwrap();
        assert_eq!(result.len(), 1);
        assert!((result[0].position_px.x - 8.0).abs() < 1.0e-9);
        assert!((result[0].position_px.y - 6.0).abs() < 1.0e-9);
    }
}
