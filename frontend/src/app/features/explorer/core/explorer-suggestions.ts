import { InterSetOperator, SearchTermType, SetOperator } from '../../../core/models/coding/search-query.model';
import type { SearchBarState } from './search-bar-tokens';

// Sugerencias de la barra del Explorador, como la referencia
// (explorer-suggestions.utils + suggestion.utils): según en qué punto de la
// consulta se está, se ofrecen operadores, términos (códigos, etiquetas,
// grupos, notas, minutos) o combinaciones «operador + término» en un paso.

export type SuggestionStep =
  | { type: 'set-operator'; value: SetOperator; label: string }
  | { type: 'inter-set-operator'; value: InterSetOperator; label: string }
  | { type: SearchTermType; value: string; label: string };

/** Una sugerencia: un paso suelto o una combinación (ej. «Y · TODOS · Córner»). */
export type SuggestionItem = SuggestionStep & { combo?: SuggestionStep[] };

export interface SuggestionGroup {
  key: string;
  label: string;
  items: SuggestionItem[];
}

export type SuggestionsContext = 'set-start' | 'inter-set' | 'terms-only';

interface SuggestionSource {
  key: string;
  label: string;
  items: SuggestionItem[];
  skipFilter?: boolean;
}

/** Nombres de los operadores (los de la interfaz y los que se pueden escribir). */
export const SetOperatorLabels: Readonly<Record<SetOperator, string>> = { [SetOperator.All]: 'TODOS', [SetOperator.One]: 'UNO', [SetOperator.None]: 'NINGUNO' };
export const InterSetOperatorLabels: Readonly<Record<InterSetOperator, string>> = { [InterSetOperator.And]: 'Y', [InterSetOperator.Or]: 'O' };

const SetOperators = [SetOperator.All, SetOperator.One, SetOperator.None].map((value) => ({ value, label: SetOperatorLabels[value] }));
const InterSetOperators = [InterSetOperator.And, InterSetOperator.Or].map((value) => ({ value, label: InterSetOperatorLabels[value] }));

const SetOperatorSource: SuggestionSource = { key: 'set-operators', label: 'Operadores de Conjunto', items: SetOperators.map((v) => ({ type: 'set-operator', value: v.value, label: v.label })) };
const InterSetOperatorSource: SuggestionSource = { key: 'inter-set-operators', label: 'Operadores', items: InterSetOperators.map((v) => ({ type: 'inter-set-operator', value: v.value, label: v.label })) };

interface OperatorCombination {
  steps: SuggestionStep[];
  valuePrefix: string;
  matchLabel: string;
}

const SetCombinations: OperatorCombination[] = SetOperators.map((op) => ({ steps: [{ type: 'set-operator', value: op.value, label: op.label }], valuePrefix: op.value, matchLabel: op.label }));
const InterSetCombinations: OperatorCombination[] = InterSetOperators.flatMap((inter) => SetOperators.map((set) => ({
  steps: [{ type: 'inter-set-operator', value: inter.value, label: inter.label }, { type: 'set-operator', value: set.value, label: set.label }] as SuggestionStep[],
  valuePrefix: `${inter.value}::${set.value}`,
  matchLabel: `${inter.label} ${set.label}`,
})));

/** «25» → desde y hasta el minuto 25; «from:25» / «desde:25» y «until:25» / «hasta:25» → sólo uno. */
function parseTimeFilter(filter: string): { direction: 'from' | 'until' | 'both'; minutes: string } | null {
  const bare = /^(\d+)$/.exec(filter);
  if (bare) return { direction: 'both', minutes: bare[1] };
  const qualified = /^(from|until|desde|hasta):(\d+)$/i.exec(filter);
  if (!qualified) return null;
  const word = qualified[1].toLowerCase();
  return { direction: word === 'from' || word === 'desde' ? 'from' : 'until', minutes: qualified[2] };
}

function timeItems(parsed: { direction: 'from' | 'until' | 'both'; minutes: string }, maxMinutes: number, exclude: ReadonlySet<SearchTermType> = new Set()): SuggestionItem[] {
  if (Number(parsed.minutes) > maxMinutes) return [];
  const label = `${parsed.minutes}'`;
  const items: SuggestionItem[] = [];
  if (parsed.direction !== 'until' && !exclude.has(SearchTermType.TimeFrom)) items.push({ type: SearchTermType.TimeFrom, value: parsed.minutes, label });
  if (parsed.direction !== 'from' && !exclude.has(SearchTermType.TimeUntil)) items.push({ type: SearchTermType.TimeUntil, value: parsed.minutes, label });
  return items;
}

function comboItems(terms: SuggestionItem[], combinations: OperatorCombination[], lowerFilter: string): SuggestionItem[] {
  const items: SuggestionItem[] = [];
  for (const term of terms) {
    const matching: SuggestionItem[] = [];
    const others: SuggestionItem[] = [];
    for (const combo of combinations) {
      const item = { type: term.type, value: `${combo.valuePrefix}::${term.value}`, label: term.label, combo: [...combo.steps, { type: term.type, value: term.value, label: term.label }] } as SuggestionItem;
      (combo.matchLabel.toLowerCase().includes(lowerFilter) ? matching : others).push(item);
    }
    items.push(...matching, ...others);
  }
  return items;
}

const termsOf = (type: SearchTermType, names: Iterable<string>): SuggestionItem[] => [...names].map((name) => ({ type, value: name, label: name }) as SuggestionItem);

