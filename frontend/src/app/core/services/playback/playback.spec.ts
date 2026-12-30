import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, of } from 'rxjs';
import { createFakeTauri, FakeTauri } from '../../testing/fake-tauri';
const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', async () => ({
  invoke: tauri.invoke,
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
  Channel: (await import('../../testing/fake-tauri')).FakeChannel,
}));
vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn(async () => {}), listen: vi.fn(async () => () => {}) }));
import { TimeCode } from '../../classes/time-code.class';
import { MediaType } from '../../models/database/media.model';
import { TimelineType } from '../../models/database/timeline.model';
import { ComponentType } from '../../models/flexible-layout/component-type.model';
import { MediaDataPlayerService } from '../media-data-player.service';
import { PlaybackKind } from '../organizer/organizer-bridges';
import { OrganizerService } from '../organizer/organizer.service';
import { frameInstantMs, MediaElementSync, SyncableMediaElement } from './media-element-sync.class';
import { MediaSourceService } from './media-source.service';
import { MetaPlaybackService, PLAYBACK_ANIMATION_FRAME, PLAYBACK_FULL_SCREEN, PLAYBACK_NOW, PLAYBACK_SYNC_CHANNEL } from './meta-playback.service';
import { Playback } from './playback.class';
import { PlaybackIds } from './playback.model';
import type { PlaybackSettingsStore } from './playback-settings';
import { PlaybackSyncChannel, PlaybackSyncMessage, shouldProcessSyncMessage } from './playback-sync';
import { formatTimeCodeText, getPlaybackShortcutScopes } from './playback.utils';

const TIMES = { start: 0, startOffset: 1000, end: 10000, endOffset: 2000, fps: 25, length: 10000 };

/** Reloj manual. */
function createClock() {
  const clock = { t: 0, now: () => clock.t, advance: (ms: number) => (clock.t += ms) };
  return clock;
}

function createPlayback(type = PlaybackKind.Annotation, id = 'p1') {
  const clock = createClock();
  const playback = new Playback(id, type, { now: clock.now });
  playback.setTimes('t1', TIMES);
  playback.startAnimation();
  /** Avanza el reloj y corre un tick. */
  const tick = (ms: number) => {
    clock.advance(ms);
    playback.animate();
  };
  return { playback, clock, tick };
}

/** Canal en memoria: cada extremo recibe lo que publican los demas. */
function createChannelHub() {
  const listeners = new Set<{ owner: object; callback: (m: PlaybackSyncMessage) => void }>();
  return () => {
    const owner = {};
    const channel: PlaybackSyncChannel = {
      publish: (message) => [...listeners].filter((l) => l.owner !== owner).forEach((l) => l.callback(structuredClone(message))),
      subscribe: (callback) => {
        const entry = { owner, callback };
        listeners.add(entry);
        return () => listeners.delete(entry);
      },
    };
    return channel;
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Playback: tiempos y saltos', () => {
  it('la zona enfocada recorta inicio y fin, y un timeline nuevo arranca al inicio', () => {
    const { playback } = createPlayback();
    expect(playback.startFocus).toBe(1000);
    expect(playback.endFocus).toBe(8000);
    expect(playback.time).toBe(1000);
    expect(playback.frame).toBe(25);
    expect(playback.isAvailable).toBe(true);
  });

  it('los saltos quedan dentro de la zona y caen en un frame exacto', () => {
    const { playback } = createPlayback();
    playback.seekTime(99999);
    expect(playback.time).toBe(8000);
    playback.seekTime(-5);
    expect(playback.time).toBe(1000);
    // 1234 ms a 25 fps = frame 31 = 1240 ms.
    playback.seekTime(1234);
    expect(playback.frame).toBe(31);
    expect(playback.time).toBe(1240);
    playback.nextFrame();
    expect(playback.time).toBe(1280);
    playback.moveFrame(-2);
    expect(playback.time).toBe(1200);
  });

  it('el mismo frame no vuelve a emitir salvo con force', () => {
    const { playback } = createPlayback();
    const seeks: boolean[] = [];
    playback.seek$.subscribe((e) => seeks.push(e.force));
    playback.seekTime(2000);
    playback.seekTime(2010);
    playback.seekTime(2010, false, true, true);
    expect(seeks).toEqual([false, true]);
  });

  it('cambiar el foco mantiene el tiempo si sigue adentro', () => {
    const { playback } = createPlayback();
    playback.seekTime(5000);
    playback.setFocusTimes(2000, 6000);
    expect(playback.startFocus).toBe(2000);
    expect(playback.endFocus).toBe(6000);
    expect(playback.time).toBe(5000);
    playback.setFocusTimes(5500, 6000);
    expect(playback.time).toBe(5520);
  });
});

