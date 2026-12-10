import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseType } from '../../models/database/database-type.model';
import { DatabaseService } from '../database/database-service/database.service';
import type { TimelineDocument } from '../database/timeline-database';
import { WorkspaceDatabases } from '../database/workspace-databases';
import { LocalStorageService } from '../local-storage/local-storage.service';
import { PlaybackKind } from '../organizer/organizer-bridges';
import { MetaPlaybackService, PLAYBACK_SYNC_CHANNEL } from '../playback/meta-playback.service';
import { PlaybackIds } from '../playback/playback.model';
import { SECOND_SCREEN_HOST, type SecondScreenHost } from '../second-screen/second-screen.service';
import { ShowcaseListService } from './showcase-list.service';
import { ShowcaseWindowEvents, ShowcaseWindowLabel, showcaseWindowPlaybackId, showcaseWindowUrl, type ShowcaseListState } from './showcase-window.model';
import { ShowcaseWindowService } from './showcase-window.service';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p, isTauri: () => false }));

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const LIST: ShowcaseListState = { items: [{ id: 'tl', name: 'Partido', kind: 'timeline', coding: false, thumbnail: null }], hasParent: false };

let db: WorkspaceDatabases;

beforeEach(() => {
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
  db = new WorkspaceDatabases('ws', 'Proyecto', '/p/proyecto.tobbyworkspace');
  db.updateMany(DatabaseType.Timeline, ['tl'], [{ name: 'Partido', end: 5000 }]);
});
afterEach(async () => { await db.flush(); });

function setup() {
  const listeners = new Map<string, (payload: unknown) => void>();
  const sent: { event: string; payload: any }[] = [];
  let onClosed: (() => void) | null = null;
  const host: SecondScreenHost & { opened: { label: string; url: string; size: unknown }[]; focused: number } = {
    opened: [],
    focused: 0,
    open: async (label, url, _title, closed, size) => { host.opened.push({ label, url, size }); onClosed = closed; return true; },
    focus: async () => { host.focused++; },
    close: async () => onClosed?.(),
    emit: async (event, payload) => { sent.push({ event, payload: structuredClone(payload) }); },
    listen: async (event, handler) => { listeners.set(event, handler); return () => listeners.delete(event); },
  };
  const list = { list$: vi.fn(() => of(LIST)), open: vi.fn(async () => undefined), enter: vi.fn(), up: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      { provide: SECOND_SCREEN_HOST, useValue: host },
      { provide: PLAYBACK_SYNC_CHANNEL, useValue: null },
      { provide: ShowcaseListService, useValue: list },
      { provide: DatabaseService, useValue: { get: (id: string) => (id === 'ws' ? db : null), getWorkspaceIds: () => ['ws'] } },
      { provide: LocalStorageService, useValue: { ready$: of(true), app: { data$: of(null) }, visualizations: { data$: of(null) }, flexibleLayout: { data$: of(null), update: () => true } } },
    ],
  });
  const meta = TestBed.inject(MetaPlaybackService);
  const playback = meta.createInstance(PlaybackIds.mainCoding, PlaybackKind.Coding);
  const timeline = db.getById(DatabaseType.Timeline, 'tl') as TimelineDocument;
  void meta.setWorkspaceTimeline(playback.id, of({ workspace: db.workspace, timeline }));
  return { host, sent, list, meta, playback, fire: (event: string, payload: unknown = null) => listeners.get(event)?.(payload), closeWindow: () => onClosed?.(), service: TestBed.inject(ShowcaseWindowService) };
}

describe('ventana del Showcase (como el «Panel de Showcase» de la referencia, en su propia ventana)', () => {
  it('la URL lleva el reproductor y la ventana se reconoce por ella', () => {
    const url = showcaseWindowUrl(PlaybackIds.mainCoding);
    expect(showcaseWindowPlaybackId(url.slice(url.indexOf('?')))).toBe(PlaybackIds.mainCoding);
    expect(showcaseWindowPlaybackId('?view=second-screen&playback=x')).toBeNull();
    expect(showcaseWindowPlaybackId('')).toBeNull();
  });

  it('pausa, abre su propia ventana maximizada y, cuando está lista, le manda la secuencia y la lista de clips', async () => {
    const { service, host, sent, fire, playback } = setup();
    const pause = vi.spyOn(playback, 'pause');
    await service.open(playback.id);
    expect(pause).toHaveBeenCalled();
    expect(host.opened).toEqual([{ label: ShowcaseWindowLabel, url: showcaseWindowUrl(playback.id), size: expect.objectContaining({ maximized: true }) }]);
    expect(service.isOpen).toBe(true);
    fire(ShowcaseWindowEvents.ready);
    await flush();
    const state = sent.filter((m) => m.event === ShowcaseWindowEvents.state).at(-1)?.payload;
    expect(state.timeline._id).toBe('tl');
    expect(state.list).toEqual(LIST);
  });

  it('abrirla otra vez la trae al frente; cerrar la ventana la da por cerrada', async () => {
    const { service, host, playback, closeWindow } = setup();
    await service.open(playback.id);
    await service.open(playback.id);
    expect(host.opened).toHaveLength(1);
    expect(host.focused).toBe(1);
    closeWindow();
    expect(service.isOpen).toBe(false);
  });

  it('los pedidos de la ventana se atienden en la principal: abrir un clip, entrar y salir de carpetas', async () => {
    const { service, list, fire, playback } = setup();
    await service.open(playback.id);
    fire(ShowcaseWindowEvents.command, { type: 'open', id: 'otro' });
    fire(ShowcaseWindowEvents.command, { type: 'enter', id: 'carpeta' });
    fire(ShowcaseWindowEvents.command, { type: 'up' });
    await flush();
    expect(list.open).toHaveBeenCalledWith(expect.objectContaining({ timeline: expect.objectContaining({ _id: 'tl' }) }), 'otro', PlaybackKind.Coding);
    expect(list.enter).toHaveBeenCalledWith('ws', 'carpeta');
    expect(list.up).toHaveBeenCalledWith('ws');
  });
});
