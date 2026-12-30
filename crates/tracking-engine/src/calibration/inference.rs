use std::fmt::Write as _;
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::Path;

use ort::execution_providers::{
    CPUExecutionProvider, DirectMLExecutionProvider, ExecutionProviderDispatch,
};
use ort::session::Session;
use ort::session::builder::GraphOptimizationLevel;
use ort::value::Tensor;
use sha2::{Digest, Sha256};

use crate::player_tracking::RgbImage;

use super::{
    CalibrationModelManifest, ColorOrder, DecodeError, DecodedLandmark, HeatmapTensor, ImageSize,
    ResizeMode, decode_heatmaps,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CalibrationDevice {
    Cpu,
    DirectMl(i32),
}

#[derive(Debug)]
pub struct FieldDetector {
    session: Session,
    input_name: String,
    manifest: CalibrationModelManifest,
    pub device: CalibrationDevice,
}

impl FieldDetector {
    /// Abre un peso ONNX y comprueba que corresponde al manifiesto.
    /// ONNX Runtime debe haberse inicializado una vez mediante `init_runtime`.
    pub fn new(
        model_path: &Path,
        manifest: CalibrationModelManifest,
        device: CalibrationDevice,
    ) -> Result<Self, FieldDetectorError> {
        manifest
            .validate()
            .map_err(|error| FieldDetectorError::Manifest(error.to_string()))?;
        let actual_hash = cached_sha256(model_path)?;
        if !actual_hash.eq_ignore_ascii_case(&manifest.sha256) {
            return Err(FieldDetectorError::HashMismatch {
                expected: manifest.sha256.clone(),
                actual: actual_hash,
            });
        }
        let providers: Vec<ExecutionProviderDispatch> = match device {
            CalibrationDevice::Cpu => vec![CPUExecutionProvider::default().build()],
            CalibrationDevice::DirectMl(id) => vec![
                DirectMLExecutionProvider::default()
                    .with_device_id(id)
                    .build()
                    .error_on_failure(),
            ],
        };
        let mut builder = Session::builder()
            .map_err(FieldDetectorError::Ort)?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(FieldDetectorError::Ort)?;
        if matches!(device, CalibrationDevice::DirectMl(_)) {
            builder = builder
                .with_memory_pattern(false)
                .and_then(|builder| builder.with_parallel_execution(false))
                .map_err(FieldDetectorError::Ort)?;
        }
        let session = builder
            .with_execution_providers(providers)
            .map_err(FieldDetectorError::Ort)?
            .commit_from_file(model_path)
            .map_err(FieldDetectorError::Ort)?;
        let input_name = session
            .inputs
            .first()
            .map(|input| input.name.clone())
            .ok_or(FieldDetectorError::MissingInput)?;
        if session.outputs.is_empty() {
            return Err(FieldDetectorError::MissingOutput);
        }
        Ok(Self {
            session,
            input_name,
            manifest,
            device,
        })
    }

    pub fn manifest(&self) -> &CalibrationModelManifest {
        &self.manifest
    }

    pub fn infer(
        &mut self,
        image: &RgbImage<'_>,
    ) -> Result<Vec<DecodedLandmark>, FieldDetectorError> {
        validate_image(image)?;
        let tensor_data = preprocess_image(image, &self.manifest)?;
        let input_height = self.manifest.input_height as usize;
        let input_width = self.manifest.input_width as usize;
        let input = Tensor::from_array((
            [1usize, 3, input_height, input_width],
            tensor_data.into_boxed_slice(),
        ))
        .map_err(FieldDetectorError::Ort)?;
        let outputs = self
            .session
            .run(ort::inputs![self.input_name.as_str() => input])
            .map_err(FieldDetectorError::Ort)?;
        let (shape, data) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(FieldDetectorError::Ort)?;
        if shape.len() != 4 || shape[0] != 1 {
            return Err(FieldDetectorError::UnexpectedOutputShape(format!(
                "{shape:?}"
            )));
        }
        let channels = shape[1] as usize;
        let height = shape[2] as usize;
        let width = shape[3] as usize;
        decode_heatmaps(
            HeatmapTensor {
                data,
                channels,
                height,
                width,
            },
            &self.manifest,
            ImageSize::new(image.width as u32, image.height as u32)
                .map_err(|_| FieldDetectorError::InvalidImage)?,
        )
        .map_err(FieldDetectorError::Decode)
    }
}

fn validate_image(image: &RgbImage<'_>) -> Result<(), FieldDetectorError> {
    let expected = image
        .width
        .checked_mul(image.height)
        .and_then(|pixels| pixels.checked_mul(3))
        .ok_or(FieldDetectorError::InvalidImage)?;
    if image.width == 0 || image.height == 0 || image.data.len() != expected {
        return Err(FieldDetectorError::InvalidImage);
    }
    Ok(())
}

fn preprocess_image(
    image: &RgbImage<'_>,
    manifest: &CalibrationModelManifest,
) -> Result<Vec<f32>, FieldDetectorError> {
    validate_image(image)?;
    let target_width = manifest.input_width as usize;
    let target_height = manifest.input_height as usize;
    let plane = target_width
        .checked_mul(target_height)
        .ok_or(FieldDetectorError::InvalidManifestDimensions)?;
    let mut output = vec![0.0_f32; 3 * plane];
    match manifest.resize_mode {
        ResizeMode::Stretch => {
            for y in 0..target_height {
                for x in 0..target_width {
                    let source_x =
                        (x as f64 + 0.5) * image.width as f64 / target_width as f64 - 0.5;
                    let source_y =
                        (y as f64 + 0.5) * image.height as f64 / target_height as f64 - 0.5;
                    write_normalized_pixel(
                        &mut output,
                        plane,
                        y * target_width + x,
                        sample_bilinear(image, source_x, source_y),
                        manifest,
                    );
                }
            }
        }
        ResizeMode::Letterbox => {
            for channel in 0..3 {
                let rgb_channel = model_channel_to_rgb(channel, manifest.color_order);
                let value = normalize_channel(
                    f32::from(manifest.padding_rgb[rgb_channel]),
                    channel,
                    manifest,
                );
                output[channel * plane..(channel + 1) * plane].fill(value);
            }
            let scale = (target_width as f64 / image.width as f64)
                .min(target_height as f64 / image.height as f64);
            let resized_width = (image.width as f64 * scale).round().max(1.0) as usize;
            let resized_height = (image.height as f64 * scale).round().max(1.0) as usize;
            let offset_x = (target_width - resized_width) / 2;
            let offset_y = (target_height - resized_height) / 2;
            for y in 0..resized_height {
                for x in 0..resized_width {
                    let source_x =
                        (x as f64 + 0.5) * image.width as f64 / resized_width as f64 - 0.5;
                    let source_y =
                        (y as f64 + 0.5) * image.height as f64 / resized_height as f64 - 0.5;
                    write_normalized_pixel(
                        &mut output,
                        plane,
                        (offset_y + y) * target_width + offset_x + x,
                        sample_bilinear(image, source_x, source_y),
                        manifest,
                    );
                }
            }
        }
    }
    Ok(output)
}

fn sample_bilinear(image: &RgbImage<'_>, x: f64, y: f64) -> [f32; 3] {
    let x = x.clamp(0.0, (image.width - 1) as f64);
    let y = y.clamp(0.0, (image.height - 1) as f64);
    let x0 = x.floor() as usize;
    let y0 = y.floor() as usize;
    let x1 = (x0 + 1).min(image.width - 1);
    let y1 = (y0 + 1).min(image.height - 1);
    let wx = (x - x0 as f64) as f32;
    let wy = (y - y0 as f64) as f32;
    let pixel = |px: usize, py: usize, channel: usize| {
        f32::from(image.data[(py * image.width + px) * 3 + channel])
    };
    let mut rgb = [0.0; 3];
    for (channel, value) in rgb.iter_mut().enumerate() {
        let top = (1.0 - wx) * pixel(x0, y0, channel) + wx * pixel(x1, y0, channel);
        let bottom = (1.0 - wx) * pixel(x0, y1, channel) + wx * pixel(x1, y1, channel);
        *value = (1.0 - wy) * top + wy * bottom;
    }
    rgb
}

fn write_normalized_pixel(
    output: &mut [f32],
    plane: usize,
    index: usize,
    rgb: [f32; 3],
    manifest: &CalibrationModelManifest,
) {
    for channel in 0..3 {
        let rgb_channel = model_channel_to_rgb(channel, manifest.color_order);
        output[channel * plane + index] = normalize_channel(rgb[rgb_channel], channel, manifest);
    }
}

fn model_channel_to_rgb(channel: usize, order: ColorOrder) -> usize {
    match order {
        ColorOrder::Rgb => channel,
        ColorOrder::Bgr => 2 - channel,
    }
}

fn normalize_channel(value_0_255: f32, channel: usize, manifest: &CalibrationModelManifest) -> f32 {
    (value_0_255 / 255.0 - manifest.normalization.mean[channel])
        / manifest.normalization.std[channel]
}

/// SHA-256 del modelo, calculado una sola vez por archivo mientras no cambien su
/// tamaño ni su fecha. Antes se hasheaban los ONNX completos (57 MB entre los dos)
/// en cada calibración y en cada reintento de dispositivo (DirectML 0, 1, CPU).
pub fn cached_sha256(path: &Path) -> Result<String, FieldDetectorError> {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    static CACHE: OnceLock<Mutex<HashMap<std::path::PathBuf, (u64, Option<std::time::SystemTime>, String)>>> = OnceLock::new();
    let metadata = std::fs::metadata(path).map_err(FieldDetectorError::Io)?;
    let key = (metadata.len(), metadata.modified().ok());
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some((len, modified, hash)) = cache.lock().ok().and_then(|map| map.get(path).cloned()) {
        if (len, modified) == key {
            return Ok(hash);
        }
    }
    let hash = sha256_file(path)?;
    if let Ok(mut map) = cache.lock() {
        map.insert(path.to_path_buf(), (key.0, key.1, hash.clone()));
    }
    Ok(hash)
}

fn sha256_file(path: &Path) -> Result<String, FieldDetectorError> {
    let file = File::open(path).map_err(FieldDetectorError::Io)?;
    let mut reader = BufReader::new(file);
    let mut digest = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let count = reader.read(&mut buffer).map_err(FieldDetectorError::Io)?;
        if count == 0 {
            break;
        }
        digest.update(&buffer[..count]);
    }
    let mut output = String::with_capacity(64);
    for byte in digest.finalize() {
        write!(&mut output, "{byte:02x}").expect("writing to String cannot fail");
    }
    Ok(output)
}

