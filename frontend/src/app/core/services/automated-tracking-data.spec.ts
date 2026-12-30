import { effect } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { describe, expect, it, vi } from 'vitest';
import { AutomatedTrackingDataService } from './automated-tracking-data.service';
import type { WorkspaceTimeline } from './organizer/organizer-bridges';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));

describe('AutomatedTrackingDataService: tras cancelar una detección', () => {
  it('volver a cargar la secuencia no cambia su estado, así quien lo mira no la carga sin parar', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => (command === 'player_tracking_status' ? { id: 'm', status: 'canceled', progress: 0, message: null, outputPath: 'x' } : false));
    const service = TestBed.inject(AutomatedTrackingDataService);
    const target = { workspace: { id: 'ws', folderPath: 'C:/p' }, timeline: { _id: 't', medias: [{ id: 'm', video: { filePath: 'v.mp4' } }] } } as unknown as WorkspaceTimeline;
    await service.load(target);
    expect(service.job('m')?.status).toBe('canceled');
    let seen = 0;
    TestBed.runInInjectionContext(() => effect(() => { service.jobs(); seen++; }));
    TestBed.tick();
    for (let i = 0; i < 3; i++) await service.load(target);
    TestBed.tick();
    expect(seen).toBe(1);
  });
});

describe('AutomatedTrackingDataService: volver a detectar', () => {
  const track = (id: number, x: number) => ({ id, role: 'team0', review: [], frames: Array.from({ length: 20 }, (_, frame) => ({ frame, bbox: { x1: x, y1: 100, x2: x + 20, y2: 160 }, interpolated: false })) });
  const file = (tracks: unknown[]) => JSON.stringify({ version: 1, segmentStartMs: 0, tracks: { fps: 25, width: 1280, height: 720, tracks, stats: {} } });

  it('conserva los números, aunque dos paneles carguen a la vez, y se puede deshacer', async () => {
    const files = new Map([['C:/p/tracking/m.jugadores.json', file([track(7, 10), track(8, 400)])], ['C:/p/tracking/m.nuevo.json', file([track(7, 400), track(8, 10)])]]);
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const { path, content } = (args ?? {}) as { path: string; content: string };
      const key = path?.replaceAll('\\', '/');
      if (command === 'path_exists') return files.has(key);
      if (command === 'read_text_file') return files.get(key);
      if (command === 'write_text_file') files.set(key, content);
      if (command === 'remove_path') files.delete(key);
      return null;
    });
    const service = TestBed.inject(AutomatedTrackingDataService);
    const target = { workspace: { id: 'ws', folderPath: 'C:/p' }, timeline: { _id: 't', medias: [{ id: 'm', video: { filePath: 'v.mp4' } }] } } as unknown as WorkspaceTimeline;
    await Promise.all([service.load(target), service.load(target)]);
    expect(service.result('m')?.tracks.tracks.map((t) => [t.id, t.frames[0].bbox.x1])).toEqual([[7, 10], [8, 400]]);
    expect([...files.keys()]).toEqual(['C:/p/tracking/m.jugadores.json']);
    expect(service.lastDetection()).toEqual({ mediaId: 'm', lost: [] });
    expect(service.canUndo('m')).toBe(true);
  });
});

describe('AutomatedTrackingDataService: dos copias del mismo proyecto', () => {
  const track = (id: number, x: number) => ({ id, role: 'team0', review: [], frames: Array.from({ length: 20 }, (_, frame) => ({ frame, bbox: { x1: x, y1: 100, x2: x + 20, y2: 160 }, interpolated: false })) });
  const file = (tracks: unknown[]) => JSON.stringify({ version: 1, segmentStartMs: 0, tracks: { fps: 25, width: 1280, height: 720, tracks, stats: {} } });
  const copy = (folderPath: string) => ({ workspace: { id: folderPath, folderPath }, timeline: { _id: 't', start: 0, end: 800, medias: [{ id: 'm', video: { filePath: 'v.mp4' } }] } }) as unknown as WorkspaceTimeline;
  const ids = (list: readonly { id: number }[] | undefined) => list?.map((t) => t.id);

  it('una detección empezada en una no aparece en la otra, y se guarda en la suya', async () => {
    const files = new Map([['A/tracking/m.jugadores.json', file([track(1, 10)])], ['B/tracking/m.jugadores.json', file([track(5, 10)])]]);
    let started = '';
    let emit!: (event: { payload: unknown }) => void;
    vi.mocked(listen).mockImplementation(async (name, handler) => {
      if (name === 'player-tracking') emit = handler as typeof emit;
      return () => undefined;
    });
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const { path, content, request } = (args ?? {}) as { path: string; content: string; request: { id: string } };
      const key = path?.replaceAll('\\', '/');
      if (command === 'path_exists') return files.has(key);
      if (command === 'read_text_file') return files.get(key);
      if (command === 'write_text_file') files.set(key, content);
      if (command === 'remove_path') files.delete(key);
      if (command === 'player_tracking_start') started = request.id;
      return null;
    });
    const service = TestBed.inject(AutomatedTrackingDataService);
    const [a, b] = [copy('A'), copy('B')];
    await service.load(a);
    await service.start(a);
    expect(service.isRunning('m')).toBe(true);
    // Se abre la otra copia a mitad.
    await service.load(b);
    expect([service.isRunning('m'), ids(service.players('m'))]).toEqual([false, [5]]);
    files.set('A/tracking/m.nuevo.json', file([track(1, 10), track(2, 400)]));
    emit({ payload: { id: started, status: 'finished', progress: 1, message: null, outputPath: '' } });
    await vi.waitFor(() => expect(files.has('A/tracking/m.nuevo.json')).toBe(false));
    await vi.waitFor(() => expect(ids(service.sourceOf(a).players!('m'))).toEqual([1, 2]));
    // La abierta sigue con lo suyo, y nadie avisa sobre sus dibujos.
    expect(ids(service.players('m'))).toEqual([5]);
    expect(service.lastDetection()).toBeNull();
    expect(ids(JSON.parse(files.get('B/tracking/m.jugadores.json')!).tracks.tracks)).toEqual([5]);
    // Exportar la primera con la otra abierta usa los jugadores de la primera.
    await service.ensure(a);
    expect([service.sourceOf(a).boxesAt('m', 0.2).length, service.sourceOf(b).boxesAt('m', 0.2).length, service.boxesAt('m', 0.2).length]).toEqual([2, 1, 1]);
    await service.load(a);
    expect(ids(service.players('m'))).toEqual([1, 2]);
  });
});

