use std::collections::HashSet;
use std::fmt;

use serde::{Deserialize, Serialize};
use shared_types::models::field_calibration::FootballLandmark;

use super::ImageSize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ModelRole {
    Proposal,
    Refinement,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum ColorOrder {
    Rgb,
    Bgr,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ResizeMode {
    /// Compatibilidad con los pesos v1: cada eje se escala por separado.
    Stretch,
    /// Conserva la relacion de aspecto y completa con bordes.
    Letterbox,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct TensorNormalization {
    pub mean: [f32; 3],
    pub std: [f32; 3],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChannelLandmark {
    pub channel: u32,
    pub landmark: FootballLandmark,
}

/// Contrato que acompana cada peso ONNX propio de Tobby.
///
/// El motor no presupone que small-v2 y W18 tengan el mismo orden. El
/// manifiesto vuelve explicita esa relacion y evita interpretar un
/// canal como un punto distinto al usado durante el entrenamiento.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CalibrationModelManifest {
    pub format_version: u32,
    pub model_id: String,
    pub model_version: String,
    pub role: ModelRole,
    pub input_width: u32,
    pub input_height: u32,
    pub heatmap_stride: u32,
    pub output_channels: u32,
    pub color_order: ColorOrder,
    pub resize_mode: ResizeMode,
    #[serde(default)]
    pub padding_rgb: [u8; 3],
    pub normalization: TensorNormalization,
    pub minimum_confidence: f32,
    pub channels: Vec<ChannelLandmark>,
    pub sha256: String,
    pub training_data: String,
    pub license: String,
}

impl CalibrationModelManifest {
    pub fn input_size(&self) -> Result<ImageSize, ManifestError> {
        self.validate()?;
        ImageSize::new(self.input_width, self.input_height)
            .map_err(|_| ManifestError::InvalidInputSize)
    }

    pub fn validate(&self) -> Result<(), ManifestError> {
        if self.format_version != 1 {
            return Err(ManifestError::UnsupportedFormatVersion(self.format_version));
        }
        if self.model_id.trim().is_empty() || self.model_version.trim().is_empty() {
            return Err(ManifestError::MissingIdentity);
        }
        if self.input_width == 0 || self.input_height == 0 || self.heatmap_stride == 0 {
            return Err(ManifestError::InvalidInputSize);
        }
        if self.output_channels == 0 || self.channels.is_empty() {
            return Err(ManifestError::MissingChannels);
        }
        if !self.minimum_confidence.is_finite() || !(0.0..=1.0).contains(&self.minimum_confidence) {
            return Err(ManifestError::InvalidConfidence);
        }
        if !self
            .normalization
            .mean
            .iter()
            .all(|value| value.is_finite())
            || !self
                .normalization
                .std
                .iter()
                .all(|value| value.is_finite() && *value > 0.0)
        {
            return Err(ManifestError::InvalidNormalization);
        }
        if self.sha256.len() != 64 || !self.sha256.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(ManifestError::InvalidSha256);
        }

        let mut channel_indices = HashSet::with_capacity(self.channels.len());
        let mut landmarks = HashSet::with_capacity(self.channels.len());
        for mapping in &self.channels {
            if mapping.channel >= self.output_channels {
                return Err(ManifestError::ChannelOutOfRange(mapping.channel));
            }
            if !channel_indices.insert(mapping.channel) {
                return Err(ManifestError::DuplicateChannel(mapping.channel));
            }
            if !landmarks.insert(mapping.landmark) {
                return Err(ManifestError::DuplicateLandmark(mapping.landmark));
            }
        }
        Ok(())
    }
}

fn verified_32_channels() -> Vec<ChannelLandmark> {
    FootballLandmark::ALL
        .into_iter()
        .enumerate()
        .map(|(channel, landmark)| ChannelLandmark {
            channel: channel as u32,
            landmark,
        })
        .collect()
}

/// Peso rapido actual. Se conserva como v1 de 32 canales mientras se entrena
/// la cabeza definitiva de 40 canales.
pub fn legacy_small_v2_manifest() -> CalibrationModelManifest {
    legacy_manifest(
        "tobby-field-small-v2-384",
        ModelRole::Proposal,
        384,
        "3b0d1953e2c8fbe0160c4e22b459cdf8ec22c669971c0da2a7c038d47fc57d94",
    )
}

/// Peso de refinamiento actual, usado solo en cuadros dudosos o cuando el
/// usuario solicita «mejorar este cuadro».
pub fn legacy_w18_manifest() -> CalibrationModelManifest {
    legacy_manifest(
        "tobby-field-w18-512",
        ModelRole::Refinement,
        512,
        "5274d6b3c0b2a94b6eba3b626b582e5d042e08d965a8f12698bb5c27013ec7d7",
    )
}

fn legacy_manifest(
    model_id: &str,
    role: ModelRole,
    input_size: u32,
    sha256: &str,
) -> CalibrationModelManifest {
    CalibrationModelManifest {
        format_version: 1,
        model_id: model_id.to_owned(),
        model_version: "1.0.0-legacy32".to_owned(),
        role,
        input_width: input_size,
        input_height: input_size,
        heatmap_stride: 4,
        output_channels: 32,
        color_order: ColorOrder::Rgb,
        resize_mode: ResizeMode::Stretch,
        padding_rgb: [0, 0, 0],
        normalization: TensorNormalization {
            mean: [0.485, 0.456, 0.406],
            std: [0.229, 0.224, 0.225],
        },
        minimum_confidence: 0.3,
        channels: verified_32_channels(),
        sha256: sha256.to_owned(),
        training_data: "football-field-detection v18, CC BY 4.0".to_owned(),
        license: "Tobby weights; dataset attribution required".to_owned(),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ManifestError {
    UnsupportedFormatVersion(u32),
    MissingIdentity,
    InvalidInputSize,
    MissingChannels,
    InvalidConfidence,
    InvalidNormalization,
    InvalidSha256,
    ChannelOutOfRange(u32),
    DuplicateChannel(u32),
    DuplicateLandmark(FootballLandmark),
}

impl fmt::Display for ManifestError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "invalid calibration model manifest: {self:?}")
    }
}

impl std::error::Error for ManifestError {}

#[cfg(test)]
mod tests {
    use super::{
        CalibrationModelManifest, ChannelLandmark, ColorOrder, ManifestError, ModelRole,
        ResizeMode, TensorNormalization, legacy_small_v2_manifest, legacy_w18_manifest,
    };
    use shared_types::models::field_calibration::FootballLandmark;

    fn manifest(channels: u32) -> CalibrationModelManifest {
        CalibrationModelManifest {
            format_version: 1,
            model_id: "tobby-field-small-v2".to_owned(),
            model_version: "1.0.0".to_owned(),
            role: ModelRole::Proposal,
            input_width: 384,
            input_height: 384,
            heatmap_stride: 4,
            output_channels: channels,
            color_order: ColorOrder::Rgb,
            resize_mode: ResizeMode::Stretch,
            padding_rgb: [0, 0, 0],
            normalization: TensorNormalization {
                mean: [0.485, 0.456, 0.406],
                std: [0.229, 0.224, 0.225],
            },
            minimum_confidence: 0.35,
            channels: FootballLandmark::ALL
                .into_iter()
                .take(channels as usize)
                .enumerate()
                .map(|(channel, landmark)| ChannelLandmark {
                    channel: channel as u32,
                    landmark,
                })
                .collect(),
            sha256: "a".repeat(64),
            training_data: "tobby-field-v1".to_owned(),
            license: "proprietary-weights".to_owned(),
        }
    }

    #[test]
    fn own_model_covers_the_32_verified_landmarks() {
        let model = manifest(32);
        assert_eq!(FootballLandmark::COUNT, 32);
        assert_eq!(model.channels.len(), 32);
        assert!(model.validate().is_ok());
    }

    #[test]
    fn future_40_channel_head_can_be_loaded_while_new_mappings_are_versioned() {
        let model = manifest(40);
        assert_eq!(model.output_channels, 40);
        assert_eq!(model.channels.len(), 32);
        assert!(model.validate().is_ok());
    }

    #[test]
    fn channel_order_is_explicit_and_duplicates_are_rejected() {
        let mut model = manifest(32);
        model.channels[1].landmark = model.channels[0].landmark;
        assert_eq!(
            model.validate(),
            Err(ManifestError::DuplicateLandmark(
                FootballLandmark::TopLeftCorner
            ))
        );
    }

    #[test]
    fn output_channel_must_exist_in_tensor() {
        let mut model = manifest(32);
        model.channels[0].channel = 32;
        assert_eq!(model.validate(), Err(ManifestError::ChannelOutOfRange(32)));
    }

    #[test]
    fn official_legacy_manifests_are_valid_and_have_distinct_roles() {
        let small = legacy_small_v2_manifest();
        let w18 = legacy_w18_manifest();
        assert!(small.validate().is_ok());
        assert!(w18.validate().is_ok());
        assert_eq!(small.role, ModelRole::Proposal);
        assert_eq!(w18.role, ModelRole::Refinement);
        assert_ne!(small.sha256, w18.sha256);
    }
}