#[derive(Debug)]
pub enum FieldDetectorError {
    Manifest(String),
    InvalidManifestDimensions,
    InvalidImage,
    MissingInput,
    MissingOutput,
    HashMismatch { expected: String, actual: String },
    UnexpectedOutputShape(String),
    Decode(DecodeError),
    Io(std::io::Error),
    Ort(ort::Error),
}

impl std::fmt::Display for FieldDetectorError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "field detector failed: {self:?}")
    }
}

impl std::error::Error for FieldDetectorError {}

#[cfg(test)]
mod tests {
    use super::preprocess_image;
    use crate::calibration::{
        CalibrationModelManifest, ColorOrder, ModelRole, ResizeMode, TensorNormalization,
    };
    use crate::player_tracking::RgbImage;

    fn manifest(mode: ResizeMode) -> CalibrationModelManifest {
        CalibrationModelManifest {
            format_version: 1,
            model_id: "preprocess".into(),
            model_version: "1".into(),
            role: ModelRole::Proposal,
            input_width: 2,
            input_height: 2,
            heatmap_stride: 1,
            output_channels: 40,
            color_order: ColorOrder::Rgb,
            resize_mode: mode,
            padding_rgb: [10, 20, 30],
            normalization: TensorNormalization {
                mean: [0.0; 3],
                std: [1.0; 3],
            },
            minimum_confidence: 0.3,
            channels: vec![],
            sha256: "a".repeat(64),
            training_data: "test".into(),
            license: "test".into(),
        }
    }