describe('Playback: reproduccion', () => {
  it('avanza con el reloj y pausa justo en el fin', () => {
    const { playback, tick } = createPlayback();
    playback.play();
    expect(playback.isPlaying).toBe(true);
    tick(1000);
    expect(playback.time).toBe(2000);
    tick(60000);
    expect(playback.isPlaying).toBe(false);
    expect(playback.time).toBe(8000);
  });

  it('cada intervalo real de rAF a 60 Hz (16,6 ms) emite una actualización', () => {
    const { playback, tick } = createPlayback();
    let updates = 0;
    const subscription = playback.update$.subscribe(() => updates++);
    playback.play();
    for (let i = 0; i < 60; i++) tick(16.6);
    subscription.unsubscribe();
    expect(updates).toBe(60);
    // Con 120 Hz se sigue actualizando a ~60 por segundo.
    let fast = 0;
    const again = playback.update$.subscribe(() => fast++);
    for (let i = 0; i < 120; i++) tick(8.3);
    again.unsubscribe();
    expect(fast).toBeGreaterThanOrEqual(58);
    expect(fast).toBeLessThanOrEqual(61);
  });

  it('la velocidad multiplica el avance', () => {
    const { playback, tick } = createPlayback();
    playback.setSpeedFactor(2);
    playback.play();
    tick(500);
    expect(playback.time).toBe(2000);
  });

  it('en reversa retrocede y pausa en el inicio', () => {
    const { playback, tick } = createPlayback();
    playback.seekTime(5000);
    playback.playReverse();
    expect(playback.isPlayingReverse).toBe(true);
    tick(1000);
    expect(playback.time).toBe(4000);
    tick(60000);
    expect(playback.isPlaying).toBe(false);
    expect(playback.time).toBe(1000);
  });

  it('ticks muy seguidos se acumulan hasta el refresco', () => {
    const { playback, tick } = createPlayback();
    const updates: number[] = [];
    playback.update$.subscribe((e) => updates.push(e.at));
    tick(5);
    tick(5);
    expect(updates).toEqual([]);
    tick(10);
    expect(updates).toEqual([0]);
  });

  it('arrastrar la aguja pausa y al soltar sigue reproduciendo', () => {
    const { playback } = createPlayback();
    playback.play();
    playback.seekTime(3000, true);
    expect(playback.isPlaying).toBe(false);
    expect(playback.isSeeking).toBe(true);
    playback.seekTime(3000, false);
    expect(playback.isSeeking).toBe(false);
    expect(playback.isPlaying).toBe(true);
  });

  it('una pausa explicita mientras se arrastra cancela la reanudacion', () => {
    const { playback } = createPlayback();
    playback.play();
    playback.seekTime(3000, true);
    playback.pause();
    playback.seekTime(3000, false);
    expect(playback.isPlaying).toBe(false);
  });

  it('play con salto espera al video o, como maximo, un segundo', () => {
    vi.useFakeTimers();
    const { playback } = createPlayback();
    playback.play(100);
    expect(playback.time).toBe(4000);
    expect(playback.isPlaying).toBe(false);
    playback.markSeekAsReady();
    expect(playback.isPlaying).toBe(true);

    playback.pause();
    playback.play(150);
    expect(playback.isPlaying).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(playback.isPlaying).toBe(true);
  });

  it('togglePlay con reset arranca desde el inicio de la zona', () => {
    vi.useFakeTimers();
    const { playback } = createPlayback();
    playback.seekTime(6000);
    playback.togglePlay(true);
    playback.markSeekAsReady();
    expect(playback.time).toBe(1000);
    expect(playback.isPlaying).toBe(true);
    playback.togglePlay();
    expect(playback.isPlaying).toBe(false);
  });

  it('cuando el clip termina, reproducir lo arranca otra vez desde el inicio', () => {
    vi.useFakeTimers();
    for (const fps of [25, 29.97, 50, 59.94]) {
      const { playback, tick } = createPlayback();
      playback.setTimes('t2', { ...TIMES, fps });
      playback.seekTime(7900);
      playback.togglePlay();
      for (let i = 0; i < 10; i++) tick(40);
      expect(playback.isPlaying).toBe(false);
      expect(Math.abs(playback.time - 8000)).toBeLessThan(40);
      playback.togglePlay();
      playback.markSeekAsReady();
      expect(playback.isPlaying).toBe(true);
      expect(Math.abs(playback.time - 1000)).toBeLessThan(40);
      // A mitad sigue donde iba.
      playback.togglePlay();
      playback.seekTime(5000);
      playback.togglePlay();
      expect(Math.abs(playback.time - 5000)).toBeLessThan(40);
    }
  });

  it('soltar la aguja en el final no vuelve al inicio, y en una captura en vivo tampoco reproducir', () => {
    const { playback } = createPlayback();
    playback.play();
    playback.seekTime(8000, true);
    playback.seekTime(8000, false);
    expect(playback.time).toBe(8000);
    const live = createPlayback(PlaybackKind.Capture).playback;
    live.seekTime(8000);
    live.togglePlay();
    expect(live.time).toBe(8000);
  });

  it('sin zona enfocada no reproduce', () => {
    const playback = new Playback('p', PlaybackKind.Annotation);
    playback.setTimes('t', { start: 0, startOffset: 5000, end: 5000, endOffset: 0, fps: 25, length: 5000 });
    playback.play();
    playback.playReverse();
    expect(playback.isPlaying).toBe(false);
  });
});

