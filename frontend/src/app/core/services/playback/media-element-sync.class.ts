import { Subscription } from 'rxjs';
import type { Playback } from './playback.class';
import { mediaTimeAt, pauseAt, type SequencePause } from './pauses';

type SyncEvent = 'seeked' | 'playing' | 'waiting';

/** Lo que se usa de un `<video>`/`<audio>` (en los tests se simula). */
export interface SyncableMediaElement {
  currentTime: number;
  playbackRate: number;
  muted: boolean;
  readonly paused: boolean;
  /** Si está, el elemento avisa `playing`/`waiting` y el reloj lo espera (un `<video>` real). */
  readonly readyState?: number;
  readonly seeking?: boolean;
  play(): Promise<void> | void;
  pause(): void;
  addEventListener(type: SyncEvent, listener: () => void): void;
  removeEventListener(type: SyncEvent, listener: () => void): void;
}

export interface MediaElementSyncOptions {
  /** Donde arranca el material del timeline dentro del archivo (ms). */
  fromTime?: number;
  /** Desfase a partir del cual se salta en vez de corregir con la velocidad (ms). */
  maxDrift?: number;
  /** Pausas de la secuencia: ahí el video queda quieto y después se corre. */
  pauses?: () => readonly SequencePause[];
  /** Siempre sin sonido (la segunda pantalla: el sonido sale de la ventana principal). */
  alwaysMuted?: boolean;
  /** Tope para retener el reloj esperando al video (ms); los tests lo achican. */
  maxHoldMs?: number;
}

/** Rango de velocidades que los navegadores reproducen bien. */
export const NativeMinPlaybackRate = 0.0625;
export const NativeMaxPlaybackRate = 16;
/** Más que esto, se salta; menos, se corrige acelerando o frenando el video. */
const DefaultMaxDrift = 500;
/** Por debajo de esto el video va a la velocidad pedida (medio cuadro a 25 cps, sin corregir). */
const SyncTolerance = 20;
/** Cuánto se acelera o frena por segundo de desfase, y el máximo (±8 %: el sonido casi no cambia). */
const RateGain = 0.5;
const MaxRateCorrection = 0.08;
const DefaultMaxHoldMs = 1500;

/** Algunos archivos guardan la hora de cada cuadro redondeada al milisegundo (la misma holgura que `frame_source.rs`). */
export const FrameSlackMs = 0.8;

/**
 * Momento (ms) que hay que pedirle al video para que muestre ese cuadro. Parado, el reproductor lleva
 * el tiempo en milisegundos enteros: a 30 o 60 cuadros por segundo el cuadro empieza una fracción
 * después, y el navegador enseñaba el anterior (la exportación, no).
 */
export function frameInstantMs(time: number, fps: number): number {
  const frameMs = 1000 / fps;
  const exact = Math.round(time / frameMs) * frameMs;
  // A 25 o 50 el cuadro empieza en un milisegundo entero: no hay nada que ajustar.
  return Math.floor(exact) === time && exact - time > 1e-6 ? exact + FrameSlackMs : time;
}

/**
 * Hace que un `<video>` siga el reloj de un reproductor. El reloj manda: el video se ajusta
 * a él y no al revés, pero el reloj lo espera cuando el video no puede seguirlo.
 *
 *   - Hacia adelante, a velocidades que el navegador soporta, el video reproduce solo. Si
 *     se aleja un poco se acelera o frena hasta alcanzar al reloj (sin saltar, la imagen no
 *     se congela); si se aleja más de `maxDrift`, salta.
 *   - Al arrancar, al saltar y si el video se queda sin datos, el reloj espera a que el
 *     video esté reproduciendo de verdad: si no, el reloj y los dibujos se adelantan al
 *     video, el desfase pasa el límite y se encadenan saltos (medido: 110–250 ms detrás y
 *     congelados de hasta 1 s al saltar).
 *   - Hacia atrás o muy rápido, el video queda en pausa y se mueve frame a frame en cada
 *     tick (el navegador no reproduce en reversa).
 *   - Los saltos van al tiempo exacto; cuando el video llega avisa al reproductor
 *     (`markSeekAsReady`) para arrancar un "play con salto".
 */
