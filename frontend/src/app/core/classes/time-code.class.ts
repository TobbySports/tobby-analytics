// Codigo de tiempo de video (hh:mm:ss:ff), con soporte de drop-frame.
// Referencia: https://github.com/luca-moveshelf/timecode.js (la misma que usa Metrica).

export type FrameRate = number | 'ms';
/** Un valor de tiempo: frames (numero), fecha (ms desde 0) o texto 'hh:mm:ss:ff'. */
export type TimeCodeValue = number | Date | string;

export interface TimeCodeOptions {
  timeCode: TimeCodeValue;
  frameRate: FrameRate;
  dropFrame?: boolean;
}

export class TimeCode {
  private _timeCodeValue: TimeCodeValue = '00:00:00:00';
  private _frameRateValue: FrameRate = 25.0;
  private _isMilliseconds = false;
  private _frameRate = 0;
  private _intFrameRate = 0;
  private _dropFrame = false;
  private _hours = 0;
  private _minutes = 0;
  private _seconds = 0;
  private _frames = 0;
  private _frameCount = 0;
  private _timeCount = 0;
  private _ptsCount = 0;
  private _dateCount = new Date(0);

  constructor(options: TimeCodeOptions) {
    this.set(options);
  }

  /** Para mandar entre ventanas: frames en vez de Date (que no se serializa bien). */
  get timeCode(): TimeCodeOptions {
    return { timeCode: this._frameCount, frameRate: this._frameRateValue, dropFrame: this._dropFrame };
  }
  get timeCodeValue(): TimeCodeValue {
    return this._timeCodeValue;
  }
  get frameRateValue(): FrameRate {
    return this._frameRateValue;
  }
  get frameRate(): number {
    return this._frameRate;
  }
  get frameCount(): number {
    return this._frameCount;
  }
  /** Milisegundos (truncados, como `Date`). */
  get timeCount(): number {
    return this._timeCount;
  }
  get ptsCount(): number {
    return this._ptsCount;
  }
  get dateCount(): Date {
    return this._dateCount;
  }
  get hours(): number {
    return this._hours;
  }
  get minutes(): number {
    return this._minutes;
  }
  get seconds(): number {
    return this._seconds;
  }
  get frames(): number {
    return this._frames;
  }

  set(timeCode: TimeCodeOptions): void {
    this._frameRateValue = timeCode.frameRate;
    this._isMilliseconds = timeCode.frameRate === 'ms';
    this._frameRate = this._isMilliseconds ? 1000 : Number(timeCode.frameRate);
    this._intFrameRate = Math.round(this._frameRate);
    this._dropFrame = timeCode.dropFrame || false;
    this.setTimeCode(timeCode.timeCode);
  }

  setTimeCode(timeCode: TimeCodeValue): void {
    this._timeCodeValue = timeCode;
    if (typeof timeCode === 'string') {
      this._partsFromString(timeCode);
      this._timeCodeToFrame();
      this._frameCountToTime();
      this._frameCountToDate();
      return;
    }
    if (typeof timeCode === 'number') {
      this._frameCount = Math.round(timeCode);
      this._frameCountToDate();
    } else if (timeCode instanceof Date) {
      this._dateCount = timeCode;
      this._frameCount = Math.round((this._dateCount.valueOf() / 1000) * this._frameRate);
    } else {
      console.warn('Unknown time-code value.');
    }
    this._frameCountToTime();
    this._frameCountToTimeCode();
  }

  /** Cambia los fps conservando el tiempo. */
  setFrameRate(frameRate: FrameRate): void {
    if (frameRate === this._frameRateValue) {
      return;
    }
    this._frameRateValue = frameRate;
    this._isMilliseconds = frameRate === 'ms';
    this._frameRate = this._isMilliseconds ? 1000 : Number(frameRate);
    this._intFrameRate = Math.round(this._frameRate);
    this.setTimeCode(new Date(this._timeCount));
  }

  add(timeCodeValue: TimeCodeValue): void {
    this._calculate(1, timeCodeValue);
  }

  subtract(timeCodeValue: TimeCodeValue): void {
    this._calculate(-1, timeCodeValue);
  }

  /** Texto con las partes pedidas; el ultimo campo son frames o milisegundos. */
  toString(showHours: boolean, showMinutes: boolean, showSeconds: boolean, showFramesOrMs: boolean, useFrames = true): string {
    const pad = (value: number, length = 2) => value.toFixed(0).padStart(length, '0');
    let str = '';
    const sep = (separator: string) => (str ? separator : '');
    if (showHours) {
      str += pad(this._hours);
    }
    if (showMinutes) {
      str += sep(':') + pad(this._minutes + (showHours ? 0 : this._hours * 60));
    }
    if (showSeconds) {
      str += sep(':') + pad(this._seconds);
    }
    if (showFramesOrMs) {
      str += useFrames ? sep(this._dropFrame ? ';' : ':') + pad(this._frames) : sep(',') + pad(Math.floor((this._frames * 1000) / this._frameRate), 3);
    }
    return str;
  }

