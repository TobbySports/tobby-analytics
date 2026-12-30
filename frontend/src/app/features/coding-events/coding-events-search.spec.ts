import { describe, expect, it } from 'vitest';
import { matchesCodingEventQuery, type CodingEventRow } from './coding-events-table.component';

const row: CodingEventRow = {
  id: 'event|ABC-123', codeId: 'code|gol', color: '#2e4580', code: 'Gol local', start: 1000, end: 2000, duration: 1000,
  notes: 'Remate con pierna derecha', tags: 'Primer tiempo, Área', tagIds: ['tag|pt', 'tag|area'],
};

describe('búsqueda de eventos de codificación', () => {
  it('busca texto, ids y elimina diferencias de mayúsculas o tildes', () => {
    expect(matchesCodingEventQuery(row, 'derecha')).toBe(true);
    expect(matchesCodingEventQuery(row, 'ABC-123')).toBe(true);
    expect(matchesCodingEventQuery(row, 'area')).toBe(true);
  });

  it('admite filtros de campo, frases y varios términos AND', () => {
    expect(matchesCodingEventQuery(row, 'code:"Gol local" tag:pt')).toBe(true);
    expect(matchesCodingEventQuery(row, 'id:ABC note:pierna')).toBe(true);
    expect(matchesCodingEventQuery(row, 'code:visitante')).toBe(false);
    expect(matchesCodingEventQuery(row, 'gol inexistente')).toBe(false);
  });
});
