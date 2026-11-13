import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { createFakeTauri, FakeTauri } from '../../testing/fake-tauri';

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', async () => ({ invoke: tauri.invoke, Channel: (await import('../../testing/fake-tauri')).FakeChannel }));
vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn(async () => {}), listen: vi.fn(async () => () => {}) }));

import { ClipboardAction } from '../../models/clipboard.model';
import { DatabaseDataAction } from '../../models/database-data.model';
import { DatabaseType } from '../../models/database/database-type.model';
import { UndoRedoActionType } from '../../models/undo-redo.model';
import { AnnotationDocument } from '../database/annotation-database';
import { DatabaseConsumerId } from '../database/database-service/database-consumer-id.model';
import { DatabaseService } from '../database/database-service/database.service';
import { LOCAL_STORAGE_WINDOW_CHANNEL, LocalStorageService } from '../local-storage/local-storage.service';
import { UndoRedoService } from '../undo-redo.service';
import { BaseEntityDatabaseItemService } from './base-entity-database-item.service';

/** Servicio de prueba: anotaciones agrupadas por timeline. */
class AnnotationsByTimeline extends BaseEntityDatabaseItemService<AnnotationDocument> {
  constructor(db: DatabaseService, undoRedo: UndoRedoService) {
    super(db, undoRedo, DatabaseType.Annotation);
  }
  getItemGroupKeys(item: AnnotationDocument): string[] {
    return [item.timelineId];
  }
  setGroupKey(item: AnnotationDocument, groupKey: string): void {
    item.timelineId = groupKey;
  }
  override getGroupKeyIndexName(): string {
    return 'timelineId';
  }
}

let fake: FakeTauri;
let service: AnnotationsByTimeline;
let undoRedo: UndoRedoService;
const WS = 'ws1';
const ann = (id: string, timelineId: string, extra: Partial<AnnotationDocument> = {}) => ({ _id: id, workspaceId: WS, timelineId, name: id, ...extra }) as AnnotationDocument;

beforeEach(async () => {
  fake = createFakeTauri();
  fake.storage.set('auth', { user: { _id: 'u1' } });
  fake.files.set('C:/w/w.tobbyworkspace', { id: WS, name: 'W', version: '1' });
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(fake.invoke);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [{ provide: LOCAL_STORAGE_WINDOW_CHANNEL, useValue: null }] });
  await TestBed.inject(LocalStorageService).setup(true);
  const db = TestBed.inject(DatabaseService);
  await db.open('C:/w/w.tobbyworkspace', DatabaseConsumerId.Test);
  undoRedo = TestBed.inject(UndoRedoService);
  service = new AnnotationsByTimeline(db, undoRedo);
  service.setup(true);
});

