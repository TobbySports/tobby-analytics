import { BehaviorSubject, Observable, Subject } from 'rxjs';
import { TimeCode } from '../../classes/time-code.class';
import { TimelineType } from '../../models/database/timeline.model';
import { framesToMilliseconds } from '../../utils/time.utils';
import { PlaybackKind } from '../organizer/organizer-bridges';
import {
  DefaultPlaybackFps,
  isMainPlaybackId,
  MinSpeedFactor,
  PlayAfterSeekTimeout,
  PlaybackRefreshRate,
  PlaybackRefreshTolerance,
  PlaybackSeekEvent,
  PlaybackTimeCodeState,
  PlaybackTimes,
  PlaybackUpdateEvent,
  SpeedFactorOptions,
} from './playback.model';
import type { PlaybackSettingsStore } from './playback-settings';
import { PlaybackSyncChannel, PlaybackSyncMessage, shouldProcessSyncMessage } from './playback-sync';

/** Un TimeCode de solo lectura (el reproductor es el unico que lo cambia). */
export type ReadonlyTimeCode = Omit<TimeCode, 'set' | 'setTimeCode' | 'setFrameRate' | 'add' | 'subtract'>;

export interface PlaybackOptions {
  /** Reloj en ms (por defecto `performance.now`); los tests lo reemplazan. */
  now?: () => number;
  /** Preferencias (silencio, resolucion, retardo...); solo las usa el principal. */
  settings?: PlaybackSettingsStore | null;
  /** Sincronizacion con las otras ventanas. */
  channel?: PlaybackSyncChannel | null;
  /** Avisa que el reproductor empezo o dejo de necesitar ticks de animacion. */
  onAnimationChange?: (playback: Playback) => void;
  /** Si este reproductor puede seguir una grabacion en vivo (captura). */
  allowLive?: boolean;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Reloj de un timeline. Lleva el tiempo actual en ms y en frames, la zona
 * enfocada (`start + startOffset` .. `end - endOffset`), la velocidad y si va
 * hacia adelante o hacia atras. No dibuja nada: los videos, el canvas y la
 * linea de tiempo se suscriben a sus observables.
 *
 * Reglas principales:
 *   - el tiempo siempre cae dentro de la zona enfocada;
 *   - pausado, el tiempo es un frame exacto (truncado a ms, como `Date`);
 *     reproduciendo, conserva decimales para no desfasarse del video;
 *   - mientras se arrastra la aguja (`seeking`) se pausa, y al soltarla
 *     sigue reproduciendo si lo estaba;
 *   - al llegar a un borde se pausa (salvo en vivo o con buffer).
 */
export class Playback {
  private readonly _now: () => number;
  private readonly _settings: PlaybackSettingsStore | null;
  private readonly _channel: PlaybackSyncChannel | null;
  private readonly _onAnimationChange: (playback: Playback) => void;
  private readonly _isMain: boolean;
  private readonly _allowLive: boolean;
  private _isMainWindow = true;
  /** Mientras se aplican las preferencias leidas no se vuelven a guardar. */
  private _isRestoringSettings = false;
  private _unsubscribeChannel: (() => void) | null = null;

  private _timelineId: string | null = null;
  private _timelineType: TimelineType | null = null;
  private _isAnimated = false;
  private _lastTick: number | null = null;
  private _dt = 0.0;
  private _at = 0.0;

  private _fps = DefaultPlaybackFps;
  private _mspf = 1000 / DefaultPlaybackFps;
  private _length = framesToMilliseconds(1, DefaultPlaybackFps);
  private _delay = 0.0;
  private _previousDelay = 0.0;
  private _time = 0.0;
  private _frame = 0;
  private _raw: PlaybackTimes = { start: 0, startOffset: 0, end: 0, endOffset: 0, fps: DefaultPlaybackFps, length: 0 };
  private _start = 0.0;
  private _end = 0.0;
  private _startOffset = 0.0;
  private _endOffset = 0.0;
  private _startFocus = 0.0;
  private _endFocus = 0.0;
  private _speedFactor = 1.0;
  private _previousSpeedFactor = 1.0;
  private _resolutionFactor = 1.0;
  private _useTimelineTimeCode = true;
  private _isMuted = false;
  private _canNavigate = false;
  private _isPlaying = false;
  private _isPlayingReverse = false;
  private _isSeeking = false;
  private _wasPlayingBeforeSeek = false;
  private _wasPlayingReverseBeforeSeek = false;
  private _playAfterSeekTimeout: ReturnType<typeof setTimeout> | null = null;
  /**
   * Quienes retienen el reloj (ej. el `<video>` que está arrancando o saltando): mientras
   * haya alguno, reproducir no avanza el tiempo. Así el reloj no se adelanta al video.
   */
  private readonly _clockHolds = new Set<object>();
  private _isLive = false;
  private _allowBuffering = false;
  private _isBuffering = false;

