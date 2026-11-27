import { Subscription } from 'rxjs';
import type { Playback } from './playback.class';
import { mediaTimeAt, pauseAt, type SequencePause } from './pauses';

/** Lo que se usa de un `<video>`/`<audio>` (en los tests se simula). */
export interface SyncableMediaElement {
  currentTime: number;
  playbackRate: number;
  muted: boolean;
  readonly paused: boolean;
  play(): Promise<void> | void;
  pause(): void;
  addEventListener(type: 'seeked', listener: () => void): void;
  removeEventListener(type: 'seeked', listener: () => void): void;
}

export interface MediaElementSyncOptions {
  /** Donde arranca el material del timeline dentro del archivo (ms). */
  fromTime?: number;
  /** Desfase tolerado antes de corregir mientras reproduce (ms). */
  maxDrift?: number;
  /** Pausas de la secuencia: ahí el video queda quieto y después se corre. */
  pauses?: () => readonly SequencePause[];
  /** Siempre sin sonido (la segunda pantalla: el sonido sale de la ventana principal). */
  alwaysMuted?: boolean;
}

/** Rango de velocidades que los navegadores reproducen bien. */
export const NativeMinPlaybackRate = 0.0625;
export const NativeMaxPlaybackRate = 16;
const DefaultMaxDrift = 250;

/**
 * Hace que un `<video>` siga el reloj de un reproductor. El reloj manda: el
 * video se ajusta a el y no al reves.
 *
 *   - Hacia adelante, a velocidades que el navegador soporta, el video
 *     reproduce solo y se corrige si se aleja mas de `maxDrift`.
 *   - Hacia atras o muy rapido, el video queda en pausa y se mueve frame a
 *     frame en cada tick (el navegador no reproduce en reversa).
 *   - Los saltos van al tiempo exacto; cuando el video llega avisa al
 *     reproductor (`markSeekAsReady`) para arrancar un "play con salto".
 */
export class MediaElementSync {
  private readonly _subscriptions = new Subscription();
  private readonly _fromTime: number;
  private readonly _maxDrift: number;
  private readonly _pauses: () => readonly SequencePause[];
  private _stepMode = false;
  private _disposed = false;

  constructor(
    private readonly _playback: Playback,
    private readonly _element: SyncableMediaElement,
    options: MediaElementSyncOptions = {},
  ) {
    this._fromTime = options.fromTime ?? 0;
    this._maxDrift = options.maxDrift ?? DefaultMaxDrift;
    this._pauses = options.pauses ?? (() => []);
    this._element.addEventListener('seeked', this._onSeeked);
    const alwaysMuted = options.alwaysMuted ?? false;
    this._element.muted = alwaysMuted || _playback.mute;
    this._seekElement(_playback.time);
    this._subscriptions.add(_playback.mute$.subscribe((mute) => (this._element.muted = alwaysMuted || mute)));
    this._subscriptions.add(_playback.speed$.subscribe(() => this._applyPlayState()));
    this._subscriptions.add(_playback.play$.subscribe(() => this._applyPlayState()));
    this._subscriptions.add(
      _playback.pause$.subscribe(() => {
        this._stepMode = false;
        this._element.pause();
      }),
    );
    this._subscriptions.add(_playback.seek$.subscribe(() => this._seekElement(_playback.time)));
    this._subscriptions.add(_playback.update$.subscribe(() => this._onUpdate()));
    this._applyPlayState();
  }

  /** Si el video se mueve frame a frame (reversa o velocidad fuera de rango). */
  get isStepMode(): boolean {
    return this._stepMode;
  }

  /** Tiempo del archivo (s) que corresponde a un tiempo del timeline (ms). */
  toMediaSeconds(timelineTime: number): number {
    return Math.max(0, (mediaTimeAt(timelineTime, this._pauses()) + this._fromTime) / 1000);
  }

  dispose(): void {
    if (this._disposed) {
      return;
    }
    this._disposed = true;
    this._subscriptions.unsubscribe();
    this._element.removeEventListener('seeked', this._onSeeked);
    this._element.pause();
  }

  private _applyPlayState(): void {
    if (!this._playback.isPlaying) {
      this._stepMode = false;
      return;
    }
    const speed = this._playback.speed;
    const native = !this._playback.isPlayingReverse && speed >= NativeMinPlaybackRate && speed <= NativeMaxPlaybackRate;
    this._stepMode = !native;
    if (native) {
      this._element.playbackRate = speed;
      if (this._element.paused && !pauseAt(this._playback.time, this._pauses())) {
        void Promise.resolve(this._element.play()).catch((error) => console.warn('El video no pudo reproducirse', error));
      }
    } else {
      this._element.pause();
    }
  }

  private _onUpdate(): void {
    if (!this._playback.isPlaying) {
      return;
    }
    const expected = this.toMediaSeconds(this._playback.time);
    const drift = Math.abs(this._element.currentTime - expected) * 1000;
    if (pauseAt(this._playback.time, this._pauses())) {
      // En una pausa el reloj sigue pero el video queda quieto en su cuadro.
      if (!this._element.paused) this._element.pause();
      if (drift >= 1000 / this._playback.fps) this._element.currentTime = expected;
      return;
    }
    if (!this._stepMode && this._element.paused) {
      // Terminó la pausa: vuelve a reproducir desde donde quedó.
      void Promise.resolve(this._element.play()).catch((error) => console.warn('El video no pudo reproducirse', error));
    }
    if (this._stepMode) {
      // Frame a frame: se mueve si ya cambio al menos un frame.
      if (drift >= 1000 / this._playback.fps) {
        this._element.currentTime = expected;
      }
    } else if (drift > this._maxDrift) {
      this._element.currentTime = expected;
    }
  }

  private _seekElement(time: number): void {
    const target = this.toMediaSeconds(time);
    if (this._element.currentTime === target) {
      // Ya esta ahi: el navegador no dispara "seeked", se avisa directo.
      this._playback.markSeekAsReady();
      return;
    }
    this._element.currentTime = target;
  }

  private readonly _onSeeked = (): void => {
    this._playback.markSeekAsReady();
  };
}
