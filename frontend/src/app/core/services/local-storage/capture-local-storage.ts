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

export interface CaptureSettings {
  captureDevices: CaptureSource[];
  captureStreamings: CaptureSource[];
  captureServers: CaptureSource[];
}

type SourceListKey = keyof CaptureSettings;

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
    return { captureDevices: [], captureStreamings: [], captureServers: [] };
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

  updateDeviceSources(sources: CaptureSource[]): void {
    this.update({ captureDevices: sources });
  }
}
