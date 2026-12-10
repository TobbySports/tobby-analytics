import { computed, signal, type Signal } from '@angular/core';
import { SortDirection } from '../../../core/components/table/models/table.model';
import { compareNaturalSortKeys, naturalSortKey } from '../../../core/utils/natural-compare.utils';
import type { ExplorerAggregateData, ExplorerEvent } from './explorer-data';

// Resultados del Explorador, como la referencia (ResultsTableHandler y sus
// utilidades): orden por columna (natural en textos), filtro rápido sobre las
// filas, resumen, páginas y selección que se conserva entre consultas.

/** Una fila de la tabla de resultados. */
export interface ExplorerResultRow {
  _id: string;
  workspaceId: string;
  workspaceName: string;
  codingSequenceName: string;
  codeName: string;
  codeColor: string;
  tags: string[];
  duration: number;
  startTime: number;
  eventTime: number;
  endTime: number;
  notes: string;
}

export type ExplorerSortColumn = keyof ExplorerResultRow | 'codeColor';

export interface ExplorerResultsSummary {
  events: number;
  sequences: number;
  workspaces: number;
  filteredEvents: number;
  filteredSequences: number;
  filteredWorkspaces: number;
  isFiltered: boolean;
}

/** Filas por página que ofrece la referencia. */
export const ExplorerPageSizes = [10, 25, 50, 100] as const;

const codeColor = (code: { options?: Record<string, any> } | undefined) => String(code?.options?.['color']?.color ?? '');

function tagNames(event: ExplorerEvent, data: ExplorerAggregateData): string[] {
  return (event.tagIds ?? []).map((id) => data.tags.get(id)?.name).filter((name): name is string => !!name);
}

export function buildRowFromEvent(event: ExplorerEvent, data: ExplorerAggregateData, workspaceNames: ReadonlyMap<string, string>): ExplorerResultRow {
  const timeline = data.timelines.get(event.timelineId);
  const code = data.codes.get(event.codeId);
  return {
    _id: event._id,
    workspaceId: timeline?.workspaceId ?? event.workspaceId,
    workspaceName: workspaceNames.get(timeline?.workspaceId ?? event.workspaceId) ?? '',
    codingSequenceName: timeline?.name ?? '',
    codeName: code?.name ?? '',
    codeColor: codeColor(code),
    tags: tagNames(event, data),
    duration: event.endTime - event.startTime,
    startTime: event.startTime,
    eventTime: event.eventTime,
    endTime: event.endTime,
    notes: event.options?.notes?.text ?? '',
  };
}

function sortValue(event: ExplorerEvent, column: ExplorerSortColumn, data: ExplorerAggregateData, workspaceNames: ReadonlyMap<string, string>): string | number {
  switch (column) {
    case 'startTime': return event.startTime;
    case 'eventTime': return event.eventTime;
    case 'endTime': return event.endTime;
    case 'duration': return event.endTime - event.startTime;
    case 'codeName': return data.codes.get(event.codeId)?.name ?? '';
    case 'codeColor': return codeColor(data.codes.get(event.codeId));
    case 'workspaceName': return workspaceNames.get(event.workspaceId) ?? '';
    case 'workspaceId': return data.timelines.get(event.timelineId)?.workspaceId ?? '';
    case 'codingSequenceName': return data.timelines.get(event.timelineId)?.name ?? '';
    case 'notes': return event.options?.notes?.text ?? '';
    case 'tags': return tagNames(event, data).join(',');
    case '_id': return event._id;
    default: return '';
  }
}

/** Orden por columna; los textos en orden natural («Clip 2» antes que «Clip 11»). Sin dirección, como vienen. */
export function sortExplorerResultEvents(events: readonly ExplorerEvent[], data: ExplorerAggregateData, workspaceNames: ReadonlyMap<string, string>, column: ExplorerSortColumn, direction: SortDirection): ExplorerEvent[] {
  if (direction === SortDirection.Default) return [...events];
  const keyed = events.map((event) => {
    const value = sortValue(event, column, data, workspaceNames);
    return { event, value, key: typeof value === 'string' ? naturalSortKey(value) : null };
  });
  const multiplier = direction === SortDirection.Ascendent ? 1 : -1;
  keyed.sort((a, b) => {
    if (a.key && b.key) return compareNaturalSortKeys(a.key, b.key) * multiplier;
    return a.value > b.value ? multiplier : a.value < b.value ? -multiplier : 0;
  });
  return keyed.map((v) => v.event);
}

/** «1h 2m 3s», como se escriben las horas en el filtro rápido. */
export function formatDynamicTime(ms: number): string {
  if (ms < 0) return '';
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  let result = '';
  if (h > 0) result += `${h}h `;
  if (m > 0 || h > 0) result += `${m}m `;
  if (s > 0 || (h === 0 && m === 0)) result += `${s}s`;
  return result.trim();
}

