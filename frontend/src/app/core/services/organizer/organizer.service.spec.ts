import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { createFakeTauri, FakeTauri } from '../../testing/fake-tauri';

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));
const dialogs = vi.hoisted(() => ({ open: vi.fn(), save: vi.fn() }));
vi.mock('@tauri-apps/api/core', async () => ({ invoke: tauri.invoke, Channel: (await import('../../testing/fake-tauri')).FakeChannel }));
vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn(async () => {}), listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => dialogs);

import { ClipboardAction } from '../../models/clipboard.model';
import { DatabaseType } from '../../models/database/database-type.model';
import { TimelineType } from '../../models/database/timeline.model';
import { isContainerElement, isTimelineElement } from '../../utils/organizer/organizer-item.utils';
import { LOCAL_STORAGE_WINDOW_CHANNEL, LocalStorageService } from '../local-storage/local-storage.service';
import { UndoRedoService } from '../undo-redo.service';
import { ORGANIZER_ANNOTATION_BRIDGE, ORGANIZER_PLAYBACK_BRIDGE, OrganizerAnnotationBridge, OrganizerPlaybackBridge, PlaybackKind } from './organizer-bridges';
import { OrganizerService } from './organizer.service';
import { CodingService } from '../coding/coding.service';
import { CodingElementsService } from '../coding/coding-elements.service';
import { ORGANIZER_CODING_BRIDGE } from './organizer-bridges';

import type { TimelineDocument } from '../database/timeline-database';
let fake: FakeTauri;
let organizer: OrganizerService;
let undoRedo: UndoRedoService;
let annotations: OrganizerAnnotationBridge & { added: any[] };
let playback: OrganizerPlaybackBridge & { setWorkspaceTimeline: ReturnType<typeof vi.fn> };

const PROBE = { hasVideo: true, hasAudio: true, width: 1920, height: 1080, rotation: 0, fps: 25, durationMs: 10000, videoBitrate: 1, audioBitrate: 1, videoFirstPts: 0 };

beforeEach(async () => {
  fake = createFakeTauri();
  fake.storage.set('auth', { user: { _id: 'u1' } });
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(fake.invoke);
  dialogs.open.mockReset();
  dialogs.save.mockReset();

  annotations = {
    added: [],
    createTimelineAnnotation: (timeline, media, kind) => ({ _id: `annotation|${timeline._id}`, timelineId: timeline._id, workspaceId: timeline.workspaceId, kind, mediaId: media.id }),
    addItems(items) {
      this.added.push(...items);
    },
    removeGroupKeysData: vi.fn(() => []),
    copyGroupKeysData: vi.fn(async () => []),
    getItemsByTimelineId: () => [],
    updateVideoAnnotationsLength: vi.fn(),
  };
  let focusedKind = PlaybackKind.Annotation;
  playback = {
    getPlaybackId: (kind) => `playback-${kind}`,
    getFocusedKind: () => focusedKind,
    getFocusedWorkspaceTimeline: () => null,
    setWorkspaceTimeline: vi.fn(async () => {}),
    createPlayback: vi.fn(async () => {}),
    isShowcaseWindow: () => false,
  };
  void focusedKind;

  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: LOCAL_STORAGE_WINDOW_CHANNEL, useValue: null },
      { provide: ORGANIZER_CODING_BRIDGE, useExisting: CodingElementsService },
      { provide: ORGANIZER_ANNOTATION_BRIDGE, useValue: annotations },
      { provide: ORGANIZER_PLAYBACK_BRIDGE, useValue: playback },
    ],
  });
  await TestBed.inject(LocalStorageService).setup(true);
  organizer = TestBed.inject(OrganizerService);
  undoRedo = TestBed.inject(UndoRedoService);
  organizer.setup(true);
});

async function newWorkspace(folder = 'C:/partidos/Final'): Promise<string> {
  const created = await organizer.createWorkspace(folder);
  const opened = await organizer.openWorkspace(created!.workspacePath);
  return opened.workspaceDatabases!.id;
}

