import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { createFakeTauri, FakeTauri } from '../../../testing/fake-tauri';

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', async () => ({ invoke: tauri.invoke, Channel: (await import('../../../testing/fake-tauri')).FakeChannel }));
vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn(async () => {}), listen: vi.fn(async () => () => {}) }));

import { DatabaseType } from '../../../models/database/database-type.model';
import { LOCAL_STORAGE_WINDOW_CHANNEL, LocalStorageService } from '../../local-storage/local-storage.service';
import { DatabaseConsumerId } from './database-consumer-id.model';
import { DatabaseService, WorkspaceTaskProgress } from './database.service';

const PATH = 'C:/partidos/Final/Final.tobbyworkspace';
let fake: FakeTauri;
let service: DatabaseService;
let localStorage: LocalStorageService;

beforeEach(async () => {
  fake = createFakeTauri();
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(fake.invoke);
  fake.files.set(PATH, { id: 'ws1', name: 'Final', version: '1', createdAt: 5 });
  fake.storage.set('auth', { user: { _id: 'u1' } });

  TestBed.configureTestingModule({ providers: [{ provide: LOCAL_STORAGE_WINDOW_CHANNEL, useValue: null }] });
  localStorage = TestBed.inject(LocalStorageService);
  await localStorage.setup(true);
  service = TestBed.inject(DatabaseService);
  await service.setup();
});

