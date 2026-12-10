import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { SortDirection } from '../../../core/components/table/models/table.model';
import { InterSetOperator, SearchExpressionKind, SearchTermType, SetOperator } from '../../../core/models/coding/search-query.model';
import { executeExplorerSearch, type ExplorerAggregateData, type ExplorerEvent } from './explorer-data';
import { ExplorerResults, filterExplorerResultEvents, formatDynamicTime } from './explorer-results';
import { expressionToTokens, getSearchBarState, SearchBarTokenKind, tokensToExpression } from './search-bar-tokens';
import { ExplorerSearchQuery } from './search-query';

const code = (name: string) => ({ type: SearchTermType.Code, value: name });
const tag = (name: string) => ({ type: SearchTermType.Tag, value: name });

describe('Explorador: fichas de búsqueda (como la referencia)', () => {
  it('TODOS Córner Y (UNO Tiro O NINGUNO Defensa) se arma y se traduce ida y vuelta', () => {
    const q = new ExplorerSearchQuery();
    expect(q.searchBarState()).toEqual({ canAddSet: true, canAddInterOp: false, canAddGroup: false });
    q.addSetOperator(SetOperator.All);
    q.addTermToLastSet(code('Córner'));
    q.addInterSetOperator(InterSetOperator.And);
    q.addSetOperator(SetOperator.One);
    q.addTermToLastSet(code('Tiro'));
    q.addInterSetOperator(InterSetOperator.Or);
    q.addSetOperator(SetOperator.None);
    q.addTermToLastSet(tag('Defensa'));
    expect(q.searchBarState().canAddGroup).toBe(true);
    expect(q.createGroup()).toBe(true);
    const kinds = q.tokens().map((t) => t.kind);
    expect(kinds).toEqual(['set', 'inter-op', 'group-start', 'set', 'inter-op', 'set', 'group-end']);
    const expression = q.expression()!;
    expect(expression.kind).toBe(SearchExpressionKind.Group);
    // Ida y vuelta (al cargar una sesión).
    expect(tokensToExpression(expressionToTokens(expression))).toEqual(expression);
  });

  it('un conjunto vacío no cuenta y sólo se agrega tras un operador', () => {
    const q = new ExplorerSearchQuery();
    q.addSetOperator(SetOperator.All);
    expect(q.expression()).toBeNull();
    expect(getSearchBarState(q.tokens())).toEqual({ canAddSet: false, canAddInterOp: false, canAddGroup: false });
    q.addSetOperator(SetOperator.One);
    expect(q.tokens()).toHaveLength(1);
  });

  it('× de un término: si el conjunto queda vacío y hay otro, se va con su operador', () => {
    const q = new ExplorerSearchQuery();
    q.addSetOperator(SetOperator.All);
    q.addTermToLastSet(code('A'));
    q.addInterSetOperator(InterSetOperator.Or);
    q.addSetOperator(SetOperator.All);
    q.addTermToLastSet(code('B'));
    q.removeTerm(2, 0);
    expect(q.tokens()).toEqual([{ kind: SearchBarTokenKind.Set, operator: SetOperator.All, terms: [code('A')] }]);
  });

  it('DESDE/HASTA: uno de cada por conjunto; arrastrar el minuto es un solo paso de deshacer', async () => {
    const q = new ExplorerSearchQuery();
    const at = q.addTimeTermToCurrentSet({ type: SearchTermType.TimeFrom, value: 0 })!;
    expect(q.addTimeTermToCurrentSet({ type: SearchTermType.TimeFrom, value: 5 })).toBeNull();
    for (const minute of [10, 20, 30]) q.setTimeTermMinutes(at.setIdx, at.termIdx, minute, true);
    q.setTimeTermMinutes(at.setIdx, at.termIdx, 45, false);
    expect((q.tokens()[0] as any).terms[0].value).toBe(45);
    await q.undo();
    expect((q.tokens()[0] as any).terms[0].value).toBe(0);
    await q.redo();
    expect((q.tokens()[0] as any).terms[0].value).toBe(45);
    q.setTimeTermType(at.setIdx, at.termIdx, SearchTermType.TimeUntil);
    expect((q.tokens()[0] as any).terms[0]).toEqual({ type: SearchTermType.TimeUntil, value: 45 });
  });
});

