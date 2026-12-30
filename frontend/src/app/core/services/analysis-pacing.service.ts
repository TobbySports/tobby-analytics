import { DestroyRef, inject, Injectable } from '@angular/core';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { AutomatedTrackingDataService } from './automated-tracking-data.service';
import { MetaPlaybackService } from './playback/meta-playback.service';
import { LocalFieldCalibrationQueue } from './rendering/binary-data/local-field-calibration-queue.class';

/** Cada cuánto se avisa como mucho (Rust da cada aviso por bueno 2,5 s). */
export const GiveWayEveryMs = 1000;

/**
 * Mientras se reproduce o se edita, la detección de jugadores y la calibración bajan el ritmo:
 * usan la misma tarjeta gráfica y el video iba a tirones. Al dejar de tocar, siguen a todo lo que dan.
 */
@Injectable({ providedIn: 'root' })
export class AnalysisPacingService {
  private readonly _playbacks = inject(MetaPlaybackService);
  private readonly _tracking = inject(AutomatedTrackingDataService);
  private readonly _field = inject(LocalFieldCalibrationQueue);
  private _last = -Infinity;
  private _timer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  start(): void {
    if (this._timer || !isTauri()) return;
    this._timer = setInterval(() => { if (this._playbacks.getInstances().some((playback) => playback.isPlaying)) this.giveWay(); }, GiveWayEveryMs);
    for (const type of ['pointerdown', 'wheel', 'keydown'] as const) window.addEventListener(type, this._onUse, { capture: true, passive: true });
    window.addEventListener('pointermove', this._onDrag, { capture: true, passive: true });
  }

  stop(): void {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
    for (const type of ['pointerdown', 'wheel', 'keydown'] as const) window.removeEventListener(type, this._onUse, { capture: true });
    window.removeEventListener('pointermove', this._onDrag, { capture: true });
  }

  /** Avisa a Rust si hay algún análisis en curso. */
  giveWay(now = performance.now()): void {
    if (now - this._last < GiveWayEveryMs * 0.9 || !this._analyzing()) return;
    this._last = now;
    void invoke('analysis_give_way').catch(() => undefined);
  }

  private _analyzing(): boolean {
    for (const job of this._tracking.jobs().values()) if (job.status === 'running') return true;
    for (const job of this._field.jobs().values()) if (job.status === 'running') return true;
    return false;
  }

  private readonly _onUse = () => this.giveWay();
  private readonly _onDrag = (event: PointerEvent) => { if (event.buttons) this.giveWay(); };
}
