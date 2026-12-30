import { ColorPaletteType, ColorSpaceType } from '../../models/color-picker.model';
import { DefaultFontTypes } from '../../models/fonts/font-layout.model';
import { LocalStorageType } from '../../models/local-storage/local-storage.model';
import { DefaultShortcuts } from '../../models/shortcuts/shortcut-layout.model';
import { DistanceType, SpeedType } from '../../models/units.model';
import { ReactiveLocalStorage, LocalStorageWindowChannel } from './base/reactive-local-storage';
import type { LocalStorageBackend } from './base/local-storage-backend';
import { DefaultDelayTime } from './app-local-storage.constants';

/** Cuantos colores entran en cada paleta (presets y ultimos usados). */
const MaxColors = 9;

export type ShortcutsSettings = typeof DefaultShortcuts;
export type FontTypesSettings = typeof DefaultFontTypes;

/** Preferencias generales de la app. */
export interface AppSettings {
  latestNewsVersion: string;
  latestNewFeaturesVersion: string;
  organizerTableScale: number;
  organizerViewHidden: boolean;
  organizerAllColumns: boolean;
  useTimelineTimeCode: boolean;
  isMainAnnotationPlaybackAudioMuted: boolean;
  isMainCodingPlaybackAudioMuted: boolean;
  isMainCapturePlaybackAudioMuted: boolean;
  mainAnnotationPlaybackResolution: number;
  mainCodingPlaybackResolution: number;
  mainCapturePlaybackResolution: number;
  isMainAnnotationPlaybackHardwareAccelerationEnabled: boolean;
  isMainCodingPlaybackHardwareAccelerationEnabled: boolean;
  isMainCapturePlaybackHardwareAccelerationEnabled: boolean;
  isMainAnnotationPlaybackDirectGpuRenderingEnabled: boolean;
  isMainCodingPlaybackDirectGpuRenderingEnabled: boolean;
  isMainCapturePlaybackDirectGpuRenderingEnabled: boolean;
  showAnchorPointVisualization: boolean;
  showAnchorPointTracking: boolean;
  showClipDescription: boolean;
  showCodingEventDescription: boolean;
  showCaptureEventDescription: boolean;
  distanceUnit: DistanceType;
  speedUnit: SpeedType;
  colorSpace: ColorSpaceType;
  colorPalette: ColorPaletteType;
  presetColors: string[];
  lastUsedColors: string[];
  /** Pre/post time por defecto de un evento nuevo, en ms. */
  preTime: number;
  postTime: number;
  delayTime: number;
  autoPauseAtEventEnd: boolean;
  followLiveTime: boolean;
  languageLocale: string;
  /** El usuario eligió el idioma (si no, sigue al idioma por defecto de Tobby). */
  languageChosen: boolean;
  shortcuts: ShortcutsSettings;
  fontTypes: FontTypesSettings;
}

type PlaybackKind = 'Annotation' | 'Coding' | 'Capture';

export class AppLocalStorage extends ReactiveLocalStorage<AppSettings> {
  static GetDefaultData(): AppSettings {
    return {
      latestNewsVersion: '',
      latestNewFeaturesVersion: '',
      organizerTableScale: 1.0,
      organizerViewHidden: false,
      organizerAllColumns: false,
      useTimelineTimeCode: true,
      isMainAnnotationPlaybackAudioMuted: false,
      isMainCodingPlaybackAudioMuted: false,
      isMainCapturePlaybackAudioMuted: false,
      mainAnnotationPlaybackResolution: 1.0,
      mainCodingPlaybackResolution: 1.0,
      mainCapturePlaybackResolution: 1.0,
      isMainAnnotationPlaybackHardwareAccelerationEnabled: true,
      isMainCodingPlaybackHardwareAccelerationEnabled: true,
      isMainCapturePlaybackHardwareAccelerationEnabled: true,
      isMainAnnotationPlaybackDirectGpuRenderingEnabled: true,
      isMainCodingPlaybackDirectGpuRenderingEnabled: true,
      isMainCapturePlaybackDirectGpuRenderingEnabled: true,
      showAnchorPointVisualization: false,
      showAnchorPointTracking: false,
      showClipDescription: false,
      showCodingEventDescription: false,
      showCaptureEventDescription: false,
      distanceUnit: DistanceType.Meters,
      speedUnit: SpeedType.Kmh,
      colorSpace: ColorSpaceType.RGB,
      colorPalette: ColorPaletteType.Grid,
      presetColors: [],
      lastUsedColors: [],
      preTime: 10000,
      postTime: 10000,
      delayTime: DefaultDelayTime,
      autoPauseAtEventEnd: false,
      followLiveTime: true,
      languageLocale: 'es',
      languageChosen: false,
      shortcuts: DefaultShortcuts,
      fontTypes: DefaultFontTypes,
    };
  }

