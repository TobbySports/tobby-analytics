// Portado de Metrica Nexus: core/models/media/media-settings.model.ts
export { MediaEncoderType, VideoCodecType, VideoCodecLabels, VideoPixelFormatType, VideoQualityType, AudioCodecType };
enum MediaEncoderType {
  WebCodecs = 'web-codecs',
  FFmpeg = 'ffmpeg',
}
enum VideoCodecType {
  H264 = 'h264',
  H265 = 'hevc',
}
const VideoCodecLabels = {
  [VideoCodecType.H264]: 'AVC/H264',
  [VideoCodecType.H265]: 'HEVC/H265'
};
enum VideoPixelFormatType {
  Yuv420p = 'yuv420p',
  Nv12 = 'nv12',
}
enum VideoQualityType {
  Highest = 'highest',
  High = 'high',
  Medium = 'medium',
  Low = 'low',
  Lowest = 'lowest',
}
enum AudioCodecType {
  Aac = 'aac',
}
