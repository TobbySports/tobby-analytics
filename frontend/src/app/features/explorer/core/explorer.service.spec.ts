import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeTauri, type FakeTauri } from '../../../core/testing/fake-tauri';

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', async () => ({ invoke: tauri.invoke, isTauri: () => false, Channel: (await import('../../../core/testing/fake-tauri')).FakeChannel }));
vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn(async () => {}), listen: vi.fn(async () => () => {}) }));

import { InterSetOperator, SearchTermType, SetOperator } from '../../../core/models/coding/search-query.model';
import { DatabaseType } from '../../../core/models/database/database-type.model';
import { TimelineType } from '../../../core/models/database/timeline.model';
import { DatabaseConsumerId } from '../../../core/services/database/database-service/database-consumer-id.model';
import { DatabaseService } from '../../../core/services/database/database-service/database.service';
import { LOCAL_STORAGE_WINDOW_CHANNEL, LocalStorageService } from '../../../core/services/local-storage/local-storage.service';
import { ExplorerService, ExplorerView } from './explorer.service';
import { SearchBarTokenKind, tokensToExpression, type SearchBarToken } from './search-bar-tokens';

let fake: FakeTauri;

/** Un proyecto con una secuencia de codificación, dos códigos y tres eventos. */
async function project(path: string, name: string): Promise<void> {
  const databases = TestBed.inject(DatabaseService);
  const id = `ws-${name}`;
  fake.files.set(path, { version: 1, id, name });
  const opened = (await databases.open(path, DatabaseConsumerId.Explorer, false))!;
  const db = opened.dbs;
  const tl = `timeline|${name}`;
  db.updateMany(DatabaseType.Timeline, [tl], [{ name: `Partido ${name}`, timelineType: TimelineType.Coding, start: 0, end: 5_400_000, startOffset: 0, endOffset: 0 } as any]);
  db.updateMany(DatabaseType.CodingCode, ['coding-code|gol', 'coding-code|corner'], [
    { name: 'Gol', timelineIds: [tl], options: { color: { color: '#0a0' } } } as any,
    { name: 'Córner', timelineIds: [tl], options: { color: { color: '#00a' } } } as any,
  ]);
  const ev = (id: string, codeId: string, minute: number) => ({ codeId, timelineId: tl, tagIds: [], startTime: minute * 60000, eventTime: minute * 60000, endTime: minute * 60000 + 8000, options: { color: { color: '' }, notes: { text: '' } } } as any);
  db.updateMany(DatabaseType.CodingEvent, [`coding-event|${name}1`, `coding-event|${name}2`, `coding-event|${name}3`], [ev('1', 'coding-code|gol', 10), ev('2', 'coding-code|corner', 30), ev('3', 'coding-code|corner', 70)]);
  await db.flush();
  await databases.release(opened.token);
}

beforeEach(async () => {
  fake = createFakeTauri();
  fake.storage.set('auth', { user: { _id: 'u1' } });
  tauri.invoke.mockReset().mockImplementation(async (command: string, args?: Record<string, unknown>) => fake.invoke(command, args));
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [{ provide: LOCAL_STORAGE_WINDOW_CHANNEL, useValue: null }] });
  await TestBed.inject(LocalStorageService).setup(true);
});

