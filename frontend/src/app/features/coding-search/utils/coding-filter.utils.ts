import { SearchExpressionKind, SearchTermType, SetOperator, TextMatchMode } from '../../../core/models/coding/search-query.model';
import { matchesExpression, type EventMatchContext, type MatchableEvent, type SearchSet, type SearchTerm } from './event-matcher.utils';

/**
 * Filtros de una secuencia de codificación, como la referencia (`DefaultFilters`):
 * por id (códigos, etiquetas, importaciones, eventos) y por texto (en códigos,
 * etiquetas y notas). Se aplican sólo con el filtro encendido.
 */
export interface CodingFilters {
  enabled: boolean;
  searchString: string;
  searchByCode: boolean;
  searchByTag: boolean;
  searchByNotes: boolean;
  codeIds: readonly string[];
  tagIds: readonly string[];
  importIds: readonly string[];
  eventIds: readonly string[];
}

export const DefaultCodingFilters: CodingFilters = {
  enabled: false,
  searchString: '',
  searchByCode: true,
  searchByTag: true,
  searchByNotes: true,
  codeIds: [],
  tagIds: [],
  importIds: [],
  eventIds: [],
};

export type FilterableCodingEvent = MatchableEvent & { importId?: string | null };

/** El filtro elige algo (si no, pasan todos). */
export function hasActiveCodingFilter(filters: CodingFilters): boolean {
  return filters.enabled && (filters.codeIds.length > 0 || filters.tagIds.length > 0 || filters.importIds.length > 0 || filters.eventIds.length > 0 || filters.searchString.trim() !== '');
}

/** El texto buscado, en los campos elegidos (basta con que aparezca en uno). */
function textExpression(filters: CodingFilters): SearchSet | null {
  const value = filters.searchString;
  if (!value.trim()) return null;
  const terms: SearchTerm[] = [];
  if (filters.searchByCode) terms.push({ type: SearchTermType.Code, value });
  if (filters.searchByTag) terms.push({ type: SearchTermType.Tag, value }, { type: SearchTermType.TagGroup, value });
  if (filters.searchByNotes) terms.push({ type: SearchTermType.Note, value });
  // Sin ningún campo elegido no puede aparecer en ninguno.
  return { kind: SearchExpressionKind.Set, operator: SetOperator.One, terms };
}

/**
 * Como la referencia (`filterCodingEvents`): importación, código y evento por pertenencia;
 * las etiquetas elegidas tienen que estar todas; y el texto, en alguno de los campos elegidos.
 */
export function filterCodingEvents<T extends FilterableCodingEvent>(events: readonly T[], filters: CodingFilters, context: Omit<EventMatchContext, 'noteIndex' | 'elementNameCompareMode'>): T[] {
  if (!hasActiveCodingFilter(filters)) return [...events];
  const expression = textExpression(filters);
  const matchContext: EventMatchContext = { ...context, noteIndex: null, elementNameCompareMode: TextMatchMode.Contains };
  return events.filter((event) => {
    if (filters.importIds.length && (!event.importId || !filters.importIds.includes(event.importId))) return false;
    if (filters.tagIds.length && !filters.tagIds.every((id) => event.tagIds.includes(id))) return false;
    if (filters.codeIds.length && !filters.codeIds.includes(event.codeId)) return false;
    if (filters.eventIds.length && !filters.eventIds.includes(event._id)) return false;
    if (expression) return expression.terms.length > 0 && matchesExpression(event, expression, matchContext);
    return true;
  });
}