  private readonly _timeCode = new TimeCode({ timeCode: new Date(0), frameRate: DefaultPlaybackFps });
  private readonly _previousTimeCode = new TimeCode({ timeCode: new Date(0), frameRate: DefaultPlaybackFps });
  private readonly _timeCodeEnd = new TimeCode({ timeCode: new Date(0), frameRate: DefaultPlaybackFps });
  private readonly _timeCodeStartFocus = new TimeCode({ timeCode: new Date(0), frameRate: DefaultPlaybackFps });
  private readonly _timeCodeEndFocus = new TimeCode({ timeCode: new Date(0), frameRate: DefaultPlaybackFps });
  private _timeCodeDelay = new TimeCode({ timeCode: new Date(0), frameRate: DefaultPlaybackFps });

  private readonly _timeCodeState: PlaybackTimeCodeState<ReadonlyTimeCode> = {
    timeCode: this._timeCode,
    timeCodeEnd: this._timeCodeEnd,
    timeCodeStartFocus: this._timeCodeStartFocus,
    timeCodeEndFocus: this._timeCodeEndFocus,
  };
  // El estado de time-code es siempre el mismo objeto (los TimeCode se
  // actualizan en el lugar): el observable avisa "cambio", no copia datos.
  private readonly _timeCode$ = new BehaviorSubject<PlaybackTimeCodeState<ReadonlyTimeCode>>(this._timeCodeState);
  private readonly _update$ = new Subject<PlaybackUpdateEvent<ReadonlyTimeCode>>();
  private readonly _render$ = new Subject<void>();
  private readonly _playing$ = new BehaviorSubject(false);
  private readonly _play$ = new Subject<{ reverse: boolean }>();
  private readonly _pause$ = new Subject<{ timeCode: ReadonlyTimeCode; timeCodeEnd: ReadonlyTimeCode }>();
  private readonly _seek$ = new Subject<PlaybackSeekEvent<ReadonlyTimeCode>>();
  private readonly _seekChanged$ = new Subject<Omit<PlaybackSeekEvent<ReadonlyTimeCode>, 'wasSeeking' | 'force'>>();
  private readonly _live$ = new BehaviorSubject(false);
  private readonly _seekToLive$ = new Subject<void>();
  private readonly _buffering$ = new BehaviorSubject(false);
  private readonly _times$ = new BehaviorSubject<PlaybackTimes>({ ...this._raw });
  private readonly _delay$ = new BehaviorSubject(0);
  private readonly _speed$ = new BehaviorSubject(1.0);
  private readonly _resolutionFactor$ = new BehaviorSubject(1.0);
  private readonly _useTimelineTimeCode$ = new BehaviorSubject(true);
  private readonly _mute$ = new BehaviorSubject(false);
  private readonly _canNavigate$ = new BehaviorSubject(false);
  private readonly _nextElement$ = new Subject<void>();
  private readonly _previousElement$ = new Subject<void>();

  constructor(
    readonly id: string,
    readonly type: PlaybackKind,
    options: PlaybackOptions = {},
  ) {
    this._now = options.now ?? (() => performance.now());
    this._settings = options.settings ?? null;
    this._channel = options.channel ?? null;
    this._onAnimationChange = options.onAnimationChange ?? (() => {});
    this._isMain = isMainPlaybackId(id);
    this._allowLive = options.allowLive ?? type === PlaybackKind.Capture;
  }

  // -- Ciclo de vida ---------------------------------------------------------

  /** Lee las preferencias y empieza a escuchar a las otras ventanas. */
  setup(isMainWindow: boolean): void {
    this._isMainWindow = isMainWindow;
    this._unsubscribeChannel?.();
    this._unsubscribeChannel = this._channel?.subscribe(this._onSyncMessage) ?? null;
    if (this._settings) {
      this._isRestoringSettings = true;
      try {
        this.setUseTimelineTimeCode(this._settings.useTimelineTimeCode, false);
        this.setMute(this._settings.isMuted(this.type), false);
        this.setResolutionFactor(this._settings.getResolution(this.type));
      } finally {
        this._isRestoringSettings = false;
      }
    }
  }

  tearDown(): void {
    this._clearPlayAfterSeek();
    this._unsubscribeChannel?.();
    this._unsubscribeChannel = null;
    if (this._isAnimated) {
      this._isAnimated = false;
      this._onAnimationChange(this);
    }
    for (const subject of [
      this._timeCode$,
      this._update$,
      this._render$,
      this._playing$,
      this._play$,
      this._pause$,
      this._seek$,
      this._seekChanged$,
      this._live$,
      this._seekToLive$,
      this._buffering$,
      this._times$,
      this._delay$,
      this._speed$,
      this._resolutionFactor$,
      this._useTimelineTimeCode$,
      this._mute$,
      this._canNavigate$,
      this._nextElement$,
      this._previousElement$,
    ]) {
      (subject as Subject<unknown>).complete();
    }
  }

  // -- Lectura ---------------------------------------------------------------