  private _frameCountToDate(): void {
    this._dateCount = new Date((this._frameCount / this._frameRate) * 1000);
  }

  private _frameCountToTime(): void {
    const time = (this._frameCount * 1000) / this._frameRate;
    this._timeCount = Math.floor(time);
    this._ptsCount = Math.floor(time * 1000);
  }

  /** 'hh:mm:ss:ff', 'hh:mm:ss;ff' (drop) o 'hh:mm:ss:fff' (ms). */
  private _partsFromString(timeCode: string): void {
    if (timeCode.length === 11) {
      this._frames = Number(timeCode.slice(9, 11));
    } else if (timeCode.length === 12 && this._isMilliseconds) {
      this._frames = Number(timeCode.slice(9, 12));
    } else {
      throw new Error('Time-code string parsing error. ' + timeCode);
    }
    this._hours = Number(timeCode.slice(0, 2));
    this._minutes = Number(timeCode.slice(3, 5));
    this._seconds = Number(timeCode.slice(6, 8));
  }

  private _frameCountToTimeCode(): void {
    let frameCount = this._frameCount;
    if (this._dropFrame) {
      [this._hours, this._minutes, this._seconds, this._frames] = this._frameNumberToDropFrameTimeCode(frameCount);
      return;
    }
    const fr = this._intFrameRate;
    let hours = frameCount / (3600 * fr);
    if (hours > 23) {
      hours = hours % 24;
      frameCount = frameCount - 23 * 3600 * fr;
    }
    this._hours = Math.floor(hours);
    this._minutes = Math.floor((frameCount % (3600 * fr)) / (60 * fr));
    this._seconds = Math.floor(((frameCount % (3600 * fr)) % (60 * fr)) / fr);
    this._frames = Math.round(((frameCount % (3600 * fr)) % (60 * fr)) % fr);
  }

  private _timeCodeToFrame(): void {
    this._frameCount = Math.round(
      this._dropFrame
        ? this._dropFrameTimeCodeToFrameNumber([this._hours, this._minutes, this._seconds, this._frames])
        : (this._hours * 3600 + this._minutes * 60 + this._seconds) * this._intFrameRate + this._frames,
    );
  }

  private _frameNumberToDropFrameTimeCode(frameNumber: number): [number, number, number, number] {
    const dropFrames = Math.round(this._frameRate * 0.066666);
    const framesPerHour = Math.round(this._frameRate * 60 * 60);
    const framesPer24Hours = framesPerHour * 24;
    const framesPer10Minutes = Math.round(this._frameRate * 60 * 10);
    const framesPerMinute = Math.round(this._frameRate * 60);
    frameNumber = frameNumber % framesPer24Hours;
    if (frameNumber < 0) {
      frameNumber = framesPer24Hours + frameNumber;
    }
    const d = Math.floor(frameNumber / framesPer10Minutes);
    const m = frameNumber % framesPer10Minutes;
    frameNumber += m > dropFrames ? dropFrames * 9 * d + dropFrames * Math.floor((m - dropFrames) / framesPerMinute) : dropFrames * 9 * d;
    const totalSeconds = Math.floor(frameNumber / this._intFrameRate);
    return [Math.floor(Math.floor(totalSeconds / 60) / 60), Math.floor(totalSeconds / 60) % 60, totalSeconds % 60, frameNumber % this._intFrameRate];
  }

  private _dropFrameTimeCodeToFrameNumber([hours, minutes, seconds, frames]: number[]): number {
    const dropFrames = Math.round(this._frameRate * 0.066666);
    const totalMinutes = hours * 60 + minutes;
    return this._intFrameRate * 3600 * hours + this._intFrameRate * 60 * minutes + this._intFrameRate * seconds + frames - dropFrames * (totalMinutes - Math.floor(totalMinutes / 10));
  }

  private _calculate(sign: 1 | -1, timeCodeValue: TimeCodeValue): void {
    const other = new TimeCode({ timeCode: timeCodeValue, frameRate: this._frameRate, dropFrame: this._dropFrame });
    if (other._frameRate !== this._frameRate) {
      throw new Error('Time-code frame-rates must match to do calculations.');
    }
    this._frameCount += sign * other._frameCount;
    this._frameCountToTime();
    this._frameCountToDate();
    this._frameCountToTimeCode();
  }
}
