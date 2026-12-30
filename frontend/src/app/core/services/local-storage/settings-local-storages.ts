import { DefaultFontId } from '../../constants/app.constants';
import { DefaultAudioSampleRate } from '../../constants/media.constants';
import { CodingLinksVisibility } from '../../models/coding.model';
import { ExportFileNamePartType, ExportFileNameSeparatorType } from '../../models/export/export-file-name.model';
import { LocalStorageType } from '../../models/local-storage/local-storage.model';
import { AudioCodecType, MediaEncoderType, VideoCodecType, VideoPixelFormatType, VideoQualityType } from '../../models/media/media-settings.model';
import { LayoutPosition } from '../../models/showcase.model';
import { DefaultHintSettings } from '../../../features/hints/constants/hint.constants';
import { VisualizationGroupType } from '../../../features/visualizations/models/visualization-group.model';
import type { LocalStorageBackend } from './base/local-storage-backend';
import { LocalStorageWindowChannel, ReactiveLocalStorage } from './base/reactive-local-storage';

// Stores de ajustes que son "datos y nada mas" (defaults + algun setter).

// -- Descripcion de clip ------------------------------------------------------

export interface ClipDescriptionSettings {
  hasTitle: { checked: boolean };
  titleColor: { color: string };
  titleSize: { value: number };
  titleFont: { selected: string };
  titleAlignment: { selected: string };
  hasNotes: { checked: boolean };
  notesColor: { color: string };
  notesSize: { value: number };
  notesFont: { selected: string };
  notesAlignment: { selected: string };
  hasTags: { checked: boolean };
  tagsColor: { color: string };
  tagsSize: { value: number };
  tagsFont: { selected: string };
  tagsAlignment: { selected: string };
  hasBackground: { checked: boolean };
  backgroundColor: { color: string };
  groupPosition: { x: { value: number }; y: { value: number } };
  width: { value: number };
}

export class ClipDescriptionLocalStorage extends ReactiveLocalStorage<ClipDescriptionSettings> {
  static GetDefaultData(): ClipDescriptionSettings {
    return {
      hasTitle: { checked: true },
      titleColor: { color: '#FFFFFF' },
      titleSize: { value: 0.2 },
      titleFont: { selected: DefaultFontId },
      titleAlignment: { selected: 'left' },
      hasNotes: { checked: true },
      notesColor: { color: '#FFFFFF' },
      notesSize: { value: 0.15 },
      notesFont: { selected: DefaultFontId },
      notesAlignment: { selected: 'left' },
      hasTags: { checked: true },
      tagsColor: { color: '#FBDE57' },
      tagsSize: { value: 0.15 },
      tagsFont: { selected: DefaultFontId },
      tagsAlignment: { selected: 'left' },
      hasBackground: { checked: true },
      backgroundColor: { color: 'rgba(27, 41, 75, 0.5)' },
      groupPosition: { x: { value: 0.5 }, y: { value: 0.97 } },
      width: { value: 0.96 },
    };
  }

  constructor(storage: LocalStorageBackend, channel: LocalStorageWindowChannel | null = null) {
    super(storage, LocalStorageType.ClipDescription, true, channel);
  }

  getDefaultData(): ClipDescriptionSettings {
    return ClipDescriptionLocalStorage.GetDefaultData();
  }
}

// -- Codificacion -------------------------------------------------------------

export interface CodingFilterSettings {
  enabled: boolean;
  hideEmpty: boolean;
}

export interface CodingMergeStopConditions {
  interruptOnForeignEvent: boolean;
  /** Distancia maxima (ms) entre eventos para unirlos en una secuencia (`null`: sin limite). */
  maxGap: number | null;
}

export interface CodingSettings {
  filters: CodingFilterSettings;
  linksVisibility: CodingLinksVisibility;
  codeFavoriteOptionsIds: string[];
  tagFavoriteOptionsIds: string[];
  staticFavoriteOptionsIds: string[];
  mergeStopConditions: CodingMergeStopConditions;
}

