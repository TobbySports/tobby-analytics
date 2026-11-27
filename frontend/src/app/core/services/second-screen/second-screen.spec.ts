import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseType } from '../../models/database/database-type.model';
import { AnnotationType } from '../../models/rendering/annotation-type.model';
import type { AnnotationDocument } from '../database/annotation-database';
import { DatabaseService } from '../database/database-service/database.service';
import type { TimelineDocument } from '../database/timeline-database';
import { WorkspaceDatabases } from '../database/workspace-databases';
import { LocalStorageService } from '../local-storage/local-storage.service';
import { PlaybackKind } from '../organizer/organizer-bridges';
import { MetaPlaybackService, PLAYBACK_SYNC_CHANNEL } from '../playback/meta-playback.service';
import { PlaybackIds } from '../playback/playback.model';
import { AnnotationEditorService } from '../rendering/annotation-editor.service';
import { UndoRedoService } from '../undo-redo.service';
import { zoomPercentageLevels } from '../../utils/zoom-levels.utils';
import { applySecondScreenState } from './second-screen-mirror';
import { SecondScreenEvents, SecondScreenWindowLabel, secondScreenPlaybackId, secondScreenUrl, type SecondScreenState } from './second-screen.model';
import { SECOND_SCREEN_HOST, SecondScreenService, type SecondScreenHost } from './second-screen.service';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p, isTauri: () => false }));

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function fakeHost() {
  const listeners = new Map<string, (payload: unknown) => void>();
  const sent: { event: string; payload: any }[] = [];
  let onClosed: (() => void) | null = null;
  const host: SecondScreenHost & { opened: string[]; focused: number } = {
    opened: [],
    focused: 0,
    open: async (label, url, _title, closed) => { host.opened.push(`${label} ${url}`); onClosed = closed; return true; },
    focus: async () => { host.focused++; },
    close: async () => onClosed?.(),
    emit: async (event, payload) => { sent.push({ event, payload: structuredClone(payload) }); },
    listen: async (event, handler) => { listeners.set(event, handler); return () => listeners.delete(event); },
  };
  return { host, sent, fire: (event: string, payload: unknown = null) => listeners.get(event)?.(payload), closeWindow: () => onClosed?.() };
}

let db: WorkspaceDatabases;

beforeEach(() => {
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
  db = new WorkspaceDatabases('ws', 'Proyecto', '/p/proyecto.tobbyworkspace');
  db.updateMany(DatabaseType.Timeline, ['tl'], [{ name: 'Diapositiva', end: 5000 }]);
});
afterEach(async () => { await db.flush(); });

function setup() {
  const fake = fakeHost();
  TestBed.configureTestingModule({
    providers: [
      { provide: SECOND_SCREEN_HOST, useValue: fake.host },
      { provide: PLAYBACK_SYNC_CHANNEL, useValue: null },
      { provide: DatabaseService, useValue: { get: (id: string) => (id === 'ws' ? db : null), getWorkspaceIds: () => ['ws'] } },
      { provide: LocalStorageService, useValue: { ready$: of(true), app: { data$: of(null) }, visualizations: { data$: of(null) }, flexibleLayout: { data$: of(null), update: () => true } } },
    ],
  });
  const meta = TestBed.inject(MetaPlaybackService);
  const playback = meta.createInstance(PlaybackIds.mainCoding, PlaybackKind.Coding);
  const timeline = db.getById(DatabaseType.Timeline, 'tl') as TimelineDocument;
  void meta.setWorkspaceTimeline(playback.id, of({ workspace: db.workspace, timeline }));
  return { ...fake, meta, playback, service: TestBed.inject(SecondScreenService) };
}

const drawing = (id: string, timelineId = 'tl') => ({ ...db.getDatabase(DatabaseType.Annotation).getDefaultDocument(id), timelineId, type: AnnotationType.Video, innerType: 'circle' }) as AnnotationDocument;

