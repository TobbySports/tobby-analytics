import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { vi } from 'vitest';
import { DatabaseType as D } from '../../models/database/database-type.model';
import { DatabaseService } from '../database/database-service/database.service';
import { WorkspaceDatabases } from '../database/workspace-databases';
import { UndoRedoService } from '../undo-redo.service';
import { CodingService } from './coding.service';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const ref = { workspaceId: 'ws', _id: 'timeline-1' };

describe('Códigos y eventos desde la línea de tiempo (como Metrica)', () => {
  let db: WorkspaceDatabases;
  let service: CodingService;
  const names = () => service.codes().map((code) => code.name);
  const idOf = (name: string) => service.codes().find((code) => code.name === name)!._id;
  const eventsOf = (name: string) => service.events().filter((event) => event.codeId === idOf(name));

  beforeEach(() => {
    vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
    db = new WorkspaceDatabases('ws', 'Local', '/proyecto/local.tobbyworkspace');
    TestBed.configureTestingModule({ providers: [{ provide: DatabaseService, useValue: { get: () => db } }] });
    db.updateMany(D.Timeline, [ref._id], [{}]);
    service = TestBed.inject(CodingService);
    service.selectTimeline(ref);
    service.addCode('Tiro');
    service.addCode('Pase');
    service.addCode('Falta');
    service.record(idOf('Pase'), 2000, 1000);
    service.record(idOf('Pase'), 5000, 4000);
    service.record(idOf('Falta'), 9000, 8000);
  });
  afterEach(() => db.flush());

  it('crea códigos arriba, abajo o al final y renombra', () => {
    service.addCodeAt('Gol', 0);
    service.addCodeAt('Saque', 2);
    service.addCodeAt('Fin');
    expect(names()).toEqual(['Gol', 'Tiro', 'Saque', 'Pase', 'Falta', 'Fin']);
    service.renameCode(idOf('Saque'), '  Saque de banda ');
    expect(names()[2]).toBe('Saque de banda');
    expect((service.codes()[2].options as Record<string, any>)['name'].text).toBe('Saque de banda');
  });

  it('duplica cada código justo debajo, sin sus eventos, y se deshace de una vez', async () => {
    const copies = service.duplicateCodes([idOf('Tiro'), idOf('Falta')]);
    expect(copies).toHaveLength(2);
    expect(names()).toEqual(['Tiro', 'Tiro copia', 'Pase', 'Falta', 'Falta copia']);
    expect(service.events()).toHaveLength(3);
    await TestBed.inject(UndoRedoService).undo();
    expect(names()).toEqual(['Tiro', 'Pase', 'Falta']);
  });

  it('elimina códigos con sus eventos y deja el orden sin huecos', async () => {
    service.selectEvents(service.events().map((event) => event._id));
    expect(service.removeCodes([idOf('Pase')])).toBe(1);
    expect(names()).toEqual(['Tiro', 'Falta']);
    expect(service.codes().map((code) => code.order)).toEqual([0, 1]);
    expect(service.events()).toHaveLength(1);
    expect(service.selectedEventIds()).toHaveLength(1);
    await TestBed.inject(UndoRedoService).undo();
    expect(names()).toEqual(['Tiro', 'Pase', 'Falta']);
    expect(service.events()).toHaveLength(3);
  });

  it('mueve al principio o al final, y ordena por nombre, eventos y color; luego vuelve al original', () => {
    service.moveCodes([idOf('Falta')], 'top');
    expect(names()).toEqual(['Falta', 'Tiro', 'Pase']);
    service.moveCodes([idOf('Falta'), idOf('Tiro')], 'bottom');
    expect(names()).toEqual(['Pase', 'Falta', 'Tiro']);
    service.sortCodes('name', 'asc');
    expect(names()).toEqual(['Falta', 'Pase', 'Tiro']);
    service.sortCodes('name', 'desc');
    expect(names()).toEqual(['Tiro', 'Pase', 'Falta']);
    service.sortCodes('events', 'desc');
    expect(names()).toEqual(['Pase', 'Falta', 'Tiro']);
    service.resetCodeOrder();
    expect(names()).toEqual(['Tiro', 'Pase', 'Falta']);
  });

  it('sincroniza los eventos elegidos con la aguja manteniendo la distancia entre ellos', () => {
    const [a, b] = eventsOf('Pase');
    service.selectEvents([a._id, b._id]);
    expect(service.syncEventsToTime(10_000)).toBe(2);
    const [x, y] = eventsOf('Pase');
    expect([x.startTime, x.endTime, y.startTime, y.endTime]).toEqual([10_000, 11_000, 13_000, 14_000]);
    // Con referencia: el segundo es el que queda en la aguja.
    service.syncEventsToTime(20_000, y._id);
    expect(eventsOf('Pase').map((e) => e.startTime)).toEqual([17_000, 20_000]);
    // Nunca antes del inicio.
    service.syncEventsToTime(0, y._id);
    expect(eventsOf('Pase').map((e) => e.startTime)).toEqual([0, 3_000]);
  });

  it('pone el inicio o el fin de varios eventos y, si se cruzan, el otro borde se corre un cuadro (como la referencia)', () => {
    const ids = eventsOf('Pase').map((e) => e._id);
    expect(service.setEventsEdges(ids, 500, null)).toBe(2);
    expect(eventsOf('Pase').map((e) => [e.startTime, e.endTime])).toEqual([[500, 2000], [500, 5000]]);
    // El fin antes del inicio: el inicio retrocede un cuadro (40 ms a 25 fps).
    expect(service.setEventsEdges(ids, null, 400)).toBe(2);
    expect(eventsOf('Pase').map((e) => [e.startTime, e.endTime])).toEqual([[360, 400], [360, 400]]);
    // El inicio después del fin: el fin pasa a un cuadro después.
    expect(service.setEventsEdges(ids, 9000, null)).toBe(2);
    expect(eventsOf('Pase').map((e) => [e.startTime, e.endTime])).toEqual([[9000, 9040], [9000, 9040]]);
    // El momento del evento solo se mueve si queda fuera: pasa al punto medio.
    expect(eventsOf('Pase')[0].eventTime).toBe(9020);
  });

  it('la selección de códigos se limpia al cambiar de secuencia', () => {
    service.selectCodes([idOf('Tiro')]);
    expect(service.selectedCodeIds()).toHaveLength(1);
    service.selectTimeline(null);
    expect(service.selectedCodeIds()).toEqual([]);
  });
});