describe('BaseEntityDatabaseItemService', () => {
  it('agregar guarda, actualiza los grupos cargados y selecciona; deshacer lo saca', async () => {
    service.acquire('t1', 'test');
    service.acquire('t2', 'test');
    const changes: DatabaseDataAction[] = [];
    service.getDatabaseData$ByGroupKey('t1').subscribe((v) => changes.push(v.action));

    service.addItems([ann('a1', 't1'), ann('a2', 't2')]);
    expect([...service.getItemsById('t1').keys()]).toEqual(['a1']);
    expect([...service.getItemsById('t2').keys()]).toEqual(['a2']);
    expect([...service.getSelectedItemsByGroupKey('t1').keys()]).toEqual(['a1']);
    expect(changes).toEqual([DatabaseDataAction.Initialized, DatabaseDataAction.Add]);
    expect(service.getItemFromDb(WS, 'a1')?.name).toBe('a1');

    await undoRedo.undo();
    expect(service.getItemsById('t1').size).toBe(0);
    expect(service.getItemFromDb(WS, 'a1')).toBeNull();
    await undoRedo.redo();
    expect(service.getItemsById('t1').size).toBe(1);
  });

  it('sin _id se genera uno (con el nombre si hay)', () => {
    service.acquire('t1', 'test');
    const [item] = service.addItems([{ workspaceId: WS, timelineId: 't1', name: 'Flecha' } as AnnotationDocument]);
    expect(item._id).toMatch(/^Flecha\|[0-9a-f]{24}$/);
  });

  it('actualizar mueve de grupo si cambia el grupo; sin cambios no hace nada', async () => {
    service.acquire('t1', 'test');
    service.acquire('t2', 'test');
    service.addItems([ann('a1', 't1')]);
    const callback = vi.fn();
    service.updateItems([service.getItem('t1', 'a1')!], [{ timelineId: 't2', name: 'movida' }], true, 'grupo', callback);
    expect(service.getItemsById('t1').size).toBe(0);
    expect(service.getItem('t2', 'a1')?.name).toBe('movida');
    expect(service.getSelectedItemsByGroupKey('t1').size).toBe(0);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const same = service.updateItemsById(new Map([['a1', service.getItem('t2', 'a1')!]]), new Map([['a1', { name: 'movida' }]]));
    expect(warn).toHaveBeenCalledWith('No changes to update when trying to save data items in database.');
    expect(same.get('a1')?.name).toBe('movida');
    warn.mockRestore();

    await undoRedo.undo();
    expect(service.getItem('t1', 'a1')?.name).toBe('a1');
    expect(callback).toHaveBeenCalledWith(UndoRedoActionType.Undo);
  });

  it('updateItemsById sin guardar solo cambia la memoria', () => {
    service.acquire('t1', 'test');
    service.addItems([ann('a1', 't1')], null);
    service.updateItemsById(new Map([['a1', service.getItem('t1', 'a1')!]]), new Map([['a1', { name: 'arrastrando' }]]), false, null);
    expect(service.getItem('t1', 'a1')?.name).toBe('arrastrando');
    expect(service.getItemFromDb(WS, 'a1')?.name).toBe('a1');
  });

  it('borrar seleccionados y borrar grupos enteros (desde la base)', () => {
    service.acquire('t1', 'test');
    service.addItems([ann('a1', 't1'), ann('a2', 't1'), ann('b1', 't9')]);
    service.selectItems('t1', ['a2', 'no-existe']);
    expect(service.removeSelectedItems('t1').map((v) => v._id)).toEqual(['a2']);
    expect(service.removeGroupKeysData(WS, ['t9']).map((v) => v._id)).toEqual(['b1']);
    expect(service.getItemsFromDb(WS, 't1').map((v) => v._id)).toEqual(['a1']);
  });

  it('cargar desde la base mezcla con lo que ya habia en memoria', () => {
    service.acquire('t1', 'test');
    service.addItems([ann('a1', 't1')], null);
    service.release(service.acquire('t1', 'otro').token);
    service.unsetItemsById('t1');
    service.acquire('t1', 'test');
    service.setItemsById('t1', new Map([['vivo', ann('vivo', 't1')]]));
    const items = service.loadItemsByIdFromDb(WS, 't1');
    expect([...items.keys()].sort()).toEqual(['a1', 'vivo']);
    expect(service.isDbDataLoaded('t1')).toBe(true);
  });

  it('copiar y pegar en otro grupo crea copias con ids nuevos; cortar mueve', async () => {
    service.acquire('t1', 'test');
    service.acquire('t2', 'test');
    service.addItems([ann('a1', 't1'), ann('a2', 't1')]);
    service.selectItems('t1', ['a1']);
    service.setClipboard(WS, 't1', ClipboardAction.Copy);
    expect(service.getClipboardItemIds()).toEqual(['a1']);

    const mappings = new Map();
    await service.pasteClipboardItems(WS, 't2', 'pegar', null, mappings);
    const copies = [...service.getItemsById('t2').values()];
    expect(copies).toHaveLength(1);
    expect(copies[0]._id).toMatch(/^annotation\|/);
    expect(copies[0].name).toBe('a1');
    expect(mappings.get(DatabaseType.Annotation).get('a1')).toBe(copies[0]._id);
    expect(service.getItemsById('t1').size).toBe(2);

    service.selectItems('t1', ['a2']);
    service.setClipboard(WS, 't1', ClipboardAction.Cut);
    await service.pasteClipboardItems(WS, 't2');
    expect([...service.getItemsById('t1').keys()]).toEqual(['a1']);
    expect(service.getItemsById('t2').size).toBe(2);

    service.setClipboard(WS, 't1', ClipboardAction.None);
    expect(await service.pasteClipboardItems(WS, 't2')).toBe(false);
  });

  it('release del ultimo consumidor descarta el grupo', () => {
    const { token } = service.acquire('t1', 'test');
    const updated: string[] = [];
    service.observablesUpdated$.subscribe((g) => updated.push(g));
    service.release(token);
    expect(service.hasDatabaseData$ByGroupKey('t1')).toBe(false);
    expect(updated).toEqual(['t1']);
  });
});