describe('OrganizerService: workspaces', () => {
  it('conserva los eventos al reabrir y deshace el borrado desde el organizador', async () => {
    const workspace = await newWorkspace();
    const [timeline] = await organizer.addCodingSequence(workspace);
    const coding = TestBed.inject(CodingService);
    coding.selectTimeline(timeline);
    coding.addCode('Pase');
    coding.record(coding.codes()[0]._id, 1500);
    organizer.removeElements([timeline]);
    expect(coding.events()).toHaveLength(0);
    await undoRedo.undo();
    expect(coding.events()).toHaveLength(1);
    coding.selectTimeline(null);
    await organizer.closeWorkspace(workspace);
    await organizer.openWorkspace('C:/partidos/Final/Final.tobbyworkspace');
    coding.selectTimeline(timeline);
    expect(coding.events()[0].endTime).toBe(1500);
    expect(coding.events()[0].codeId).toBe(coding.codes()[0]._id);
  });
  it('crea la carpeta y el archivo, lo abre y lo enfoca', async () => {
    const created = await organizer.createWorkspace('C:/partidos/Final', null, 'ws-1');
    expect(created).toEqual({ workspacePath: 'C:/partidos/Final/Final.tobbyworkspace', workspaceId: 'ws-1', workspaceName: 'Final' });
    expect(fake.files.get(created!.workspacePath)).toMatchObject({ id: 'ws-1', name: 'Final', version: '1' });

    const opened = await organizer.openWorkspace(created!.workspacePath);
    expect(opened.wasOpened).toBe(false);
    expect(organizer.workspaceIds).toEqual(['ws-1']);
    expect(organizer.focusedWorkspaceId).toBe('ws-1');
    expect((await organizer.openWorkspace(created!.workspacePath)).wasOpened).toBe(true);
  });

  it('sin ruta pregunta con un dialogo; cancelar no hace nada', async () => {
    dialogs.save.mockResolvedValueOnce(null);
    expect(await organizer.createWorkspace()).toBeNull();
    dialogs.open.mockResolvedValueOnce(null);
    expect((await organizer.openWorkspace(null)).workspaceDatabases).toBeNull();
  });

  it('cerrar libera el workspace y enfoca el siguiente', async () => {
    const a = await newWorkspace('C:/a/A');
    const b = await newWorkspace('C:/b/B');
    organizer.setFocusedWorkspace(a);
    await organizer.closeWorkspace(a);
    expect(organizer.workspaceIds).toEqual([b]);
    expect(organizer.focusedWorkspaceId).toBe(b);
    expect(fake.openWorkspaces.has(a)).toBe(false);
  });

  it('reparar cierra, repara y vuelve a abrir; revelar abre la carpeta', async () => {
    const ws = await newWorkspace();
    expect(await organizer.repairWorkspace(ws)).toBe(true);
    expect(fake.calls.some((c) => c.command === 'repair_workspace')).toBe(true);
    expect(organizer.workspaceIds).toEqual([ws]);
    await organizer.revealWorkspace(ws);
    expect(fake.openedFolders).toEqual(['C:/partidos/Final']);
  });
});

