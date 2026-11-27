// Configuracion por defecto del encoder al exportar video.
// Los tipos (VideoCodec, VideoQuality, etc.) viven en shared-types/models/media.rs,
// porque tambien los necesita Angular para mostrar las opciones al usuario.
use shared_types::models::media::{
    AudioCodec, ProcessingType, VideoCodec, VideoPixelFormat, VideoQuality,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ConversionSettings {
    pub video_hardware_acceleration: bool,
    pub video_direct_gpu_rendering: bool,
    pub video_codec: VideoCodec,
    pub video_pixel_format: VideoPixelFormat,
    pub video_quality: VideoQuality,
    pub has_audio: bool,
    pub audio_codec: AudioCodec,
}

pub const DEFAULT_CONVERSION_SETTINGS: ConversionSettings = ConversionSettings {
    video_hardware_acceleration: true,
    video_direct_gpu_rendering: true,
    video_codec: VideoCodec::H264,
    video_pixel_format: VideoPixelFormat::Yuv420p,
    video_quality: VideoQuality::High,
    has_audio: true,
    audio_codec: AudioCodec::Aac,
};

/// Que se hace por defecto con un video recien importado antes de poder usarlo.
pub const DEFAULT_PROCESSING_TYPE: ProcessingType = ProcessingType::Check;