describe('DatabaseService', () => {
  it('abre el workspace, lo agrega a recientes y lo deja "abierto" (no "abriendose")', async () => {
    const opened = await service.open(PATH, DatabaseConsumerId.Organizer);

    expect(opened?.dbs.workspace).toMatchObject({ id: 'ws1', name: 'Final', folderPath: 'C:/partidos/Final', createdAt: 5 });
    expect(service.get('ws1')).toBe(opened?.dbs);
    expect(localStorage.workspaces.isWorkspaceOpening('ws1')).toBe(false);
    expect(localStorage.workspaces.getRecentWorkspaces()[0]).toMatchObject({ id: 'ws1', path: PATH });
    expect(await service.isOpened(PATH)).toBe(true);
  });

  it('dos consumidores comparten el workspace; se cierra cuando lo suelta el ultimo', async () => {
    const a = await service.open(PATH, DatabaseConsumerId.Organizer);
    const b = await service.open(PATH, DatabaseConsumerId.Explorer);
    expect(a?.dbs).toBe(b?.dbs);

    await service.release(a!.token);
    expect(service.get('ws1')).not.toBeNull();
    await service.release(b!.token);
    expect(service.get('ws1')).toBeNull();
    expect(fake.openWorkspaces.has('ws1')).toBe(false);
  });

  it('si la app se cerro mientras se abria, lo repara antes de abrirlo', async () => {
    await localStorage.workspaces.markAsOpening('ws1');
    const progress: WorkspaceTaskProgress[] = [];
    service.taskProgress$.subscribe((p) => progress.push(p));

    await service.open(PATH, DatabaseConsumerId.Organizer);

    expect(fake.calls.some((c) => c.command === 'repair_workspace' && c.args.folderPath === 'C:/partidos/Final')).toBe(true);
    expect(progress.at(-1)).toEqual({ task: 'repair', workspaceName: 'Final', progress: 1, done: true });
    expect(localStorage.workspaces.isWorkspaceOpening('ws1')).toBe(false);
  });

  it('si una reparación pierde elementos lo avisa, también cuando arranca sola', async () => {
    const lost: unknown[] = [];
    service.repaired$.subscribe((report) => lost.push(report));
    await service.repair(PATH);
    expect(lost).toEqual([]);
    fake.repairReport = { backupSuffix: '-1', discarded: 2 };
    await localStorage.workspaces.markAsOpening('ws1');
    await service.open(PATH, DatabaseConsumerId.Organizer);
    expect(lost).toEqual([{ workspaceName: 'Final', backupSuffix: '-1', discarded: 2 }]);
  });

  it('archivo invalido o inexistente -> null', async () => {
    fake.files.set('C:/x.tobbyworkspace', { id: 'x' });
    expect(await service.open('C:/x.tobbyworkspace', DatabaseConsumerId.Test)).toBeNull();
    expect(await service.open('C:/no-existe.tobbyworkspace', DatabaseConsumerId.Test)).toBeNull();
  });

  it('conserva el error y la ruta cuando una fila dañada impide abrir', async () => {
    fake.failures.set('workspace_db_get_all', 'json: key must be a string');
    expect(await service.open(PATH, DatabaseConsumerId.Organizer)).toBeNull();
    expect(service.lastOpenError).toEqual({ path: PATH, message: 'json: key must be a string' });
    expect(localStorage.workspaces.isWorkspaceOpening('ws1')).toBe(false);
    expect(fake.openWorkspaces.has('ws1')).toBe(false);
  });

  it('forceClose avisa a los consumidores por invalidation$', async () => {
    const opened = await service.open(PATH, DatabaseConsumerId.Organizer);
    const invalidated = vi.fn();
    opened!.invalidation$.subscribe(invalidated);
    await service.forceClose('ws1');
    expect(invalidated).toHaveBeenCalled();
    expect(service.getWorkspaceIds()).toEqual([]);
  });

  it('removeWorkspace borra medias (si se pide), documentos, carpeta y reciente', async () => {
    const opened = await service.open(PATH, DatabaseConsumerId.Organizer);
    opened!.dbs.updateMany(DatabaseType.Timeline, ['t1'], [{ medias: [{ video: { filePath: 'videos/a.mp4' }, tracking: null }] as any }]);
    await opened!.dbs.flush();

    await service.removeWorkspace(PATH, true);

    expect(fake.removedPaths).toEqual(['C:/partidos/Final/videos/a.mp4', 'C:/partidos/Final']);
    expect(fake.workspaces.get('ws1')?.get('timeline')?.size ?? 0).toBe(0);
    expect(service.get('ws1')).toBeNull();
    expect(localStorage.workspaces.getRecentWorkspaces()).toEqual([]);
  });

  it('errores al escribir salen por errors$', async () => {
    const errors: unknown[] = [];
    service.errors$.subscribe((e) => errors.push(e));
    const opened = await service.open(PATH, DatabaseConsumerId.Organizer);
    fake.failures.set('workspace_db_put', 'disco lleno');
    opened!.dbs.updateMany(DatabaseType.Container, ['c'], [{}]);
    await expect(opened!.dbs.flush()).rejects.toBe('disco lleno');
    expect(errors).toEqual(['disco lleno']);
    fake.failures.clear();
    await opened!.dbs.flush();
  });

  it('flush avisa si un proyecto no se pudo guardar y aun así guarda los demás', async () => {
    const other = 'C:/partidos/Otro/Otro.tobbyworkspace';
    fake.files.set(other, { id: 'ws2', name: 'Otro', version: '1', createdAt: 5 });
    const a = await service.open(PATH, DatabaseConsumerId.Organizer);
    const b = await service.open(other, DatabaseConsumerId.Organizer);
    fake.openWorkspaces.delete('ws1');
    a!.dbs.updateMany(DatabaseType.Container, ['a'], [{}]);
    b!.dbs.updateMany(DatabaseType.Container, ['b'], [{}]);
    await expect(service.flush()).rejects.toContain('no esta abierto');
    expect(fake.workspaces.get('ws2')!.get('container')!.has('b')).toBe(true);
    fake.openWorkspaces.add('ws1');
    await service.flush();
    expect(fake.workspaces.get('ws1')!.get('container')!.has('a')).toBe(true);
  });

  it('si no se puede guardar al soltarlo, el proyecto conserva los cambios y se reabre con ellos', async () => {
    const opened = await service.open(PATH, DatabaseConsumerId.Organizer);
    fake.failures.set('workspace_db_put', 'disco lleno');
    opened!.dbs.updateMany(DatabaseType.Container, ['c'], [{ name: 'Mío' }]);
    await expect(service.release(opened!.token)).rejects.toBe('disco lleno');
    fake.failures.clear();
    const again = await service.open(PATH, DatabaseConsumerId.Organizer);
    expect(again!.dbs.getById(DatabaseType.Container, 'c')?.name).toBe('Mío');
    await service.release(again!.token);
    expect(fake.workspaces.get('ws1')!.get('container')!.get('c').name).toBe('Mío');
  });

  it('un proyecto con escrituras fallidas igual se puede borrar', async () => {
    const opened = await service.open(PATH, DatabaseConsumerId.Organizer);
    fake.failures.set('workspace_db_put', 'disco lleno');
    opened!.dbs.updateMany(DatabaseType.Container, ['c'], [{}]);
    await service.removeWorkspace(PATH);
    expect(service.get('ws1')).toBeNull();
    expect(fake.removedPaths).toEqual(['C:/partidos/Final']);
  });
});
