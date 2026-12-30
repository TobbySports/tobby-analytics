export enum VideoQualityType {
  Lowest = 'lowest', Low = 'low', Medium = 'medium', High = 'high', Highest = 'highest',
}

export enum VideoCodecType {
  H264 = 'h264', H265 = 'hevc',
}

export enum VideoPixelFormatType {
  Yuv420p = 'yuv420p', Nv12 = 'nv12',
}

export enum AudioCodecType {
  Aac = 'aac',
}

/** Quién codifica: el navegador o FFmpeg. */
export enum MediaEncoderType {
  WebCodecs = 'web-codecs', FFmpeg = 'ffmpeg',
}