export class CodingLocalStorage extends ReactiveLocalStorage<CodingSettings> {
  static GetDefaultData(): CodingSettings {
    return {
      filters: { enabled: false, hideEmpty: false },
      linksVisibility: CodingLinksVisibility.Front,
      codeFavoriteOptionsIds: ['scaleAll', 'name', 'shortcut', 'savingType', 'preTime', 'postTime', 'color', 'strokeColor', 'strokeWidth', 'titleColor', 'titleSize', 'counterColor', 'counterSize', 'counterPosition'],
      tagFavoriteOptionsIds: ['scaleAll', 'name', 'shortcut', 'groupId', 'insertionType', 'color', 'strokeColor', 'strokeWidth', 'titleColor', 'titleSize', 'counterColor', 'counterSize', 'counterPosition'],
      staticFavoriteOptionsIds: ['scaleAll', 'color', 'strokeColor', 'strokeWidth', 'image'],
      mergeStopConditions: { interruptOnForeignEvent: false, maxGap: 60000 },
    };
  }

  constructor(storage: LocalStorageBackend, channel: LocalStorageWindowChannel | null = null) {
    super(storage, LocalStorageType.Coding, true, channel);
  }

  getDefaultData(): CodingSettings {
    return CodingLocalStorage.GetDefaultData();
  }

  updateStaticFavoriteOptionsIds(ids: string[]): void {
    this.update({ staticFavoriteOptionsIds: ids });
  }
  updateCodeFavoriteOptionsIds(ids: string[]): void {
    this.update({ codeFavoriteOptionsIds: ids });
  }
  updateTagFavoriteOptionsIds(ids: string[]): void {
    this.update({ tagFavoriteOptionsIds: ids });
  }
  updateLinksVisibility(how: CodingLinksVisibility): void {
    this.update({ linksVisibility: how });
  }
  updateFilterSettings(settings: CodingFilterSettings): void {
    this.update({ filters: settings });
  }
  updateMergeStopConditions(conditions: CodingMergeStopConditions): void {
    this.update({ mergeStopConditions: conditions });
  }
}

// -- Pistas (hints) -----------------------------------------------------------

export interface HintsSettings {
  dontShowAgain: string[];
}

export class HintsLocalStorage extends ReactiveLocalStorage<HintsSettings> {
  constructor(storage: LocalStorageBackend, channel: LocalStorageWindowChannel | null = null) {
    super(storage, LocalStorageType.Hints, true, channel);
  }

  getDefaultData(): HintsSettings {
    return structuredClone(DefaultHintSettings) as HintsSettings;
  }

  /** Marca/desmarca una pista como "no mostrar mas". */
  setDontShowAgain(dontShowAgain: boolean, item: string): void {
    if (dontShowAgain) {
      this.update({ dontShowAgain: Array.from(new Set([...this.data.dontShowAgain, item])) });
      return;
    }
    if (!this.data.dontShowAgain.includes(item)) {
      return;
    }
    this.update({ dontShowAgain: this.data.dontShowAgain.filter((v) => v !== item) });
  }
}

// -- Exportacion --------------------------------------------------------------

export interface ExportContainerSettings {
  location: { path: string };
  videoHardwareAcceleration: { checked: boolean };
  videoDirectGpuRendering: { checked: boolean };
  videoCodec: { selected: VideoCodecType };
  videoPixelFormat: { selected: VideoPixelFormatType };
  videoQualityType: { selected: VideoQualityType };
  videoOffset: { value: number };
  hasAudio: { checked: boolean };
  hasBinaryData: { checked: boolean };
  audioCodec: { selected: AudioCodecType };
}