  get isMain(): boolean {
    return this._isMain;
  }
  get timelineId(): string | null {
    return this._timelineId;
  }
  get timelineType(): TimelineType | null {
    return this._timelineType;
  }
  get isAnimated(): boolean {
    return this._isAnimated;
  }
  /** Tiempo actual en ms (con decimales mientras reproduce). */
  get time(): number {
    return this._time;
  }
  get frame(): number {
    return this._frame;
  }
  get delay(): number {
    return this._delay;
  }
  get timeCodeDelay(): ReadonlyTimeCode {
    return this._timeCodeDelay;
  }
  get start(): number {
    return this._start;
  }
  get end(): number {
    return this._end;
  }
  get startFocus(): number {
    return this._startFocus;
  }
  get endFocus(): number {
    return this._endFocus;
  }
  get endOffset(): number {
    return this._endOffset;
  }
  get length(): number {
    return this._length;
  }
  get timeCode(): ReadonlyTimeCode {
    return this._timeCode;
  }
  get timeCodeEnd(): ReadonlyTimeCode {
    return this._timeCodeEnd;
  }
  get timeCodeStartFocus(): ReadonlyTimeCode {
    return this._timeCodeStartFocus;
  }
  get timeCodeEndFocus(): ReadonlyTimeCode {
    return this._timeCodeEndFocus;
  }
  get fps(): number {
    return this._fps;
  }
  get speed(): number {
    return this._speedFactor;
  }
  get resolutionFactor(): number {
    return this._resolutionFactor;
  }
  get useTimelineTimeCode(): boolean {
    return this._useTimelineTimeCode;
  }
  get mute(): boolean {
    return this._isMuted;
  }
  get canNavigate(): boolean {
    return this._canNavigate;
  }
  get isPlaying(): boolean {
    return this._isPlaying;
  }
  get isPlayingReverse(): boolean {
    return this._isPlayingReverse;
  }
  get isSeeking(): boolean {
    return this._isSeeking;
  }
  get allowLive(): boolean {
    return this._allowLive;
  }
  get isLive(): boolean {
    return this._isLive;
  }
  get isBuffering(): boolean {
    return this._isBuffering;
  }
  get allowBuffering(): boolean {
    return this._allowBuffering;
  }
  /** El video se ve en otra ventana: el reloj sigue, pero le alcanzan pocos ticks. */
  relaxed = false;

  /** Necesita ticks a 60 Hz (reproduce, se arrastra, en vivo o con buffer); si no, alcanzan pocos. */
  get needsSmoothTicks(): boolean {
    if (this.relaxed && !this._isSeeking) return false;
    return this._isPlaying || this._isSeeking || this._isLive || this._allowBuffering;
  }
  /** Hay algo para reproducir (la zona enfocada no esta vacia). */
  get isAvailable(): boolean {
    return this._startFocus < this._endFocus;
  }

  get timeCodeState$(): Observable<PlaybackTimeCodeState<ReadonlyTimeCode>> {
    return this._timeCode$.asObservable();
  }
  /** En cada tick (aun pausado): para mover la aguja, el zoom de la linea de tiempo... */
  get update$(): Observable<PlaybackUpdateEvent<ReadonlyTimeCode>> {
    return this._update$.asObservable();
  }
  get render$(): Observable<void> {
    return this._render$.asObservable();
  }
  get playing$(): Observable<boolean> {
    return this._playing$.asObservable();
  }
  get play$(): Observable<{ reverse: boolean }> {
    return this._play$.asObservable();
  }
  get pause$(): Observable<{ timeCode: ReadonlyTimeCode; timeCodeEnd: ReadonlyTimeCode }> {
    return this._pause$.asObservable();
  }
  get seek$(): Observable<PlaybackSeekEvent<ReadonlyTimeCode>> {
    return this._seek$.asObservable();
  }
  get seekChanged$(): Observable<Omit<PlaybackSeekEvent<ReadonlyTimeCode>, 'wasSeeking' | 'force'>> {
    return this._seekChanged$.asObservable();
  }
  get live$(): Observable<boolean> {
    return this._live$.asObservable();
  }
  get seekToLive$(): Observable<void> {
    return this._seekToLive$.asObservable();
  }
  get buffering$(): Observable<boolean> {
    return this._buffering$.asObservable();
  }
  get times$(): Observable<PlaybackTimes> {
    return this._times$.asObservable();
  }
  get delay$(): Observable<number> {
    return this._delay$.asObservable();
  }
  get speed$(): Observable<number> {
    return this._speed$.asObservable();
  }
  get resolutionFactor$(): Observable<number> {
    return this._resolutionFactor$.asObservable();
  }
  get useTimelineTimeCode$(): Observable<boolean> {
    return this._useTimelineTimeCode$.asObservable();
  }
  get mute$(): Observable<boolean> {
    return this._mute$.asObservable();
  }
  get canNavigate$(): Observable<boolean> {
    return this._canNavigate$.asObservable();
  }
  get nextElement$(): Observable<void> {
    return this._nextElement$.asObservable();
  }
  get previousElement$(): Observable<void> {
    return this._previousElement$.asObservable();
  }

  // -- Reproducir / pausar ---------------------------------------------------

  /**
   * Reproduce hacia adelante. Con `frame`, primero salta ahi y arranca cuando
   * el video confirma (`markSeekAsReady`) o, como maximo, al segundo.
   */
  play(frame?: number, broadcast = true): void {
    if (this._isPlaying && !this._isPlayingReverse && frame === undefined) {
      return;
    }
    if (!this._isLive && !this.isAvailable) {
      return;
    }
    this._wasPlayingBeforeSeek = false;
    // Si la aguja se estaba arrastrando, "play" la suelta.
    if (this._isSeeking) {
      this.seekTime(this._time, false, broadcast, false);
      return;
    }
    if (frame !== undefined) {
      this.seekFrame(frame, false, broadcast, true);
      this._clearPlayAfterSeek();
      this._playAfterSeekTimeout = setTimeout(() => this.markSeekAsReady(broadcast), PlayAfterSeekTimeout);
    } else {
      this._doPlay(false, broadcast);
    }
  }

