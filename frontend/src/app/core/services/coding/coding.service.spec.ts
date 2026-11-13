import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { vi } from 'vitest';
import { DatabaseType as D } from '../../models/database/database-type.model';
import { createBaseRendererOptions } from '../../factories/rendering/base-renderer-options.factory';
import { createCodingStatic, createCodingLink } from '../../factories/coding/coding-simple.factory';
import { DatabaseService } from '../database/database-service/database.service';
import { WorkspaceDatabases } from '../database/workspace-databases';
import { UndoRedoService } from '../undo-redo.service';
import { CodingElementsService } from './coding-elements.service';
import { CodingService } from './coding.service';
import { DuplicateCodingImportError } from './coding-import';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const ref = { workspaceId: 'ws', _id: 'timeline-1' };

describe('Codificacion por timeline', () => {
  let db: WorkspaceDatabases;
  let service: CodingService;
  let elements: CodingElementsService;
  beforeEach(() => {
    vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
    db = new WorkspaceDatabases('ws', 'Local', '/proyecto/local.tobbyworkspace');
    TestBed.configureTestingModule({ providers: [{ provide: DatabaseService, useValue: { get: () => db } }] });
    db.updateMany(D.Timeline, [ref._id], [{}]);
    service = TestBed.inject(CodingService);
    elements = TestBed.inject(CodingElementsService);
    service.selectTimeline(ref);
  });

  it('edita el intervalo de un evento y lo restaura con deshacer', async () => {
    service.addCode('Pase');
    service.startRecording(service.codes()[0]._id, 100);
    service.finishRecording(500);
    const id = service.events()[0]._id;
    service.setEventInterval(id, 200, 750);
    expect(service.events()[0]).toMatchObject({ startTime: 200, endTime: 750, eventTime: 475 });
    expect(() => service.setEventInterval(id, 800, 700)).toThrow();
    await TestBed.inject(UndoRedoService).undo();
    expect(service.events()[0]).toMatchObject({ startTime: 100, endTime: 500 });
    await db.flush();
  });

  it('graba un intervalo etiquetado, y agrupa el deshacer de la union', async () => {
    service.addCode('Pase');
    service.addCode('Tiro');
    service.addTag('Derecha');
    const [a, b] = service.codes();
    service.pressTag(service.tags()[0]._id);
    service.startRecording(a._id, 100);
    service.finishRecording(500);
    service.record(b._id, 800, 510);
    expect(service.events()[0]).toMatchObject({ startTime: 100, endTime: 500, tagIds: [service.tags()[0]._id] });
    vi.mocked(invoke).mockImplementation(async command => command === 'merge_coding_sequences' ? [[0, 1]] : undefined);
    expect(await service.mergeSequences([a._id, b._id], { ordered: true, strict: true }, { maxGap: 10, interruptOnForeignEvent: true })).toBe(1);
    expect(service.codes()).toHaveLength(3);
    await TestBed.inject(UndoRedoService).undo();
    expect(service.codes()).toHaveLength(2);
    expect(service.events()).toHaveLength(2);
    await db.flush();
  });

  it('copia el grafo completo y restaura un elemento compartido al deshacer un borrado', async () => {
    service.addCode('Pase');
    const code = service.codes()[0];
    const shape = createCodingStatic(null, ref);
    const link = createCodingLink({ options: { sourceId: { selected: code._id }, destinationId: { selected: shape._id } } }, ref);
    elements.save('ws', [{ ...code, timelineIds: [ref._id, 'otro'] }, shape, link]);
    service.record(code._id, 200);
    elements.copyGroupKeysData('ws', [ref._id], 'ws', ['copia'], null);
    const copiedCode = elements.items('ws', 'copia', D.CodingCode)[0];
    const copiedStatic = elements.items('ws', 'copia', D.CodingStatic)[0];
    expect(elements.items('ws', 'copia', D.CodingLink)[0].options).toMatchObject({ sourceId: { selected: copiedCode._id }, destinationId: { selected: copiedStatic._id } });
    expect(elements.items('ws', 'copia', D.CodingEvent)[0].codeId).toBe(copiedCode._id);
    const snapshot = elements.removeGroupKeysData('ws', [ref._id], null);
    expect(db.getById(D.CodingCode, code._id)?.timelineIds).toEqual(['otro']);
    expect(db.getById(D.CodingCode, code._id)?.options?.['timelineId']).toBe('otro');
    elements.addGroupKeysData(snapshot, null);
    expect(db.getById(D.CodingCode, code._id)?.timelineIds).toEqual([ref._id, 'otro']);
    await db.flush();
  });

  it('importa etiquetas homonimas de distintos grupos en una transaccion', async () => {
    const file = { name: 'Partido', codes: ['Tiro'], events: [
      { code: 'Tiro', startMs: 100, endMs: 500, notes: 'nota', labels: [{ group: 'Zona', text: 'D' }, { group: 'Pie', text: 'D' }] },
    ] };
    vi.mocked(invoke).mockImplementation(async command => command === 'read_coding_file' ? file : undefined);
    await service.importFile('partido.xml');
    expect(service.events()[0].tagIds).toHaveLength(2);
    expect(service.codes()[0].tagGroupIds).toHaveLength(2);
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'workspace_db_apply')).toHaveLength(1);
    await expect(service.importFile('partido.xml')).rejects.toBeInstanceOf(DuplicateCodingImportError);
    expect(service.events()).toHaveLength(1);
    await service.importFile('partido.xml', undefined, true);
    expect(service.codes()).toHaveLength(1);
    expect(service.tags()).toHaveLength(2);
  });

  it('un vinculo incluye o excluye una etiqueta y el orden del panel se guarda', async () => {
    service.addCode('A');
    service.addCode('B');
    service.addTag('Exterior');
    const [a, b] = service.codes();
    const tag = service.tags()[0];
    service.moveCode(b._id, -1);
    expect(service.codes().map(c => c.name)).toEqual(['B', 'A']);
    service.linkTag(a._id, tag._id, true);
    service.record(a._id, 1000);
    expect(service.events()[0].tagIds).toEqual([tag._id]);
    service.linkTag(a._id, tag._id, false);
    service.pressTag(tag._id);
    service.record(a._id, 2000);
    expect(service.events()[1].tagIds).toEqual([]);
    expect(service.links()).toHaveLength(1);
    await db.flush();
  });

  it('conserva un lote que SQLite rechazo para volver a guardar al hacer flush', async () => {
    await db.flush();
    vi.mocked(invoke).mockRejectedValue(new Error('disco lleno'));
    service.addCode('Pase');
    await expect(db.flush()).rejects.toThrow('disco lleno');
    vi.mocked(invoke).mockResolvedValue(undefined);
    await db.flush();
    expect(invoke).toHaveBeenLastCalledWith('workspace_db_apply', expect.objectContaining({
      changes: [expect.objectContaining({ document: expect.objectContaining({ name: 'Pase' }) })],
    }));
  });

  it('rechaza un lote invalido sin modificar el cache ni el indice', () => {
    const events = db.getDatabase(D.CodingEvent);
    expect(() => events.updateMany(['coding-event|a', 'coding-event|b'], [{ timelineId: ref._id }, {}])).toThrow();
    expect(events.getAll()).toEqual([]);
    expect(events.getById('coding-event|a')).toBeNull();
  });

  it('propaga una lectura rechazada al abrir y aisla los vectores del pad', async () => {
    await db.flush();
    vi.mocked(invoke).mockRejectedValue(new Error('lectura'));
    await expect(db.getDatabase(D.CodingEvent).open()).rejects.toThrow('lectura');
    const first = createBaseRendererOptions();
    first.position.x.value = 10;
    expect(first.rotation2d.x.value).toBe(0);
    expect(createBaseRendererOptions().position.x.value).toBe(0);
  });
});