const data = (): ExplorerAggregateData => ({
  timelines: new Map([['tl1', { _id: 'tl1', workspaceId: 'ws1', name: 'Partido 1' } as any], ['tl2', { _id: 'tl2', workspaceId: 'ws2', name: 'Partido 2' } as any]]),
  codes: new Map([['c1', { _id: 'c1', name: 'Córner', options: { color: { color: '#f00' } } } as any], ['c2', { _id: 'c2', name: 'Córner largo', options: { color: { color: '#0f0' } } } as any]]),
  tags: new Map([['t1', { _id: 't1', name: 'Primer tiempo', groupId: 'g1' } as any]]),
  tagGroups: new Map([['g1', { _id: 'g1', name: 'Periodo' } as any]]),
  events: new Map<string, ExplorerEvent>([
    ['e1', { _id: 'e1', workspaceId: 'ws1', timelineId: 'tl1', codeId: 'c1', tagIds: ['t1'], startTime: 60000, eventTime: 65000, endTime: 70000, options: { notes: { text: 'presión alta' } } } as any],
    ['e2', { _id: 'e2', workspaceId: 'ws2', timelineId: 'tl2', codeId: 'c2', tagIds: [], startTime: 3000, eventTime: 4000, endTime: 9000, options: { notes: { text: '' } } } as any],
    ['e3', { _id: 'e3', workspaceId: 'ws2', timelineId: 'tl2', codeId: 'c1', tagIds: [], startTime: 600000, eventTime: 601000, endTime: 611000, options: { notes: { text: 'Clip 11' } } } as any],
  ]),
});

describe('Explorador: búsqueda y resultados (como la referencia)', () => {
  it('los nombres de código se comparan enteros (Córner no trae Córner largo); las notas por contenido', () => {
    const d = data();
    expect(executeExplorerSearch(null, d).map((e) => e._id)).toEqual(['e1', 'e2', 'e3']);
    expect(executeExplorerSearch({ kind: SearchExpressionKind.Set, operator: SetOperator.All, terms: [code('córner')] }, d).map((e) => e._id)).toEqual(['e1', 'e3']);
    expect(executeExplorerSearch({ kind: SearchExpressionKind.Set, operator: SetOperator.All, terms: [{ type: SearchTermType.Note, value: 'presión' }] }, d).map((e) => e._id)).toEqual(['e1']);
    expect(executeExplorerSearch({ kind: SearchExpressionKind.Set, operator: SetOperator.All, terms: [{ type: SearchTermType.TimeFrom, value: 5 }] }, d).map((e) => e._id)).toEqual(['e3']);
  });

  it('filtro rápido por texto y por tiempo escrito como «1m 5s»', () => {
    const d = data();
    const names = new Map([['ws1', 'Liga'], ['ws2', 'Copa']]);
    expect(formatDynamicTime(65000)).toBe('1m 5s');
    expect(filterExplorerResultEvents([...d.events.values()], d, names, 'copa').map((e) => e._id)).toEqual(['e2', 'e3']);
    expect(filterExplorerResultEvents([...d.events.values()], d, names, '1m 5s').map((e) => e._id)).toEqual(['e1']);
  });

  it('orden, páginas, resumen y selección que se conserva entre consultas', () => {
    const d = data();
    const matched = signal<readonly ExplorerEvent[]>([...d.events.values()]);
    const filter = signal('');
    const results = new ExplorerResults(matched, signal(d), signal(new Map([['ws1', 'Liga'], ['ws2', 'Copa']])), filter);
    expect(results.summary()).toMatchObject({ events: 3, sequences: 2, workspaces: 2, isFiltered: false });
    results.setSort('duration', SortDirection.Descendent);
    expect(results.orderedEventIds()).toEqual(['e3', 'e1', 'e2']);
    results.setPageSize(2);
    expect([results.pageCount(), results.rows().map((r) => r._id)]).toEqual([2, ['e3', 'e1']]);
    results.nextPage();
    expect(results.rows().map((r) => r._id)).toEqual(['e2']);
    expect(results.rows()[0]).toMatchObject({ codeName: 'Córner largo', workspaceName: 'Copa', codingSequenceName: 'Partido 2', duration: 6000 });
    results.selectAll();
    filter.set('liga');
    expect(results.summary()).toMatchObject({ filteredEvents: 1, filteredSequences: 1, filteredWorkspaces: 1, isFiltered: true });
    results.deselectMany(results.orderedEventIds());
    expect([...results.selection()].sort()).toEqual(['e2', 'e3']);
    results.clearSelection();
    expect(results.selection().size).toBe(0);
  });
});