    #[test]
    fn stretch_keeps_rgb_channel_order_and_scales_to_zero_one() {
        let image = RgbImage {
            data: &[255, 128, 0],
            width: 1,
            height: 1,
        };
        let tensor = preprocess_image(&image, &manifest(ResizeMode::Stretch)).unwrap();
        assert_eq!(tensor.len(), 12);
        assert!(
            tensor[0..4]
                .iter()
                .all(|value| (*value - 1.0).abs() < 1.0e-6)
        );
        assert!(
            tensor[4..8]
                .iter()
                .all(|value| (*value - 128.0 / 255.0).abs() < 1.0e-6)
        );
        assert!(tensor[8..12].iter().all(|value| value.abs() < 1.0e-6));
    }

    #[test]
    fn letterbox_uses_manifest_padding_color() {
        let image = RgbImage {
            data: &[255, 0, 0, 255, 0, 0],
            width: 2,
            height: 1,
        };
        let tensor = preprocess_image(&image, &manifest(ResizeMode::Letterbox)).unwrap();
        assert!((tensor[2] - 10.0 / 255.0).abs() < 1.0e-6);
        assert!((tensor[6] - 20.0 / 255.0).abs() < 1.0e-6);
        assert!((tensor[10] - 30.0 / 255.0).abs() < 1.0e-6);
    }
}