describe('Playback: velocidad', () => {
  it('subir y bajar va de a 0.25 hasta 1.5x, despues 0.5 y despues de a 1', () => {
    const { playback } = createPlayback();
    const speeds: number[] = [];
    for (let i = 0; i < 5; i++) {
      playback.increaseDecreaseSpeed(true);
      speeds.push(playback.speed);
    }
    expect(speeds).toEqual([1.25, 1.5, 2, 3, 4]);
    playback.setSpeedFactor(0.25);
    playback.increaseDecreaseSpeed(false);
    expect(playback.speed).toBe(0.25);
  });

  it('avance rapido sube un paso por pulsacion; cambiar de direccion vuelve a 1x', () => {
    const { playback } = createPlayback();
    playback.increaseOrResetSpeedForward();
    expect([playback.isPlaying, playback.speed]).toEqual([true, 1]);
    playback.increaseOrResetSpeedForward();
    playback.increaseOrResetSpeedForward();
    expect(playback.speed).toBe(1.5);
    playback.increaseOrResetSpeedBackward();
    expect([playback.isPlayingReverse, playback.speed]).toEqual([true, 1]);
  });

  it('a cuarto de velocidad, hacia cualquier lado', () => {
    const { playback } = createPlayback();
    playback.seekTime(5000);
    playback.playAtQuarterSpeed(true);
    expect([playback.speed, playback.isPlayingReverse]).toEqual([0.25, true]);
  });
});

