import { invoke } from '@tauri-apps/api/core';
import { normalizePath } from '../libs/path';
import type { VideoMetadata } from '../models/database/media.model';
import { framesToMilliseconds, millisecondsToFrames, ptsToFrames } from './time.utils';

/** Lo que devuelve Rust (`probe_media`, con ffprobe). */
export interface MediaProbe {
  hasVideo: boolean;
  hasAudio: boolean;
  width: number;
  height: number;
  rotation: number;
  fps: number;
  durationMs: number;
  videoBitrate: number;
  audioBitrate: number;
  videoFirstPts: number;
}

export function probeMedia(path: string): Promise<MediaProbe> {
  return invoke('probe_media', { path });
}

/** Tamano mostrado: rotado 90/270 grados se intercambian ancho y alto. */
export function getVideoRotatedSize(width: number, height: number, rotation: number): { width: number; height: number } {
  const isRotated = Math.abs(rotation) % 180 === 90;
  return isRotated ? { width: height, height: width } : { width, height };
}

/** Medidas con que se ve un archivo y su giro, como se guardan en el medio. Sin medidas, quedan las de antes. */
export function probedSize(probe: { width: number; height: number; rotation?: number }, previous: { width: number; height: number }): { width: number; height: number; rotation: number } {
  const rotation = probe.rotation ?? 0;
  const known = probe.width > 0 && probe.height > 0;
  return { ...(known ? getVideoRotatedSize(probe.width, probe.height, rotation) : { width: previous.width, height: previous.height }), rotation };
}

/** Si el archivo esta dentro del workspace se guarda la ruta relativa. */
export function toWorkspaceRelativePath(filePath: string, workspaceFolderPath: string | null): string {
  if (!workspaceFolderPath) {
    return filePath;
  }
  const normalizedFile = normalizePath(filePath);
  const normalizedFolder = normalizePath(workspaceFolderPath).replace(/\/$/, '');
  return normalizedFile.startsWith(`${normalizedFolder}/`) ? normalizedFile.slice(normalizedFolder.length + 1) : filePath;
}

/** Metadatos de un video al importarlo; `null` si no existe o no se puede leer. */
export async function getVideoMetadata(videoPath: string, workspaceFolderPath: string | null = null): Promise<VideoMetadata | null> {
  if (!videoPath) {
    return null;
  }
  let probe: MediaProbe;
  try {
    probe = await probeMedia(videoPath);
  } catch (error) {
    console.error(error);
    return null;
  }
  const fps = probe.fps;
  // Como minimo dura un frame.
  const length = Math.max(probe.durationMs, framesToMilliseconds(1, fps));
  const rotatedSize = getVideoRotatedSize(probe.width, probe.height, probe.rotation);
  return {
    filePath: toWorkspaceRelativePath(videoPath, workspaceFolderPath),
    dateUpdate: Date.now(),
    length,
    frames: millisecondsToFrames(length, fps),
    fps,
    width: rotatedSize.width,
    height: rotatedSize.height,
    rotation: probe.rotation,
    hasVideo: probe.hasVideo,
    videoBitrate: probe.videoBitrate,
    videoFirstPts: probe.videoFirstPts,
    videoFirstFrame: probe.hasVideo ? ptsToFrames(probe.videoFirstPts, fps) : 0,
    hasAudio: probe.hasAudio,
    audioBitrate: probe.audioBitrate,
    fromFrame: 0,
    fromTime: 0,
    exists: true,
    isChecked: false,
    needsConversion: false,
    warnConversion: false,
    isConverted: false,
    isCapturing: false,
  };
}
