import { Injectable, InjectionToken, inject, signal } from '@angular/core';

/** Permite sustituir MediaDevices en pruebas y detectar equipos sin cámara. */
export const CAPTURE_MEDIA_DEVICES = new InjectionToken<MediaDevices | null>('CAPTURE_MEDIA_DEVICES', {
  providedIn: 'root',
  factory: () => typeof navigator === 'undefined' ? null : navigator.mediaDevices ?? null,
});

/**
 * Resolución preferida (no exigida): sin pedirla, el navegador abre la cámara
 * a 640×480 aunque dé más. Cada cámara entrega lo más cercano que tenga.
 */
export const PreferredVideo: MediaTrackConstraints = {
  width: { ideal: 1920 },
  height: { ideal: 1080 },
  frameRate: { ideal: 30 },
};

export interface CameraSource {
  id: string;
  name: string;
}

/** Captura local de cámara mediante la API de WebView2. No usa SDK de Metrica. */
@Injectable({ providedIn: 'root' })
export class CaptureService {
  private readonly _devices = inject(CAPTURE_MEDIA_DEVICES);
  private readonly _sources = signal<readonly CameraSource[]>([]);
  private readonly _stream = signal<MediaStream | null>(null);
  private readonly _error = signal<string | null>(null);
  private _request = 0;

  readonly sources = this._sources.asReadonly();
  readonly stream = this._stream.asReadonly();
  readonly error = this._error.asReadonly();
  readonly supported = Boolean(this._devices?.getUserMedia && this._devices?.enumerateDevices);

  async refresh(): Promise<void> {
    if (!this.supported) {
      this._sources.set([]);
      this._error.set('Este equipo no ofrece captura de cámara en la aplicación.');
      return;
    }
    try {
      const devices = await this._devices!.enumerateDevices();
      this._sources.set(devices.filter((device) => device.kind === 'videoinput').map((device, index) => ({
        id: device.deviceId,
        name: device.label || `Cámara ${index + 1}`,
      })));
      this._error.set(null);
    } catch (error) {
      this._error.set(`No se pudieron consultar las cámaras: ${String(error)}`);
    }
  }

  async start(deviceId?: string): Promise<MediaStream> {
    if (!this.supported) throw new Error('La captura de cámara no está disponible.');
    const request = ++this._request;
    try {
      const next = await this._devices!.getUserMedia({
        video: deviceId ? { deviceId: { exact: deviceId }, ...PreferredVideo } : { ...PreferredVideo },
        audio: false,
      });
      if (request !== this._request) {
        next.getTracks().forEach((track) => track.stop());
        throw new Error('La captura fue cancelada.');
      }
      const previous = this._stream();
      this._stream.set(next);
      previous?.getTracks().forEach((track) => track.stop());
      this._error.set(null);
      await this.refresh();
      return next;
    } catch (error) {
      if (request === this._request) this._error.set(`No se pudo abrir la cámara: ${String(error)}`);
      throw error;
    }
  }

  stop(): void {
    ++this._request;
    const stream = this._stream();
    this._stream.set(null);
    stream?.getTracks().forEach((track) => track.stop());
  }
}