/** Filtro rápido de los resultados: código, etiquetas, notas, proyecto, secuencia y tiempos (en ms o «1m 30s»). */
export function filterExplorerResultEvents(events: readonly ExplorerEvent[], data: ExplorerAggregateData, workspaceNames: ReadonlyMap<string, string>, query: string): ExplorerEvent[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...events];
  return events.filter((event) => {
    const times = [event.startTime, event.eventTime, event.endTime];
    const haystack = [
      data.codes.get(event.codeId)?.name ?? '', tagNames(event, data).join(' '), event.options?.notes?.text ?? '',
      workspaceNames.get(event.workspaceId) ?? '', data.timelines.get(event.timelineId)?.name ?? '',
      ...times.map(String), ...times.map(formatDynamicTime),
    ].join(' ').toLowerCase();
    return haystack.includes(needle);
  });
}

function counts(events: readonly ExplorerEvent[], data: ExplorerAggregateData | null): { events: number; sequences: number; workspaces: number } {
  const timelines = new Set<string>();
  const workspaces = new Set<string>();
  for (const event of events) {
    const timeline = data?.timelines.get(event.timelineId);
    if (!timeline) continue;
    timelines.add(timeline._id);
    workspaces.add(timeline.workspaceId);
  }
  return { events: events.length, sequences: timelines.size, workspaces: workspaces.size };
}

/**
 * Tabla de resultados: recibe los eventos que encontró la búsqueda y arma el
 * orden, el filtro rápido, la página y la selección.
 */
export class ExplorerResults {
  readonly sort = signal<{ column: ExplorerSortColumn; direction: SortDirection }>({ column: 'eventTime', direction: SortDirection.Default });
  readonly pageIndex = signal(0);
  readonly pageSize = signal<number>(25);
  /** Eventos elegidos (de esta y de otras consultas). */
  readonly selection = signal<ReadonlySet<string>>(new Set());

  /** Eventos de la búsqueda, ordenados. */
  readonly sorted: Signal<ExplorerEvent[]>;
  /** Y filtrados por el filtro rápido. */
  readonly filtered: Signal<ExplorerEvent[]>;
  readonly orderedEventIds: Signal<string[]>;
  readonly pageCount: Signal<number>;
  readonly rows: Signal<ExplorerResultRow[]>;
  readonly summary: Signal<ExplorerResultsSummary>;

  constructor(
    matched: Signal<readonly ExplorerEvent[]>,
    data: Signal<ExplorerAggregateData | null>,
    workspaceNames: Signal<ReadonlyMap<string, string>>,
    filterText: Signal<string>,
  ) {
    this.sorted = computed(() => {
      const aggregate = data();
      const { column, direction } = this.sort();
      return aggregate ? sortExplorerResultEvents(matched(), aggregate, workspaceNames(), column, direction) : [];
    });
    this.filtered = computed(() => {
      const aggregate = data();
      return aggregate ? filterExplorerResultEvents(this.sorted(), aggregate, workspaceNames(), filterText()) : [];
    });
    this.orderedEventIds = computed(() => this.filtered().map((event) => event._id));
    this.pageCount = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize())));
    this.rows = computed(() => {
      const aggregate = data();
      if (!aggregate) return [];
      const index = Math.min(this.pageIndex(), this.pageCount() - 1);
      const start = index * this.pageSize();
      return this.filtered().slice(start, start + this.pageSize()).map((event) => buildRowFromEvent(event, aggregate, workspaceNames()));
    });
    this.summary = computed(() => {
      const totals = counts(matched(), data());
      const isFiltered = filterText().trim().length > 0;
      const filtered = isFiltered ? counts(this.filtered(), data()) : totals;
      return { ...totals, filteredEvents: filtered.events, filteredSequences: filtered.sequences, filteredWorkspaces: filtered.workspaces, isFiltered };
    });
  }

  setSort(column: ExplorerSortColumn, direction: SortDirection): void {
    this.sort.set({ column, direction });
    this.pageIndex.set(0);
  }

  setPage(index: number): void {
    this.pageIndex.set(Math.max(0, Math.min(index, this.pageCount() - 1)));
  }

  nextPage(): void {
    this.setPage(this.pageIndex() + 1);
  }

  previousPage(): void {
    this.setPage(this.pageIndex() - 1);
  }

  setPageSize(size: number): void {
    this.pageSize.set(size);
    this.pageIndex.set(0);
  }

  toggleSelection(id: string): void {
    const next = new Set(this.selection());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.selection.set(next);
  }

  /** «Seleccionar todo»: los resultados de esta consulta (lo elegido en otras se conserva). */
  selectAll(): void {
    this.selectMany(this.filtered().map((event) => event._id));
  }

  selectMany(ids: readonly string[]): void {
    if (!ids.length) return;
    this.selection.set(new Set([...this.selection(), ...ids]));
  }

  /** «Deseleccionar todo»: sólo los de esta consulta. */
  deselectMany(ids: readonly string[]): void {
    if (!ids.length) return;
    const next = new Set(this.selection());
    ids.forEach((id) => next.delete(id));
    this.selection.set(next);
  }

  /** «Borrar todo»: la selección de todas las consultas. */
  clearSelection(): void {
    this.selection.set(new Set());
  }
}
