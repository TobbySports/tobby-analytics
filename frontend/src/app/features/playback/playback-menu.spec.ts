import { describe, expect, it, vi } from 'vitest';
import { Playback } from '../../core/services/playback/playback.class';
import { PlaybackKind } from '../../core/services/organizer/organizer-bridges';
import { crossedShowcasePause, executePlaybackMenuAction, shouldAutoAdvanceShowcase } from './playback-panel.component';

const ready = () => {
  const playback = new Playback('menu', PlaybackKind.Annotation);
  playback.setTimes('timeline', { start: 0, startOffset: 0, end: 30000, endOffset: 0, fps: 25, length: 30000 });
  playback.seekTime(10000);
  return playback;
};

describe('menú funcional del reproductor', () => {
  it('desplaza por segundos y frames usando el mismo reloj del reproductor', () => {
    const playback = ready();
    executePlaybackMenuAction('seek-backward-5-seconds', playback, null);
    expect(playback.time).toBe(5000);
    executePlaybackMenuAction('seek-forward-15-seconds', playback, null);
    expect(playback.time).toBe(20000);
    executePlaybackMenuAction('seek-forward-1-frame', playback, null);
    expect(playback.time).toBe(20040);
  });

  it('cambia sonido, velocidad y dirección sin rutas decorativas', () => {
    const playback = ready();
    executePlaybackMenuAction('mute-unmute', playback, null);
    expect(playback.mute).toBe(true);
    executePlaybackMenuAction('increase-speed', playback, null);
    expect(playback.speed).toBe(1.25);
    executePlaybackMenuAction('play-reverse-quarter', playback, null);
    expect(playback.speed).toBe(.25);
    expect(playback.isPlayingReverse).toBe(true);
    executePlaybackMenuAction('stop', playback, null);
    expect(playback.isPlaying).toBe(false);
  });

  it('conecta las tres acciones de zoom y rechaza ids desconocidos', () => {
    const playback = ready();
    const zoom = { zoomIn: vi.fn(), zoomOut: vi.fn(), resetZoom: vi.fn() };
    expect(executePlaybackMenuAction('zoom-in', playback, zoom)).toBe(true);
    expect(executePlaybackMenuAction('zoom-out', playback, zoom)).toBe(true);
    expect(executePlaybackMenuAction('zoom-reset', playback, zoom)).toBe(true);
    expect(zoom.zoomIn).toHaveBeenCalledOnce();
    expect(zoom.zoomOut).toHaveBeenCalledOnce();
    expect(zoom.resetZoom).toHaveBeenCalledOnce();
    expect(executePlaybackMenuAction('missing', playback, zoom)).toBe(false);
  });

  it('sólo avanza la presentación cuando termina algo que sí estaba reproduciéndose', () => {
    expect(shouldAutoAdvanceShowcase(true, true, true, false, 9_980, 10_000)).toBe(true);
    expect(shouldAutoAdvanceShowcase(true, true, false, false, 10_000, 10_000)).toBe(false);
    expect(shouldAutoAdvanceShowcase(true, false, true, false, 10_000, 10_000)).toBe(false);
    expect(shouldAutoAdvanceShowcase(true, true, true, true, 10_000, 10_000)).toBe(false);
    expect(shouldAutoAdvanceShowcase(false, true, true, false, 10_000, 10_000)).toBe(false);
  });

  it('detecta el final de una pausa secuencial para poder detener Showcase', () => {
    const pauses = [{ start: 2_000, end: 7_000 }];
    expect(crossedShowcasePause(6_980, 7_020, pauses)).toEqual(pauses[0]);
    expect(crossedShowcasePause(1_900, 2_100, pauses)).toBeNull();
  });
});