describe('Playback: ventanas y preferencias', () => {
  it('los mensajes sincronizan otra ventana y se filtran por tipo de timeline', () => {
    const hub = createChannelHub();
    const coding = new Playback(PlaybackIds.mainCoding, PlaybackKind.Coding, { channel: hub() });
    const codingOther = new Playback(PlaybackIds.mainCoding, PlaybackKind.Coding, { channel: hub() });
    const annotation = new Playback(PlaybackIds.mainAnnotation, PlaybackKind.Annotation, { channel: hub() });
    for (const p of [coding, codingOther, annotation]) {
      p.setup(true);
    }
    coding.setTimelineType(TimelineType.Coding);
    coding.setTimes('c1', TIMES);
    expect(codingOther.timelineId).toBe('c1');
    expect(annotation.timelineId).toBeNull();

    coding.seekTime(3000);
    expect(codingOther.time).toBe(3000);
    coding.setSpeedFactor(2);
    coding.play();
    expect(codingOther.isPlaying).toBe(true);
    expect(codingOther.speed).toBe(2);
    expect(annotation.isPlaying).toBe(false);
    coding.setMute(true);
    expect(codingOther.mute).toBe(true);

    coding.tearDown();
    codingOther.tearDown();
    annotation.tearDown();
  });

  it('segunda pantalla: el mismo reproductor en otra ventana sigue cualquier secuencia (también una diapositiva)', () => {
    const hub = createChannelHub();
    const main = new Playback(PlaybackIds.mainCoding, PlaybackKind.Coding, { channel: hub() });
    const second = new Playback(PlaybackIds.mainCoding, PlaybackKind.Coding, { channel: hub() });
    const annotation = new Playback(PlaybackIds.mainAnnotation, PlaybackKind.Annotation, { channel: hub() });
    for (const p of [main, second, annotation]) p.setup(true);
    main.setTimelineType(TimelineType.Slide);
    main.setTimes('s1', TIMES);
    const shown: number[] = [];
    const sub = second.timeCodeState$.subscribe((s) => shown.push(s.timeCode.timeCount));
    main.seekTime(2000);
    expect([second.timelineId, second.time]).toEqual(['s1', 2000]);
    // La pantalla de la otra ventana se entera del salto (el reloj del panel lo muestra).
    expect(shown.at(-1)).toBe(2000);
    sub.unsubscribe();
    // Y al revés: los controles de la segunda pantalla mueven la principal.
    second.play();
    expect(main.isPlaying).toBe(true);
    second.pause();
    expect(main.isPlaying).toBe(false);
    // Elemento anterior / siguiente desde la segunda pantalla: navega la principal.
    const nav: string[] = [];
    main.nextElement$.subscribe(() => nav.push('next'));
    main.previousElement$.subscribe(() => nav.push('previous'));
    second.nextElement();
    second.previousElement();
    expect(nav).toEqual(['next', 'previous']);
    for (const p of [main, second, annotation]) p.tearDown();
  });

  it('que reproductor atiende que timeline', () => {
    expect(shouldProcessSyncMessage(PlaybackKind.Annotation, TimelineType.Video)).toBe(true);
    expect(shouldProcessSyncMessage(PlaybackKind.Annotation, TimelineType.Coding)).toBe(false);
    expect(shouldProcessSyncMessage(PlaybackKind.Coding, TimelineType.Video)).toBe(false);
    expect(shouldProcessSyncMessage(PlaybackKind.Showcase, TimelineType.Coding)).toBe(true);
    expect(shouldProcessSyncMessage(PlaybackKind.Capture, TimelineType.Video)).toBe(false);
    expect(shouldProcessSyncMessage(PlaybackKind.Capture, null)).toBe(true);
  });

  function createSettings(): PlaybackSettingsStore & { writes: string[] } {
    const writes: string[] = [];
    return {
      writes,
      useTimelineTimeCode: false,
      delayTime: 0,
      isMuted: () => true,
      getResolution: () => 0.5,
      setUseTimelineTimeCode: (v) => writes.push(`timecode:${v}`),
      setDelayTime: (v) => writes.push(`delay:${v}`),
      setMuted: (type, v) => writes.push(`mute:${type}:${v}`),
      setResolution: (type, v) => writes.push(`resolution:${type}:${v}`),
    };
  }

  it('el principal lee y guarda sus preferencias; una previsualizacion no', () => {
    const settings = createSettings();
    const main = new Playback(PlaybackIds.mainCoding, PlaybackKind.Coding, { settings });
    main.setup(true);
    expect([main.mute, main.resolutionFactor, main.useTimelineTimeCode]).toEqual([true, 0.5, false]);
    expect(settings.writes).toEqual([]);
    main.setMute(false);
    main.setResolutionFactor(1);
    expect(settings.writes).toEqual(['mute:coding:false', 'resolution:coding:1']);

    const preview = new Playback('preview', PlaybackKind.Coding, { settings });
    preview.setup(true);
    settings.writes.length = 0;
    preview.setMute(false);
    preview.setResolutionFactor(2);
    expect(settings.writes).toEqual([]);
  });

  it('en una ventana secundaria no se guardan preferencias', () => {
    const settings = createSettings();
    const main = new Playback(PlaybackIds.mainCoding, PlaybackKind.Coding, { settings });
    main.setup(false);
    main.setMute(false);
    expect(settings.writes).toEqual([]);
  });
});