export class ExportContainerLocalStorage extends ReactiveLocalStorage<ExportContainerSettings> {
  static GetDefaultData(): ExportContainerSettings {
    return {
      location: { path: '' },
      videoHardwareAcceleration: { checked: true },
      videoDirectGpuRendering: { checked: true },
      videoCodec: { selected: VideoCodecType.H264 },
      videoPixelFormat: { selected: VideoPixelFormatType.Yuv420p },
      videoQualityType: { selected: VideoQualityType.High },
      videoOffset: { value: 10000 },
      hasAudio: { checked: true },
      hasBinaryData: { checked: true },
      audioCodec: { selected: AudioCodecType.Aac },
    };
  }

  constructor(storage: LocalStorageBackend, channel: LocalStorageWindowChannel | null = null) {
    super(storage, LocalStorageType.ExportContainer, true, channel);
  }

  getDefaultData(): ExportContainerSettings {
    return ExportContainerLocalStorage.GetDefaultData();
  }
}

/** Ajustes de video/audio de un export (compartidos entre "exportar" y "compartir"). */
export interface VideoEncodingSettings {
  /** Motor rápido: Rust pone los dibujos sobre el video. */
  nativeClip?: { checked: boolean };
  layers: { selected: string };
  encoder: { selected: MediaEncoderType };
  videoHardwareAcceleration: { checked: boolean };
  videoDirectGpuRendering: { checked: boolean };
  videoPreset: { selected: string };
  videoCodec: { selected: VideoCodecType };
  videoPixelFormat: { selected: VideoPixelFormatType };
  videoSizeType: { selected: string };
  videoResolution: { x: { value: number }; y: { value: number } };
  videoFrameRateType: { selected: string };
  videoQualityType: { selected: VideoQualityType | 'custom' };
  videoBitrate: { value: number };
  hasAudio: { checked: boolean };
  audioCodec: { selected: AudioCodecType };
  audioPreset: { selected: string };
  audioSampleRate: { selected: string };
  hasClipDescription: { checked: boolean };
}

function defaultVideoEncodingSettings(quality: VideoQualityType): VideoEncodingSettings {
  return {
    layers: { selected: 'video-annotations' },
    encoder: { selected: MediaEncoderType.WebCodecs },
    videoHardwareAcceleration: { checked: true },
    videoDirectGpuRendering: { checked: true },
    videoPreset: { selected: 'custom' },
    videoCodec: { selected: VideoCodecType.H264 },
    videoPixelFormat: { selected: VideoPixelFormatType.Yuv420p },
    videoSizeType: { selected: 'most-repeated' },
    videoResolution: { x: { value: 1920 }, y: { value: 1080 } },
    videoFrameRateType: { selected: 'most-repeated' },
    videoQualityType: { selected: quality },
    videoBitrate: { value: 20000000 },
    hasAudio: { checked: false },
    audioCodec: { selected: AudioCodecType.Aac },
    audioPreset: { selected: 'custom' },
    audioSampleRate: { selected: DefaultAudioSampleRate },
    hasClipDescription: { checked: false },
  };
}

function supportedEncoder(settings: VideoEncodingSettings): VideoEncodingSettings['encoder'] | null {
  return Object.values(MediaEncoderType).includes(settings.encoder?.selected) ? null : { selected: MediaEncoderType.WebCodecs };
}

export interface ExportVideoSettings extends VideoEncodingSettings {
  location: { path: string };
  fileNameParts: { parts: { type: ExportFileNamePartType; text?: string }[] };
  fileNameSeparator: ExportFileNameSeparatorType;
  fileNameSpaces: boolean;
  singleFile: { checked: boolean };
  /** Tamaños y cuadros por segundo marcados como favoritos (van primero en la lista). */
  favoriteSizes: string[];
  favoriteRates: string[];
  /** Valor usado cuando `videoFrameRateType` es `custom`. */
  customFrameRate: { value: number };
}

export class ExportVideoLocalStorage extends ReactiveLocalStorage<ExportVideoSettings> {
  override async onLoad(data: ExportVideoSettings): Promise<Partial<ExportVideoSettings> | null> {
    const encoder = supportedEncoder(data);
    return encoder ? { encoder } : null;
  }