describe('OrganizerService: elementos', () => {
  it('importa videos con su anotacion base y abre el primero', async () => {
    const ws = await newWorkspace();
    fake.probes.set('D:/videos/partido.mp4', PROBE);
    const [timeline] = await organizer.addTimelinesFromVideoPaths(ws, {}, ['D:/videos/partido.mp4', 'D:/no-existe.mp4']);

    expect(timeline).toMatchObject({ name: 'partido', timelineType: TimelineType.Video, order: 0, length: 10000, fps: 25 });
    expect(timeline._id).toMatch(/^video\|/);
    expect(annotations.added).toEqual([expect.objectContaining({ timelineId: timeline._id, kind: 'video' })]);
    expect(playback.setWorkspaceTimeline).toHaveBeenCalledWith('playback-annotation', expect.anything());
    const open = organizer.getWorkspaceObservablesByWorkspaceId(ws)!.getWorkspaceTimelineByPlaybackId('playback-annotation');
    expect(open?.timeline._id).toBe(timeline._id);
  });

  it('slides, pizarras y secuencias de codificacion', async () => {
    const ws = await newWorkspace();
    const slide = await organizer.addTimelineWithType(ws, TimelineType.Slide);
    const board = await organizer.addTimelineWithType(ws, TimelineType.TacticalBoard, null, null, false);
    const [coding] = await organizer.addCodingSequence(ws);
    expect(slide?._id).toMatch(/^slide\|/);
    expect(board?.timelineType).toBe(TimelineType.TacticalBoard);
    expect(coding.timelineType).toBe(TimelineType.Coding);
    expect([slide!.order, board!.order, coding.order]).toEqual([0, 1, 2]);
  });

  it('carpetas con nombre unico, borrar con descendientes y deshacer', async () => {
    const ws = await newWorkspace();
    const [folder] = organizer.addContainers(ws, [{ name: 'Ataque' }], null);
    const [copy] = organizer.addContainers(ws, [{ name: 'Ataque' }], null, true);
    expect(copy.name).toBe('Ataque (2)');
    organizer.addContainers(ws, [{ name: 'Sub', parentId: folder._id }], null);
    const slide = await organizer.addTimelineWithType(ws, TimelineType.Slide, folder._id, null, false);

    const removed = organizer.removeElements([folder]);
    expect(removed).toHaveLength(3);
    expect(removed.map((v) => v.name)).toEqual(expect.arrayContaining(['Ataque', 'Sub']));
    expect(annotations.removeGroupKeysData).toHaveBeenCalledWith(ws, [slide!._id], null);
    expect(organizer.getElementsByWorkspaceId(ws).map((v) => v.name)).toEqual(['Ataque (2)']);
    expect(organizer.getElementsByWorkspaceId(ws)[0].order).toBe(0);

    await undoRedo.undo();
    expect(organizer.getElementsByWorkspaceId(ws)).toHaveLength(4);
  });

  it('copiar y pegar duplica (con carpetas y su contenido); cortar mueve', async () => {
    const ws = await newWorkspace();
    const [folder] = organizer.addContainers(ws, [{ name: 'Origen' }], null);
    const [target] = organizer.addContainers(ws, [{ name: 'Destino' }], null);
    await organizer.addTimelineWithType(ws, TimelineType.Slide, folder._id, null, false);

    organizer.setClipboard(ClipboardAction.Copy, ws, [folder._id]);
    await organizer.pasteElementsFromClipboard(ws, target._id);
    const elements = organizer.getElementsByWorkspaceId(ws);
    const pastedFolder = elements.find((v) => isContainerElement(v) && v.parentId === target._id)!;
    expect(pastedFolder.name).toBe('Origen');
    expect(pastedFolder._id).not.toBe(folder._id);
    expect(elements.filter((v) => isTimelineElement(v) && v.parentId === pastedFolder._id)).toHaveLength(1);
    expect(annotations.copyGroupKeysData).toHaveBeenCalled();

    organizer.setClipboard(ClipboardAction.Cut, ws, [folder._id]);
    await organizer.pasteElementsFromClipboard(ws, target._id);
    expect(organizer.getElement(ws, folder._id)?.parentId).toBe(target._id);
    expect(organizer.getClipboardAction()).toBe(ClipboardAction.None);
  });

  it('recortes: timelines nuevos con el rango del recorte', async () => {
    const ws = await newWorkspace();
    fake.probes.set('D:/a.mp4', PROBE);
    const [timeline] = await organizer.addTimelinesFromVideoPaths(ws, {}, ['D:/a.mp4'], null, false);
    const [cutout] = await organizer.saveCutouts(timeline, [{ name: 'Gol', notes: 'n', tags: ['gol'], startTime: 2000, endTime: 5000 }]);
    expect(cutout).toMatchObject({ name: 'Gol', tags: ['gol'], startOffset: 2000, sourceId: timeline._id, parentId: null });
    expect(cutout.endOffset).toBe(timeline.end - 5000);
    expect(cutout._id).not.toBe(timeline._id);
  });

  it('navegar al siguiente timeline visible', async () => {
    const ws = await newWorkspace();
    const a = await organizer.addTimelineWithType(ws, TimelineType.Slide, null, null, false);
    const b = await organizer.addTimelineWithType(ws, TimelineType.Slide, null, null, false);
    organizer.setWorkspaceRenderedElements(ws, [a!._id, b!._id]);
    await organizer.nextElement(ws);
    const observables = organizer.getWorkspaceObservablesByWorkspaceId(ws)!;
    expect(observables.getWorkspaceTimelineByPlaybackId('playback-annotation')?.timeline._id).toBe(a!._id);
    expect(observables.getCanNavigateFocusedPath()).toBe(true);
  });

  it('navegar abre la vecina en el reproductor enfocado (el de codificación, el que se ve en Tobby)', async () => {
    const ws = await newWorkspace();
    const a = await organizer.addTimelineWithType(ws, TimelineType.Slide, null, null, false);
    const b = await organizer.addTimelineWithType(ws, TimelineType.TacticalBoard, null, null, false);
    organizer.setWorkspaceRenderedElements(ws, [a!._id, b!._id]);
    playback.getFocusedKind = () => PlaybackKind.Coding;
    const observables = organizer.getWorkspaceObservablesByWorkspaceId(ws)!;
    await organizer.setTimeline(a!, organizer['_databaseService'].get(ws)!.workspace, { timelineType: TimelineType.Coding });
    await organizer.nextElement(ws);
    expect(observables.getWorkspaceTimelineByPlaybackId('playback-coding')?.timeline._id).toBe(b!._id);
    expect(observables.getWorkspaceTimelineByPlaybackId('playback-annotation')).toBeFalsy();
  });

  it('abrir un timeline marca si su video existe', async () => {
    const ws = await newWorkspace();
    fake.probes.set('D:/a.mp4', PROBE);
    const [timeline] = await organizer.addTimelinesFromVideoPaths(ws, {}, ['D:/a.mp4'], null, false);
    await organizer.setTimeline(timeline, organizer['_databaseService'].get(ws)!.workspace);
    const stored = organizer.getElementFromDb(ws, timeline._id);
    expect(isTimelineElement(stored!) && stored.medias[0].video.exists).toBe(false);
  });

  it('carpeta destino: seleccionada > enfocada > la de origen', async () => {
    const ws = await newWorkspace();
    const [folder] = organizer.addContainers(ws, [{ name: 'F' }], null);
    expect(organizer.getDestinationContainerIdByWorkspaceId(ws, 'origen', true)).toBe('origen');
    organizer.setWorkspaceFocusedContainer(ws, 'enfocada', '/F', true);
    expect(organizer.getDestinationContainerIdByWorkspaceId(ws, 'origen', true)).toBe('enfocada');
    organizer.selectElements(ws, [folder._id]);
    expect(organizer.getDestinationContainerIdByWorkspaceId(ws, 'origen', true)).toBe(folder._id);
    expect((await firstValueFrom(organizer.getSelectedElements$ByWorkspaceId(ws))).map((v) => v._id)).toEqual([folder._id]);
    expect(organizer.getContainerName(ws, folder._id)).toBe('F');
    expect(DatabaseType.Container).toBe('container');
  });
});