describe('utilidades de reproduccion', () => {
  it('texto del tiempo con horas solo si el timeline las tiene', () => {
    const time = new TimeCode({ timeCode: 61 * 25 + 5, frameRate: 25 });
    expect(formatTimeCodeText(time, new TimeCode({ timeCode: 120 * 25, frameRate: 25 }))).toBe('01:01:05');
    expect(formatTimeCodeText(time, new TimeCode({ timeCode: 3700 * 25, frameRate: 25 }))).toBe('00:01:01:05');
  });

  it('los atajos de codificacion no aplican en el organizer ni en paneles de anotacion', () => {
    const scopes = getPlaybackShortcutScopes(PlaybackKind.Coding);
    expect(scopes).toContain(ComponentType.CodingCanvas);
    expect(scopes).not.toContain(ComponentType.Organizer);
    expect(scopes).not.toContain(ComponentType.Canvas);
  });
});

class FakeVideo implements SyncableMediaElement {
  currentTime = 0;
  playbackRate = 1;
  muted = false;
  paused = true;
  plays = 0;
  private readonly _listeners = new Map<string, Set<() => void>>();
  play(): void {
    this.paused = false;
    this.plays++;
  }
  pause(): void {
    this.paused = true;
  }
  addEventListener(type: string, listener: () => void): void {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: () => void): void {
    this._listeners.get(type)?.delete(listener);
  }
  fire(type: string): void {
    this._listeners.get(type)?.forEach((l) => l());
  }
  fireSeeked(): void {
    this.fire('seeked');
  }
  get listenerCount(): number {
    return [...this._listeners.values()].reduce((sum, set) => sum + set.size, 0);
  }
}

/** Como un `<video>` real: avisa `playing`/`waiting`, así el reloj lo espera. */
class RealisticVideo extends FakeVideo {
  readyState = 4;
  seeking = false;
}

describe('MediaElementSync', () => {
  it('el video sigue saltos, velocidad, silencio y se corrige si se desfasa', () => {
    const { playback, tick } = createPlayback();
    const video = new FakeVideo();
    const sync = new MediaElementSync(playback, video);
    expect(video.currentTime).toBe(1);

    playback.seekTime(3000);
    expect(video.currentTime).toBe(3);
    playback.play();
    expect([video.paused, video.playbackRate]).toEqual([false, 1]);
    playback.setSpeedFactor(2);
    expect(video.playbackRate).toBe(2);

    // El video quedo atras 1 s: se corrige.
    tick(500);
    expect(video.currentTime).toBe(4);
    // Desfase chico: se deja.
    video.currentTime = 4.1;
    tick(20);
    expect(video.currentTime).toBe(4.1);

    playback.setMute(true);
    expect(video.muted).toBe(true);
    playback.pause();
    expect(video.paused).toBe(true);
    sync.dispose();
    expect(video.listenerCount).toBe(0);
  });

  it('en reversa o muy rapido el video va frame a frame', () => {
    const { playback, tick } = createPlayback();
    const video = new FakeVideo();
    const sync = new MediaElementSync(playback, video);
    playback.seekTime(6000);
    playback.playReverse();
    expect(sync.isStepMode).toBe(true);
    expect(video.paused).toBe(true);
    tick(100);
    expect(video.currentTime).toBeCloseTo(5.9);

    playback.pause();
    playback.setSpeedFactor(24);
    playback.play();
    expect(sync.isStepMode).toBe(true);
    expect(video.paused).toBe(true);
    sync.dispose();
  });

  it('cuando el video termina un salto arranca el "play con salto"', () => {
    const { playback } = createPlayback();
    const video = new FakeVideo();
    new MediaElementSync(playback, video, { fromTime: 500 });
    playback.play(100);
    expect(video.currentTime).toBe(4.5);
    expect(playback.isPlaying).toBe(false);
    video.fireSeeked();
    expect(playback.isPlaying).toBe(true);
    expect(video.plays).toBe(1);
  });
});

