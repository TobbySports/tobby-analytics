import { describe, expect, it, vi } from 'vitest';
import { createFakeTauri } from '../testing/fake-tauri';

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', async () => ({ invoke: tauri.invoke, Channel: (await import('../testing/fake-tauri')).FakeChannel }));

import { TimeCode } from '../classes/time-code.class';
import { createMediaFromParams, createMediaSurfaces, getDataFilePath, MediaDataFileType } from '../factories/media.factory';
import { createTimelineForSlide } from '../factories/timeline.factory';
import { sanitizeFilename } from '../libs/sanitize-filename';
import { DatabaseType } from '../models/database/database-type.model';
import { MediaType } from '../models/database/media.model';
import { TimelineType } from '../models/database/timeline.model';
import { NavigationDirection } from '../models/navigation-direction.model';
import { buildDescendantsByParentId, editableLength, getEditableContainerLength, organizerOrderAccessors } from '../services/organizer/organizer-element.utils';
import { copyMedias, processPayloadOrder, updateTimelinePayloadByAction } from '../services/organizer/organizer-service.utils';
import { getByPath, mergeButArrays, setByPath } from './object.utils';
import { getUniqueContainerName } from './organizer/container-name.utils';
import { findAdjacentTimelineElement, findAllDescendants, getAncestors } from './organizer/organizer-derived-element.utils';
import { hasError, hasWarning, isDisabled } from './organizer/organizer-item.utils';
import { framesToMilliseconds, millisecondsToFrames, formatHmsTime, getRoundedTime } from './time.utils';
import { renumberNestedOrder, resolveNestedMove } from './tree.utils';
import { getVideoMetadata, getVideoRotatedSize, toWorkspaceRelativePath } from './video-media.utils';

describe('TimeCode y time.utils', () => {
  it('convierte frames y milisegundos como el reproductor', () => {
    expect(framesToMilliseconds(25, 25)).toBe(1000);
    expect(framesToMilliseconds(1, 30)).toBe(33);
    expect(millisecondsToFrames(1000, 25)).toBe(25);
    expect(millisecondsToFrames(1019, 25)).toBe(25);
    expect(millisecondsToFrames(1021, 25)).toBe(26);
    expect(getRoundedTime(1059, 25)).toBe(1040);
    expect(formatHmsTime(3725000, ':')).toBe('01:02:05');
  });

  it('texto hh:mm:ss:ff, suma y resta', () => {
    const tc = new TimeCode({ timeCode: '00:01:02:10', frameRate: 25 });
    expect(tc.frameCount).toBe((62) * 25 + 10);
    expect(tc.toString(true, true, true, true)).toBe('00:01:02:10');
    tc.add(15);
    expect(tc.toString(false, true, true, true)).toBe('01:03:00');
    tc.subtract('00:00:01:00');
    expect(tc.seconds).toBe(2);
    expect(tc.toString(false, false, true, true, false)).toBe('02,000');
    expect(() => new TimeCode({ timeCode: 'malo', frameRate: 25 })).toThrow();
  });

  it('drop-frame a 29.97: el minuto 1 empieza en el frame 2', () => {
    const tc = new TimeCode({ timeCode: 1800, frameRate: 29.97, dropFrame: true });
    expect(tc.toString(true, true, true, true)).toBe('00:01:00;02');
    const back = new TimeCode({ timeCode: '00:01:00;02', frameRate: 29.97, dropFrame: true });
    expect(back.frameCount).toBe(1800);
  });
});