describe('segunda pantalla (como la referencia, «Abrir Segunda Pantalla»)', () => {
  it('la URL lleva el reproductor y la ventana se reconoce por ella', () => {
    const url = secondScreenUrl(PlaybackIds.mainCoding);
    expect(secondScreenPlaybackId(url.slice(url.indexOf('?')))).toBe(PlaybackIds.mainCoding);
    expect(secondScreenPlaybackId('')).toBeNull();
    expect(secondScreenPlaybackId('?view=otra&playback=x')).toBeNull();
  });

  it('pausa, abre la ventana y, cuando está lista, le manda la secuencia con sus dibujos y el estado del reproductor', async () => {
    const { service, host, sent, fire, playback } = setup();
    db.updateMany(DatabaseType.Annotation, ['circle|1'], [drawing('circle|1')]);
    playback.seekTime(1500);
    playback.play();
    const broadcast = vi.spyOn(playback, 'broadcastState');
    await service.open(playback.id);
    expect(playback.isPlaying).toBe(false);
    expect(host.opened).toEqual([`${SecondScreenWindowLabel} ${secondScreenUrl(playback.id)}`]);
    expect(service.playbackId()).toBe(playback.id);

    sent.length = 0;
    fire(SecondScreenEvents.ready);
    await flush();
    const state = sent.find((s) => s.event === SecondScreenEvents.state)!.payload as SecondScreenState;
    expect(state.timeline?._id).toBe('tl');
    expect(state.workspace).toEqual({ id: 'ws', name: 'Proyecto', path: '/p/proyecto.tobbyworkspace' });
    expect(state.annotations.map((a) => a._id)).toEqual(['circle|1']);
    expect(broadcast).toHaveBeenCalled();

    // Abrirla otra vez sólo la trae al frente.
    await service.open(playback.id);
    expect(host.opened).toHaveLength(1);
    expect(host.focused).toBe(1);
  });

  it('cada cambio en los dibujos se vuelve a mandar; al cerrar la ventana deja de mandar', async () => {
    const { service, sent, playback, closeWindow } = setup();
    await service.open(playback.id);
    TestBed.tick();
    sent.length = 0;
    db.updateMany(DatabaseType.Annotation, ['circle|2'], [drawing('circle|2')]);
    TestBed.inject(AnnotationEditorService).revision.update((v) => v + 1);
    TestBed.tick();
    await flush();
    expect((sent.at(-1)!.payload as SecondScreenState).annotations.map((a) => a._id)).toEqual(['circle|2']);

    closeWindow();
    expect(service.playbackId()).toBeNull();
    TestBed.tick();
    sent.length = 0;
    TestBed.inject(AnnotationEditorService).revision.update((v) => v + 1);
    TestBed.tick();
    await flush();
    expect(sent).toHaveLength(0);
  });

  it('la copia de la segunda pantalla queda igual a lo recibido, sin escribir a disco', () => {
    const mirror = new WorkspaceDatabases('ws', 'Proyecto', '/p/proyecto.tobbyworkspace');
    const timeline = db.getById(DatabaseType.Timeline, 'tl') as TimelineDocument;
    const base = { playbackId: PlaybackIds.mainCoding, workspace: { id: 'ws', name: 'Proyecto', path: '/p/proyecto.tobbyworkspace' }, timeline };
    vi.mocked(invoke).mockClear();
    const target = applySecondScreenState(mirror, { ...base, annotations: [drawing('circle|1'), drawing('circle|2')] });
    expect(target?.timeline._id).toBe('tl');
    applySecondScreenState(mirror, { ...base, annotations: [drawing('circle|2')] });
    expect(mirror.getAll(DatabaseType.Annotation).map((a) => a._id)).toEqual(['circle|2']);
    expect(vi.mocked(invoke)).not.toHaveBeenCalled();
    expect(applySecondScreenState(mirror, { ...base, timeline: null, annotations: [] })).toBeNull();
  });

  it('lo editado en la segunda pantalla lo guarda la principal, con deshacer; lo de otra secuencia no', async () => {
    const { service, fire, playback, sent } = setup();
    await service.open(playback.id);
    fire(SecondScreenEvents.save, { workspaceId: 'ws', documents: [drawing('circle|9')], removed: [], groupId: null, recordHistory: true });
    expect(db.getById(DatabaseType.Annotation, 'circle|9')).not.toBeNull();
    fire(SecondScreenEvents.history, 'undo');
    await flush();
    expect(db.getById(DatabaseType.Annotation, 'circle|9')).toBeNull();
    fire(SecondScreenEvents.history, 'redo');
    await flush();
    expect(db.getById(DatabaseType.Annotation, 'circle|9')).not.toBeNull();

    sent.length = 0;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    fire(SecondScreenEvents.save, { workspaceId: 'ws', documents: [drawing('circle|x', 'otra')], removed: [], groupId: null, recordHistory: true });
    await flush();
    expect(db.getById(DatabaseType.Annotation, 'circle|x')).toBeNull();
    // Se le reenvía lo que hay, para que la segunda pantalla vuelva atrás.
    expect(sent.some((s) => s.event === SecondScreenEvents.state)).toBe(true);
  });

  it('en la segunda pantalla, guardar se ve al instante, se manda a la principal y no escribe a disco', () => {
    setup();
    const copy = new WorkspaceDatabases('ws2', 'Copia', '/p/copia.tobbyworkspace');
    copy.setReadOnly();
    const editor = TestBed.inject(AnnotationEditorService);
    const forwarded: unknown[] = [];
    editor.forwardSavesTo((save) => forwarded.push(save));
    (TestBed.inject(DatabaseService) as any).get = (id: string) => (id === 'ws2' ? copy : db);
    vi.mocked(invoke).mockClear();
    const doc = { ...drawing('circle|5'), workspaceId: 'ws2' };
    editor.saveInWorkspace('ws2', [doc]);
    expect(copy.getById(DatabaseType.Annotation, 'circle|5')).not.toBeNull();
    expect(forwarded).toHaveLength(1);
    expect(vi.mocked(invoke)).not.toHaveBeenCalled();
    let canUndo = true;
    TestBed.inject(UndoRedoService).availability$.subscribe((a) => (canUndo = a.canUndo)).unsubscribe();
    // El deshacer lo lleva la principal.
    expect(canUndo).toBe(false);
    editor.forwardSavesTo(null);
  });

  it('pasos del zoom como la referencia: mínimo, cada 100 %, máximo y el actual', () => {
    expect(zoomPercentageLevels(0.5, 2, 0.75).map((v) => [v.label, !!v.invalid])).toEqual([['50%', false], ['75%', true], ['100%', false], ['200%', false]]);
    expect(zoomPercentageLevels(1, 3.5, 1).map((v) => v.label)).toEqual(['100%', '200%', '300%', '350%']);
  });
});