  constructor(storage: LocalStorageBackend, channel: LocalStorageWindowChannel | null = null) {
    super(storage, LocalStorageType.App, true, channel);
  }

  getDefaultData(): AppSettings {
    return AppLocalStorage.GetDefaultData();
  }

  /** Si aparecieron atajos nuevos en los defaults, se agregan sin pisar los del usuario. */
  override async onLoad(data: AppSettings): Promise<Partial<AppSettings> | null> {
    const patch: Partial<AppSettings> = {};
    const shouldUpdate = Object.keys(DefaultShortcuts).some((v) => !Object.keys(data.shortcuts).includes(v));
    if (shouldUpdate) {
      patch.shortcuts = { ...DefaultShortcuts, ...structuredClone(data.shortcuts) };
    }
    // El inglés venía por defecto (heredado de Metrica), no porque alguien lo eligiera.
    if (!data.languageChosen && data.languageLocale !== AppLocalStorage.GetDefaultData().languageLocale) {
      patch.languageLocale = AppLocalStorage.GetDefaultData().languageLocale;
    }
    return Object.keys(patch).length ? patch : null;
  }

  // -- Lectura ---------------------------------------------------------------
  get latestNewFeaturesVersion(): string {
    return this.data.latestNewFeaturesVersion;
  }
  get organizerTableScale(): number {
    return this.data.organizerTableScale;
  }
  get organizerViewHidden(): boolean {
    return this.data.organizerViewHidden;
  }
  get useTimelineTimeCode(): boolean {
    return this.data.useTimelineTimeCode;
  }
  get delayTime(): number {
    return this.data.delayTime;
  }
  get languageLocale(): string {
    return this.data.languageLocale;
  }
  get followLiveTime(): boolean {
    return this.data.followLiveTime;
  }

  isPlaybackAudioMuted(kind: PlaybackKind): boolean {
    return this.data[`isMain${kind}PlaybackAudioMuted`];
  }
  getPlaybackResolution(kind: PlaybackKind): number {
    return this.data[`main${kind}PlaybackResolution`];
  }
  isPlaybackHardwareAccelerationEnabled(kind: PlaybackKind): boolean {
    return this.data[`isMain${kind}PlaybackHardwareAccelerationEnabled`];
  }
  isPlaybackDirectGpuRenderingEnabled(kind: PlaybackKind): boolean {
    return this.data[`isMain${kind}PlaybackDirectGpuRenderingEnabled`];
  }

  // -- Escritura -------------------------------------------------------------
  setLatestNewFeaturesVersion(version: string): void {
    this.update({ latestNewFeaturesVersion: version });
  }
  setLatestNewsVersion(version: string): void {
    this.update({ latestNewsVersion: version });
  }
  setOrganizerTableScale(scale: number): void {
    this.update({ organizerTableScale: scale });
  }
  setOrganizerViewHidden(how: boolean): void {
    this.update({ organizerViewHidden: how });
  }
  setOrganizerAllColumns(how: boolean): void {
    this.update({ organizerAllColumns: how });
  }
  setUseTimelineTimeCode(how: boolean): void {
    this.update({ useTimelineTimeCode: how });
  }

  setPlaybackAudioMuted(kind: PlaybackKind, how: boolean): void {
    this.update({ [`isMain${kind}PlaybackAudioMuted`]: how } as Partial<AppSettings>);
  }
  setPlaybackResolution(kind: PlaybackKind, resolution: number): void {
    this.update({ [`main${kind}PlaybackResolution`]: resolution } as Partial<AppSettings>);
  }