describe('AutomatedTrackingDataService: una lectura vieja que llega tarde', () => {
  const track = (id: number) => ({ id, role: 'team0', review: [], frames: [{ frame: 0, bbox: { x1: 1, y1: 1, x2: 9, y2: 9 }, interpolated: false }] });
  const text = JSON.stringify({ version: 1, segmentStartMs: 0, tracks: { fps: 25, width: 1280, height: 720, tracks: [track(1), track(2), track(3)], stats: {} } });
  const target = { workspace: { id: 'ws', folderPath: 'C:/p' }, timeline: { _id: 't', start: 0, end: 800, medias: [{ id: 'm', video: { filePath: 'v.mp4' } }] } } as unknown as WorkspaceTimeline;
  const ids = (file: { tracks: { tracks: { id: number }[] } } | null) => file?.tracks.tracks.map((t) => t.id);

  it('no deshace una corrección ni la borra del archivo al hacer la siguiente', async () => {
    let saved = text;
    let slow: ((content: string) => void) | null = null;
    let hold = false;
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const { path, content } = (args ?? {}) as { path: string; content: string };
      if (command === 'path_exists') return path.endsWith('.jugadores.json');
      if (command === 'write_text_file') saved = content;
      if (command === 'read_text_file') return hold ? new Promise<string>((resolve) => (slow = resolve)) : saved;
      return null;
    });
    const service = TestBed.inject(AutomatedTrackingDataService);
    await service.load(target);
    hold = true;
    const late = service.load(target);
    await vi.waitFor(() => expect(slow).not.toBeNull());
    await service.removeTrack(target, 2);
    slow!(text);
    expect(ids(await late)).toEqual([1, 3]);
    expect(ids(service.result('m'))).toEqual([1, 3]);
    await service.removeTrack(target, 3);
    expect(ids(JSON.parse(saved))).toEqual([1]);
  });
});

describe('AutomatedTrackingDataService: nada se pierde ni reaparece', () => {
  const box = { x1: 10, y1: 20, x2: 30, y2: 50 };
  const track = (id: number) => ({ id, role: 'team0', review: [], frames: [{ frame: 0, bbox: box, interpolated: false }] });
  const result = () => JSON.stringify({ version: 1, segmentStartMs: 0, tracks: { fps: 25, width: 1280, height: 720, tracks: [track(1), track(2)], stats: {} } });
  const target = { workspace: { id: 'ws', folderPath: 'C:/p' }, timeline: { _id: 't', start: 0, end: 4000, medias: [{ id: 'm', video: { filePath: 'v.mp4' } }] } } as unknown as WorkspaceTimeline;
  const main = 'C:/p/tracking/m.jugadores.json';
  const setup = (files: Map<string, string>) => {
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const { path, content } = (args ?? {}) as { path: string; content: string };
      const key = path?.replaceAll('\\', '/');
      if (command === 'path_exists') return files.has(key);
      if (command === 'read_text_file') return files.get(key);
      if (command === 'write_text_file') {
        await new Promise((resolve) => setTimeout(resolve, 5));
        files.set(key, content);
      }
      if (command === 'remove_path') files.delete(key);
      return null;
    });
    return TestBed.inject(AutomatedTrackingDataService);
  };

  it('dos correcciones muy seguidas se conservan las dos', async () => {
    const files = new Map([[main, result()]]);
    const service = setup(files);
    await service.load(target);
    await Promise.all([service.setRole(target, 1, 'referee'), service.setRole(target, 2, 'referee')]);
    expect(JSON.parse(files.get(main)!).tracks.tracks.map((t: { role: string }) => t.role)).toEqual(['referee', 'referee']);
    await service.undo(target);
    expect(service.result('m')!.tracks.tracks.map((t) => t.role)).toEqual(['referee', 'team0']);
  });

  it('lo seguido que quedó sin sumar al recargar la ventana se suma al abrir', async () => {
    const follow = 'C:/p/tracking/m.seguir.json';
    const files = new Map([[main, result()], [follow, JSON.stringify({ fps: 25, width: 1280, height: 720, startSeconds: 0.04, players: [{ id: 1, frames: [{ seconds: 0.04, bbox: box }, { seconds: 0.08, bbox: box }] }], stops: [] })]]);
    const service = setup(files);
    await service.load(target);
    expect(service.result('m')!.tracks.tracks[0].frames.map((f) => f.frame)).toEqual([0, 1, 2]);
    expect(files.has(follow)).toBe(false);
  });

  it('borrar los jugadores borra también el error de antes', async () => {
    const files = new Map([[main, result()], [`${main}.error.txt`, 'fallo de ayer']]);
    const service = setup(files);
    await service.remove(target);
    await service.load(target);
    expect([[...files.keys()], service.job('m')]).toEqual([[], null]);
  });
});
