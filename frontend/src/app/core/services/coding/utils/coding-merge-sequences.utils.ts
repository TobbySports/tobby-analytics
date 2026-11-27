import { invoke } from '@tauri-apps/api/core';

// Une secuencias de eventos de varios codes en un solo evento (ej. "Pase" +
// "Tiro" -> "Pase + Tiro"). Una secuencia termina cuando se repite un code,
// cuando estan todos los codes, cuando hay mucho tiempo entre eventos o cuando
// aparece un evento de otro code en el medio (si se pide).

export interface MergeableEvent {
  codeId: string;
  startTime: number;
  endTime: number;
  tagIds: string[];
  options: { notes: { text: string } };
}

export interface MergeSequenceMode {
  /** Los codes tienen que aparecer en el orden de `codeOrder`. */
  ordered: boolean;
  /** Estricto: todos los codes y (si es ordenado) sin saltear ninguno. */
  strict: boolean;
}

export interface MergeSequenceStopConditions {
  /** Hueco maximo (ms) entre el fin de un evento y el inicio del siguiente. */
  maxGap: number | null;
  interruptOnForeignEvent: boolean;
}

export interface MergedSequence<T extends MergeableEvent> {
  startTime: number;
  endTime: number;
  tagIds: string[];
  notes: string;
  sourceEvents: T[];
}

export async function mergeEventsAcrossCodes<T extends MergeableEvent>(
  timelineEvents: readonly T[],
  codeOrder: readonly string[],
  mode: MergeSequenceMode,
  stop: MergeSequenceStopConditions,
): Promise<MergedSequence<T>[]> {
  if (!timelineEvents.length || codeOrder.length < 2) return [];
  const events = timelineEvents.map(({ codeId, startTime, endTime }) => ({ codeId, startTime, endTime }));
  const groups = await invoke<number[][]>('merge_coding_sequences', { events, codes: codeOrder, rules: { ...mode, ...stop } });
  return groups.map(indices => buildMergedSequence(indices.map(index => timelineEvents[index])));
}

function buildMergedSequence<T extends MergeableEvent>(events: T[]): MergedSequence<T> {
  const tagIds: string[] = [];
  const noteParts: string[] = [];
  for (const event of events) {
    for (const tagId of event.tagIds) {
      if (!tagIds.includes(tagId)) {
        tagIds.push(tagId);
      }
    }
    if (event.options.notes.text) {
      noteParts.push(event.options.notes.text);
    }
  }
  return {
    startTime: Math.min(...events.map((e) => e.startTime)),
    endTime: Math.max(...events.map((e) => e.endTime)),
    tagIds,
    notes: noteParts.join('\n'),
    sourceEvents: events,
  };
}

const MergedNameMaxLength = 40;
const MergedNameSeparator = ' + ';

/**
 * Nombre del code que resulta de unir varios: "Pase + Tiro" si entra; si los
 * nombres comparten palabras al principio/final, "Ataque: P + T"; y si aun
 * asi no entra, se corta con "+ ...".
 */
export function buildMergedCodeName(names: readonly string[]): string {
  const unique = [...new Set(names)];
  if (!unique.length) return '';
  if (unique.length === 1) {
    return unique[0];
  }
  let commonPrefix = getCommonPrefix(unique);
  let commonSuffix = getCommonSuffix(unique, commonPrefix.length);
  // Si algún nombre es todo palabras en común («Gol» con «Gol copia»), quitarlas lo
  // dejaría vacío («Gol: C + »): ahí no se abrevia por lo común (la referencia sí lo hacía).
  const rest = (name: string) => {
    const words = name.split(' ');
    return words.slice(commonPrefix.length, words.length - commonSuffix.length).join(' ');
  };
  if (unique.some((name) => !rest(name).trim())) {
    commonPrefix = [];
    commonSuffix = [];
  }
  if (commonPrefix.length === 0 && commonSuffix.length === 0) {
    const fullName = unique.join(MergedNameSeparator);
    if (fullName.length <= MergedNameMaxLength) {
      return fullName;
    }
  }
  const initials = unique.map((name) => toInitials(rest(name)));
  const label = [...commonPrefix, ...commonSuffix].join(' ');
  const prefix = label ? `${label}: ` : '';
  const assembled = `${prefix}${initials.join(MergedNameSeparator)}`;
  if (assembled.length <= MergedNameMaxLength) {
    return assembled;
  }
  const ellipsis = ' + ...';
  let result = initials[0];
  for (let i = 1; i < initials.length; i += 1) {
    const candidate = `${result}${MergedNameSeparator}${initials[i]}`;
    if ((prefix + candidate + ellipsis).length > MergedNameMaxLength) {
      return `${prefix}${result}${ellipsis}`;
    }
    result = candidate;
  }
  return `${prefix}${result}`;
}

function getCommonPrefix(names: readonly string[]): string[] {
  const wordArrays = names.map((n) => n.split(' '));
  const minLen = Math.min(...wordArrays.map((w) => w.length));
  const prefix: string[] = [];
  for (let i = 0; i < minLen; i++) {
    const word = wordArrays[0][i];
    if (!wordArrays.every((w) => w[i] === word)) {
      break;
    }
    prefix.push(word);
  }
  return prefix;
}

/** Palabras comunes al final, sin pisar las del prefijo. */
function getCommonSuffix(names: readonly string[], prefixLength: number): string[] {
  const wordArrays = names.map((n) => n.split(' '));
  const minLen = Math.min(...wordArrays.map((w) => w.length));
  const suffix: string[] = [];
  for (let i = 1; i <= minLen; i++) {
    const word = wordArrays[0][wordArrays[0].length - i];
    if (!wordArrays.every((w) => w[w.length - i] === word)) {
      break;
    }
    suffix.unshift(word);
  }
  const maxSuffixLen = minLen - prefixLength;
  return suffix.length > maxSuffixLen ? suffix.slice(suffix.length - maxSuffixLen) : suffix;
}

function toInitials(text: string): string {
  return text
    .split(' ')
    .filter((word) => word.length > 0)
    .map((word) => word[0].toUpperCase())
    .join('');
}