describe('arbol y orden', () => {
  const el = (id: string, parentId: string | null, order: number, type = DatabaseType.Container) => ({ _id: id, parentId, order, type }) as any;

  it('renumera hermanos sin huecos y mueve sin crear ciclos', () => {
    const nodes = [el('a', null, 0), el('b', null, 5), el('c', 'a', 3), el('d', 'a', 9)];
    const update = renumberNestedOrder(nodes, organizerOrderAccessors);
    expect(update.nodes.map((n) => n._id)).toEqual(['b', 'c', 'd']);
    expect(update.payloads).toEqual([{ order: 1 }, { order: 0 }, { order: 1 }]);

    // 'a' adentro de su propio hijo 'c': se ignora.
    expect(resolveNestedMove(nodes, organizerOrderAccessors, { nodes: [nodes[0]], parentId: 'c', placement: 'inside', target: nodes[2] }).nodes).toEqual([]);
    // 'd' antes de 'c'.
    const sorted = [el('a', null, 0), el('c', 'a', 0), el('d', 'a', 1)];
    const move = resolveNestedMove(sorted, organizerOrderAccessors, { nodes: [sorted[2]], parentId: 'a', placement: 'before', target: sorted[1] });
    expect(move.payloads).toEqual([{ order: 1 }, { order: 0 }]);
  });

  it('orden de un elemento nuevo, ancestros, descendientes y duraciones', () => {
    const els = [el('a', null, 0), el('b', null, 1), el('c', 'a', 0)];
    expect(processPayloadOrder(els, null, undefined)).toBe(2);
    expect(processPayloadOrder(els, 'a', 7)).toBe(1);
    expect(processPayloadOrder(els, 'x', 3)).toBe(0);
    expect(getAncestors('c', els).map((v) => v._id)).toEqual(['a', 'c']);
    expect(findAllDescendants(els, 'a').map((v) => v._id)).toEqual(['c']);
    expect(buildDescendantsByParentId([...els, el('d', 'c', 0)]).get('a')!.map((v) => v._id)).toEqual(['c', 'd']);

    const clip = { start: 0, end: 960, startOffset: 0, endOffset: 0, fps: 25 };
    expect(editableLength(clip)).toBe(1000);
    const t = { ...clip, _id: 't', parentId: 'a', type: DatabaseType.Timeline } as any;
    expect(getEditableContainerLength('a', new Map([['a', [t, el('c', 'a', 0)]], ['c', [t]]]))).toBe(2000);
  });

  it('navega al timeline vecino saltando carpetas, errores y codificacion', () => {
    const tl = (id: string, extra: any = {}) => ({ _id: id, type: DatabaseType.Timeline, timelineType: TimelineType.Video, medias: [{ video: { exists: true } }], ...extra }) as any;
    const els = [tl('t1'), el('c', null, 0), tl('t2', { medias: [{ video: { filePath: 'falta.mp4', exists: false, isCapturing: false } }] }), tl('t3', { timelineType: TimelineType.Coding }), tl('t4')];
    expect(findAdjacentTimelineElement(els, 0, NavigationDirection.Next)?._id).toBe('t4');
    expect(findAdjacentTimelineElement(els, 0, NavigationDirection.Next, false)?._id).toBe('t3');
    expect(findAdjacentTimelineElement(els, 0, NavigationDirection.Previous)?._id).toBe('t4');
    expect(findAdjacentTimelineElement([tl('solo')], 0, NavigationDirection.Next)).toBeNull();
    expect(hasError(els[2])).toBe(true);
    // Una secuencia de codificación sin video no es un error.
    expect(hasError(tl('vacia', { medias: [{ video: { filePath: '', exists: false } }] }))).toBe(false);
    expect(hasWarning(tl('w', { medias: [{ video: { needsConversion: 'pts', warnConversion: true, isConverted: false } }] }))).toBe(true);
    expect(isDisabled(tl('x', { medias: [{ video: { isCapturing: true } }] }))).toBe(true);
  });

  it('nombres unicos de carpeta', () => {
    expect(getUniqueContainerName('Carpeta', ['Otra'])).toBe('Carpeta');
    expect(getUniqueContainerName('Carpeta', ['Carpeta', 'Carpeta (2)'])).toBe('Carpeta (3)');
  });
});

describe('utilidades de objetos y archivos', () => {
  it('get/set por ruta y merge que reemplaza arrays', () => {
    const obj: any = { medias: [{ chromaKey: { colors: [1] } }] };
    expect(getByPath(obj, 'medias[0].chromaKey.colors')).toEqual([1]);
    setByPath(obj, 'medias[0].chromaKey.blur', 2);
    setByPath(obj, 'a.b[0].c', 1);
    expect(obj.medias[0].chromaKey.blur).toBe(2);
    expect(obj.a.b[0].c).toBe(1);
    expect(mergeButArrays({ x: { y: 1, z: [1, 2] } }, { x: { z: [3] } })).toEqual({ x: { y: 1, z: [3] } });
    expect(mergeButArrays(5, { a: 1 })).toEqual({ a: 1 });
  });

  it('nombres de archivo seguros', () => {
    expect(sanitizeFilename('a/b:c*?.trk', { replacement: '-' })).toBe('a-b-c--.trk');
    expect(sanitizeFilename('CON')).toBe('');
    expect(sanitizeFilename('fin. ')).toBe('fin');
  });

  it('acciones de opciones sobre un timeline (por ruta)', () => {
    const timeline = createTimelineForSlide('S', 't', null, 'ws');
    const before = structuredClone(timeline);
    const payload = structuredClone(timeline);
    const onChromaKey = vi.fn();
    updateTimelinePayloadByAction(before, payload, { baseId: 'timeline.medias[0].chromaKey', id: 'maskType', from: { selected: 'a' }, to: { selected: 'b' } }, { onChromaKey });
    expect((payload.medias[0].chromaKey as any).maskType).toEqual({ selected: 'b' });
    expect(onChromaKey).toHaveBeenCalled();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(updateTimelinePayloadByAction(before, payload, { id: 'x', from: 1, to: 2 })).toBe(false);
    warn.mockRestore();
  });
});

