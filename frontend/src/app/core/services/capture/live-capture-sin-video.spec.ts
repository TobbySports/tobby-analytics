import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TimelineType } from '../../models/database/timeline.model';
import { LocalStorageService } from '../local-storage/local-storage.service';
import { OrganizerService } from '../organizer/organizer.service';
import { LiveCaptureService, LiveTickMs, type LiveSource } from './live-capture.service';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

describe('captura sin vídeo: codificar en vivo sin cámara (como la captura sin fuente de Metrica)', () => {
  let now = 0;
  let elements: Map<string, any>;
  let metadata: Map<string, Record<string, unknown>>;
  let live: LiveCaptureService;

  const noVideo: LiveSource = { input: { kind: 'none' }, width: 1920, height: 1080, fps: 30 };
  const tick = () => vi.advanceTimersByTimeAsync(LiveTickMs);
  const start = async () => {
    await live.openSource(noVideo);
    return live.start({ workspaceId: 'ws', parentId: null, outputPath: '', bitrate: 0, name: 'Partido en vivo' });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.mocked(invoke).mockReset().mockResolvedValue(false);
    elements = new Map();
    metadata = new Map();
    const organizer = {
      addTimelines: vi.fn((_ws: string, docs: any[]) => { docs.forEach((d) => elements.set(d._id, structuredClone(d))); return docs; }),
      getElementFromMemory: vi.fn((_ws: string, id: string) => elements.get(id) ?? null),
      getElementsByWorkspaceId: vi.fn(() => [...elements.values()]),
      updateElements: vi.fn((prev: any[], payloads: any[]) => prev.map((p, i) => { const next = { ...p, ...payloads[i] }; elements.set(p._id, next); return next; })),
      removeElements: vi.fn((items: any[]) => { items.forEach((i) => elements.delete(i._id)); return items; }),
    };
    const ongoing = {
      get data() { return { captureByTimelineId: Object.fromEntries(metadata) }; },
      setCaptureTimeline: vi.fn((id: string, data: Record<string, unknown>) => metadata.set(id, { ...(metadata.get(id) ?? {}), ...data })),
      getCaptureTimeline: vi.fn((id: string) => metadata.get(id) ?? null),
      removeCaptureTimeline: vi.fn(async (id: string) => { metadata.delete(id); }),
    };
    TestBed.configureTestingModule({ providers: [
      { provide: OrganizerService, useValue: organizer },
      { provide: LocalStorageService, useValue: { ongoingMetadata: ongoing } },
    ] });
    live = TestBed.inject(LiveCaptureService);
  });

  afterEach(() => {
    live.dispose();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('no abre ninguna fuente en Rust y queda lista al instante', async () => {
    await live.openSource(noVideo);
    expect(live.sourceState()).toBe('ready');
    expect(invoke).not.toHaveBeenCalledWith('live_open', expect.anything());
    expect(live.preview()).toBeNull();
  });

  it('crea una secuencia de codificación sin archivo, marcada como capturando', async () => {
    const id = await start();
    const created = elements.get(id);
    expect(created.name).toBe('Partido en vivo');
    expect(created.timelineType).toBe(TimelineType.Coding);
    expect(created.medias[0].video).toMatchObject({ filePath: '', isCapturing: true });
    expect(invoke).not.toHaveBeenCalledWith('live_start', expect.anything());
  });

  it('la secuencia crece con el reloj', async () => {
    const id = await start();
    now = 3000;
    await tick();
    expect(live.elapsed()).toBe(3000);
    expect(elements.get(id).length).toBe(3000);
  });

  it('la pausa no cuenta y al reanudar sigue desde donde se quedó', async () => {
    await start();
    now = 2000;
    await tick();
    await live.pause();
    now = 9000;
    await tick();
    expect(live.elapsed()).toBe(2000);
    await live.resume();
    now = 10_000;
    await tick();
    expect(live.elapsed()).toBe(3000);
    expect(invoke).not.toHaveBeenCalledWith('live_pause', expect.anything());
  });

  it('al terminar la secuencia se conserva con su duración, aunque no haya archivo', async () => {
    const id = await start();
    now = 5000;
    await tick();
    await live.stop();
    expect(elements.get(id).length).toBe(5000);
    expect(elements.get(id).medias[0].video.isCapturing).toBe(false);
    expect(live.state()).toBe('idle');
    expect(invoke).not.toHaveBeenCalledWith('live_stop', expect.anything());
  });

  it('si no pasó tiempo, la secuencia se quita', async () => {
    const id = await start();
    await live.stop();
    expect(elements.has(id)).toBe(false);
  });

  it('una captura sin vídeo que quedó a medias se cierra al abrir el proyecto con la duración guardada', async () => {
    elements.set('video|a-medias', { _id: 'video|a-medias', workspaceId: 'ws', medias: [{ video: { filePath: '', isCapturing: true, fps: 30 } }], length: 100 });
    metadata.set('video|a-medias', { filePath: '', duration: 6000 });
    expect(await live.recoverInterrupted('ws')).toBe(1);
    expect(elements.get('video|a-medias').length).toBe(6000);
    expect(elements.get('video|a-medias').medias[0].video.isCapturing).toBe(false);
    expect(invoke).not.toHaveBeenCalledWith('recording_recover', expect.anything());
  });
});