  playReverse(broadcast = true): void {
    if ((this._isPlaying && this._isPlayingReverse) || !this.isAvailable || this._isLive) {
      return;
    }
    this._wasPlayingBeforeSeek = false;
    if (this._isSeeking) {
      this.seekTime(this._time, false, broadcast, false);
      return;
    }
    this._doPlay(true, broadcast);
  }

  /** Pausa; con `sync` vuelve a saltar al frame actual para alinear los videos. */
  pause(sync = true, broadcast = true): void {
    this._wasPlayingBeforeSeek = false;
    this._clearPlayAfterSeek();
    if (!this._isPlaying || this._isLive) {
      return;
    }
    this._isPlaying = false;
    this._isPlayingReverse = false;
    this._playing$.next(false);
    this._pause$.next({ timeCode: this._timeCode, timeCodeEnd: this._timeCodeEnd });
    if (broadcast) {
      this._publish({ type: 'pause', timelineType: this._timelineType, sync, timeCode: this._timeCode.timeCode, timeCodeEnd: this._timeCodeEnd.timeCode });
    }
    if (sync && !this._isBuffering) {
      this.seekFrame(this._timeCode.frameCount, false, broadcast, true);
    }
  }

  /** Play/pausa; con `reset`, o si ya terminó, arranca desde el inicio de la zona enfocada. */
  togglePlay(reset = false, broadcast = true): void {
    if (this._isPlaying) {
      this.pause(true, broadcast);
    } else {
      this.play(reset || this._isFinished() ? this._timeCodeStartFocus.frameCount : undefined, broadcast);
    }
  }

  /** En el último cuadro no queda nada que reproducir. En vivo no hay final: ahí se espera a lo que llega. */
  private _isFinished(): boolean {
    const end = this._timeCodeEndFocus.frameCount;
    return !this._allowLive && !this._allowBuffering && this._timeCode.frameCount >= end && end > this._timeCodeStartFocus.frameCount;
  }

  /**
   * Retiene o suelta el reloj mientras se reproduce (`owner` identifica a quien lo pide;
   * varios pueden retenerlo a la vez). Al soltarlo sigue desde donde quedó, sin saltar.
   */
  holdClock(owner: object, held: boolean): void {
    if (held) this._clockHolds.add(owner);
    else this._clockHolds.delete(owner);
  }

  /** Si algo retiene el reloj (el video todavía no lo alcanzó). */
  get isClockHeld(): boolean {
    return this._clockHolds.size > 0;
  }

  /** El video ya llego al frame pedido: si habia un "play con seek", arranca. */
  markSeekAsReady(broadcast = true): void {
    if (this._playAfterSeekTimeout) {
      this._clearPlayAfterSeek();
      this._doPlay(false, broadcast);
    }
  }

  // -- Saltos ---------------------------------------------------------------

  /**
   * Salta a `time` (ms). `seeking` = se esta arrastrando la aguja. Pasado el
   * fin (en captura) salta a "en vivo". Con `force` emite aunque no cambie.
   */
  seekTime(time: number, seeking = false, broadcast = true, force = false): void {
    if (this._allowLive && !this._isSeeking && time > this._endFocus) {
      this._seekToLive$.next();
      this.setSpeedFactor(1.0);
      return;
    }
    time = clamp(time, this._startFocus, this._endFocus);
    if (time === this._time && seeking === this._isSeeking && !force) {
      return;
    }
    const frame = Math.round(time * 0.001 * this._fps);
    if (frame === this._frame && seeking === this._isSeeking && !force) {
      return;
    }
    this._frame = frame;
    this._time = Math.floor(this._frame * this._mspf);
    this._setTimeCode();

    const wasSeeking = this._isSeeking;
    this._isSeeking = seeking;
    if (seeking && !wasSeeking && this._isAnimated) this._onAnimationChange(this);
    this._seek$.next({ timeCode: this._timeCode, previousTimeCode: this._previousTimeCode, timeCodeEnd: this._timeCodeEnd, isSeeking: seeking, wasSeeking, force });
    if (seeking !== wasSeeking) {
      this._seekChanged$.next({ timeCode: this._timeCode, previousTimeCode: this._previousTimeCode, timeCodeEnd: this._timeCodeEnd, isSeeking: seeking });
      if (!wasSeeking && seeking && this._isPlaying) {
        // Empezo a arrastrar mientras reproducia: pausa y recuerda la direccion.
        this._wasPlayingReverseBeforeSeek = this._isPlayingReverse;
        this.pause(false, broadcast);
        this._wasPlayingBeforeSeek = true;
      } else if (wasSeeking && !seeking && this._wasPlayingBeforeSeek) {
        this._wasPlayingBeforeSeek = false;
        if (this._wasPlayingReverseBeforeSeek) {
          this.playReverse(broadcast);
        } else {
          this.play(undefined, broadcast);
        }
      }
    }
    if (broadcast) {
      this._publish({ type: 'seek', timelineType: this._timelineType, timeCode: this._timeCode.timeCode, timeCodeEnd: this._timeCodeEnd.timeCode, isSeeking: seeking, force });
    }
  }