describe('MediaElementSync: el reloj espera al video', () => {
  it('al apretar reproducir, el reloj no avanza hasta que el video reproduce', () => {
    const { playback, tick } = createPlayback();
    const video = new RealisticVideo();
    const sync = new MediaElementSync(playback, video);
    playback.seekTime(2000);
    playback.play();
    expect(video.plays).toBe(1);
    expect(sync.isHoldingClock).toBe(true);
    tick(200); // el video todavía no arrancó
    expect(playback.time).toBe(2000);
    video.fire('playing');
    expect(sync.isHoldingClock).toBe(false);
    tick(100);
    expect(playback.time).toBe(2100);
    sync.dispose();
  });

  it('un salto reproduciendo espera al video y no se encadenan saltos', () => {
    const { playback, tick } = createPlayback();
    const video = new RealisticVideo();
    const sync = new MediaElementSync(playback, video);
    playback.play();
    video.fire('playing');
    tick(100);
    playback.seekTime(6000);
    expect(video.currentTime).toBe(6);
    expect(sync.isHoldingClock).toBe(true);
    // El video tarda en llegar: el reloj no se aleja ni se vuelve a saltar.
    video.seeking = true;
    tick(300);
    tick(300);
    expect(playback.time).toBe(6000);
    expect(video.currentTime).toBe(6);
    video.seeking = false;
    video.fire('seeked');
    expect(sync.isHoldingClock).toBe(false);
    tick(40);
    expect(playback.time).toBe(6040);
    sync.dispose();
  });

  it('si el video se queda sin datos el reloj espera; y hay un tope por si nunca avisa', async () => {
    const { playback, tick } = createPlayback();
    const video = new RealisticVideo();
    const sync = new MediaElementSync(playback, video, { maxHoldMs: 30 });
    playback.play();
    video.fire('playing');
    tick(100);
    video.fire('waiting');
    expect(sync.isHoldingClock).toBe(true);
    const at = playback.time;
    tick(100);
    expect(playback.time).toBe(at);
    await new Promise((r) => setTimeout(r, 60));
    expect(sync.isHoldingClock).toBe(false);
    tick(100);
    expect(playback.time).toBe(at + 100);
    sync.dispose();
  });

  it('un desfase chico se corrige con la velocidad, sin saltar', () => {
    const { playback, tick } = createPlayback();
    const video = new RealisticVideo();
    const sync = new MediaElementSync(playback, video);
    playback.seekTime(3000);
    playback.play();
    video.fire('playing');
    tick(100);
    // El video quedó 150 ms atrás: acelera (sin saltar).
    video.currentTime = 2.95;
    tick(20);
    expect(video.currentTime).toBe(2.95);
    expect(video.playbackRate).toBeCloseTo(1.08);
    // Adelantado 100 ms: frena.
    video.currentTime = playback.time / 1000 + 0.1;
    tick(20);
    expect(video.playbackRate).toBeLessThan(1);
    // Alcanzado (el video avanza a la par en el próximo tick): velocidad normal.
    video.currentTime = playback.time / 1000 + 0.02;
    tick(20);
    expect(video.playbackRate).toBe(1);
    // Muy lejos (más de medio segundo): salta y espera.
    video.currentTime = 1;
    tick(20);
    expect(video.currentTime).toBeCloseTo(playback.time / 1000);
    expect(sync.isHoldingClock).toBe(true);
    playback.pause();
    expect(sync.isHoldingClock).toBe(false);
    sync.dispose();
  });
});

describe('MediaElementSync con pausas', () => {
  it('en una pausa el video queda quieto en su cuadro y después sigue corrido', () => {
    const { playback, tick } = createPlayback();
    const video = new FakeVideo();
    new MediaElementSync(playback, video, { pauses: () => [{ start: 3000, end: 5000 }] });
    playback.seekTime(2000);
    expect(video.currentTime).toBe(2);
    playback.play();
    expect(video.paused).toBe(false);
    tick(1500); // 3,5 s: dentro de la pausa
    expect(video.paused).toBe(true);
    expect(video.currentTime).toBe(3);
    tick(1000); // 4,5 s: sigue quieto
    expect([video.paused, video.currentTime]).toEqual([true, 3]);
    tick(1100); // 5,6 s: pasó la pausa → 3,6 s del video
    expect(video.paused).toBe(false);
    expect(video.currentTime).toBeCloseTo(3.6);
    // Un salto después de la pausa también la descuenta.
    playback.seekTime(8000);
    expect(video.currentTime).toBe(6);
  });
});