  /** Sin aceleracion por hardware no puede haber render directo en GPU. */
  setPlaybackHardwareAccelerationEnabled(kind: PlaybackKind, how: boolean): void {
    this.update({
      [`isMain${kind}PlaybackHardwareAccelerationEnabled`]: how,
      [`isMain${kind}PlaybackDirectGpuRenderingEnabled`]: how ? this.isPlaybackDirectGpuRenderingEnabled(kind) : false,
    } as Partial<AppSettings>);
  }

  /** Activar el render directo en GPU activa tambien la aceleracion por hardware. */
  setPlaybackDirectGpuRenderingEnabled(kind: PlaybackKind, how: boolean): void {
    this.update({
      [`isMain${kind}PlaybackHardwareAccelerationEnabled`]: how ? true : this.isPlaybackHardwareAccelerationEnabled(kind),
      [`isMain${kind}PlaybackDirectGpuRenderingEnabled`]: how,
    } as Partial<AppSettings>);
  }

  setShowAnchorPointVisualization(how: boolean): void {
    this.update({ showAnchorPointVisualization: how });
  }
  setShowAnchorPointTracking(how: boolean): void {
    this.update({ showAnchorPointTracking: how });
  }
  setShowClipDescription(how: boolean): void {
    this.update({ showClipDescription: how });
  }
  setShowCodingEventDescription(how: boolean): void {
    this.update({ showCodingEventDescription: how });
  }
  setShowCaptureEventDescription(how: boolean): void {
    this.update({ showCaptureEventDescription: how });
  }
  setDistanceUnit(unit: DistanceType): void {
    this.update({ distanceUnit: unit });
  }
  setSpeedUnit(unit: SpeedType): void {
    this.update({ speedUnit: unit });
  }
  setColorSpace(colorSpace: ColorSpaceType): void {
    this.update({ colorSpace });
  }
  setColorPalette(colorPalette: ColorPaletteType): void {
    this.update({ colorPalette });
  }
  setEventSettings(preTime: number, postTime: number): void {
    this.update({ preTime, postTime });
  }
  setEventPreTime(preTime: number): void {
    this.update({ preTime });
  }
  setEventPostTime(postTime: number): void {
    this.update({ postTime });
  }
  setDelayTime(delayTime: number): void {
    this.update({ delayTime });
  }
  setAutoPauseAtEventEnd(autoPauseAtEventEnd: boolean): void {
    this.update({ autoPauseAtEventEnd });
  }
  setFollowLiveTime(followLiveTime: boolean): void {
    this.update({ followLiveTime });
  }
  setFontFamilies(fontTypes: FontTypesSettings): void {
    this.update({ fontTypes });
  }
  setShortcuts(shortcuts: ShortcutsSettings): void {
    this.update({ shortcuts });
  }
  setLanguage(locale: string): void {
    this.update({ languageLocale: locale, languageChosen: true });
  }

  /** Agrega un color al principio; sin repetidos. Un lugar queda reservado para el boton "+". */
  addPresetColor(color: string): void {
    const previousColors = this.data.presetColors.filter((v) => v !== color);
    if (previousColors.length >= MaxColors - 1) {
      previousColors.length = MaxColors - 2;
    }
    this.update({ presetColors: [color, ...previousColors] });
  }

  /** Agrega un color al principio de los ultimos usados; sin repetidos, maximo MaxColors. */
  addLastUsedColor(color: string): void {
    const previousColors = this.data.lastUsedColors.filter((v) => v !== color);
    if (previousColors.length >= MaxColors) {
      previousColors.length = MaxColors - 1;
    }
    this.update({ lastUsedColors: [color, ...previousColors] });
  }

  removePresetColor(color: string): void {
    this.update({ presetColors: this.data.presetColors.filter((v) => v !== color) });
  }

  removeLastUsedColor(color: string): void {
    this.update({ lastUsedColors: this.data.lastUsedColors.filter((v) => v !== color) });
  }
}