describe('mover, copiar y recortar sin perder nada', () => {
  const clip = async (ws: string, path = 'C:/v/partido.mp4') => {
    fake.probes.set(path, PROBE);
    fake.existingPaths.add(path);
    return (await organizer.addTimelinesFromVideoPaths(ws, { timelineType: TimelineType.Coding }, [path], null, false))[0]!;
  };
  const media = (ws: string, id: string) => (organizer.getElement(ws, id) as TimelineDocument).medias[0];
  const clips = (ws: string) => organizer.getElementsByWorkspaceId(ws).filter(isTimelineElement) as TimelineDocument[];

  it('una carpeta cortada se mueve con su contenido, y no entra en una subcarpeta suya', async () => {
    const ws = await newWorkspace();
    const [a] = organizer.addContainers(ws, [{ name: 'A' }], null);
    const [b] = organizer.addContainers(ws, [{ name: 'B', parentId: a._id }], null);
    const [d] = organizer.addContainers(ws, [{ name: 'D' }], null);
    const parents = () => [a, b].map((v) => organizer.getElement(ws, v._id)?.parentId ?? null);
    organizer.setClipboard(ClipboardAction.Cut, ws, [a._id]);
    await organizer.pasteElementsFromClipboard(ws, b._id);
    expect(parents()).toEqual([null, a._id]);
    // Lo cortado sigue listo para pegarlo en otro sitio.
    await organizer.pasteElementsFromClipboard(ws, d._id);
    expect(parents()).toEqual([d._id, a._id]);
    await undoRedo.undo();
    expect(parents()).toEqual([null, a._id]);
  });

  it('la copia de una secuencia lleva su propio análisis', async () => {
    const ws = await newWorkspace();
    const original = await clip(ws);
    const id = media(ws, original._id).id;
    for (const suffix of ['.jugadores.json', '.cancha.json']) fake.existingPaths.add(`C:/partidos/Final/tracking/${id}${suffix}`);
    organizer.setClipboard(ClipboardAction.Copy, ws, [original._id]);
    await organizer.pasteElementsFromClipboard(ws, null);
    const copy = clips(ws).find((v) => v._id !== original._id)!.medias[0].id;
    expect(copy).not.toBe(id);
    for (const suffix of ['.jugadores.json', '.cancha.json']) expect(fake.existingPaths.has(`C:/partidos/Final/tracking/${copy}${suffix}`)).toBe(true);
  });

  it.each([ClipboardAction.Copy, ClipboardAction.Cut])('a otro proyecto va con el video guardado en el suyo (%s)', async (action) => {
    const from = await newWorkspace('C:/partidos/A');
    const to = await newWorkspace('C:/partidos/B');
    const [one, two] = [await clip(from), await clip(from)];
    for (const { _id } of [one, two]) {
      const medias = structuredClone((organizer.getElement(from, _id) as TimelineDocument).medias);
      medias[0].video.filePath = 'videos/clip.mp4';
      organizer.updateElements([organizer.getElement(from, _id)!], [{ medias }], true, null);
    }
    fake.existingPaths.add('C:/partidos/A/videos/clip.mp4');
    // Otro video del destino con el mismo nombre no se pisa.
    fake.existingPaths.add('C:/partidos/B/videos/clip.mp4');
    organizer.setClipboard(action, from, [one._id, two._id]);
    await organizer.pasteElementsFromClipboard(to, null);
    expect(clips(to).map((v) => v.medias[0].video.filePath)).toEqual(['videos/clip-2.mp4', 'videos/clip-2.mp4']);
    expect(fake.copied.filter((v) => v.from.endsWith('clip.mp4'))).toEqual([{ from: 'C:/partidos/A/videos/clip.mp4', to: 'C:/partidos/B/videos/clip-2.mp4' }]);
    expect(clips(from)).toHaveLength(action === ClipboardAction.Copy ? 2 : 0);
  });

  it('queda abierto lo último que se pidió, aunque lo anterior tarde más', async () => {
    const ws = await newWorkspace();
    const [slow, fast] = [await clip(ws, 'Z:/lento.mp4'), await clip(ws, 'C:/v/rapido.mp4')];
    let release!: () => void;
    const wait = new Promise<void>((resolve) => (release = resolve));
    tauri.invoke.mockImplementation(async (command: string, args: any) => {
      if (JSON.stringify(args ?? {}).includes('lento')) await wait;
      return fake.invoke(command, args);
    });
    const info = organizer['_databaseService'].get(ws)!.workspace;
    const first = organizer.setTimeline(slow, info, { timelineType: TimelineType.Coding });
    await organizer.setTimeline(fast, info, { timelineType: TimelineType.Coding });
    release();
    expect(await first).toBe(false);
    expect(organizer.getWorkspaceObservablesByWorkspaceId(ws)!.getWorkspaceTimelineByPlaybackId('playback-coding')?.timeline._id).toBe(fast._id);
  });

  it('deshacer un contenedor importado quita también sus códigos y eventos', async () => {
    const ws = await newWorkspace();
    const element = { _id: 'video|v', type: 'timeline', timelineType: TimelineType.Coding, name: 'v', parentId: null, order: 0, start: 0, end: 1000, startOffset: 0, endOffset: 0, fps: 25,
      medias: [{ id: 'm', type: 'video', timelineId: 'video|v', video: { filePath: 'videos/a.mp4' } }], annotations: [], containerName: null,
      codingItemsByType: {
        [DatabaseType.CodingCode]: [{ _id: 'coding-code|x', name: 'Gol', timelineIds: ['video|v'] }],
        [DatabaseType.CodingEvent]: [{ _id: 'coding-event|x', codeId: 'coding-code|x', timelineId: 'video|v', startTime: 0, endTime: 500, tagIds: [] }],
      } };
    tauri.invoke.mockImplementation(async (command: string, args: any) => (command === 'import_container_file' ? { json: JSON.stringify({ elements: [element] }), renamedDatas: {} } : fake.invoke(command, args)));
    await organizer.importContainer(ws, null, 'C:/x/Pack.tobbycontainer', false);
    const db = organizer['_databaseService'].get(ws)!;
    const count = () => [clips(ws).length, db.getAll(DatabaseType.CodingCode).length, db.getAll(DatabaseType.CodingEvent).length];
    expect(count()).toEqual([1, 1, 1]);
    await undoRedo.undo();
    expect(count()).toEqual([0, 0, 0]);
    await undoRedo.redo();
    expect(count()).toEqual([1, 1, 1]);
  });
});
