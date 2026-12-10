import { Injectable, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';

/** Cámara o micrófono que enumera DirectShow (como la fuente «Device» de Metrica). */
export interface CaptureDevice {
  name: string;
  alternativeName: string;
  kind: 'video' | 'audio';
  isDeckLink: boolean;
}

/** Un formato de la cámara, ya ordenado y sin duplicados. */
export interface CaptureDeviceSetting {
  label: string;
  minFramerate: number;
  maxFramerate: number;
  width: number;
  height: number;
  pixelFormat: string;
  codec: string;
  hasVideo: boolean;
  hasAudio: boolean;
}

/** Lista de dispositivos y formatos por DirectShow, a través de FFmpeg en Rust. */
@Injectable({ providedIn: 'root' })
export class CaptureDevicesService {
  private readonly _devices = signal<readonly CaptureDevice[]>([]);
  private readonly _error = signal<string | null>(null);

  readonly devices = this._devices.asReadonly();
  readonly error = this._error.asReadonly();

  /** Cámaras de vídeo (los micrófonos van por separado, como en Metrica). */
  readonly videoDevices = () => this._devices().filter((device) => device.kind === 'video');
  /** Micrófonos DirectShow. */
  readonly audioDevices = () => this._devices().filter((device) => device.kind === 'audio');

  async refresh(): Promise<void> {
    try {
      this._devices.set(await invoke<CaptureDevice[]>('capture_device_list'));
      this._error.set(null);
    } catch (error) {
      this._devices.set([]);
      this._error.set(String(error));
    }
  }

  /** Formatos de una cámara; `[]` si no se pueden leer. */
  async settings(name: string): Promise<CaptureDeviceSetting[]> {
    try {
      return await invoke<CaptureDeviceSetting[]>('capture_device_settings', { name, hasAudio: false });
    } catch (error) {
      this._error.set(String(error));
      return [];
    }
  }
}
