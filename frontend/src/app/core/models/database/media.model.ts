export enum MediaType {
  Video = 'video',
  Slide = 'slide',
  TacticalBoard = 'tactical-board',
}

/** Datos del archivo de video (o imagen) de un media. */
export interface VideoMetadata {
  /** Relativa a la carpeta del workspace si el archivo esta adentro; si no, absoluta. */
  filePath: string;
  dateUpdate: number;
  length: number;
  frames: number;
  fps: number;
  width: number;
  height: number;
  rotation: number;
  hasVideo: boolean;
  videoBitrate: number;
  videoFirstPts: number;
  videoFirstFrame: number;
  hasAudio: boolean;
  audioBitrate: number;
  fromFrame: number;
  fromTime: number;
  exists: boolean;
  isChecked: boolean;
  /** `false` o el motivo por el que conviene convertirlo. */
  needsConversion: false | string;
  warnConversion: boolean;
  isConverted: boolean;
  isCapturing: boolean;
}

/** Archivo de datos asociado al media (tracking, calibracion...). */
export interface MediaDataFile {
  filePath: string;
  /** Ruta del archivo original del que se copio; `null` = compartido con el original. */
  originalFilePath: string | null;
  dateUpdate: number;
  [key: string]: unknown;
}

export interface MediaSurface {
  id: string;
  name: string;
  filePath: string;
  dateUpdate: number;
}

export interface ChromaKeySettings {
  blurRadius: { value: number };
  resolutionFactor: { value: number };
  colors: { values: unknown[] };
  processed: boolean;
}

/** Un media de un timeline: el video/imagen y sus archivos de datos. */
export interface TimelineMedia {
  type: MediaType;
  name: string;
  id: string;
  timelineId: string;
  workspaceId: string;
  video: VideoMetadata;
  tracking: MediaDataFile;
  calibration: MediaDataFile;
  calibrationStatus: MediaDataFile;
  surfaces: MediaSurface[];
  /** Ajustes de campo/calibracion (los define el tracking, que se porta despues). */
  field: Record<string, unknown>;
  chromaKey: ChromaKeySettings;
  capture?: unknown;
}