  seekFrame(frame: number, seeking = false, broadcast = true, force = false): void {
    this.seekTime(frame * this._mspf, seeking, broadcast, force);
  }

  previousFrame(seeking = false, broadcast = true, force = false): void {
    this.moveFrame(-1, seeking, broadcast, force);
  }

  nextFrame(seeking = false, broadcast = true, force = false): void {
    this.moveFrame(1, seeking, broadcast, force);
  }

  /** Pausa y se mueve `offset` ms. */
  moveTime(offset: number, seeking = false, broadcast = true, force = false): void {
    this.pause(false);
    this.seekTime(this._time + offset, seeking, broadcast, force);
  }

  /** Pausa y se mueve `offset` frames. */
  moveFrame(offset: number, seeking = false, broadcast = true, force = false): void {
    this.pause(false);
    this.seekFrame(this._frame + offset, seeking, broadcast, force);
  }

  // Atajos: saltar sin pausar (salvo los de un frame).
  readonly seekBackward1Frame = () => this.previousFrame();
  readonly seekForward1Frame = () => this.nextFrame();
  readonly seekBackward1Second = () => this.seekTime(this._time - 1000);
  readonly seekForward1Second = () => this.seekTime(this._time + 1000);
  readonly seekBackward5Seconds = () => this.seekTime(this._time - 5000);
  readonly seekForward5Seconds = () => this.seekTime(this._time + 5000);
  readonly seekBackward10Seconds = () => this.seekTime(this._time - 10000);
  readonly seekForward10Seconds = () => this.seekTime(this._time + 10000);
  readonly seekBackward15Seconds = () => this.seekTime(this._time - 15000);
  readonly seekForward15Seconds = () => this.seekTime(this._time + 15000);

  /** Elemento anterior / siguiente; se avisa a las otras ventanas (ej. desde la segunda pantalla navega la principal). */
  readonly previousElement = (broadcast: unknown = true) => {
    this._previousElement$.next();
    if (broadcast !== false) this._publish({ type: 'element', timelineType: this._timelineType, direction: 'previous' });
  };
  readonly nextElement = (broadcast: unknown = true) => {
    this._nextElement$.next();
    if (broadcast !== false) this._publish({ type: 'element', timelineType: this._timelineType, direction: 'next' });
  };

  // -- Tiempos del timeline ---------------------------------------------------

  /** Tipo del timeline abierto (filtra los mensajes entre ventanas). */
  setTimelineType(timelineType: TimelineType | null): void {
    this._timelineType = timelineType;
  }

  setTimes(timelineId: string | null, times: PlaybackTimes, broadcast = true): void {
    this._doSetTimes(timelineId, times, this._delay, broadcast);
  }

  /** Cambia solo la zona enfocada (ej. al recortar desde la linea de tiempo). */
  setFocusTimes(startFocus: number, endFocus: number, broadcast = true): void {
    this._doSetTimes(
      this._timelineId,
      { ...this._raw, start: this._start, startOffset: Math.max(0, startFocus - this._start), end: this._end, endOffset: Math.max(0, this._end - endFocus), fps: this._fps, length: this._length },
      this._delay,
      broadcast,
    );
  }

  /** Retardo (captura): lo ultimo grabado se ve `delay` ms despues. */
  setDelay(delay: number, broadcast = true): void {
    if (this._delay === delay) {
      return;
    }
    this._doSetTimes(this._timelineId, this._raw, delay, broadcast);
    this._delay$.next(this._delay);
    if (broadcast) {
      this._publish({ type: 'delay', timelineType: this._timelineType, delay });
    }
    this._persist((settings) => settings.setDelayTime(delay));
  }

  // -- Velocidad -------------------------------------------------------------

  setSpeedFactor(speedFactor: number, broadcast = true): void {
    if (this._speedFactor === speedFactor || this._isLive) {
      return;
    }
    this._speedFactor = speedFactor;
    this._speed$.next(speedFactor);
    if (broadcast) {
      this._publish({ type: 'speed', timelineType: this._timelineType, speed: speedFactor });
    }
  }

  /** "Avance rapido": si ya iba hacia adelante sube un paso; si no, vuelve a 1x. */
  readonly increaseOrResetSpeedForward = () => {
    this._stepOrResetSpeed(this._isPlaying && !this._isPlayingReverse);
    this.play();
  };

  /** "Retroceso rapido": igual que el avance pero hacia atras. */
  readonly increaseOrResetSpeedBackward = () => {
    this._stepOrResetSpeed(this._isPlaying && this._isPlayingReverse);
    this.playReverse();
  };

  /**
   * Sube o baja la velocidad: de a 0.25 hasta 1.5x, de a 0.5 entre 1.5 y 2,
   * y de a 1 por encima. Nunca baja de 0.25x.
   */
  increaseDecreaseSpeed(increase = false): void {
    let change = 1.0;
    if (this._speedFactor < 1.5 && this._speedFactor >= MinSpeedFactor) {
      change = 0.25;
    } else if (this._speedFactor === 1.5) {
      change = increase ? 0.5 : 0.25;
    }
    const newSpeed = increase ? this._speedFactor + change : this._speedFactor - change;
    if (newSpeed >= MinSpeedFactor) {
      this.setSpeedFactor(newSpeed);
    }
  }