describe('MediaSourceService', () => {
  let fake: FakeTauri;
  beforeEach(() => {
    fake = createFakeTauri();
    tauri.invoke.mockReset();
    tauri.invoke.mockImplementation(fake.invoke);
    TestBed.resetTestingModule();
  });

  const media = (filePath: string, type = MediaType.Video) => ({ type, video: { filePath, exists: true } }) as any;

  it('habilita el archivo una sola vez y devuelve la URL de assets', async () => {
    fake.existingPaths.add('C:/ws/files/a.mp4');
    const sources = TestBed.inject(MediaSourceService);
    const url = await sources.getMediaUrl({ folderPath: 'C:/ws' }, media('files/a.mp4'));
    expect(url).toBe(`asset://localhost/${encodeURIComponent('C:/ws/files/a.mp4')}`);
    await sources.getMediaUrl({ folderPath: 'C:/ws' }, media('files/a.mp4'));
    expect(fake.allowedMediaFiles).toEqual(['C:/ws/files/a.mp4']);
    expect(await sources.getMediaUrl({ folderPath: 'C:/ws' }, media('', MediaType.Slide))).toBeNull();
  });

  it('si falla se puede reintentar', async () => {
    const sources = TestBed.inject(MediaSourceService);
    await expect(sources.getFileUrl('D:/b.mp4')).rejects.toContain('no existe');
    fake.existingPaths.add('D:/b.mp4');
    await expect(sources.getFileUrl('D:/b.mp4')).resolves.toContain('asset://');
  });
});

