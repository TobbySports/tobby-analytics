import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { Subject } from 'rxjs';
import { vi } from 'vitest';
import { DatabaseType as D } from '../../models/database/database-type.model';
import { CodingService } from '../coding/coding.service';
import { ContainerActionType } from '../coding/models/container-action.model';
import { DatabaseService } from '../database/database-service/database.service';
import { WorkspaceDatabases } from '../database/workspace-databases';
import { LocalStorageService } from '../local-storage/local-storage.service';
import { PlaybackKind } from '../organizer/organizer-bridges';
import { OrganizerService } from '../organizer/organizer.service';
import { MetaPlaybackService } from '../playback/meta-playback.service';
import { ShortcutService } from '../shortcut.service';
import { ClipRecorderService } from './clip-recorder.service';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const video = { video: { filePath: '/videos/partido.mp4' } };

function organizerMock(elements: { _id: string; name: string; parentId: string | null }[] = [], destination: string | null = null) {
  return {
    saveCutouts: vi.fn(async (_timeline: unknown, cutouts: { name: string }[], ..._rest: unknown[]) => cutouts.map((c) => ({ _id: `clip-${c.name}`, name: c.name }))),
    saveCutoutsIntoContainerId: vi.fn(async (_timeline: unknown, cutouts: { name: string }[], ..._rest: unknown[]) => cutouts.map((c) => ({ _id: `clip-${c.name}`, name: c.name }))),
    getDestinationContainerIdByWorkspaceId: vi.fn(() => destination),
    getElementsByWorkspaceId: vi.fn(() => elements),
    getContainersByWorkspaceId: vi.fn(() => new Map(elements.map((e) => [e._id, e]))),
    addContainers: vi.fn((_ws: string, payloads: { name: string }[]) => payloads.map((p) => ({ _id: 'carpeta-nueva', ...p }))),
  };
}