  playAtQuarterSpeed(reverse = false): void {
    this.setSpeedFactor(MinSpeedFactor);
    if (reverse) {
      this.playReverse();
    } else {
      this.play();
    }
  }

  // -- Otras opciones ----------------------------------------------------------

  /** Calidad de dibujo (no se manda a otras ventanas: cada una elige la suya). */
  setResolutionFactor(resolutionFactor: number): void {
    if (this._resolutionFactor === resolutionFactor) {
      return;
    }
    this._resolutionFactor = resolutionFactor;
    this._resolutionFactor$.next(resolutionFactor);
    this._persist((settings) => settings.setResolution(this.type, resolutionFactor));
  }

  /** Mostrar el tiempo del timeline (con su inicio) o el del video. */
  setUseTimelineTimeCode(value: boolean, broadcast = true): void {
    if (this._useTimelineTimeCode === value) {
      return;
    }
    this._useTimelineTimeCode = value;
    this._useTimelineTimeCode$.next(value);
    if (broadcast) {
      this._publish({ type: 'use-timeline-time-code', timelineType: this._timelineType, value });
    }
    this._persist((settings) => settings.setUseTimelineTimeCode(value), false);
  }

  /**
   * Silencia el audio. Las previsualizaciones (no principales) son locales a
   * su ventana: no avisan a otras ni guardan la preferencia.
   */
  setMute(mute: boolean, broadcast = true): void {
    if (this._isMuted === mute) {
      return;
    }
    this._isMuted = mute;
    this._mute$.next(mute);
    if (!this._isMain) {
      return;
    }
    if (broadcast) {
      this._publish({ type: 'mute', timelineType: this._timelineType, mute });
    }
    this._persist((settings) => settings.setMuted(this.type, mute));
  }

  readonly toggleMute = () => this.setMute(!this._isMuted);

  /** Si hay elemento anterior/siguiente para navegar (lo decide el organizer). */
  setCanNavigate(canNavigate: boolean, broadcast = true): void {
    if (this._canNavigate === canNavigate) {
      return;
    }
    this._canNavigate = canNavigate;
    this._canNavigate$.next(canNavigate);
    if (broadcast) {
      this._publish({ type: 'can-navigate', timelineType: this._timelineType, canNavigate });
    }
  }

  setLive(live: boolean): void {
    if (live === this._isLive) {
      return;
    }
    this._isLive = live;
    if (live && this._isAnimated) this._onAnimationChange(this);
    this._live$.next(live);
  }

  setTimeLive(time: number, setTime = false): void {
    if (setTime) {
      this._time = time;
    }
  }

  /** Con buffer (captura), llegar al final espera a que haya mas material. */
  setAllowBuffering(allowBuffering: boolean): void {
    this._allowBuffering = allowBuffering;
    if (allowBuffering && this._isAnimated) this._onAnimationChange(this);
  }

  /** Reenvia todo el estado (ej. a una ventana que se acaba de abrir). */
  broadcastState(): void {
    const times: PlaybackTimes = { ...this._raw };
    this._publish({ type: 'times', timelineType: this._timelineType, timelineId: this._timelineId, times });
    this._publish({ type: 'seek', timelineType: this._timelineType, timeCode: this._timeCode.timeCode, timeCodeEnd: this._timeCodeEnd.timeCode, isSeeking: this._isSeeking, force: true });
    this._publish({ type: 'speed', timelineType: this._timelineType, speed: this._speedFactor });
    this._publish({ type: 'mute', timelineType: this._timelineType, mute: this._isMuted });
    this._publish({ type: 'can-navigate', timelineType: this._timelineType, canNavigate: this._canNavigate });
    if (this._isPlaying) {
      this._publish({ type: 'play', timelineType: this._timelineType, reverse: this._isPlayingReverse });
    } else {
      this._publish({ type: 'pause', timelineType: this._timelineType, sync: true, timeCode: this._timeCode.timeCode, timeCodeEnd: this._timeCodeEnd.timeCode });
    }
  }

  // -- Animacion -------------------------------------------------------------

  startAnimation(): void {
    if (this._isAnimated) {
      return;
    }
    this._isAnimated = true;
    this._lastTick = this._now();
    this._onAnimationChange(this);
  }

  stopAnimation(): void {
    if (!this._isAnimated) {
      return;
    }
    this._isAnimated = false;
    this._lastTick = null;
    this._onAnimationChange(this);
  }

