import { effect } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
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
