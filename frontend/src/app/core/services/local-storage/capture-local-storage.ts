import { CaptureSourceType } from '../../models/capture.model';
import { LocalStorageType } from '../../models/local-storage/local-storage.model';
import type { LocalStorageBackend } from './base/local-storage-backend';
import { LocalStorageWindowChannel, ReactiveLocalStorage } from './base/reactive-local-storage';

/** Una fuente de captura: dispositivo local, streaming o servidor. */
export interface CaptureSource {
  id: string;
  type: CaptureSourceType;
  [key: string]: unknown;
}

/** Tipo de fuente de Live (los tres de Metrica). */
export type CaptureSourceKind = 'device' | 'url' | 'server' | 'none';
/** Modo de codificación y calidad (como los ajustes de captura de Metrica). */
export type CaptureEncodingMode = 'automatic' | 'manual';
export type CaptureQuality = 'highest' | 'high' | 'medium' | 'low' | 'lowest';
export type CaptureVideoCodec = 'h264' | 'h265';

/** Última elección de Ajustes de Live: se recuerda entre sesiones (como Metrica). */
export interface CaptureSelection {
  sourceKind: CaptureSourceKind;
  videoName: string;
  formatLabel: string;
  audioName: string;
  /** Transmisión por URL. */
  url: string;
  /** Servidor de captura (RTMP). */
  serverPort: number;
  serverPath: string;
  serverHasAudio: boolean;
  /** Formato esperado de la señal que publicará en el servidor RTMP. */
  serverWidth: number;
  serverHeight: number;
  serverFps: number;
  encodingMode: CaptureEncodingMode;
  quality: CaptureQuality;
  /** Códec de salida y si se debe intentar usar la GPU antes del codificador por CPU. */
  videoCodec: CaptureVideoCodec;
  hardwareAcceleration: boolean;
  /** Bitrate manual en Mbps. */
  bitrateMbps: number;
}

export const DefaultCaptureSelection: CaptureSelection = {
  sourceKind: 'device', videoName: '', formatLabel: '', audioName: '',
  url: '', serverPort: 1935, serverPath: 'live/app', serverHasAudio: true,
  serverWidth: 1280, serverHeight: 720, serverFps: 30,
  encodingMode: 'automatic', quality: 'high', videoCodec: 'h264', hardwareAcceleration: true, bitrateMbps: 4.5,
};

/** Configuración reutilizable de una fuente y su codificación. */
export interface CaptureProfile {
  id: string;
  name: string;
  selection: CaptureSelection;
}

export interface CaptureSettings {
  captureDevices: CaptureSource[];
  captureStreamings: CaptureSource[];
  captureServers: CaptureSource[];
  selection: CaptureSelection;
  profiles: CaptureProfile[];
}

type SourceListKey = 'captureDevices' | 'captureStreamings' | 'captureServers';

function keyForSource(source: CaptureSource): SourceListKey {
  switch (source.type) {
    case CaptureSourceType.Device:
      return 'captureDevices';
    case CaptureSourceType.Streaming:
      return 'captureStreamings';
    default:
      return 'captureServers';
  }
}

export class CaptureLocalStorage extends ReactiveLocalStorage<CaptureSettings> {
  static GetDefaultData(): CaptureSettings {
    return { captureDevices: [], captureStreamings: [], captureServers: [], selection: { ...DefaultCaptureSelection }, profiles: [] };
  }

  constructor(storage: LocalStorageBackend, channel: LocalStorageWindowChannel | null = null) {
    super(storage, LocalStorageType.Capture, true, channel);
  }

  getDefaultData(): CaptureSettings {
    return CaptureLocalStorage.GetDefaultData();
  }

  /** Los dispositivos se detectan solos (ver `updateDeviceSources`); aca se agregan streamings y servidores. */
  addSource(source: CaptureSource): void {
    const key = keyForSource(source);
    if (key === 'captureDevices') {
      throw new Error('Device sources are detected automatically, use updateDeviceSources');
    }
    this.update({ [key]: [...this.data[key], source] });
  }

  updateSource(source: CaptureSource): void {
    const key = keyForSource(source);
    const sources = [...this.data[key]];
    const sourceIndex = sources.findIndex((v) => v.id === source.id);
    if (sourceIndex < 0) {
      return;
    }
    sources[sourceIndex] = source;
    this.update({ [key]: sources });
  }

  removeSource(source: CaptureSource): void {
    const key = keyForSource(source);
    this.update({ [key]: this.data[key].filter((v) => v.id !== source.id) });
  }

  /** La última elección (cámara, formato y micrófono). */
  get selection(): CaptureSelection {
    // Los datos guardados por versiones anteriores no traen los campos nuevos.
    return { ...DefaultCaptureSelection, ...this.data.selection };
  }

  /** Guarda la elección (cámara, formato y micrófono) para la próxima vez. */
  setSelection(selection: Partial<CaptureSelection>): void {
    this.update({ selection: { ...this.selection, ...selection } });
  }

  /** Perfiles guardados; tolera preferencias de versiones anteriores. */
  get profiles(): readonly CaptureProfile[] {
    return this.data.profiles ?? [];
  }

  saveProfile(profile: CaptureProfile): void {
    const profiles = [...this.profiles];
    const index = profiles.findIndex((item) => item.id === profile.id);
    const copy = { ...profile, name: profile.name.trim(), selection: { ...DefaultCaptureSelection, ...profile.selection } };
    if (!copy.name) throw new Error('El perfil necesita un nombre');
    if (index < 0) profiles.push(copy);
    else profiles[index] = copy;
    this.update({ profiles });
  }

  removeProfile(id: string): void {
    this.update({ profiles: this.profiles.filter((profile) => profile.id !== id) });
  }

  updateDeviceSources(sources: CaptureSource[]): void {
    this.update({ captureDevices: sources });
  }
}