  /** Un tick: avanza el tiempo si reproduce, controla bordes y buffer, y avisa. */
  animate(): void {
    const now = this._now();
    this._dt += now - (this._lastTick ?? now);
    this._lastTick = now;
    if (this._dt < PlaybackRefreshRate - PlaybackRefreshTolerance) {
      return;
    }
    let pause = false;
    let seekToLive = false;
    // Retenido (el video arrancando o saltando): el tiempo espera, sin acumular.
    if (this._isPlaying && !this._clockHolds.size) {
      const direction = this._isPlayingReverse ? -1 : 1;
      const time = Math.max(0, this._time) + this._dt * direction * this._speedFactor;
      this._frame = Math.round(time * 0.001 * this._fps);
      const startFocusFrame = this._timeCodeStartFocus.frameCount;
      const endFocusFrame = this._timeCodeEndFocus.frameCount;
      // Se pausa solo al pasar el borde, no al tocarlo.
      if (this._frame < startFocusFrame) {
        pause = true;
        this._frame = startFocusFrame;
      } else if (this._frame > endFocusFrame) {
        seekToLive = this._allowLive && !this._isLive && !this._isSeeking && this._endFocus > 0 && time > this._endFocus;
        pause = !seekToLive && !this._isLive && !this._allowBuffering;
        this._frame = endFocusFrame;
      }
      // Reproduciendo se conservan los decimales para seguir el reloj del video.
      this._time = pause ? Math.floor(this._frame * this._mspf) : time;
    }
    if (this._allowBuffering) {
      pause = this._updateBuffering(pause);
    }
    if (this._isLive) {
      this._time = this._end;
    }
    if (this._isPlaying || this._allowBuffering) {
      this._setTimeCode();
    }
    // Si cambio la velocidad o el retardo, se fuerza un salto para resincronizar.
    if (this._speedFactor !== this._previousSpeedFactor) {
      this._previousSpeedFactor = this._speedFactor;
      this.seekFrame(this._timeCode.frameCount, false, false, true);
    }
    if (this._delay !== this._previousDelay) {
      this._previousDelay = this._delay;
      this.seekFrame(this._timeCode.frameCount, false, false, true);
    }
    this._update$.next({ timeCode: this._timeCode, timeCodeEnd: this._timeCodeEnd, at: this._at });
    if (this._isPlaying) {
      if (seekToLive) {
        this._seekToLive$.next();
        this.setSpeedFactor(1.0, false);
      } else if (pause) {
        this.pause(true, false);
      }
    }
    this._render$.next();
    this._at += this._dt;
    this._dt = 0.0;
  }

  // -- Internos --------------------------------------------------------------

  private _doPlay(reverse: boolean, broadcast: boolean): void {
    if (this._isPlaying && this._isPlayingReverse === reverse) {
      return;
    }
    this._isPlaying = true;
    this._isPlayingReverse = reverse;
    // Despierta el bucle si estaba en ticks lentos (todo en pausa).
    if (this._isAnimated) this._onAnimationChange(this);
    this._playing$.next(true);
    this._play$.next({ reverse });
    if (broadcast) {
      this._publish({ type: 'play', timelineType: this._timelineType, reverse });
    }
  }

  private _stepOrResetSpeed(isGoingThatWay: boolean): void {
    if (!isGoingThatWay) {
      this.setSpeedFactor(1.0);
      return;
    }
    const index = SpeedFactorOptions.findIndex((v) => v.value === this._speedFactor);
    const next = SpeedFactorOptions[index + 1];
    if (next) {
      this.setSpeedFactor(next.value);
    }
  }

  /** Captura con buffer: espera material nuevo al final y retoma cuando llega. */
  private _updateBuffering(pause: boolean): boolean {
    if (this._allowLive) {
      // En vivo el final avanza con el reloj.
      this._end += this._dt;
      return pause;
    }
    const wasBuffering = this._isBuffering;
    const realVideoEnd = this._end - this._endOffset + this._delay;
    const isWithinDelay = this._time > 0 && this._time >= this._endFocus && this._time < realVideoEnd;
    const isAtRealEnd = this._time >= realVideoEnd;
    if (!this.isAvailable) {
      pause = pause || this._isPlaying;
      this._isBuffering = true;
    } else if (isWithinDelay) {
      this._time = clamp(this._time, this._startFocus, realVideoEnd);
      this._endFocus = this._time;
    } else if (isAtRealEnd) {
      if (this._isPlaying) {
        this._time = clamp(this._time, this._startFocus, realVideoEnd);
        pause = true;
      }
      this._isBuffering = true;
    }
    if (this._isBuffering && this._endFocus > this._startFocus && this._time < this._endFocus + this._delay) {
      this._isBuffering = false;
      this.play(undefined, false);
    }
    if (this._isBuffering !== wasBuffering) {
      this._buffering$.next(this._isBuffering);
    }
    return pause;
  }