describe('fabricas de media y timeline', () => {
  it('slide: 60 s con 5 s visibles y archivos de datos en files/', () => {
    const slide = createTimelineForSlide('Slide', 'slide|1', null, 'ws');
    expect(slide.length).toBe(60000);
    expect(slide.endOffset).toBe(55000);
    expect(slide.end).toBe(framesToMilliseconds(1499, 25));
    expect(slide.medias[0].tracking.filePath).toMatch(/^files\/slide-media-[0-9a-f]{24}-[0-9a-f]{24}\.trk$/);
    expect(getDataFilePath('a:b', 'm1', MediaDataFileType.Calibration, 'x')).toBe('files/a-b-m1-x.cal');
  });

  it('superficies: asigna archivo a la primera sin id y conserva las que ya tienen', () => {
    expect(createMediaSurfaces('n', 'm')).toEqual([]);
    const assigned = createMediaSurfaces('n', 'm', 's', [{ name: 'Cancha' }]);
    expect(assigned[0]).toMatchObject({ name: 'Cancha', filePath: 'files/n-m-s.srf' });
    const kept = [{ id: 'surface|1', name: 'X', filePath: 'files/x.srf', dateUpdate: 1 }];
    expect(createMediaSurfaces('n', 'm', 's', kept)).toEqual(kept);
  });

  it('metadatos de video desde ffprobe (ruta relativa si esta en el workspace)', async () => {
    const fake = createFakeTauri();
    tauri.invoke.mockImplementation(fake.invoke);
    fake.probes.set('C:/ws/videos/a.mp4', { hasVideo: true, hasAudio: true, width: 1080, height: 1920, rotation: 90, fps: 25, durationMs: 2000, videoBitrate: 1, audioBitrate: 2, videoFirstPts: 40000 });
    const metadata = await getVideoMetadata('C:/ws/videos/a.mp4', 'C:/ws');
    expect(metadata).toMatchObject({ filePath: 'videos/a.mp4', frames: 50, width: 1920, height: 1080, videoFirstFrame: 1, hasAudio: true });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await getVideoMetadata('C:/no-existe.mp4')).toBeNull();
    expect(getVideoRotatedSize(10, 20, 270)).toEqual({ width: 20, height: 10 });
    expect(toWorkspaceRelativePath('D:/otro/a.mp4', 'C:/ws')).toBe('D:/otro/a.mp4');
  });

  it('copiar medias: copia archivos propios, comparte los compartidos dentro del mismo workspace', async () => {
    const fake = createFakeTauri();
    tauri.invoke.mockImplementation(fake.invoke);
    const media = createMediaFromParams('clip', 1000, 25, 1, 1, 0, MediaType.Video, 't', 'ws1');
    media.tracking.originalFilePath = 'files/orig.trk';
    fake.existingPaths.add(`C:/ws1/${media.tracking.filePath}`);
    fake.existingPaths.add(`C:/ws1/${media.calibration.filePath}`);
    const timeline = { _id: 't2', medias: [media] } as any;

    const same = await copyMedias(timeline, { id: 'ws1', folderPath: 'C:/ws1' }, { id: 'ws1', folderPath: 'C:/ws1' });
    // Tracking era propio: se copia a una ruta nueva. Calibracion compartida y existente: se reusa.
    expect(same[0].tracking.filePath).not.toBe(media.tracking.filePath);
    expect(same[0].tracking.originalFilePath).toBe(media.tracking.filePath);
    expect(same[0].calibration.filePath).toBe(media.calibration.filePath);
    expect(same[0].timelineId).toBe('t2');

    const other = await copyMedias(timeline, { id: 'ws1', folderPath: 'C:/ws1' }, { id: 'ws2', folderPath: 'C:/ws2' });
    expect(other[0].workspaceId).toBe('ws2');
    expect(fake.copied.map((c) => c.from)).toContain(`C:/ws1/${media.calibration.filePath}`);
  });
});
