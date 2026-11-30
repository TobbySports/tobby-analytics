use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ImageSize {
    pub width: u32,
    pub height: u32,
}

impl ImageSize {
    pub fn new(width: u32, height: u32) -> Result<Self, CoordinateError> {
        if width == 0 || height == 0 {
            return Err(CoordinateError::EmptyImage);
        }
        Ok(Self { width, height })
    }

    pub fn aspect_ratio(self) -> f64 {
        f64::from(self.width) / f64::from(self.height)
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VideoPointPixels {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VideoPointNormalized {
    /// Coordenada normalizada por la altura. Su maximo es ancho / alto.
    pub x: f64,
    /// Coordenada normalizada por la altura. Su maximo es 1.
    pub y: f64,
}

impl VideoPointPixels {
    pub fn normalized_by_height(
        self,
        video: ImageSize,
    ) -> Result<VideoPointNormalized, CoordinateError> {
        if !self.x.is_finite() || !self.y.is_finite() {
            return Err(CoordinateError::NonFinitePoint);
        }
        let height = f64::from(video.height);
        Ok(VideoPointNormalized {
            x: self.x / height,
            y: self.y / height,
        })
    }
}

impl VideoPointNormalized {
    pub fn to_pixels(self, video: ImageSize) -> Result<VideoPointPixels, CoordinateError> {
        if !self.x.is_finite() || !self.y.is_finite() {
            return Err(CoordinateError::NonFinitePoint);
        }
        let height = f64::from(video.height);
        Ok(VideoPointPixels {
            x: self.x * height,
            y: self.y * height,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ModelPoint {
    pub x: f64,
    pub y: f64,
}

/// Transformacion reversible entre un cuadro de video y la entrada del modelo.
/// Conserva la relacion de aspecto y centra el video usando letterbox.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LetterboxTransform {
    pub video: ImageSize,
    pub model: ImageSize,
    pub scale: f64,
    pub pad_x: f64,
    pub pad_y: f64,
}

impl LetterboxTransform {
    pub fn new(video: ImageSize, model: ImageSize) -> Self {
        let scale_x = f64::from(model.width) / f64::from(video.width);
        let scale_y = f64::from(model.height) / f64::from(video.height);
        let scale = scale_x.min(scale_y);
        let scaled_width = f64::from(video.width) * scale;
        let scaled_height = f64::from(video.height) * scale;
        Self {
            video,
            model,
            scale,
            pad_x: (f64::from(model.width) - scaled_width) * 0.5,
            pad_y: (f64::from(model.height) - scaled_height) * 0.5,
        }
    }

    pub fn video_to_model(self, point: VideoPointPixels) -> Result<ModelPoint, CoordinateError> {
        if !point.x.is_finite() || !point.y.is_finite() {
            return Err(CoordinateError::NonFinitePoint);
        }
        Ok(ModelPoint {
            x: point.x * self.scale + self.pad_x,
            y: point.y * self.scale + self.pad_y,
        })
    }

    pub fn model_to_video(self, point: ModelPoint) -> Result<VideoPointPixels, CoordinateError> {
        if !point.x.is_finite() || !point.y.is_finite() {
            return Err(CoordinateError::NonFinitePoint);
        }
        Ok(VideoPointPixels {
            x: (point.x - self.pad_x) / self.scale,
            y: (point.y - self.pad_y) / self.scale,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CoordinateError {
    EmptyImage,
    NonFinitePoint,
}

impl fmt::Display for CoordinateError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::EmptyImage => formatter.write_str("image dimensions must be positive"),
            Self::NonFinitePoint => formatter.write_str("point coordinates must be finite"),
        }
    }
}

impl std::error::Error for CoordinateError {}

#[cfg(test)]
mod tests {
    use super::{ImageSize, LetterboxTransform, VideoPointPixels};

    fn close(left: f64, right: f64) {
        assert!((left - right).abs() < 1.0e-9, "{left} != {right}");
    }

    #[test]
    fn normalization_uses_video_height_for_both_axes() {
        let video = ImageSize::new(1920, 1080).unwrap();
        let normalized = VideoPointPixels {
            x: 1920.0,
            y: 1080.0,
        }
        .normalized_by_height(video)
        .unwrap();
        close(normalized.x, 1920.0 / 1080.0);
        close(normalized.y, 1.0);
        assert_eq!(
            normalized.to_pixels(video).unwrap(),
            VideoPointPixels {
                x: 1920.0,
                y: 1080.0
            }
        );
    }

    #[test]
    fn landscape_video_round_trips_through_square_letterbox() {
        let video = ImageSize::new(1920, 1080).unwrap();
        let model = ImageSize::new(384, 384).unwrap();
        let transform = LetterboxTransform::new(video, model);
        close(transform.scale, 0.2);
        close(transform.pad_x, 0.0);
        close(transform.pad_y, 84.0);

        let source = VideoPointPixels {
            x: 1234.5,
            y: 456.25,
        };
        let decoded = transform
            .model_to_video(transform.video_to_model(source).unwrap())
            .unwrap();
        close(decoded.x, source.x);
        close(decoded.y, source.y);
    }
}