describe('MetaPlaybackService', () => {
  let meta: MetaPlaybackService;
  let medias: MediaDataPlayerService;
  let frames: Map<number, () => void>;
  let clock: ReturnType<typeof createClock>;
  let fullScreen: { toggle: ReturnType<typeof vi.fn>; exit: ReturnType<typeof vi.fn> };

  const runFrame = () => {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((callback) => callback());
  };

  const workspaceTimeline = (id: string, type = TimelineType.Coding) => ({
    workspace: { id: 'ws', name: 'ws', path: '', folderPath: 'C:/ws', lastOpened: 0, createdAt: null },
    timeline: { _id: id, timelineType: type, start: 0, startOffset: 0, end: 4000, endOffset: 0, fps: 25, length: 4000, medias: [{ id: `m-${id}`, type: MediaType.Video }] } as any,
  });

  beforeEach(() => {
    const fake = createFakeTauri();
    tauri.invoke.mockReset();
    tauri.invoke.mockImplementation(fake.invoke);
    frames = new Map();
    clock = createClock();
    let next = 1;
    fullScreen = { toggle: vi.fn(async () => {}), exit: vi.fn(async () => {}) };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: PLAYBACK_SYNC_CHANNEL, useValue: null },
        { provide: PLAYBACK_NOW, useValue: clock.now },
        { provide: PLAYBACK_FULL_SCREEN, useValue: fullScreen },
        {
          provide: PLAYBACK_ANIMATION_FRAME,
          useValue: {
            request: (callback: () => void) => {
              const handle = next++;
              frames.set(handle, callback);
              return handle;
            },
            cancel: (handle: number) => frames.delete(handle),
          },
        },
        { provide: OrganizerService, useValue: { getCanNavigateFocusedPath$ByWorkspaceId: () => of(true) } },
      ],
    });
    meta = TestBed.inject(MetaPlaybackService);
    medias = TestBed.inject(MediaDataPlayerService);
  });

  it('crea el principal de un tipo cuando el organizer lo pide y lo enfoca', () => {
    expect(meta.getFocusedKind()).toBe(PlaybackKind.Annotation);
    const id = meta.getPlaybackId(PlaybackKind.Coding);
    expect(id).toBe(PlaybackIds.mainCoding);
    expect(meta.getPlaybackId(PlaybackKind.Coding)).toBe(id);
    expect(meta.getInstances()).toHaveLength(1);
    meta.focusPlaybackById(id);
    expect(meta.getFocusedKind()).toBe(PlaybackKind.Coding);
  });

  it('abrir un timeline actualiza tiempos, medias y navegacion, y anima mientras haya timeline', async () => {
    const id = meta.getPlaybackId(PlaybackKind.Coding);
    const playback = meta.getPlaybackById(id)!;
    const timeline$ = new BehaviorSubject<any>(workspaceTimeline('t1'));
    await meta.setWorkspaceTimeline(id, timeline$);
    expect(playback.timelineId).toBe('t1');
    expect(playback.timelineType).toBe(TimelineType.Coding);
    expect(playback.endFocus).toBe(4000);
    expect(playback.canNavigate).toBe(true);
    expect([...medias.getMediasByPlaybackId(id).keys()]).toEqual(['m-t1']);
    expect(meta.getFocusedWorkspaceTimeline(PlaybackKind.Coding)?.timeline._id).toBe('t1');
    expect(meta.getPlaybackTimelineIsPlayingOn('t1')).toBe(playback);
    expect(playback.isAnimated).toBe(true);

    playback.play();
    clock.advance(1000);
    runFrame();
    expect(playback.time).toBe(1000);
    expect(frames.size).toBe(1);

    timeline$.next(workspaceTimeline('t2'));
    expect(playback.isPlaying).toBe(false);
    expect(playback.time).toBe(0);
    expect(medias.getMedia('m-t1')).toBeNull();

    timeline$.next(null);
    expect(playback.isAnimated).toBe(false);
    expect(frames.size).toBe(0);
  });

  it('un reproductor nuevo no reemplaza al principal y al cerrarlo se libera todo', async () => {
    const mainId = meta.getPlaybackId(PlaybackKind.Coding);
    await meta.createPlayback(PlaybackKind.Coding, of(workspaceTimeline('t9')));
    const extra = meta.getFocusedPlayback()!;
    expect(extra.id).not.toBe(mainId);
    expect(extra.id.startsWith('playback-coding|')).toBe(true);
    expect(medias.getPlaybackIdByMediaId('m-t9')).toBe(extra.id);

    meta.destroyInstance(extra.id);
    expect(meta.getFocusedPlayback()).toBeNull();
    expect(meta.getFocusedPlaybackByType(PlaybackKind.Coding)?.id).toBe(mainId);
    expect(medias.getMedia('m-t9')).toBeNull();
    expect(frames.size).toBe(0);
  });

  it('pantalla completa solo con algo abierto en el reproductor enfocado', async () => {
    meta.setup(true);
    const id = meta.getPlaybackId(PlaybackKind.Coding);
    meta.focusPlaybackById(id);
    await (meta as any)._toggleFullScreen();
    expect(fullScreen.toggle).not.toHaveBeenCalled();
    await meta.setWorkspaceTimeline(id, of(workspaceTimeline('t1')));
    await (meta as any)._toggleFullScreen();
    expect(fullScreen.toggle).toHaveBeenCalledTimes(1);
    meta.tearDown();
    expect(meta.getInstances()).toEqual([]);
  });
});

describe('El cuadro que muestra el video parado', () => {
  for (const [name, fps] of [['25', 25], ['29,97', 30000 / 1001], ['30', 30], ['50', 50], ['59,94', 60000 / 1001], ['60', 60], ['variable, 32,1 de media', 9600 / 299]] as const) {
    it(`a ${name} por segundo es el mismo que se exporta`, () => {
      const frameMs = 1000 / fps;
      for (let frame = 0; frame < 2000; frame++) {
        const asked = frameInstantMs(Math.floor(frame * frameMs), fps);
        // El navegador enseña el último cuadro que ya empezó; algunos archivos guardan su hora al milisegundo.
        for (const start of [frame * frameMs, Math.round(frame * frameMs)]) expect(asked).toBeGreaterThanOrEqual(start - 1e-6);
        expect(asked).toBeLessThan((frame + 1) * frameMs - 1);
      }
    });
  }

  it('fuera de los cuadros no se toca el tiempo', () => {
    expect([frameInstantMs(1000, 25), frameInstantMs(1013, 25), frameInstantMs(33.9, 30)]).toEqual([1000, 1013, 33.9]);
  });
});