export interface SuggestionNames {
  codes: Iterable<string>;
  tags: Iterable<string>;
  tagGroups: Iterable<string>;
}

export function getExplorerSuggestionsContext(state: SearchBarState): SuggestionsContext {
  if (state.canAddSet) return 'set-start';
  if (state.canAddInterOp) return 'inter-set';
  return 'terms-only';
}

/**
 * Las sugerencias para lo escrito (`filter`) en el punto actual de la consulta.
 * `maxMinutes`: el minuto más alto que tiene sentido (la secuencia más larga).
 * `currentSetTimeTypes`: «desde»/«hasta» que ya tiene el conjunto actual.
 */
export function computeExplorerSuggestions(filter: string, names: SuggestionNames, state: SearchBarState, maxMinutes: number, currentSetTimeTypes: ReadonlySet<SearchTermType> = new Set()): { groups: SuggestionGroup[]; totalCount: number } {
  const sources: SuggestionSource[] = [];
  const hasFilter = filter !== '';
  const lowerFilter = filter.toLowerCase();
  const codes = termsOf(SearchTermType.Code, names.codes);
  const tags = termsOf(SearchTermType.Tag, names.tags);
  const groups = termsOf(SearchTermType.TagGroup, names.tagGroups);
  const note = (): SuggestionItem[] => [{ type: SearchTermType.Note, value: filter, label: filter } as SuggestionItem];
  const parsedTime = parseTimeFilter(filter);
  switch (getExplorerSuggestionsContext(state)) {
    case 'set-start':
      sources.push(SetOperatorSource);
      if (hasFilter) {
        const add = (key: string, label: string, items: SuggestionItem[], skipFilter = false) => items.length && sources.push({ key, label, items, skipFilter });
        add('combo-codes', 'Códigos', comboItems(codes, SetCombinations, lowerFilter));
        add('combo-tags', 'Etiquetas', comboItems(tags, SetCombinations, lowerFilter));
        add('combo-tag-groups', 'Grupos de Etiquetas', comboItems(groups, SetCombinations, lowerFilter));
        add('combo-notes', 'Notas', comboItems(note(), SetCombinations, lowerFilter));
        if (parsedTime) add('combo-time', 'Tiempo', comboItems(timeItems(parsedTime, maxMinutes), SetCombinations, lowerFilter), true);
      }
      break;
    case 'inter-set': {
      sources.push(InterSetOperatorSource);
      const combosFirst = hasFilter && InterSetOperators.some((v) => v.label.toLowerCase().startsWith(lowerFilter));
      const merge = (standalone: SuggestionItem[], comboTerms = standalone) => {
        const combo = hasFilter ? comboItems(comboTerms, InterSetCombinations, lowerFilter) : [];
        return combosFirst ? [...combo, ...standalone] : [...standalone, ...combo];
      };
      const add = (key: string, label: string, items: SuggestionItem[], skipFilter = false) => items.length && sources.push({ key, label, items, skipFilter });
      add('codes', 'Códigos', merge(codes));
      add('tags', 'Etiquetas', merge(tags));
      add('tag-groups', 'Grupos de Etiquetas', merge(groups));
      if (hasFilter) add('notes', 'Notas', merge(note()));
      if (parsedTime) add('time', 'Tiempo', merge(timeItems(parsedTime, maxMinutes, currentSetTimeTypes), timeItems(parsedTime, maxMinutes)), true);
      break;
    }
    case 'terms-only':
      sources.push({ key: 'codes', label: 'Códigos', items: codes }, { key: 'tags', label: 'Etiquetas', items: tags }, { key: 'tag-groups', label: 'Grupos de Etiquetas', items: groups });
      if (hasFilter) sources.push({ key: 'notes', label: 'Notas', items: note() });
      if (parsedTime) {
        const items = timeItems(parsedTime, maxMinutes, currentSetTimeTypes);
        if (items.length) sources.push({ key: 'time', label: 'Tiempo', items, skipFilter: true });
      }
      break;
  }
  // Los minutos van primero cuando aparecen.
  const timeIdx = sources.findIndex((v) => v.key === 'time' || v.key === 'combo-time');
  if (timeIdx > 0) sources.unshift(...sources.splice(timeIdx, 1));
  return computeSuggestions(filter, sources);
}

/** Quita repetidos y filtra por lo escrito (en el valor, que incluye el operador de las combinaciones). */
function computeSuggestions(filter: string, sources: SuggestionSource[]): { groups: SuggestionGroup[]; totalCount: number } {
  const seen = new Set<string>();
  const result: SuggestionGroup[] = [];
  let totalCount = 0;
  const lower = filter.toLowerCase();
  for (const source of sources) {
    const unique = source.items.filter((item) => {
      const key = `${item.type}::${item.value}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const filtered = source.skipFilter || !filter ? unique : unique.filter((item) => matchesFilter(item, lower));
    if (!filtered.length) continue;
    result.push({ key: source.key, label: source.label, items: filtered });
    totalCount += filtered.length;
  }
  return { groups: result, totalCount };
}

/** Coincide por el valor (como la referencia) o por los nombres en español de sus operadores («todos ata»). */
function matchesFilter(item: SuggestionItem, lower: string): boolean {
  if (String(item.value).toLowerCase().includes(lower)) return true;
  const words = [...(item.combo ?? []).map((step) => step.label), item.label].join(' ').toLowerCase();
  return words.includes(lower);
}
