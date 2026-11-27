import { Injectable, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { generateObjectId } from '../../utils/object-id.utils';

type RecordingState = 'idle' | 'recording' | 'paused' | 'saving' | 'error';

interface Session {
  id: string;
  recorder: MediaRecorder;
  closed: Promise<void>;
  writes: Promise<void>;
  failure: unknown | null;
  finalizing: Promise<string | null> | null;
}

/** Formato de una grabación: lo que pide MediaRecorder y el archivo que deja Rust. */
export interface RecordingFormat {
  mimeType: string;
  /** Extensión del archivo final (Rust lo reempaqueta al terminar). */
  extension: 'mp4' | 'webm';
  label: string;
}

/**
 * H.264 primero: en Windows WebView2 lo codifica con la GPU (en un Ryzen 5
 * 3500U, 7 % de CPU contra 17 % con VP8 a 720p). Rust lo reempaqueta a MP4,
 * que queda con duración, índice y cuadros por segundo reales. VP8 queda de
 * respaldo para equipos sin H.264.
 */
export const RecordingFormats: readonly RecordingFormat[] = [
  { mimeType: 'video/webm;codecs=h264', extension: 'mp4', label: 'Video MP4 (H.264)' },
  { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm', label: 'Video WebM' },
  { mimeType: 'video/webm;codecs=vp8', extension: 'webm', label: 'Video WebM' },
  { mimeType: 'video/webm', extension: 'webm', label: 'Video WebM' },
];

function supportedFormat(): RecordingFormat | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return RecordingFormats.find((format) => MediaRecorder.isTypeSupported(format.mimeType)) ?? null;
}

/**
 * Bitrate según lo que entrega la cámara: el valor por defecto del navegador
 * (~2,5 Mbps fijo) se queda corto para deporte en 1080p. ~0,13 bits por píxel:
 * 1080p30 ≈ 8 Mbps (≈60 MB por minuto), 720p30 ≈ 3,6 Mbps.
 */
export function recordingBitrate(settings: Pick<MediaTrackSettings, 'width' | 'height' | 'frameRate'>): number {
  const width = settings.width || 1280;
  const height = settings.height || 720;
  const fps = settings.frameRate || 30;
  return Math.round(Math.min(10_000_000, Math.max(1_500_000, width * height * fps * 0.13)));
}

/** Graba una fuente local en WebM y envía bloques pequeños a Rust. */
@Injectable({ providedIn: 'root' })
export class RecordingService {
  private _session: Session | null = null;
  private readonly _state = signal<RecordingState>('idle');
  private readonly _error = signal<string | null>(null);

  readonly state = this._state.asReadonly();
  readonly error = this._error.asReadonly();
  /** Formato que se usará en este equipo (`null` si no se puede grabar). */
  readonly format = supportedFormat();
  readonly supported = Boolean(this.format);

  async start(stream: MediaStream, outputPath: string): Promise<void> {
    if (this._session) throw new Error('Ya hay una grabación en curso.');
    const format = this.format;
    if (!format) throw new Error('Este sistema no admite grabar video.');
    const track = stream.getVideoTracks().find((t) => t.readyState === 'live');
    if (!track) throw new Error('La cámara no está activa.');
    const mimeType = format.mimeType;
    const videoBitsPerSecond = recordingBitrate(track.getSettings?.() ?? {});
    const id = generateObjectId();
    this._error.set(null);
    await invoke('recording_start', { id, outputPath });
    try {
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond });
      let close!: () => void;
      const closed = new Promise<void>((resolve) => { close = resolve; });
      const session: Session = { id, recorder, closed, writes: Promise.resolve(), failure: null, finalizing: null };
      recorder.addEventListener('dataavailable', (event) => {
        if (!event.data.size) return;
        session.writes = session.writes.then(async () => {
          // Bytes crudos en el cuerpo del mensaje: un arreglo JSON de números
          // ocupaba ~4 veces más y obligaba a serializar y parsear cada byte.
          const bytes = new Uint8Array(await event.data.arrayBuffer());
          await invoke('recording_write', bytes, { headers: { 'x-recording-id': id } });
        }).catch((error) => {
          session.failure = error;
          this._error.set(`No se pudo guardar la grabación: ${String(error)}`);
          if (recorder.state !== 'inactive') recorder.stop();
        });
      });
      recorder.addEventListener('error', (event) => {
        session.failure = new Error(`Falló el dispositivo durante la grabación: ${event.type}`);
        this._error.set('Falló el dispositivo durante la grabación.');
        if (recorder.state !== 'inactive') recorder.stop();
      });
      recorder.addEventListener('stop', close, { once: true });
      recorder.addEventListener('stop', () => {
        // Algunos dispositivos terminan el stream sin que el usuario pulse Detener.
        queueMicrotask(() => { if (this._session === session && !session.finalizing) void this.stop().catch(() => undefined); });
      }, { once: true });
      recorder.start(1000);
      this._session = session;
      this._state.set('recording');
    } catch (error) {
      await invoke('recording_cancel', { id }).catch(() => undefined);
      this._state.set('error');
      this._error.set(String(error));
      throw error;
    }
  }

  /** Pausa la grabación sin cerrar el archivo: lo que se graba mientras está en pausa no se escribe (como Metrica). */
  pause(): void {
    const session = this._session;
    if (!session || session.recorder.state !== 'recording') return;
    session.recorder.pause();
    this._state.set('paused');
  }

  resume(): void {
    const session = this._session;
    if (!session || session.recorder.state !== 'paused') return;
    session.recorder.resume();
    this._state.set('recording');
  }

  stop(): Promise<string | null> {
    const session = this._session;
    if (!session) return Promise.resolve(null);
    if (session.finalizing) return session.finalizing;
    this._state.set('saving');
    session.finalizing = (async () => {
      try {
        if (session.recorder.state !== 'inactive') session.recorder.stop();
        await session.closed;
        await session.writes;
        if (session.failure) throw session.failure;
        const path = await invoke<string>('recording_finish', { id: session.id });
        this._state.set('idle');
        return path;
      } catch (error) {
        await invoke('recording_cancel', { id: session.id }).catch(() => undefined);
        this._state.set('error');
        this._error.set(`No se pudo terminar la grabación: ${String(error)}`);
        throw error;
      } finally {
        if (this._session === session) this._session = null;
      }
    })();
    return session.finalizing;
  }

  async cancel(): Promise<void> {
    const session = this._session;
    if (!session) return;
    if (session.finalizing) { await session.finalizing.catch(() => undefined); return; }
    this._session = null;
    if (session.recorder.state !== 'inactive') session.recorder.stop();
    await session.closed;
    await session.writes;
    await invoke('recording_cancel', { id: session.id });
    this._state.set('idle');
  }
}