export class MediaElementSync {
  private readonly _subscriptions = new Subscription();
  private readonly _fromTime: number;
  private readonly _maxDrift: number;
  private readonly _maxHoldMs: number;
  private readonly _pauses: () => readonly SequencePause[];
  /** Solo un elemento real avisa cuándo reproduce: con los simples no se retiene el reloj. */
  private readonly _canHold: boolean;
  private _stepMode = false;
  private _disposed = false;
  private _holding = false;
  private _holdTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly _playback: Playback,
    private readonly _element: SyncableMediaElement,
    options: MediaElementSyncOptions = {},
  ) {
    this._fromTime = options.fromTime ?? 0;
    this._maxDrift = options.maxDrift ?? DefaultMaxDrift;
    this._maxHoldMs = options.maxHoldMs ?? DefaultMaxHoldMs;
    this._pauses = options.pauses ?? (() => []);
    this._canHold = typeof _element.readyState === 'number';
    this._element.addEventListener('seeked', this._onSeeked);
    this._element.addEventListener('playing', this._onPlaying);
    this._element.addEventListener('waiting', this._onWaiting);
    const alwaysMuted = options.alwaysMuted ?? false;
    this._element.muted = alwaysMuted || _playback.mute;
    this._seekElement(_playback.time);
    this._subscriptions.add(_playback.mute$.subscribe((mute) => (this._element.muted = alwaysMuted || mute)));
    this._subscriptions.add(_playback.speed$.subscribe(() => this._applyPlayState()));
    this._subscriptions.add(_playback.play$.subscribe(() => this._applyPlayState()));
    this._subscriptions.add(
      _playback.pause$.subscribe(() => {
        this._stepMode = false;
        this._release();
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

  /** Si el reloj está esperando al video. */
  get isHoldingClock(): boolean {
    return this._holding;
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
    this._release();
    this._subscriptions.unsubscribe();
    this._element.removeEventListener('seeked', this._onSeeked);
    this._element.removeEventListener('playing', this._onPlaying);
    this._element.removeEventListener('waiting', this._onWaiting);
    this._element.pause();
  }

  private _applyPlayState(): void {
    if (!this._playback.isPlaying) {
      this._stepMode = false;
      this._release();
      return;
    }
    const speed = this._playback.speed;
    const native = !this._playback.isPlayingReverse && speed >= NativeMinPlaybackRate && speed <= NativeMaxPlaybackRate;
    this._stepMode = !native;
    if (native) {
      this._element.playbackRate = speed;
      if (this._element.paused && !pauseAt(this._playback.time, this._pauses())) {
        this._startElement();
      }
    } else {
      this._release();
      this._element.pause();
    }
  }

  private _onUpdate(): void {
    if (!this._playback.isPlaying) {
      return;
    }
    const expected = this.toMediaSeconds(this._playback.time);
    const signed = (this._element.currentTime - expected) * 1000;
    const drift = Math.abs(signed);
    if (pauseAt(this._playback.time, this._pauses())) {
      // En una pausa el reloj sigue pero el video queda quieto en su cuadro.
      this._release();
      if (!this._element.paused) this._element.pause();
      if (drift >= 1000 / this._playback.fps) this._element.currentTime = expected;
      return;
    }
    if (!this._stepMode && this._element.paused) {
      // Terminó la pausa: vuelve a reproducir desde donde corresponde (el reloj espera).
      if (drift >= 1000 / this._playback.fps) this._element.currentTime = expected;
      this._startElement();
      return;
    }
    if (this._stepMode) {
      // Frame a frame: se mueve si ya cambio al menos un frame.
      if (drift >= 1000 / this._playback.fps) {
        this._element.currentTime = expected;
      }
      return;
    }
    // Mientras el reloj espera al video, no se corrige (el video todavía no arrancó).
    if (this._holding) return;
    const speed = this._playback.speed;
    if (drift > this._maxDrift) {
      this._setRate(speed);
      this._element.currentTime = expected;
      this._hold();
    } else if (drift > SyncTolerance) {
      // Adelantado: frena; atrasado: acelera. Sin saltar, la imagen no se congela.
      const correction = Math.max(-MaxRateCorrection, Math.min(MaxRateCorrection, (-signed / 1000) * RateGain));
      this._setRate(speed * (1 + correction));
    } else {
      this._setRate(speed);
    }
  }

  private _setRate(rate: number): void {
    const bounded = Math.max(NativeMinPlaybackRate, Math.min(NativeMaxPlaybackRate, rate));
    if (Math.abs(this._element.playbackRate - bounded) > 0.002) this._element.playbackRate = bounded;
  }

  /** Arranca el video; el reloj espera a que reproduzca de verdad. */
  private _startElement(): void {
    this._hold();
    void Promise.resolve(this._element.play()).catch((error) => {
      this._release();
      console.warn('El video no pudo reproducirse', error);
    });
  }

  private _seekElement(time: number): void {
    const target = this.toMediaSeconds(frameInstantMs(time, this._playback.fps));
    if (this._element.currentTime === target) {
      // Ya esta ahi: el navegador no dispara "seeked", se avisa directo.
      this._playback.markSeekAsReady();
      return;
    }
    this._element.currentTime = target;
    // Saltando mientras reproduce, el reloj espera a que el video llegue.
    if (this._playback.isPlaying && !this._stepMode) this._hold();
  }

  private _hold(): void {
    if (!this._canHold || this._disposed) return;
    if (!this._holding) {
      this._holding = true;
      this._playback.holdClock(this, true);
    }
    // Tope: si el video no avisa (error, sin datos), el reloj sigue igual.
    if (this._holdTimer) clearTimeout(this._holdTimer);
    this._holdTimer = setTimeout(() => this._release(), this._maxHoldMs);
  }

  private _release(): void {
    if (this._holdTimer) {
      clearTimeout(this._holdTimer);
      this._holdTimer = null;
    }
    if (!this._holding) return;
    this._holding = false;
    this._playback.holdClock(this, false);
  }

  private readonly _onSeeked = (): void => {
    this._playback.markSeekAsReady();
    // Si ya reproduce y tiene datos, arranca enseguida (si no, llega `playing`).
    if (!this._element.paused && !this._element.seeking && (this._element.readyState ?? 4) >= 3) this._release();
  };

  private readonly _onPlaying = (): void => {
    if (!this._element.seeking) this._release();
  };

  /** Se quedó sin datos reproduciendo: el reloj espera (si no, se adelanta y hay que saltar). */
  private readonly _onWaiting = (): void => {
    if (this._playback.isPlaying && !this._stepMode && !pauseAt(this._playback.time, this._pauses())) this._hold();
  };
}
