import { DatabaseType } from '../../../core/models/database/database-type.model';
import { TextMatchMode } from '../../../core/models/coding/search-query.model';
import type { CodingCodeDocument, CodingEventDocument, CodingTagDocument, CodingTagGroupDocument } from '../../../core/services/database/coding-databases';
import type { TimelineDocument } from '../../../core/services/database/timeline-database';
import type { WorkspaceDatabases } from '../../../core/services/database/workspace-databases';
import { filterEvents, type SearchExpression } from '../../coding-search/utils/event-matcher.utils';

/** Un evento que encuentra el Explorador (ya trae su proyecto y su secuencia). */
export type ExplorerEvent = CodingEventDocument;

/**
 * Todo lo que el Explorador busca, reunido de las secuencias elegidas de los
 * proyectos cargados (como `getAggregateSearchData` de la referencia).
 */
export interface ExplorerAggregateData {
  events: ReadonlyMap<string, ExplorerEvent>;
  codes: ReadonlyMap<string, CodingCodeDocument>;
  tags: ReadonlyMap<string, CodingTagDocument>;
  tagGroups: ReadonlyMap<string, CodingTagGroupDocument>;
  timelines: ReadonlyMap<string, TimelineDocument>;
}

/** Proyecto cargado y qué secuencias suyas entran en la búsqueda. */
export interface ExplorerSource {
  db: WorkspaceDatabases;
  timelineIds: ReadonlySet<string>;
}

const usedBy = (item: { timelineIds?: readonly string[] }, timelineIds: ReadonlySet<string>) => (item.timelineIds ?? []).some((id) => timelineIds.has(id));

/** `null` si no hay ninguna secuencia elegida (no hay dónde buscar). */
export function buildAggregateData(sources: readonly ExplorerSource[]): ExplorerAggregateData | null {
  if (!sources.some((source) => source.timelineIds.size > 0)) return null;
  const events = new Map<string, ExplorerEvent>();
  const codes = new Map<string, CodingCodeDocument>();
  const tags = new Map<string, CodingTagDocument>();
  const tagGroups = new Map<string, CodingTagGroupDocument>();
  const timelines = new Map<string, TimelineDocument>();
  for (const { db, timelineIds } of sources) {
    if (!timelineIds.size) continue;
    for (const id of timelineIds) {
      const timeline = db.getById(DatabaseType.Timeline, id) as TimelineDocument | null;
      if (timeline) timelines.set(id, timeline);
    }
    for (const event of db.getAll(DatabaseType.CodingEvent) as CodingEventDocument[]) if (timelineIds.has(event.timelineId)) events.set(event._id, event);
    for (const code of db.getAll(DatabaseType.CodingCode) as CodingCodeDocument[]) if (usedBy(code, timelineIds)) codes.set(code._id, code);
    for (const tag of db.getAll(DatabaseType.CodingTag) as CodingTagDocument[]) if (usedBy(tag, timelineIds)) tags.set(tag._id, tag);
    for (const group of db.getAll(DatabaseType.CodingTagGroup) as CodingTagGroupDocument[]) if (usedBy(group, timelineIds)) tagGroups.set(group._id, group);
  }
  return { events, codes, tags, tagGroups, timelines };
}

/**
 * La búsqueda (como SearchExecutionHandler de la referencia): sin consulta,
 * todos los eventos; con consulta, los que la cumplen. Los nombres de código,
 * etiqueta y grupo se comparan enteros (son fichas elegidas de una lista); las
 * notas, por contenido.
 */
export function executeExplorerSearch(expression: SearchExpression | null, data: ExplorerAggregateData | null): ExplorerEvent[] {
  if (!data) return [];
  const events = [...data.events.values()];
  if (!expression) return events;
  return filterEvents(events, expression, {
    codesById: data.codes,
    tagsById: data.tags,
    tagGroupsById: data.tagGroups,
    noteIndex: null,
    elementNameCompareMode: TextMatchMode.Exact,
  });
}
