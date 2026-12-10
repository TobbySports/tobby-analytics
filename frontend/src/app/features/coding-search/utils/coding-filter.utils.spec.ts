import { describe, expect, it } from 'vitest';
import { DefaultCodingFilters, filterCodingEvents, hasActiveCodingFilter, type CodingFilters } from './coding-filter.utils';

const event = (id: string, codeId: string, tagIds: string[], notes = '', importId: string | null = null) =>
  ({ _id: id, codeId, tagIds, eventTime: 0, importId, options: { notes: { text: notes } } });
const events = [
  event('e1', 'gol', ['pt', 'area'], 'Remate de cabeza', 'xml'),
  event('e2', 'gol', ['st'], 'Contra'),
  event('e3', 'falta', ['pt'], 'Tarjeta amarilla'),
];
const context = {
  codesById: new Map([['gol', { name: 'Gol local' }], ['falta', { name: 'Falta' }]]),
  tagsById: new Map([['pt', { name: 'Primer tiempo', groupId: 'tiempo' }], ['st', { name: 'Segundo tiempo', groupId: 'tiempo' }], ['area', { name: 'Área', groupId: null }]]),
  tagGroupsById: new Map([['tiempo', { name: 'Periodo' }]]),
};
const ids = (filters: Partial<CodingFilters>) => filterCodingEvents(events, { ...DefaultCodingFilters, enabled: true, ...filters }, context).map((e) => e._id);

describe('filtros de codificación (como la referencia)', () => {
  it('apagado o sin nada elegido no filtra', () => {
    expect(hasActiveCodingFilter({ ...DefaultCodingFilters, codeIds: ['gol'] })).toBe(false);
    expect(ids({})).toEqual(['e1', 'e2', 'e3']);
  });

  it('por id: código, importación y evento por pertenencia; las etiquetas tienen que estar todas', () => {
    expect(ids({ codeIds: ['gol'] })).toEqual(['e1', 'e2']);
    expect(ids({ tagIds: ['pt'] })).toEqual(['e1', 'e3']);
    expect(ids({ tagIds: ['pt', 'area'] })).toEqual(['e1']);
    expect(ids({ importIds: ['xml'] })).toEqual(['e1']);
    expect(ids({ eventIds: ['e3'] })).toEqual(['e3']);
  });

  it('por texto en los campos elegidos (código, etiqueta y su grupo, notas), sin distinguir mayúsculas', () => {
    expect(ids({ searchString: 'gol' })).toEqual(['e1', 'e2']);
    expect(ids({ searchString: 'PERIODO' })).toEqual(['e1', 'e2', 'e3']);
    expect(ids({ searchString: 'amarilla' })).toEqual(['e3']);
    expect(ids({ searchString: 'amarilla', searchByNotes: false })).toEqual([]);
    expect(ids({ searchString: 'gol', searchByCode: false, searchByTag: false, searchByNotes: false })).toEqual([]);
    expect(ids({ searchString: 'tiempo', codeIds: ['falta'] })).toEqual(['e3']);
  });
});
