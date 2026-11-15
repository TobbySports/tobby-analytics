import { InterSetOperator, SearchExpressionKind, SearchTermType, SetOperator, TextMatchMode } from '../../../core/models/coding/search-query.model';

// Busqueda de eventos de codificacion: un termino (code/tag/grupo/nota/
// minuto), un conjunto de terminos (todos/alguno/ninguno) o grupos de
// conjuntos unidos con AND/OR.

export interface SearchTerm {
  type: SearchTermType;
  value: any;
}

export interface SearchSet {
  kind: SearchExpressionKind.Set;
  operator: SetOperator;
  terms: SearchTerm[];
}

export interface SearchGroup {
  kind: SearchExpressionKind.Group;
  operator: InterSetOperator;
  left: SearchExpression;
  right: SearchExpression;
}

export type SearchExpression = SearchSet | SearchGroup;

export interface MatchableEvent {
  _id: string;
  codeId: string;
  tagIds: string[];
  eventTime: number;
  options: { notes: { text: string } };
}

export interface EventMatchContext {
  codesById: ReadonlyMap<string, { name: string }>;
  tagsById: ReadonlyMap<string, { name: string; groupId?: string | null }>;
  tagGroupsById: ReadonlyMap<string, { name: string }>;
  /** Indice de notas opcional (para busquedas rapidas en muchos eventos). */
  noteIndex: { search(text: string, eventId: string): boolean } | null;
  elementNameCompareMode: TextMatchMode;
}

export function matchesSearchTerm(event: MatchableEvent, term: SearchTerm, context: EventMatchContext): boolean {
  switch (term.type) {
    case SearchTermType.Code: {
      const code = context.codesById.get(event.codeId);
      return !!code && matchesText(code.name, term.value, context);
    }
    case SearchTermType.Tag:
      return event.tagIds.some((tagId) => {
        const tag = context.tagsById.get(tagId);
        return !!tag && matchesText(tag.name, term.value, context);
      });
    case SearchTermType.TagGroup:
      return event.tagIds.some((tagId) => {
        const groupId = context.tagsById.get(tagId)?.groupId;
        const group = groupId ? context.tagGroupsById.get(groupId) : undefined;
        return !!group && matchesText(group.name, term.value, context);
      });
    case SearchTermType.Note: {
      const valueText = normalize(term.value);
      return context.noteIndex ? context.noteIndex.search(valueText, event._id) : normalize(event.options.notes.text).includes(valueText);
    }
    case SearchTermType.TimeFrom:
      return eventMinute(event) >= term.value;
    case SearchTermType.TimeUntil:
      return eventMinute(event) <= term.value;
  }
}

export function matchesSearchSet(event: MatchableEvent, set: SearchSet, context: EventMatchContext): boolean {
  switch (set.operator) {
    case SetOperator.All:
      return set.terms.every((v) => matchesSearchTerm(event, v, context));
    case SetOperator.One:
      return set.terms.some((v) => matchesSearchTerm(event, v, context));
    case SetOperator.None:
      return !set.terms.some((v) => matchesSearchTerm(event, v, context));
  }
}

export function matchesExpression(event: MatchableEvent, expression: SearchExpression, context: EventMatchContext): boolean {
  if (expression.kind === SearchExpressionKind.Set) {
    return matchesSearchSet(event, expression, context);
  }
  const left = matchesExpression(event, expression.left, context);
  return expression.operator === InterSetOperator.And ? left && matchesExpression(event, expression.right, context) : left || matchesExpression(event, expression.right, context);
}

export function filterEvents<T extends MatchableEvent>(events: readonly T[], expression: SearchExpression, context: EventMatchContext): T[] {
  return events.filter((v) => matchesExpression(v, expression, context));
}

/** `eventTime` esta en ms; los terminos de tiempo comparan minutos enteros. */
function eventMinute(event: MatchableEvent): number {
  return Math.floor(event.eventTime / 60000);
}

function matchesText(name: string, value: string, context: EventMatchContext): boolean {
  const nameText = normalize(name);
  const valueText = normalize(value);
  return context.elementNameCompareMode === TextMatchMode.Exact ? nameText === valueText : nameText.includes(valueText);
}

function normalize(text: string): string {
  return (text ?? '').toLowerCase().trim();
}
