import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { MetaPlaybackService } from '../playback/meta-playback.service';
import { LiveCaptureService } from './live-capture.service';
import { LiveClockService } from './live-clock.service';

function setup() {
  const state = signal<'idle' | 'recording' | 'paused' | 'saving'>('idle');
  const elapsed = signal(0);
  const seek$ = new Subject<void>();
  const playback = { time: 0, isPlaying: false, seek$, setLive: vi.fn(), setTimeLive: vi.fn(), seekTime: vi.fn(), play: vi.fn() };
  // Un salto del propio servicio también emite `seek$`, como en el reproductor real.
  playback.seekTime.mockImplementation((time: number) => { playback.time = time; seek$.next(); });
  /** El usuario mueve la aguja a `time`. */
  const userSeek = (time: number) => { playback.time = time; seek$.next(); };
  TestBed.configureTestingModule({ providers: [
    { provide: LiveCaptureService, useValue: { state, elapsed } },
    { provide: MetaPlaybackService, useValue: { getFocusedPlaybackByType: () => playback } },
  ] });
  const clock = TestBed.inject(LiveClockService);
  TestBed.tick();
  return { state, elapsed, playback, clock, userSeek };
}

describe('reloj de Live en el reproductor de codificación', () => {
  it('mientras graba, el reproductor de codificación va al tiempo grabado y al volver al modo normal conserva la posición', () => {
    const { state, elapsed, playback, clock } = setup();
    state.set('recording');
    elapsed.set(4000);
    TestBed.tick();
    expect(playback.setLive).toHaveBeenLastCalledWith(true);
    expect(playback.setTimeLive).toHaveBeenLastCalledWith(4000, true);
    expect(playback.seekTime).toHaveBeenLastCalledWith(4000, false, true, true);
    expect(clock.following()).toBe(true);
    state.set('idle');
    TestBed.tick();
    expect(playback.setLive).toHaveBeenLastCalledWith(false);
    expect(playback.seekTime).toHaveBeenCalledTimes(1);
  });

  it('si el usuario retrocede mientras se graba, deja de seguir el vivo y la captura no lo arrastra', () => {
    const { state, elapsed, playback, clock, userSeek } = setup();
    state.set('recording');
    elapsed.set(10_000);
    TestBed.tick();
    userSeek(3000);
    expect(clock.following()).toBe(false);
    expect(playback.setLive).toHaveBeenLastCalledWith(false);
    const seeks = playback.seekTime.mock.calls.length;
    // La captura sigue creciendo, pero el reproductor queda donde lo puso el usuario.
    elapsed.set(12_000);
    TestBed.tick();
    expect(playback.seekTime).toHaveBeenCalledTimes(seeks);
    expect(playback.time).toBe(3000);
  });

  it('«Ir al vivo» vuelve al borde y sigue el tiempo grabado', () => {
    const { state, elapsed, playback, clock, userSeek } = setup();
    state.set('recording');
    elapsed.set(10_000);
    TestBed.tick();
    userSeek(3000);
    elapsed.set(11_000);
    TestBed.tick();
    clock.goToLive();
    TestBed.tick();
    expect(clock.following()).toBe(true);
    expect(playback.setLive).toHaveBeenLastCalledWith(true);
    expect(playback.seekTime).toHaveBeenLastCalledWith(11_000, false, true, true);
  });

  it('un salto junto al borde no saca del vivo', () => {
    const { state, elapsed, clock, userSeek } = setup();
    state.set('recording');
    elapsed.set(10_000);
    TestBed.tick();
    userSeek(9800);
    expect(clock.following()).toBe(true);
  });

  it('cada captura nueva empieza siguiendo el vivo', () => {
    const { state, elapsed, clock, userSeek } = setup();
    state.set('recording');
    elapsed.set(10_000);
    TestBed.tick();
    userSeek(1000);
    expect(clock.following()).toBe(false);
    state.set('idle');
    TestBed.tick();
    expect(clock.following()).toBe(true);
  });
});