describe('Grabador de clips (R, S) como la referencia', () => {
  const timeline = { _id: 't1', workspaceId: 'ws', parentId: null, name: 'Partido', notes: 'nota', tags: ['liga'], start: 0, end: 60_000, medias: [video] };
  let pause$: Subject<unknown>;
  let playback: { id: string; type: PlaybackKind; time: number; isPlaying: boolean; isPlayingReverse: boolean; play: ReturnType<typeof vi.fn>; pause$: Subject<unknown> };
  let organizer: ReturnType<typeof organizerMock>;
  let coding: { saveFocusedClip: ReturnType<typeof vi.fn> };
  let storage: { app: { data: { preTime: number; postTime: number }; setEventSettings: ReturnType<typeof vi.fn> }; ongoingMetadata: { setCaptureTimeline: ReturnType<typeof vi.fn> } };
  let service: ClipRecorderService;

  function setup(elements: Parameters<typeof organizerMock>[0] = [], destination: string | null = null, doc: object | null = timeline) {
    pause$ = new Subject();
    playback = { id: 'p1', type: PlaybackKind.Annotation, time: 5_000, isPlaying: false, isPlayingReverse: false, play: vi.fn(), pause$ };
    organizer = organizerMock(elements, destination);
    coding = { saveFocusedClip: vi.fn(async () => null) };
    storage = { app: { data: { preTime: 10_000, postTime: 10_000 }, setEventSettings: vi.fn() }, ongoingMetadata: { setCaptureTimeline: vi.fn() } };
    TestBed.configureTestingModule({
      providers: [
        { provide: MetaPlaybackService, useValue: { getFocusedPlayback: () => playback, getPlaybackById: () => playback, getBridge: () => (doc ? { workspaceTimeline: { timeline: doc } } : null) } },
        { provide: OrganizerService, useValue: organizer },
        { provide: CodingService, useValue: coding },
        { provide: LocalStorageService, useValue: storage },
        { provide: ShortcutService, useValue: { addByScopes: vi.fn(() => new Map()), removeByScopes: vi.fn(), shouldHandleEvent: () => true } },
      ],
    });
    service = TestBed.inject(ClipRecorderService);
  }

  afterEach(() => service.tearDown());

  it('R empieza a grabar y reproduce; otra R guarda el tramo como «Clip N»', async () => {
    setup([{ _id: 't1', name: 'Partido', parentId: null }]);
    service.toggleRecording();
    expect(service.state()).toMatchObject({ recordingStartTime: 5_000, toSelectedContainer: false });
    expect(playback.play).toHaveBeenCalled();
    playback.time = 12_000;
    const clip = await service.endRecording();
    expect(service.state()).toBeNull();
    expect(organizer.saveCutouts).toHaveBeenCalledWith(timeline, [{ name: 'Clip 2', startTime: 5_000, endTime: 12_000, notes: 'nota', tags: ['liga'] }], false);
    expect(clip).toMatchObject({ name: 'Clip 2' });
  });

  it('si hay una jugada marcada en ese tramo, el clip lleva su nombre', async () => {
    setup([{ _id: 't1', name: 'Partido', parentId: null }]);
    Object.assign(coding, {
      timeline: () => timeline, codeNames: () => new Map([['c1', 'Presión alta'], ['c2', 'Córner']]),
      events: () => [{ codeId: 'c2', startTime: 11_000, endTime: 20_000 }, { codeId: 'c1', startTime: 6_000, endTime: 11_000 }],
    });
    service.startRecording();
    playback.time = 12_000;
    expect(await service.endRecording()).toMatchObject({ name: 'Presión alta 2' });
  });

  it('si se retrocedió mientras grababa, el clip va de la aguja al inicio', async () => {
    setup();
    service.startRecording();
    playback.time = 2_000;
    await service.endRecording();
    expect(organizer.saveCutouts.mock.calls[0][1][0]).toMatchObject({ startTime: 2_000, endTime: 5_000 });
  });

  it('una tecla cualquiera, un clic, la rueda o la pausa terminan la grabación; moverse por el vídeo no', async () => {
    setup();
    for (const finish of [
      () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' })),
      () => window.dispatchEvent(new Event('pointerdown')),
      () => window.dispatchEvent(new Event('wheel')),
      () => pause$.next({}),
    ]) {
      playback.time = 5_000;
      service.startRecording();
      playback.time = 6_000;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', ctrlKey: true, altKey: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
      expect(service.state()).not.toBeNull();
      finish();
      expect(service.state()).toBeNull();
    }
    await Promise.resolve();
    expect(organizer.saveCutouts).toHaveBeenCalledTimes(4);
  });

  it('no graba en reversa ni sin secuencia abierta', () => {
    setup();
    playback.isPlayingReverse = true;
    service.startRecording();
    expect(service.state()).toBeNull();
    TestBed.resetTestingModule();
    setup([], null, null);
    service.startRecording();
    expect(service.state()).toBeNull();
  });

  it('en Live el clip no se recorta al momento actual y su fin pedido queda guardado para cerrarlo al terminar', async () => {
    setup([], null, { ...timeline, end: 8000, medias: [{ video: { filePath: '/proyecto/partido.mp4', isCapturing: true } }] } as never);
    playback.time = 5000;
    await service.saveClip();
    expect(organizer.saveCutouts).toHaveBeenCalledWith(expect.anything(), [expect.objectContaining({ startTime: 0, endTime: 15000 })], false);
    expect(storage.ongoingMetadata.setCaptureTimeline).toHaveBeenCalledWith('clip-Clip 1', { requestedEnd: 15000 });
  });

  it('S guarda al instante antes/después del momento actual, sin salirse de la secuencia', async () => {
    setup();
    await service.saveClip();
    // 5 s desde el inicio: solo hay 5 s «antes».
    expect(organizer.saveCutouts).toHaveBeenLastCalledWith(timeline, [expect.objectContaining({ name: 'Clip 1', startTime: 0, endTime: 15_000 })], false);
    playback.time = 55_000;
    await service.saveClip(true);
    expect(organizer.saveCutouts).toHaveBeenLastCalledWith(timeline, [expect.objectContaining({ startTime: 45_000, endTime: 60_000 })], true);
  });

  it('dentro de una carpeta el clip se llama «<carpeta> N»', async () => {
    setup([{ _id: 'c1', name: 'Goles', parentId: null }, { _id: 'a', name: 'x', parentId: 'c1' }], 'c1');
    await service.saveClip();
    expect(organizer.saveCutouts.mock.calls[0][1][0].name).toBe('Goles 2');
  });

  it('S sobre un evento de codificación guarda ese evento', async () => {
    setup();
    playback.type = PlaybackKind.Coding;
    coding.saveFocusedClip.mockResolvedValue({ _id: 'clip', name: 'Tiro - 1' });
    expect(await service.saveClip()).toMatchObject({ name: 'Tiro - 1' });
    expect(coding.saveFocusedClip).toHaveBeenCalledWith(5_000, false);
    expect(organizer.saveCutouts).not.toHaveBeenCalled();
    // Sin evento bajo la aguja: clip instantáneo normal.
    coding.saveFocusedClip.mockResolvedValue(null);
    await service.saveClip();
    expect(organizer.saveCutouts).toHaveBeenCalledTimes(1);
  });

  it('sin vídeo no guarda y deja el motivo', async () => {
    setup([], null, { ...timeline, medias: [] });
    expect(await service.saveClip()).toBeNull();
    expect(service.error()).toContain('vídeo');
    expect(organizer.saveCutouts).not.toHaveBeenCalled();
  });

  it('registra los cinco atajos de clips', () => {
    setup();
    service.setup();
    const shortcuts = TestBed.inject(ShortcutService) as unknown as { addByScopes: ReturnType<typeof vi.fn> };
    expect(shortcuts.addByScopes.mock.calls[0][1].map((d: { shortcut: string }) => d.shortcut)).toEqual([
      'record-clip', 'save-clip', 'record-clip-to-selected-container', 'save-clip-to-selected-container', 'save-clip-settings',
    ]);
  });
});

