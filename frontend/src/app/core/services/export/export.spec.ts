import { describe, expect, it, vi, beforeEach } from 'vitest';
import { MediaType, type TimelineMedia } from '../../models/database/media.model';
import { ExportFileNamePartType, ExportFileNameSeparatorType } from '../../models/export/export-file-name.model';
import { TimelineDatabase, type TimelineDocument } from '../database/timeline-database';
import { ExportVideoLocalStorage, type ExportVideoSettings } from '../local-storage/settings-local-storages';
import { frameCount } from './export-frame-renderer';
import { exportFileName, mostRepeated, outputFps, outputSize, planExport, sanitizeFileName, timelineRange, timelineSegment, timelineSegments, type ExportItem } from './export-video.utils';
import { convertedPath } from './video-conversion.service';

const listeners: ((event: { payload: unknown }) => void)[] = [];
const invoke = vi.fn(async (..._args: unknown[]): Promise<unknown> => undefined);
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args), convertFileSrc: (p: string) => `asset://${p}` }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (_name: string, callback: (event: { payload: unknown }) => void) => {
    listeners.push(callback);
    return () => {};
  }),
}));

const workspace = { id: 'w', name: 'Proyecto', folderPath: 'C:\\proyecto' };

function timeline(id: string, patch: Partial<TimelineDocument> = {}, video: Partial<TimelineMedia['video']> | null = {}): TimelineDocument {
  const doc = TimelineDatabase.GetDefaultDocument(id, 'w');
  const medias: TimelineMedia[] = video
    ? [{ type: MediaType.Video, name: 'v', id: `m-${id}`, timelineId: id, workspaceId: 'w', video: { filePath: 'videos/partido.mp4', width: 1920, height: 1080, fps: 25, hasVideo: true, hasAudio: true, fromTime: 0, ...video } as TimelineMedia['video'] } as TimelineMedia]
    : [];
  return { ...doc, name: `Clip ${id}`, start: 0, end: 10000, startOffset: 0, endOffset: 0, fps: 25, medias, ...patch };
}

const settings = (patch: Partial<ExportVideoSettings> = {}): ExportVideoSettings => ({ ...ExportVideoLocalStorage.GetDefaultData(), location: { path: 'D:\\salida' }, ...patch });
const item = (t: TimelineDocument): ExportItem => ({ workspace, timeline: t });

describe('exportar: tramos y tamaños', () => {
  it('el tramo es el rango visible más el desfase del video', () => {
    const t = timeline('a', { start: 1000, end: 9000, startOffset: 500, endOffset: 1000 }, { fromTime: 200 });
    expect(timelineRange(t)).toEqual({ start: 1500, end: 8000 });
    expect(timelineSegment(item(t))).toEqual({ path: 'C:/proyecto/videos/partido.mp4', startMs: 1700, endMs: 8200, hasAudio: true });
  });

  it('con pausas, el video se corta en tramos y cada pausa repite el cuadro', () => {
    const t = timeline('a', { start: 0, end: 14_000 }, { fromTime: 200 });
    const segments = timelineSegments({ ...item(t), pauses: [{ start: 4000, end: 8000 }] });
    expect(segments.map(s => [s.startMs, s.endMs, s.padBeforeMs, s.padAfterMs])).toEqual([[200, 4200, 0, 4000], [4200, 10_200, 0, 0]]);
    const plans = planExport(settings(), [{ ...item(t), pauses: [{ start: 4000, end: 8000 }] }], 'D:\salida');
    expect(plans[0].segments).toHaveLength(2);
    expect(timelineSegments(item(t))).toEqual([timelineSegment(item(t))]);
  });

  it('sin video no hay tramo', () => {
    expect(timelineSegment(item(timeline('a', {}, null)))).toBeNull();
    expect(timelineSegment(item(timeline('a', { startOffset: 6000, endOffset: 6000 })))).toBeNull();
  });

  it('el tamaño y los cuadros por segundo salen de lo que más se repite', () => {
    const items = [item(timeline('a', {}, { width: 1280, height: 720 })), item(timeline('b', { fps: 30 }, { width: 1920, height: 1080 })), item(timeline('c', { fps: 30 }, { width: 1920, height: 1081 }))];
    expect(outputSize(settings(), items.slice(0, 2))).toEqual({ width: 1280, height: 720 });
    expect(outputSize(settings({ videoSizeType: { selected: 'custom' }, videoResolution: { x: { value: 1279 }, y: { value: 719 } } }), items)).toEqual({ width: 1280, height: 720 });
    expect(outputSize(settings({ videoSizeType: { selected: 'custom' }, videoResolution: { x: { value: 99_999 }, y: { value: 99_999 } } }), items)).toEqual({ width: 7680, height: 4320 });
    expect(outputFps(settings(), items)).toBe(30);
    expect(outputFps(settings({ videoFrameRateType: { selected: '50' } }), items)).toBe(50);
    expect(outputFps(settings({ videoFrameRateType: { selected: 'custom' }, customFrameRate: { value: 59.94 } }), items)).toBe(59.94);
    expect(outputFps(settings({ videoFrameRateType: { selected: 'custom' }, customFrameRate: { value: 500 } }), items)).toBe(240);
    expect(mostRepeated([1, 2, 2, 3])).toBe(2);
    expect(mostRepeated([])).toBeNull();
  });
});