describe('Nexus Explorer de Tobby (como la referencia)', () => {
  it('carga proyectos aparte del organizador, con todas sus secuencias elegidas, y busca en todos a la vez', async () => {
    await project('C:/p/a.tobbyworkspace', 'a');
    await project('C:/p/b.tobbyworkspace', 'b');
    const explorer = TestBed.inject(ExplorerService);
    await explorer.open('C:/p/a.tobbyworkspace');
    expect(explorer.view()).toBe(ExplorerView.WorkspaceSelection);
    await explorer.openWorkspace('C:/p/b.tobbyworkspace');
    expect(explorer.loadedWorkspaces().map((w) => w.name)).toEqual(['a', 'b']);
    expect(explorer.selectedTimelineIds().size).toBe(2);
    expect(explorer.results.summary()).toMatchObject({ events: 6, sequences: 2, workspaces: 2 });

    // TODOS Córner Y DESDE 20'.
    explorer.query.addSetOperator(SetOperator.All);
    explorer.query.addTermToLastSet({ type: SearchTermType.Code, value: 'Córner' });
    explorer.query.addInterSetOperator(InterSetOperator.And);
    explorer.query.addTimeTermToCurrentSet({ type: SearchTermType.TimeFrom, value: 60 });
    expect(explorer.results.summary().events).toBe(2);

    // Quitar una secuencia la saca de la búsqueda.
    explorer.deselectAllWorkspaceTimelines('ws-b');
    expect(explorer.results.summary()).toMatchObject({ events: 1, workspaces: 1 });
    await explorer.close();
    expect(explorer.loadedWorkspaces()).toEqual([]);
  });

  it('sesiones: la que se abre sola no queda si no se guarda; guardar, cambiar y restaurar', async () => {
    await project('C:/p/a.tobbyworkspace', 'a');
    const explorer = TestBed.inject(ExplorerService);
    const storage = TestBed.inject(LocalStorageService).explorer;
    await explorer.open('C:/p/a.tobbyworkspace');
    // Recién abierta no tiene cambios; al tocar la consulta sí.
    expect(explorer.isDirty()).toBe(false);
    explorer.query.addSetOperator(SetOperator.All);
    explorer.query.addTermToLastSet({ type: SearchTermType.Code, value: 'Gol' });
    expect(explorer.isDirty()).toBe(true);
    explorer.results.selectAll();
    explorer.saveSession();
    expect(explorer.isDirty()).toBe(false);
    const saved = explorer.currentSessionId()!;

    await explorer.startNewSession('Rival', false);
    expect([explorer.loadedWorkspaces().length, explorer.query.expression()]).toEqual([0, null]);
    expect(storage.sessions.map((s) => s.name)).toContain('Rival');

    await explorer.loadSession(saved);
    expect(explorer.loadedWorkspaces().map((w) => w.name)).toEqual(['a']);
    expect(explorer.results.summary().events).toBe(1);
    expect(explorer.results.selection().size).toBe(1);
    expect(explorer.isDirty()).toBe(false);

    // La transitoria de un Explorador nuevo no queda guardada al cerrar.
    await explorer.close();
    const before = storage.sessions.length;
    await explorer.open(null);
    await explorer.close();
    expect(storage.sessions.length).toBe(before);
  });

  it.each([false, true])('cerrarlo mientras abre un proyecto no lo deja ocupado (se vuelve a abrir: %s)', async (again) => {
    await project('C:/p/a.tobbyworkspace', 'a');
    const explorer = TestBed.inject(ExplorerService);
    await explorer.open(null);
    let release!: () => void;
    const wait = new Promise<void>((resolve) => (release = resolve));
    tauri.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === 'open_workspace_databases') await wait;
      return fake.invoke(command, args);
    });
    const opening = explorer.openWorkspace('C:/p/a.tobbyworkspace');
    await explorer.close();
    if (again) await explorer.open(null);
    release();
    expect(await opening).toBeNull();
    expect([explorer.loadedWorkspaces().length, fake.openWorkspaces.size]).toEqual([0, 0]);
  });

  it('un grupo nuevo no repite el nombre de los restaurados', () => {
    const query = TestBed.inject(ExplorerService).query;
    const set = (name: string) => ({ kind: SearchBarTokenKind.Set, operator: SetOperator.All, terms: [{ type: SearchTermType.Code, name }] }) as unknown as SearchBarToken;
    const and = { kind: SearchBarTokenKind.InterOp, operator: InterSetOperator.And } as SearchBarToken;
    const group = { groupId: 'g0', colorIdx: 0 };
    query.replaceExpression(tokensToExpression([{ kind: SearchBarTokenKind.GroupStart, ...group }, set('a'), and, set('b'), { kind: SearchBarTokenKind.GroupEnd, ...group }, and, set('c'), and, set('d')]));
    query.createGroup();
    const starts = query.tokens().flatMap((token) => (token.kind === SearchBarTokenKind.GroupStart ? [token.groupId] : []));
    expect(new Set(starts).size).toBe(starts.length);
  });
});
