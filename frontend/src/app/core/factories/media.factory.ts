import { DatasPath } from '../constants/app.constants';
import { joinPath } from '../libs/path';
import { parsePath } from '../libs/path-parser';
import { sanitizeFilename } from '../libs/sanitize-filename';
import { ChromaKeySettings, MediaDataFile, MediaSurface, MediaType, TimelineMedia, VideoMetadata } from '../models/database/media.model';
import { generateObjectId } from '../utils/object-id.utils';
import { millisecondsToFrames } from '../utils/time.utils';
import { getVideoMetadata, probeMedia, toWorkspaceRelativePath } from '../utils/video-media.utils';
import type { WorkspaceInfo } from '../utils/workspace.utils';

/** Tipos de archivo de datos de un media (y su extension). */
export enum MediaDataFileType {
  Tracking = 'tracking',
  Calibration = 'calibration',
  CalibrationStatus = 'calibration-status',
  Surface = 'surface',
}

const DataFileExtensions: Record<MediaDataFileType, string> = {
  [MediaDataFileType.Tracking]: '.trk',
  [MediaDataFileType.Calibration]: '.cal',
  [MediaDataFileType.CalibrationStatus]: '.scal',
  [MediaDataFileType.Surface]: '.srf',
};

/** Ruta (relativa al workspace) del archivo de datos de un media: `files/<nombre>-<media>-<sufijo>.<ext>`. */
export function getDataFilePath(name: string, mediaId: string, type: MediaDataFileType, suffix = generateObjectId()): string {
  const fileName = sanitizeFilename(`${name}-${mediaId}-${suffix}${DataFileExtensions[type] ?? '.dat'}`, { replacement: '-' });
  return joinPath(DatasPath, fileName);
}

function defaultVideoMetadata(overrides: Partial<VideoMetadata>): VideoMetadata {
  return {
    filePath: '',
    dateUpdate: Date.now(),
    length: 0,
    frames: 0,
    fps: 25.0,
    width: 1920,
    height: 1080,
    rotation: 0,
    hasVideo: true,
    videoBitrate: 0,
    videoFirstPts: 0,
    videoFirstFrame: 0,
    hasAudio: false,
    audioBitrate: 0,
    fromFrame: 0,
    fromTime: 0,
    exists: true,
    isChecked: true,
    needsConversion: false,
    warnConversion: false,
    isConverted: false,
    isCapturing: false,
    ...overrides,
  };
}

/** Partes opcionales al crear un media a partir de otro (ej. al copiar un timeline). */
export interface MediaPayload {
  tracking?: Partial<MediaDataFile>;
  calibration?: Partial<MediaDataFile>;
  calibrationStatus?: Partial<MediaDataFile>;
  surfaces?: Partial<MediaSurface>[];
  field?: Record<string, unknown>;
  chromaKey?: Partial<ChromaKeySettings>;
  capture?: unknown;
}

function createDataFile(name: string, mediaId: string, type: MediaDataFileType, suffix: string, payload?: Partial<MediaDataFile>): MediaDataFile {
  return {
    originalFilePath: null,
    ...payload,
    filePath: payload?.filePath || getDataFilePath(name, mediaId, type, suffix),
    dateUpdate: Date.now(),
  };
}

/** Solo se asigna archivo a la primera superficie sin id (las demas quedan como estaban). */
export function createMediaSurfaces(name: string, mediaId: string, suffix = generateObjectId(), surfaces?: Partial<MediaSurface>[]): MediaSurface[] {
  if (!surfaces) {
    return [];
  }
  const iSurface = surfaces.findIndex((v) => !v.id);
  if (iSurface === -1) {
    // Todas ya tienen id (ej. al copiar un media): se conservan. Metrica las
    // descartaba en este caso y las superficies se perdian al copiar.
    return surfaces as MediaSurface[];
  }
  const existing = surfaces[iSurface];
  const surface: MediaSurface = {
    id: `surface|${generateObjectId()}`,
    name: existing.name || `Surface ${iSurface + 1}`,
    filePath: existing.filePath || getDataFilePath(name, mediaId, MediaDataFileType.Surface, suffix),
    dateUpdate: Date.now(),
  };
  return surfaces.map((v, i) => (i === iSurface ? surface : (v as MediaSurface)));
}

export function createMediaChromaKey(payload?: Partial<ChromaKeySettings>): ChromaKeySettings {
  return { blurRadius: { value: 1.0 }, resolutionFactor: { value: 0.33 }, colors: { values: [] }, processed: false, ...payload };
}

/** Media completo a partir de los datos del video. */
export function createMediaFromMetadata(name: string, type: MediaType, metadata: VideoMetadata, timelineId: string, workspaceId: string, payload?: MediaPayload): TimelineMedia {
  const mediaId = `media-${generateObjectId()}`;
  const suffix = generateObjectId();
  return {
    type,
    name,
    id: mediaId,
    timelineId,
    workspaceId,
    video: metadata,
    tracking: createDataFile(name, mediaId, MediaDataFileType.Tracking, suffix, payload?.tracking),
    calibration: createDataFile(name, mediaId, MediaDataFileType.Calibration, suffix, payload?.calibration),
    calibrationStatus: createDataFile(name, mediaId, MediaDataFileType.CalibrationStatus, suffix, payload?.calibrationStatus),
    surfaces: createMediaSurfaces(name, mediaId, suffix, payload?.surfaces),
    field: { ...payload?.field },
    chromaKey: createMediaChromaKey(payload?.chromaKey),
    capture: payload?.capture,
  };
}

/** Media sin archivo (slide, pizarra tactica, codificacion sin video). */
export function createMediaFromParams(name: string, length: number, fps: number, width: number, height: number, rotation: number, type: MediaType, timelineId: string, workspaceId: string): TimelineMedia {
  const metadata = defaultVideoMetadata({ length, frames: millisecondsToFrames(length, fps), fps, width, height, rotation });
  return createMediaFromMetadata(name, type, metadata, timelineId, workspaceId);
}

export async function createMediaFromVideo(videoPath: string, timelineId: string, workspace: Pick<WorkspaceInfo, 'id' | 'folderPath'>): Promise<TimelineMedia | null> {
  const metadata = await getVideoMetadata(videoPath, workspace.folderPath);
  if (!metadata) {
    return null;
  }
  return createMediaFromMetadata(parsePath(videoPath).name, MediaType.Video, metadata, timelineId, workspace.id);
}

/** Una imagen como slide de `length` ms. */
export async function createMediaFromImage(imagePath: string, length: number, fps: number, timelineId: string, workspace: Pick<WorkspaceInfo, 'id' | 'folderPath'>): Promise<TimelineMedia | null> {
  let width = 1;
  let height = 1;
  try {
    const probe = await probeMedia(imagePath);
    width = probe.width || 1;
    height = probe.height || 1;
  } catch {
    return null;
  }
  const metadata = defaultVideoMetadata({
    filePath: toWorkspaceRelativePath(imagePath, workspace.folderPath),
    length,
    frames: millisecondsToFrames(length, fps),
    fps,
    width,
    height,
  });
  return createMediaFromMetadata(parsePath(imagePath).name, MediaType.Slide, metadata, timelineId, workspace.id);
}