describe('exportar: nombres y archivos', () => {
  it('arma el nombre con las partes elegidas y sin caracteres prohibidos', () => {
    const t = timeline('a', { name: 'Gol: 1/0?', notes: 'contra', startOffset: 65000, end: 100000 });
    const name = exportFileName({ fileNameParts: { parts: [{ type: ExportFileNamePartType.Order }, { type: ExportFileNamePartType.Name }, { type: ExportFileNamePartType.StartTime }] }, fileNameSeparator: ExportFileNameSeparatorType.Underscore, fileNameSpaces: true }, item(t), 3);
    expect(name).toBe('03_Gol 10_01.05');
    expect(sanitizeFileName('  ...  ')).toBe('video');
  });

  it('un archivo por secuencia, sin repetir nombres y sin las que no tienen video', () => {
    const plans = planExport(settings({ singleFile: { checked: false } }), [item(timeline('a', { name: 'Ataque' })), item(timeline('b', { name: 'Ataque' })), item(timeline('c', {}, null))], 'D:\\salida');
    expect(plans.map((p) => p.outputPath)).toEqual(['D:\\salida\\Ataque.mp4', 'D:\\salida\\Ataque (2).mp4']);
    expect(plans[0].segments).toHaveLength(1);
  });

  it('todo en un archivo junta los tramos en orden', () => {
    const plans = planExport(settings({ singleFile: { checked: true } }), [item(timeline('a')), item(timeline('b'))], '/videos', 'Resumen');
    expect(plans).toHaveLength(1);
    expect(plans[0].outputPath).toBe('/videos/Resumen.mp4');
    expect(plans[0].segments).toHaveLength(2);
    expect(plans[0].width).toBe(1920);
  });

  it('cuenta los cuadros y nombra el convertido', () => {
    expect(frameCount(2000, 25)).toBe(50);
    expect(frameCount(0, 25)).toBe(1);
    expect(convertedPath('C:\\videos\\partido.avi')).toBe('C:\\videos\\partido-convertido.mp4');
    expect(convertedPath('/v/sin-extension')).toBe('/v/sin-extension-convertido.mp4');
  });
});

describe('procesos de FFmpeg', () => {
  beforeEach(() => {
    invoke.mockClear();
    listeners.length = 0;
  });

  it('avisa el progreso y resuelve al terminar', async () => {
    const { MediaProcessService } = await import('./media-process.service');
    const service = new MediaProcessService();
    const progress: number[] = [];
    const done = service.run('p1', async () => {
      queueMicrotask(() => {
        const emit = (payload: unknown) => listeners.forEach((l) => l({ payload }));
        emit({ id: 'otro', status: 'finished', progress: 1, outputPath: '', message: null });
        emit({ id: 'p1', status: 'running', progress: 0.5, outputPath: 'x.mp4', message: null });
        emit({ id: 'p1', status: 'finished', progress: 1, outputPath: 'x.mp4', message: null });
      });
    }, (e) => progress.push(e.progress));
    await expect(done).resolves.toMatchObject({ status: 'finished', outputPath: 'x.mp4' });
    expect(progress).toEqual([0.5]);
  });

  it('si no arranca, rechaza', async () => {
    const { MediaProcessService } = await import('./media-process.service');
    const service = new MediaProcessService();
    await expect(service.run('p2', async () => Promise.reject(new Error('sin FFmpeg')))).rejects.toThrow('sin FFmpeg');
    await service.cancel('p2');
    expect(invoke).toHaveBeenCalledWith('media_process_cancel', { id: 'p2' });
  });
});

it('cancelar mientras arranca corta el proceso en cuanto existe', async () => {
  const { MediaProcessService } = await import('./media-process.service');
  const service = new MediaProcessService();
  let alive = false;
  let ready!: () => void;
  invoke.mockImplementation(async (command: unknown) => {
    if (command !== 'media_process_cancel') return undefined;
    if (alive) queueMicrotask(() => listeners.forEach((l) => l({ payload: { id: 'p3', status: 'canceled', progress: 0, outputPath: '', message: null } })));
    return alive;
  });
  const done = service.run('p3', () => new Promise<void>((resolve) => (ready = () => { alive = true; resolve(); })));
  await Promise.resolve();
  expect(await service.cancel('p3')).toBe(false);
  ready();
  await expect(done).resolves.toMatchObject({ status: 'canceled' });
});

it('un video grabado de lado se exporta con la forma en que se ve', () => {
  const t = timeline('a', {}, { width: 1920, height: 1080, rotation: 270 });
  expect(outputSize(settings(), [item(t)])).toEqual({ width: 1920, height: 1080 });
});
