import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import type { Subscription } from 'rxjs';
import { MetaPlaybackService } from '../playback/meta-playback.service';
import { PlaybackKind } from '../organizer/organizer-bridges';
import { LiveCaptureService, type LiveState } from './live-capture.service';

/** Un salto cuenta como «retroceder» si queda al menos este tiempo por detrás del borde en vivo (ms). */
export const LiveRewindThresholdMs = 500;

type FocusedPlayback = NonNullable<ReturnType<MetaPlaybackService['getFocusedPlaybackByType']>>;

/**
 * Lleva el reproductor de codificación al reloj de Live, como la captura de la referencia.
 * Mientras se graba y se sigue el borde en vivo, su tiempo es el tiempo grabado (y la
 * codificación marca eventos ahí). Si el usuario salta hacia atrás, deja de seguir el borde:
 * la captura continúa, pero el reproductor queda donde él lo puso, para revisar lo grabado.
 * «Ir al vivo» vuelve al borde. Al terminar, vuelve a su modo normal y conserva la posición.
 */
@Injectable({ providedIn: 'root' })
export class LiveClockService {
  private readonly _live = inject(LiveCaptureService);
  private readonly _playbacks = inject(MetaPlaybackService);
  private readonly _following = signal(true);
  private _wasLive = false;
  /** El salto en curso lo hace este servicio (no el usuario). */
  private _selfSeek = false;
  private _watched: FocusedPlayback | null = null;
  private _watchSubscription: Subscription | null = null;

  /** El reproductor sigue el borde en vivo (`false` = el usuario retrocedió). */
  readonly following = this._following.asReadonly();

  constructor() {
    effect(() => {
      const state = this._live.state();
      const elapsed = this._live.elapsed();
      const following = this._following();
      untracked(() => this.sync(state, elapsed, following));
    });
  }

  /** Vuelve al borde en vivo. */
  goToLive(): void {
    this._following.set(true);
  }

  private sync(state: LiveState, elapsed: number, following: boolean): void {
    const capturing = state === 'recording' || state === 'paused';
    // Cada captura empieza siguiendo el borde.
    if (!capturing && !following) this._following.set(true);
    const playback = this._playbacks.getFocusedPlaybackByType(PlaybackKind.Coding);
    if (!playback) return;
    this.watch(playback);
    if (state === 'recording' && following) {
      playback.setLive(true);
      playback.setTimeLive(elapsed, true);
      this._selfSeek = true;
      try {
        playback.seekTime(elapsed, false, true, true);
      } finally {
        this._selfSeek = false;
      }
      this._wasLive = true;
    } else if (this._wasLive) {
      playback.setLive(false);
      this._wasLive = false;
    }
  }

  /** Si el usuario salta por detrás del borde mientras se captura, se deja de seguir el vivo. */
  private watch(playback: FocusedPlayback): void {
    if (this._watched === playback) return;
    this._watchSubscription?.unsubscribe();
    this._watched = playback;
    this._watchSubscription = playback.seek$?.subscribe(() => {
      if (this._selfSeek || !this._following()) return;
      const state = this._live.state();
      if (state !== 'recording' && state !== 'paused') return;
      if (playback.time < this._live.elapsed() - LiveRewindThresholdMs) {
        // Se sale del vivo ya mismo: en vivo el reproductor vuelve al borde en cada actualización.
        playback.setLive(false);
        this._wasLive = false;
        this._following.set(false);
        // Como la referencia: lo grabado se sigue viendo desde ahí (no se queda congelado).
        if (state === 'recording' && !playback.isPlaying) playback.play();
      }
    }) ?? null;
  }
}
