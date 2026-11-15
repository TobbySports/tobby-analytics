import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { vi } from 'vitest';
import { DatabaseType as D } from '../../models/database/database-type.model';
import { DatabaseService } from '../database/database-service/database.service';
import { WorkspaceDatabases } from '../database/workspace-databases';
import { UndoRedoService } from '../undo-redo.service';
import { buildCodingCsv, buildCodingTemplate, buildCodingXml, normalizeColorToHex, parseCodingTemplate } from './coding-export';
import { CodingService } from './coding.service';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const ref = { workspaceId: 'ws', _id: 'timeline-1' };

describe('Exportar e importar codificación (como Metrica)', () => {
  let db: WorkspaceDatabases;
  let service: CodingService;
  let written: Record<string, string>;
  const idOf = (name: string) => service.codes().find((code) => code.name === name)!._id;
  const data = () => ({ events: service.events(), codes: service.codes(), tags: service.tags(), tagGroups: db.getAll(D.CodingTagGroup) });

  beforeEach(() => {
    written = {};
    vi.mocked(invoke).mockReset().mockImplementation((async (command: string, rawArgs?: unknown) => {
      const args = rawArgs as Record<string, string>;
      if (command === 'write_text_file') { written[args['path']] = args['content']; return undefined; }
      if (command === 'read_text_file') return written[args['path']];
      return undefined;
    }) as never);
    db = new WorkspaceDatabases('ws', 'Local', '/proyecto/local.tobbyworkspace');
    TestBed.configureTestingModule({ providers: [{ provide: DatabaseService, useValue: { get: () => db } }] });
    db.updateMany(D.Timeline, [ref._id], [{}]);
    service = TestBed.inject(CodingService);
    service.selectTimeline(ref);
    service.addCode('Tiro & <gol>');
    service.addCode('Pase');
    service.addTag('Derecha');
    service.record(idOf('Pase'), 2000, 1000);
    service.pressTag(service.tags()[0]._id);
    service.record(idOf('Pase'), 3000, 1500);
    service.record(idOf('Tiro & <gol>'), 9000, 9000);
  });
  afterEach(() => db.flush());

  it('XML: eventos ordenados, etiquetas, códigos con color y texto escapado', () => {
    const xml = buildCodingXml(data());
    expect(xml.startsWith('<file>\n  <ALL_INSTANCES>\n    <instance>\n      <ID>1</ID>\n      <start>1</start>\n      <end>2</end>\n      <code>Pase</code>')).toBe(true);
    // El segundo Pase empezaba en 1,5 s, antes de que terminara el anterior (2 s): pasa a 2,1 s.
    expect(xml).toContain('<start>2.1</start>');
    expect(xml).toContain('<label>\n        <text>Derecha</text>\n      </label>');
    // Un evento sin duración dura medio segundo.
    expect(xml).toMatch(/<start>9<\/start>\s*<end>9.5<\/end>/);
    expect(xml).toContain('<code>Tiro &amp; &lt;gol&gt;</code>');
    // Los códigos van con su color en 0..65535 (azul por defecto #2e4580).
    expect(xml).toContain(`<R>${parseInt('2e', 16) / 255 * 65535}</R>`);
    expect(xml.endsWith('  </ROWS>\n</file>')).toBe(true);
  });

  it('XML vacío: secciones sin contenido', () => {
    expect(buildCodingXml({ events: [], codes: [], tags: [], tagGroups: [] })).toBe('<file>\n  <ALL_INSTANCES/>\n  <ROWS/>\n</file>');
  });

  it('CSV: una fila por código con totales por etiqueta y una fila final', () => {
    const rows = buildCodingCsv(data()).split('\n');
    expect(rows[0]).toBe('Code,Total,Derecha');
    expect(rows[1]).toBe('Tiro & <gol>,1,0');
    expect(rows[2]).toBe('Pase,2,1');
    expect(rows[3]).toBe(',3,1');
    // Las comas y los saltos de línea de los nombres se cambian por guiones.
    service.addCode('A,B\nC');
    expect(buildCodingCsv(data()).split('\n')).toContain('A-B-C,0,0');
  });

  it('el color se entiende en hex, con alfa, rgb y rgba', () => {
    expect([normalizeColorToHex('#2E4580'), normalizeColorToHex('#2e458080'), normalizeColorToHex('rgb(46, 69, 128)'), normalizeColorToHex('rgba(46,69,128,0.5)'), normalizeColorToHex('rojo')])
      .toEqual(['#2e4580', '#2e4580', '#2e4580', '#2e4580', null]);
  });

  it('exportar XML y CSV escribe el archivo con el contenido y devuelve cuántos eventos', async () => {
    expect(await service.exportXml('/salida/sesion.xml')).toBe(3);
    expect(await service.exportCsv('/salida/sesion.csv')).toBe(3);
    expect(written['/salida/sesion.xml']).toBe(buildCodingXml(data()));
    expect(written['/salida/sesion.csv']).toBe(buildCodingCsv(data()));
  });

  it('la plantilla lleva códigos y etiquetas sin eventos, y al cargarla en otra secuencia no repite lo que ya hay', async () => {
    service.linkTag(idOf('Pase'), service.tags()[0]._id, true);
    expect(await service.exportTemplate('/salida/liga.coding')).toBe(2);
    const template = parseCodingTemplate(written['/salida/liga.coding']);
    expect(template.codes.map((c) => c.name)).toEqual(['Tiro & <gol>', 'Pase']);
    expect(template.links).toHaveLength(1);

    const other = { workspaceId: 'ws', _id: 'timeline-2' };
    db.updateMany(D.Timeline, [other._id], [{}]);
    service.selectTimeline(other);
    service.addCode('Pase');
    const added = await service.importTemplate('/salida/liga.coding');
    // Pase ya existía: se agrega el otro código, la etiqueta y el vínculo.
    expect(added).toBe(3);
    expect(service.codes().map((c) => [c.name, c.order])).toEqual([['Pase', 0], ['Tiro & <gol>', 1]]);
    expect(service.tags().map((t) => t.name)).toEqual(['Derecha']);
    expect(service.links()).toHaveLength(1);
    expect(service.events()).toHaveLength(0);
    // Cargarla otra vez no agrega nada y los ids son de esta secuencia.
    expect(await service.importTemplate('/salida/liga.coding')).toBe(0);
    expect(service.codes()).toHaveLength(2);
    // Un solo paso de deshacer.
    await TestBed.inject(UndoRedoService).undo();
    expect(service.codes().map((c) => c.name)).toEqual(['Pase']);
  });

  it('una plantilla dañada da un error claro', async () => {
    written['/salida/mala.coding'] = '{no es json';
    await expect(service.importTemplate('/salida/mala.coding')).rejects.toThrow('no es un archivo válido');
    expect(() => parseCodingTemplate('{"version":1}')).toThrow('no tiene códigos');
    expect(buildCodingTemplate({ codes: [], tagGroups: [], tags: [], statics: [], links: [] })).toContain('"version": 1');
  });
});