  static GetDefaultData(): ExportVideoSettings {
    return {
      ...defaultVideoEncodingSettings(VideoQualityType.High),
      location: { path: '' },
      fileNameParts: { parts: [{ type: ExportFileNamePartType.Name }] },
      fileNameSeparator: ExportFileNameSeparatorType.Hyphen,
      fileNameSpaces: true,
      singleFile: { checked: true },
      favoriteSizes: [],
      favoriteRates: [],
      customFrameRate: { value: 30 },
    };
  }

  constructor(storage: LocalStorageBackend, channel: LocalStorageWindowChannel | null = null) {
    super(storage, LocalStorageType.ExportVideo, true, channel);
  }

  getDefaultData(): ExportVideoSettings {
    return ExportVideoLocalStorage.GetDefaultData();
  }
}

export interface ExportHistorySettings {
  processes: any[];
  /** Historial independiente de los paquetes `.tobbycontainer`. */
  containerProcesses: unknown[];
}

/** Historial de exportaciones (los procesos los arma el servicio de export). */
export class ExportHistoryLocalStorage extends ReactiveLocalStorage<ExportHistorySettings> {
  static GetDefaultData(): ExportHistorySettings {
    return { processes: [], containerProcesses: [] };
  }

  constructor(storage: LocalStorageBackend, channel: LocalStorageWindowChannel | null = null) {
    super(storage, LocalStorageType.ExportHistory, true, channel);
  }

  getDefaultData(): ExportHistorySettings {
    return ExportHistoryLocalStorage.GetDefaultData();
  }

  updateProcesses(processes: any[]): void {
    this.update({ processes });
  }

  updateContainerProcesses(containerProcesses: unknown[]): void {
    this.update({ containerProcesses });
  }
}

// -- Compartir ----------------------------------------------------------------

export interface RecordTrackerData {
  id: string;
  [key: string]: unknown;
}

export interface SharingSettings {
  settings: VideoEncodingSettings;
  recordTrackerDatasByRecordId: Record<string, RecordTrackerData>;
}

export class SharingLocalStorage extends ReactiveLocalStorage<SharingSettings> {
  override async onLoad(data: SharingSettings): Promise<Partial<SharingSettings> | null> {
    const encoder = supportedEncoder(data.settings);
    return encoder ? { settings: { ...data.settings, encoder } } : null;
  }

  static GetDefaultData(): SharingSettings {
    return { settings: defaultVideoEncodingSettings(VideoQualityType.Medium), recordTrackerDatasByRecordId: {} };
  }

  constructor(storage: LocalStorageBackend, channel: LocalStorageWindowChannel | null = null) {
    super(storage, LocalStorageType.Sharing, true, channel);
  }

  getDefaultData(): SharingSettings {
    return SharingLocalStorage.GetDefaultData();
  }

  removeRecordTrackerData(recordIds: string[]): void {
    const trackerDatas = structuredClone(this.data.recordTrackerDatasByRecordId);
    for (const recordId of recordIds) {
      delete trackerDatas[recordId];
    }
    this.update({ recordTrackerDatasByRecordId: trackerDatas });
  }

  updateRecordTrackersData(datas: RecordTrackerData[]): void {
    const trackerDatas = structuredClone(this.data.recordTrackerDatasByRecordId);
    for (const data of datas) {
      trackerDatas[data.id] = data;
    }
    this.update({ recordTrackerDatasByRecordId: trackerDatas });
  }
}

// -- Layout, showcase y visualizaciones ---------------------------------------

export interface FlexibleLayoutSettings {
  /** `null` = usar el layout por defecto. */
  layout: unknown | null;
}

export class FlexibleLayoutLocalStorage extends ReactiveLocalStorage<FlexibleLayoutSettings> {
  static GetDefaultData(): FlexibleLayoutSettings {
    return { layout: null };
  }

