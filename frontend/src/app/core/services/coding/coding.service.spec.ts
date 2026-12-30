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
import { CodingPadService } from './coding-pad.service';
import { DuplicateCodingImportError } from './coding-import';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const ref = { workspaceId: 'ws', _id: 'timeline-1' };

/** `invoke` con el almacenamiento local en memoria: por ahí pasa el registro de recuperación antes de escribir el proyecto. */
function answer(other: (command: string) => unknown = () => undefined): void {
  const local = new Map<string, unknown>();
  vi.mocked(invoke).mockImplementation(async (command, args: any) => {
    if (command === 'local_storage_get') return structuredClone(local.get(args.id) ?? null);
    if (command === 'local_storage_put') return void local.set(args.id, structuredClone(args.data));
    if (command === 'local_storage_remove') return void local.delete(args.id);
    return other(command);
  });
}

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

  it('un cambio de este equipo lleva la fecha de ahora; uno de un celular conserva la suya y avisa su origen', async () => {
    const origins: (string | null)[] = [];
    elements.changes$.subscribe(({ origin }) => origins.push(origin));
    service.addCode('Pase');
    service.startRecording(service.codes()[0]._id, 100);
    service.finishRecording(500);
    const event = service.events()[0];
    vi.spyOn(Date, 'now').mockReturnValue(9_000_000);
    service.setEventInterval(event._id, 200, 750);
    expect(service.events()[0].dateUpdate).toBe(9_000_000);
    elements.save('ws', [{ ...service.events()[0], endTime: 800, dateUpdate: 42 }], [], null, 'tel-1');
    expect(service.events()[0]).toMatchObject({ endTime: 800, dateUpdate: 42 });
    expect(origins.at(-1)).toBe('tel-1');
    // Deshacer cuenta como cambio de este equipo.
    await TestBed.inject(UndoRedoService).undo();
    expect(origins.at(-1)).toBeNull();
    vi.restoreAllMocks();
  });

  it('borrar un código compartido con otra secuencia solo lo quita de esta, y también sus vínculos como destino', () => {
    db.updateMany(D.Timeline, ['timeline-2'], [{}]);
    service.addCode('Ataque');
    service.addCode('Defensa');
    const [ataque, defensa] = service.codes();
    // «Ataque» también está en otra secuencia, con un evento allí.
    elements.save('ws', [{ ...ataque, timelineIds: ['timeline-1', 'timeline-2'] }], [], null);
    service.record(ataque._id, 5000);
    const otherEvent = { ...service.events()[0], _id: 'coding-event|otra', timelineId: 'timeline-2' };
    elements.save('ws', [otherEvent], [], null);
    // Un vínculo absoluto donde «Ataque» es el destino.
    const link = createCodingLink({ options: { sourceId: { selected: defensa._id }, destinationId: { selected: ataque._id } } }, ref);
    elements.save('ws', [link], [], null);
    service.removeCodes([ataque._id]);
    expect(service.codes().map((c) => c.name)).toEqual(['Defensa']);
    expect(service.events()).toEqual([]);
    expect(service.links()).toEqual([]);
    // En la otra secuencia el código sigue y su evento no queda apuntando a un código inexistente.
    const kept = db.getById(D.CodingCode, ataque._id)!;
    expect(kept.timelineIds).toEqual(['timeline-2']);
    expect(db.getById(D.CodingEvent, 'coding-event|otra')).not.toBeNull();
  });

  it('el panel de codificación tampoco borra un código compartido, y Convertir no repite el número', () => {
    const pad = TestBed.inject(CodingPadService);
    db.updateMany(D.Timeline, ['timeline-2'], [{}]);
    const a = pad.addCode('A');
    pad.addCode('B');
    pad.addCode('C');
    const shared = service.codes().find((c) => c._id === a)!;
    elements.save('ws', [{ ...shared, timelineIds: ['timeline-1', 'timeline-2'] }], [], null);
    pad.remove([a]);
    expect(service.codes().map((c) => c.name)).toEqual(['B', 'C']);
    expect(db.getById(D.CodingCode, a)!.timelineIds).toEqual(['timeline-2']);
    // Convertir una etiqueta en código: el número sale del más alto + 1, no de la cantidad.
    const tag = pad.addTag('Presión');
    const converted = pad.convert(tag, D.CodingCode);
    const orders = service.codes().map((c) => c.order);
    expect(new Set(orders).size).toBe(orders.length);
    expect(service.codes().find((c) => c._id === converted)!.order).toBe(Math.max(...orders));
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
    answer(command => command === 'read_coding_file' ? file : undefined);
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
    let full = true;
    answer((command) => { if (full && command === 'workspace_db_apply') throw new Error('disco lleno'); });
    service.addCode('Pase');
    await expect(db.flush()).rejects.toThrow('disco lleno');
    full = false;
    await db.flush();
    expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === 'workspace_db_apply').at(-1)?.[1]).toMatchObject({
      changes: [{ document: { name: 'Pase' } }],
    });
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

  it('fusiona los eventos superpuestos de cada código en uno (como Metrica), en un paso de deshacer', async () => {
    service.addCode('Pase');
    service.addCode('Tiro');
    const [pase, tiro] = service.codes();
    service.record(pase._id, 2000, 1000);
    service.record(pase._id, 3000, 1500); // pisa al anterior
    service.record(pase._id, 3500, 2900); // pisa al anterior (encadenado)
    service.record(pase._id, 6000, 5000); // aparte
    service.record(tiro._id, 1800, 1200); // otro código: no se toca
    expect(service.mergeOverlappingEvents()).toBe(2);
    expect(service.events().filter((e) => e.codeId === pase._id).map((e) => [e.startTime, e.endTime])).toEqual([[1000, 3500], [5000, 6000]]);
    expect(service.events().filter((e) => e.codeId === tiro._id)).toHaveLength(1);
    await TestBed.inject(UndoRedoService).undo();
    expect(service.events()).toHaveLength(5);
    await db.flush();
  });

  it('mover eventos a la fila de otro código cambia su código en un solo paso', async () => {
    service.addCode('Pase');
    service.addCode('Tiro');
    const [pase, tiro] = service.codes();
    service.record(pase._id, 2000, 1000);
    service.record(pase._id, 4000, 3000);
    const ids = service.events().map((e) => e._id);
    expect(service.moveEvents(ids.map((id, i) => ({ id, startTime: 1500 + i * 2000, endTime: 2500 + i * 2000, codeId: tiro._id })))).toBe(2);
    expect(service.events().map((e) => [e.codeId, e.startTime])).toEqual([[tiro._id, 1500], [tiro._id, 3500]]);
    await TestBed.inject(UndoRedoService).undo();
    expect(service.events().map((e) => [e.codeId, e.startTime])).toEqual([[pase._id, 1000], [pase._id, 3000]]);
    await db.flush();
  });

  it('recortar varios eventos no corre su momento, y una tecla repetida se deshace de una vez', async () => {
    service.addCode('Pase');
    const [pase] = service.codes();
    service.record(pase._id, 2000, 1000);
    service.record(pase._id, 4000, 3000);
    const before = service.events().map((e) => [e._id, e.startTime, e.endTime, e.eventTime] as const);
    for (const less of [40, 80, 120]) service.moveEvents(before.map(([id, startTime, endTime]) => ({ id, startTime, endTime: endTime + less })), false, 'teclas|1');
    expect(service.events().map((e) => [e.endTime, e.eventTime])).toEqual(before.map(([, , end, at]) => [end + 120, at]));
    await TestBed.inject(UndoRedoService).undo();
    expect(service.events().map((e) => [e.startTime, e.endTime])).toEqual(before.map(([, start, end]) => [start, end]));
    await db.flush();
  });

  it('el código fusionado queda debajo del último de origen y los números no se repiten', async () => {
    service.addCode('Pase');
    service.addCode('Tiro');
    service.addCode('Gol');
    const [pase, tiro] = service.codes();
    service.duplicateCodes([pase._id]);
    expect(service.codes().map((c) => c.originalOrder)).toEqual([0, 3, 1, 2]);
    service.record(pase._id, 2000, 1000);
    service.record(tiro._id, 3000, 2100);
    vi.mocked(invoke).mockImplementation(async command => command === 'merge_coding_sequences' ? [[0, 1]] : undefined);
    expect(await service.mergeSequencesFromEvents(service.events().map((e) => e._id), { ordered: true, strict: true }, { maxGap: null, interruptOnForeignEvent: false })).toBe(1);
    expect(service.codes().map((c) => c.name)).toEqual(['Pase', 'Pase copia', 'Tiro', 'Pase + Tiro', 'Gol']);
    expect(service.codes()[3].originalOrder).toBe(4);
    service.reassignCodeOrder();
    expect(service.codes().map((c) => c.originalOrder)).toEqual([0, 1, 2, 3, 4]);
    await db.flush();
  });

  it('dividir en la aguja parte los eventos elegidos que están ahí, en un paso de deshacer', async () => {
    service.addCode('Pase');
    const code = service.codes()[0]._id;
    const record = (from: number, to: number) => { service.startRecording(code, from); service.finishRecording(to); return service.events().find((e) => e.startTime === from)!._id; };
    const [cut, other] = [record(1000, 5000), record(6000, 8000)];
    const [right] = service.splitEvents([cut, other], 2000);
    const intervals = () => service.events().map((e) => [e.startTime, e.endTime]).sort((a, b) => a[0] - b[0]);
    expect(intervals()).toEqual([[1000, 2000], [2000, 5000], [6000, 8000]]);
    expect(service.events().find((e) => e._id === right)).toMatchObject({ codeId: code, startTime: 2000, endTime: 5000 });
    await TestBed.inject(UndoRedoService).undo();
    expect(intervals()).toEqual([[1000, 5000], [6000, 8000]]);
  });

  it('siguiente/anterior evento como Metrica: por inicio desde la aguja, y entre los elegidos dando la vuelta', async () => {
    service.addCode('Pase');
    const code = service.codes()[0]._id;
    for (const [start, end] of [[1000, 2000], [5000, 6000], [9000, 10000]]) service.record(code, end, start);
    const [a, b, c] = service.events().map((e) => e._id);
    expect(service.adjacentEvent('next', 3000)?._id).toBe(b);
    expect(service.eventIdPlayed()).toBe(b);
    expect(service.selectedEventIds()).toEqual([b]);
    expect(service.adjacentEvent('next', 5000)?._id).toBe(c);
    expect(service.adjacentEvent('next', 9000)?._id).toBe(a); // da la vuelta
    expect(service.adjacentEvent('previous', 1000)?._id).toBe(c);
    service.selectEvents([a, c]);
    service.setEventIdPlayed(a);
    expect(service.adjacentEvent('next', 0)?._id).toBe(c); // entre los elegidos
    expect(service.adjacentEvent('next', 0)?._id).toBe(a);
    await db.flush();
  });

  it('exportar eventos como video: un tramo de la secuencia por evento, sin guardarlo', async () => {
    db.updateMany(D.Timeline, [ref._id], [{ start: 0, end: 60_000, startOffset: 0, endOffset: 0, name: 'Partido',
      medias: [{ type: 'video', video: { filePath: 'videos/p.mp4' } }] } as any]);
    service.addCode('Gol');
    const code = service.codes()[0]._id;
    service.record(code, 8000, 6000);
    const built = service.eventExportTimelines(service.events().map((e) => e._id))!;
    expect(built.title).toBe('Gol');
    expect(built.sourceTimelineId).toBe(ref._id);
    expect(built.timelines.map((t) => [t.name, t.startOffset, t.endOffset])).toEqual([['Gol - 1', 6000, 52_000]]);
    expect(db.getAll(D.Timeline)).toHaveLength(1);
    await db.flush();
  });

  it('añadir evento en la aguja: dura al menos un cuadro', async () => {
    service.addCode('Pase');
    const id = service.addEventAt(service.codes()[0]._id, 1000);
    const event = service.events().find((e) => e._id === id)!;
    expect(event.endTime - event.startTime).toBeGreaterThanOrEqual(40);
    await db.flush();
  });
});