  private _doSetTimes(timelineId: string | null, times: PlaybackTimes, delay: number, broadcast: boolean): void {
    const previousTimelineId = this._timelineId;
    const { start, startOffset, end, endOffset, fps, length } = times;
    this._timelineId = timelineId;
    this._raw = { ...times };
    // Truncados a ms, como `Date`.
    this._delay = timelineId ? Math.floor(delay) : 0;
    this._timeCodeDelay = new TimeCode({ timeCode: new Date(this._delay), frameRate: fps });
    this._length = Math.max(0, Math.floor(length) - this._delay);
    this._fps = fps;
    this._mspf = 1000 / fps;
    this._start = Math.floor(start);
    this._end = Math.max(this._start, Math.floor(end) - this._delay);
    this._startOffset = Math.floor(startOffset);
    this._endOffset = Math.floor(endOffset);
    this._startFocus = Math.min(this._start + this._startOffset, this._end);
    this._endFocus = Math.max(this._startFocus, this._end - this._endOffset);

    this._timeCode.set({ timeCode: new Date(this._time), frameRate: fps });
    this._timeCodeEnd.set({ timeCode: new Date(this._end), frameRate: fps });
    this._timeCodeStartFocus.set({ timeCode: new Date(this._startFocus), frameRate: fps });
    this._timeCodeEndFocus.set({ timeCode: new Date(this._endFocus), frameRate: fps });

    // El tiempo actual queda dentro de la zona nueva; con otro timeline
    // arranca al principio y en vivo sigue el final.
    let currentTime = this._timeCode.timeCount;
    const startFocusTime = this._timeCodeStartFocus.timeCount;
    const endFocusTime = this._timeCodeEndFocus.timeCount;
    const endTime = this._timeCodeEnd.timeCount;
    let updateTimeCodes = currentTime < startFocusTime || currentTime > endFocusTime;
    if (previousTimelineId !== timelineId) {
      currentTime = startFocusTime;
      updateTimeCodes = true;
    }
    if (this._isLive) {
      currentTime = endTime;
      updateTimeCodes = true;
    }
    let emitTimeCode = true;
    if (updateTimeCodes) {
      const time = clamp(currentTime, startFocusTime, this._isLive ? endTime : endFocusTime);
      this._frame = Math.round(time * 0.001 * fps);
      this._time = Math.floor(this._frame * this._mspf);
      emitTimeCode = !this._setTimeCode();
    }
    if (emitTimeCode) {
      this._timeCode$.next(this._timeCodeState);
    }
    this._times$.next({ ...times });
    if (broadcast) {
      this._publish({ type: 'times', timelineType: this._timelineType, timelineId, times: { ...times } });
    }
  }

  /** Actualiza los time-codes; devuelve si emitio (algun frame cambio). */
  private _setTimeCode(): boolean {
    const previousFrame = this._timeCode.frameCount;
    const previousEndFrame = this._timeCodeEnd.frameCount;
    const previousEndFocusFrame = this._timeCodeEndFocus.frameCount;
    this._previousTimeCode.set(this._timeCode.timeCode);
    this._timeCode.setTimeCode(new Date(this._time));
    this._timeCodeEnd.setTimeCode(new Date(this._end));
    this._timeCodeEndFocus.setTimeCode(new Date(this._endFocus));
    const changed = previousFrame !== this._timeCode.frameCount || previousEndFrame !== this._timeCodeEnd.frameCount || previousEndFocusFrame !== this._timeCodeEndFocus.frameCount;
    if (changed) {
      this._timeCode$.next(this._timeCodeState);
    }
    return changed;
  }

  private _clearPlayAfterSeek(): void {
    if (this._playAfterSeekTimeout) {
      clearTimeout(this._playAfterSeekTimeout);
      this._playAfterSeekTimeout = null;
    }
  }

  private _publish(message: PlaybackSyncMessage): void {
    this._channel?.publish({ ...message, playbackId: this.id });
  }

  /** Guarda preferencias solo desde el reproductor principal de la ventana principal. */
  private _persist(write: (settings: PlaybackSettingsStore) => void, onlyMain = true): void {
    if (!this._settings || this._isRestoringSettings || !this._isMainWindow || (onlyMain && !this._isMain)) {
      return;
    }
    write(this._settings);
  }

  private readonly _onSyncMessage = (message: PlaybackSyncMessage): void => {
    if (message.playbackId !== this.id && !shouldProcessSyncMessage(this.type, message.timelineType)) {
      return;
    }
    switch (message.type) {
      case 'play':
        if (message.reverse) {
          this.playReverse(false);
        } else {
          this.play(undefined, false);
        }
        break;
      case 'pause':
        this._timeCode.set(message.timeCode);
        this._timeCodeEnd.set(message.timeCodeEnd);
        this.pause(message.sync, false);
        // El time-code ya se puso arriba, así que no cuenta como cambio: se avisa igual.
        this._timeCode$.next(this._timeCodeState);
        break;
      case 'seek':
        this._timeCode.set(message.timeCode);
        this._timeCodeEnd.set(message.timeCodeEnd);
        this.seekTime(this._timeCode.timeCount, message.isSeeking, false, message.force);
        this._timeCode$.next(this._timeCodeState);
        break;
      case 'times':
        this.setTimes(message.timelineId, message.times, false);
        break;
      case 'speed':
        this.setSpeedFactor(message.speed, false);
        break;
      case 'delay':
        this.setDelay(message.delay, false);
        break;
      case 'use-timeline-time-code':
        this.setUseTimelineTimeCode(message.value, false);
        break;
      case 'mute':
        this.setMute(message.mute, false);
        break;
      case 'can-navigate':
        this.setCanNavigate(message.canNavigate, false);
        break;
      case 'element':
        // «Anterior / siguiente» de otra ventana (la segunda pantalla) navega la lista de la
        // ventana principal. Las demás ventanas no lo atienden: antes el Showcase, que acepta
        // mensajes de cualquier tipo, también movía su propia lista con cada paso de la principal.
        if (!this._isMainWindow) break;
        if (message.direction === 'next') this.nextElement(false);
        else this.previousElement(false);
        break;
    }
  };
}