describe('Eventos de codificación → clips (Shift+C y compañía)', () => {
  const ref = { workspaceId: 'ws', _id: 'timeline-1' };
  let db: WorkspaceDatabases;
  let service: CodingService;
  let organizer: ReturnType<typeof organizerMock>;

  beforeEach(() => {
    vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
    db = new WorkspaceDatabases('ws', 'Local', '/proyecto/local.tobbyworkspace');
    organizer = organizerMock([{ _id: 'c1', name: 'Goles', parentId: null }], 'c1');
    TestBed.configureTestingModule({ providers: [{ provide: DatabaseService, useValue: { get: () => db } }, { provide: OrganizerService, useValue: organizer }] });
    db.updateMany(D.Timeline, [ref._id], [{ workspaceId: 'ws', parentId: null, start: 0, end: 60_000, startOffset: 0, endOffset: 0, medias: [video] } as never]);
    service = TestBed.inject(CodingService);
    service.selectTimeline(ref);
    service.addCode('Tiro');
    service.addCode('Pase');
    service.addTag('Derecha');
    const [tiro, pase] = service.codes();
    service.record(tiro._id, 9_000, 8_000);
    service.record(pase._id, 5_000, 4_000);
    service.pressTag(service.tags()[0]._id);
    service.record(tiro._id, 2_000, 1_000);
  });

  afterEach(() => db.flush());

  const byStart = (start: number) => service.events().find((e) => e.startTime === start)!._id;

  it('cada clip se llama «<código> - <n>» según su orden dentro del código, con etiquetas y ordenados por inicio', async () => {
    service.selectEvents([byStart(8_000), byStart(1_000), byStart(4_000)]);
    expect(await service.saveSelectedItemsIntoOrganizer(ContainerActionType.Current)).toBe(3);
    const [, cutouts, toSelected] = organizer.saveCutouts.mock.calls[0] as unknown as [unknown, { name: string; startTime: number; tags: string[] }[], boolean];
    expect(cutouts.map((c) => c.name)).toEqual(['Tiro - 1', 'Pase - 1', 'Tiro - 2']);
    expect(cutouts[0]).toMatchObject({ startTime: 1_000, endTime: 2_000, tags: ['Derecha'] });
    expect(toSelected).toBe(false);
  });

  it('«última carpeta» no hace nada hasta que se guardó en alguna; después va a esa', async () => {
    const ids = [byStart(8_000)];
    expect(service.getLastUsedContainerId()).toBeNull();
    expect(await service.saveSelectedItemsIntoOrganizer(ContainerActionType.Last, ids)).toBe(0);
    await service.saveSelectedItemsIntoOrganizer(ContainerActionType.Current, ids);
    expect(service.getLastUsedContainerId()).toBe('c1');
    expect(await service.saveSelectedItemsIntoOrganizer(ContainerActionType.Last, ids)).toBe(1);
    expect((organizer.saveCutoutsIntoContainerId.mock.calls[0] as unknown as unknown[])[2]).toBe('c1');
    // Si la carpeta se borró, se olvida.
    organizer.getContainersByWorkspaceId.mockReturnValue(new Map());
    expect(service.getLastUsedContainerId()).toBeNull();
  });

  it('«lista nueva» crea la carpeta al nivel de la actual y guarda dentro, en un solo paso de deshacer', async () => {
    const ids = [byStart(8_000), byStart(1_000)];
    expect(service.suggestedContainerName(ids)).toBe('Tiro');
    expect(service.suggestedContainerName([...ids, byStart(4_000)])).toBe('');
    expect(await service.saveSelectedItemsIntoOrganizer(ContainerActionType.New, ids, '  ')).toBe(0);
    expect(await service.saveSelectedItemsIntoOrganizer(ContainerActionType.New, ids, 'Tiros')).toBe(2);
    const [, payloads, undoId] = organizer.addContainers.mock.calls[0] as unknown as [string, object[], string];
    expect(payloads).toEqual([{ parentId: 'c1', name: 'Tiros' }]);
    const call = organizer.saveCutoutsIntoContainerId.mock.calls[0] as unknown as unknown[];
    expect(call[2]).toBe('carpeta-nueva');
    expect(call[4]).toBe(undoId);
    organizer.getContainersByWorkspaceId.mockReturnValue(new Map([['carpeta-nueva', { _id: 'carpeta-nueva', name: 'Tiros', parentId: 'c1' }]]));
    expect(service.getLastUsedContainerId()).toBe('carpeta-nueva');
  });

  it('S sobre un evento: guarda el que contiene la aguja; fuera de todos, nada', async () => {
    expect(await service.saveFocusedClip(8_500)).toMatchObject({ name: 'Tiro - 2' });
    expect(await service.saveFocusedClip(30_000)).toBeNull();
  });

  it('la selección se limpia al borrar eventos y al cambiar de secuencia', () => {
    const id = byStart(8_000);
    service.selectEvents([id, byStart(1_000)]);
    service.removeEvents([id]);
    expect(service.selectedEventIds()).toEqual([byStart(1_000)]);
    service.selectTimeline(null);
    expect(service.selectedEventIds()).toEqual([]);
  });
});