  constructor(storage: LocalStorageBackend, channel: LocalStorageWindowChannel | null = null) {
    super(storage, LocalStorageType.FlexibleLayout, true, channel);
  }

  getDefaultData(): FlexibleLayoutSettings {
    return FlexibleLayoutLocalStorage.GetDefaultData();
  }
}

export interface ShowcaseSettings {
  layoutPosition: LayoutPosition;
  touchMode: boolean;
  autoPlayMedias: boolean;
  /** Al terminar un elemento que estaba reproduciéndose, abre el siguiente de la lista visible. */
  autoAdvance: boolean;
  autoPlayPauses: boolean;
  autoClearAnnotations: boolean;
  showPlayerTracks: boolean;
}

export class ShowcaseLocalStorage extends ReactiveLocalStorage<ShowcaseSettings> {
  static GetDefaultData(): ShowcaseSettings {
    return { layoutPosition: LayoutPosition.Left, touchMode: true, autoPlayMedias: false, autoAdvance: false, autoPlayPauses: true, autoClearAnnotations: true, showPlayerTracks: false };
  }

  constructor(storage: LocalStorageBackend, channel: LocalStorageWindowChannel | null = null) {
    super(storage, LocalStorageType.Showcase, true, channel);
  }

  getDefaultData(): ShowcaseSettings {
    return ShowcaseLocalStorage.GetDefaultData();
  }

  getLayoutPosition(): LayoutPosition {
    return this.data.layoutPosition;
  }
  setLayoutPosition(layoutPosition: LayoutPosition): void {
    this.update({ layoutPosition });
  }
  setAutoPlayMedias(autoPlayMedias: boolean): void {
    this.update({ autoPlayMedias });
  }
  setAutoAdvance(autoAdvance: boolean): void {
    this.update({ autoAdvance });
  }
  setAutoPlayPauses(autoPlayPauses: boolean): void {
    this.update({ autoPlayPauses });
  }
  setAutoClearAnnotations(autoClearAnnotations: boolean): void {
    this.update({ autoClearAnnotations });
  }
  setTouchMode(touchMode: boolean): void {
    this.update({ touchMode });
  }
  setShowPlayerTracks(showPlayerTracks: boolean): void {
    this.update({ showPlayerTracks });
  }
}

export interface VisualizationGroupMetadata {
  id: string;
  order: number;
}

export interface VisualizationThumbnail {
  id: string;
  image: string;
  date: number;
}

export interface VisualizationsSettings {
  customGroups: any[];
  customPresets: any[];
  /** Orden de los presets dentro de cada grupo (favoritos, showcase, todos y los propios). */
  groupIdToMetadata: Map<string, VisualizationGroupMetadata[]>;
  thumbnails: VisualizationThumbnail[];
  /** Como la referencia: ajustes ★ de cada visualización, por pieza (presetAnnotationId). */
  presetsFavoriteOptionIds: Map<string, Map<string, string[]>>;
}

export class VisualizationsLocalStorage extends ReactiveLocalStorage<VisualizationsSettings> {
  static GetDefaultData(): VisualizationsSettings {
    const groupIdToMetadata = new Map<string, VisualizationGroupMetadata[]>();
    groupIdToMetadata.set(VisualizationGroupType.Favorites, []);
    groupIdToMetadata.set(VisualizationGroupType.Showcase, []);
    groupIdToMetadata.set(VisualizationGroupType.All, []);
    return {
      customGroups: [],
      customPresets: [],
      groupIdToMetadata,
      // Tobby todavia no tiene presets de visualizaciones propios.
      thumbnails: [],
      presetsFavoriteOptionIds: new Map(),
    };
  }

  constructor(storage: LocalStorageBackend, channel: LocalStorageWindowChannel | null = null) {
    super(storage, LocalStorageType.Visualizations, true, channel);
  }

  getDefaultData(): VisualizationsSettings {
    return VisualizationsLocalStorage.GetDefaultData();
  }
}
