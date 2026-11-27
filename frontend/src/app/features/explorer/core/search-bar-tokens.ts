import { InterSetOperator, SearchExpressionKind, SearchTermType, SetOperator } from '../../../core/models/coding/search-query.model';
import type { SearchExpression, SearchTerm } from '../../coding-search/utils/event-matcher.utils';

// Barra de búsqueda del Explorador, como la referencia (search-bar-token.utils):
// la consulta se edita como una fila de fichas — conjuntos (TODOS/UNO/NINGUNO
// con sus términos), operadores Y/O entre conjuntos y paréntesis de grupo — y
// se traduce a la expresión que evalúa el comparador de eventos.

export enum SearchBarTokenKind {
  GroupStart = 'group-start',
  GroupEnd = 'group-end',
  InterOp = 'inter-op',
  Set = 'set',
}

/** Colores de los paréntesis según el nivel de anidamiento (variables CSS propias de Tobby). */
export const GroupColors = ['var(--search-group-1)', 'var(--search-group-2)', 'var(--search-group-3)', 'var(--search-group-4)'] as const;

export interface SetToken {
  kind: SearchBarTokenKind.Set;
  operator: SetOperator;
  terms: SearchTerm[];
}
export interface InterOpToken {
  kind: SearchBarTokenKind.InterOp;
  operator: InterSetOperator;
}
export interface GroupToken {
  kind: SearchBarTokenKind.GroupStart | SearchBarTokenKind.GroupEnd;
  groupId: string;
  colorIdx: number;
}
export type SearchBarToken = SetToken | InterOpToken | GroupToken;

export interface SearchBarState {
  canAddSet: boolean;
  canAddInterOp: boolean;
  canAddGroup: boolean;
}

const isTime = (type: SearchTermType) => type === SearchTermType.TimeFrom || type === SearchTermType.TimeUntil;
const isBracket = (token: SearchBarToken): token is GroupToken => token.kind === SearchBarTokenKind.GroupStart || token.kind === SearchBarTokenKind.GroupEnd;

export function setHasTermType(token: SearchBarToken, type: SearchTermType): boolean {
  return token.kind === SearchBarTokenKind.Set && token.terms.some((v) => v.type === type);
}

/** Expresión → fichas (al cargar una sesión). Los grupos internos llevan paréntesis. */
export function expressionToTokens(expr: SearchExpression | null): SearchBarToken[] {
  if (expr === null) return [];
  let groupCounter = 0;
  const walk = (node: SearchExpression, depth: number, isRoot: boolean): SearchBarToken[] => {
    if (node.kind === SearchExpressionKind.Set) return [{ kind: SearchBarTokenKind.Set, operator: node.operator, terms: [...node.terms] }];
    const childDepth = isRoot ? 0 : depth + 1;
    const inner: SearchBarToken[] = [...walk(node.left, childDepth, false), { kind: SearchBarTokenKind.InterOp, operator: node.operator }, ...walk(node.right, childDepth, false)];
    if (isRoot) return inner;
    const groupId = `g${groupCounter++}`;
    const colorIdx = depth % GroupColors.length;
    return [{ kind: SearchBarTokenKind.GroupStart, groupId, colorIdx }, ...inner, { kind: SearchBarTokenKind.GroupEnd, groupId, colorIdx }];
  };
  return walk(expr, 0, true);
}

/** Fichas → expresión. Los conjuntos vacíos y lo que falte se ignoran (la consulta a medio escribir sigue valiendo). */
export function tokensToExpression(tokens: readonly SearchBarToken[]): SearchExpression | null {
  let pos = 0;
  const parseAtom = (): SearchExpression | null => {
    if (pos >= tokens.length) return null;
    const token = tokens[pos];
    if (token.kind === SearchBarTokenKind.GroupStart) {
      pos++;
      const inner = parseExpr();
      if (pos < tokens.length && tokens[pos].kind === SearchBarTokenKind.GroupEnd) pos++;
      return inner;
    }
    pos++;
    if (token.kind === SearchBarTokenKind.Set) return token.terms.length ? { kind: SearchExpressionKind.Set, operator: token.operator, terms: [...token.terms] } : null;
    return null;
  };
  const parseExpr = (): SearchExpression | null => {
    let left = parseAtom();
    while (pos < tokens.length) {
      const current = tokens[pos];
      if (current.kind !== SearchBarTokenKind.InterOp) break;
      pos++;
      const right = parseAtom();
      if (left !== null && right !== null) left = { kind: SearchExpressionKind.Group, operator: current.operator, left, right };
      else if (right !== null) left = right;
    }
    return left;
  };
  return parseExpr();
}

/** Conjuntos y grupos del nivel de arriba (lo que se puede agrupar). */
export function findTopLevelAtoms(tokens: readonly SearchBarToken[]): { startIdx: number; endIdx: number }[] {
  const atoms: { startIdx: number; endIdx: number }[] = [];
  let depth = 0;
  let groupStart = -1;
  tokens.forEach((t, i) => {
    if (t.kind === SearchBarTokenKind.GroupStart) {
      if (depth === 0) groupStart = i;
      depth++;
    } else if (t.kind === SearchBarTokenKind.GroupEnd) {
      depth--;
      if (depth === 0 && groupStart >= 0) {
        atoms.push({ startIdx: groupStart, endIdx: i });
        groupStart = -1;
      }
    } else if (t.kind === SearchBarTokenKind.Set && depth === 0) {
      atoms.push({ startIdx: i, endIdx: i });
    }
  });
  return atoms;
}

export function countSetTokens(tokens: readonly SearchBarToken[]): number {
  return tokens.filter((v) => v.kind === SearchBarTokenKind.Set).length;
}

export function getCurrentMaxDepth(tokens: readonly SearchBarToken[]): number {
  let depth = 0;
  let maxDepth = 0;
  for (const t of tokens) {
    if (t.kind === SearchBarTokenKind.GroupStart) maxDepth = Math.max(maxDepth, ++depth);
    else if (t.kind === SearchBarTokenKind.GroupEnd) depth--;
  }
  return maxDepth;
}

/** Quita el conjunto y el operador que lo une (el de antes o, si no hay, el de después). Modifica `tokens`. */
export function removeSetAndAdjacentInterOp(tokens: SearchBarToken[], setIdx: number): void {
  if (setIdx > 0 && tokens[setIdx - 1].kind === SearchBarTokenKind.InterOp) tokens.splice(setIdx - 1, 2);
  else if (setIdx < tokens.length - 1 && tokens[setIdx + 1].kind === SearchBarTokenKind.InterOp) tokens.splice(setIdx, 2);
  else tokens.splice(setIdx, 1);
}

/** Quita un operador y lo que tiene a la derecha (un conjunto o un grupo entero). Modifica `tokens`. */
export function removeInterOpAndRightOperand(tokens: SearchBarToken[], interOpIdx: number): void {
  const interOp = tokens[interOpIdx];
  if (!interOp || interOp.kind !== SearchBarTokenKind.InterOp) return;
  const right = tokens[interOpIdx + 1];
  if (!right) return;
  if (right.kind === SearchBarTokenKind.GroupStart) {
    let depth = 0;
    for (let i = interOpIdx + 1; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.kind === SearchBarTokenKind.GroupStart) depth++;
      else if (token.kind === SearchBarTokenKind.GroupEnd && --depth === 0) {
        tokens.splice(interOpIdx, i - interOpIdx + 1);
        return;
      }
    }
    return;
  }
  removeSetAndAdjacentInterOp(tokens, interOpIdx + 1);
}

/** Mueve un paréntesis a la zona `toZone` (hueco entre fichas, 0 = antes de la primera). */
export function moveBracketToken(tokens: readonly SearchBarToken[], fromIdx: number, toZone: number): SearchBarToken[] {
  if (toZone === fromIdx || toZone === fromIdx + 1) return [...tokens];
  const result = [...tokens];
  const [bracket] = result.splice(fromIdx, 1);
  result.splice(toZone > fromIdx ? toZone - 1 : toZone, 0, bracket);
  return result;
}

export function isWellFormedNesting(tokens: readonly SearchBarToken[]): boolean {
  const stack: string[] = [];
  for (const t of tokens) {
    if (t.kind === SearchBarTokenKind.GroupStart) stack.push(t.groupId);
    else if (t.kind === SearchBarTokenKind.GroupEnd) {
      if (stack[stack.length - 1] !== t.groupId) return false;
      stack.pop();
    }
  }
  return stack.length === 0;
}

function hasValidBracketAdjacency(tokens: readonly SearchBarToken[]): boolean {
  for (let i = 0; i < tokens.length - 1; i++) {
    const current = tokens[i];
    const next = tokens[i + 1];
    if (current.kind === SearchBarTokenKind.InterOp && next.kind === SearchBarTokenKind.GroupEnd) return false;
    if (current.kind === SearchBarTokenKind.GroupStart && next.kind === SearchBarTokenKind.InterOp) return false;
  }
  return true;
}

/** Un paréntesis sólo puede ir donde el grupo siga bien formado y contenga al menos un conjunto. */
export function isValidBracketMove(tokens: readonly SearchBarToken[], fromIdx: number, toZone: number): boolean {
  if (toZone === fromIdx || toZone === fromIdx + 1) return false;
  const bracket = tokens[fromIdx];
  if (!bracket || !isBracket(bracket)) return false;
  const candidate = moveBracketToken(tokens, fromIdx, toZone);
  if (!isWellFormedNesting(candidate) || !hasValidBracketAdjacency(candidate)) return false;
  let startIdx = -1;
  let endIdx = -1;
  candidate.forEach((t, i) => {
    if (isBracket(t) && t.groupId === bracket.groupId) {
      if (t.kind === SearchBarTokenKind.GroupStart) startIdx = i;
      else endIdx = i;
    }
  });
  if (startIdx === -1 || endIdx === -1) return false;
  return candidate.slice(startIdx + 1, endIdx).some((t) => t.kind === SearchBarTokenKind.Set);
}

export function canCreateGroup(tokens: readonly SearchBarToken[]): boolean {
  return findTopLevelAtoms(tokens).length >= 2;
}

/** «( )»: agrupa los dos últimos conjuntos o grupos del nivel de arriba. */
export function createGroupTokens(tokens: readonly SearchBarToken[], groupIdCounter: number): { tokens: SearchBarToken[]; nextCounter: number } {
  const result = [...tokens];
  const atoms = findTopLevelAtoms(result);
  if (atoms.length < 2) return { tokens: result, nextCounter: groupIdCounter };
  const lastAtom = atoms[atoms.length - 1];
  const secondLastAtom = atoms[atoms.length - 2];
  const groupId = `g${groupIdCounter}`;
  const colorIdx = getCurrentMaxDepth(result) % GroupColors.length;
  result.splice(lastAtom.endIdx + 1, 0, { kind: SearchBarTokenKind.GroupEnd, groupId, colorIdx });
  // La referencia abre el paréntesis antes del operador que precede al grupo («A ( Y B O C )»), lo
  // que deja el grupo fuera de la búsqueda; aquí se abre delante del conjunto: «A Y ( B O C )».
  result.splice(secondLastAtom.startIdx, 0, { kind: SearchBarTokenKind.GroupStart, groupId, colorIdx });
  return { tokens: result, nextCounter: groupIdCounter + 1 };
}

export function removeGroupTokens(tokens: readonly SearchBarToken[], groupId: string): SearchBarToken[] {
  return tokens.filter((v) => !(isBracket(v) && v.groupId === groupId));
}

/** Qué se puede agregar después de la última ficha (habilita los botones de la barra). */
export function getSearchBarState(tokens: readonly SearchBarToken[]): SearchBarState {
  const disabled = { canAddSet: false, canAddInterOp: false, canAddGroup: false };
  const last = tokens[tokens.length - 1];
  if (!last) return { canAddSet: true, canAddInterOp: false, canAddGroup: false };
  switch (last.kind) {
    case SearchBarTokenKind.Set:
      return last.terms.length ? { canAddSet: false, canAddInterOp: true, canAddGroup: canCreateGroup(tokens) } : disabled;
    case SearchBarTokenKind.InterOp:
      return { canAddSet: true, canAddInterOp: false, canAddGroup: false };
    case SearchBarTokenKind.GroupEnd:
      return { canAddSet: false, canAddInterOp: true, canAddGroup: canCreateGroup(tokens) };
    case SearchBarTokenKind.GroupStart:
      return disabled;
  }
}

/** Retroceso en la barra vacía: quita el último término, operador o grupo. */
export function removeLastToken(tokens: readonly SearchBarToken[]): SearchBarToken[] {
  const result = [...tokens];
  const lastIdx = result.length - 1;
  const last = result[lastIdx];
  if (!last) return result;
  switch (last.kind) {
    case SearchBarTokenKind.Set:
      if (last.terms.length > 0) result[lastIdx] = { ...last, terms: last.terms.slice(0, -1) };
      else result.splice(lastIdx, 1);
      return result;
    case SearchBarTokenKind.InterOp:
      result.splice(lastIdx, 1);
      return result;
    case SearchBarTokenKind.GroupEnd:
    case SearchBarTokenKind.GroupStart:
      return removeGroupTokens(result, last.groupId);
  }
}

/** Mueve un término dentro de su conjunto o a otro (arrastrar fichas). */
export function moveTermToken(tokens: readonly SearchBarToken[], fromSetIdx: number, fromTermIdx: number, toSetIdx: number, toTermIdx: number): SearchBarToken[] {
  const fromSet = tokens[fromSetIdx];
  if (!fromSet || fromSet.kind !== SearchBarTokenKind.Set) return [...tokens];
  const term = fromSet.terms[fromTermIdx];
  if (!term) return [...tokens];
  if (fromSetIdx === toSetIdx) {
    if (toTermIdx === fromTermIdx || toTermIdx === fromTermIdx + 1) return [...tokens];
    const newTerms = [...fromSet.terms];
    newTerms.splice(fromTermIdx, 1);
    newTerms.splice(toTermIdx > fromTermIdx ? toTermIdx - 1 : toTermIdx, 0, term);
    const result = [...tokens];
    result[fromSetIdx] = { ...fromSet, terms: newTerms };
    return result;
  }
  const toSet = tokens[toSetIdx];
  if (!toSet || toSet.kind !== SearchBarTokenKind.Set) return [...tokens];
  const sourceTerms = fromSet.terms.filter((_, i) => i !== fromTermIdx);
  const destTerms = [...toSet.terms];
  destTerms.splice(toTermIdx, 0, term);
  const result = [...tokens];
  result[fromSetIdx] = { ...fromSet, terms: sourceTerms };
  result[toSetIdx] = { ...toSet, terms: destTerms };
  if (sourceTerms.length === 0 && countSetTokens(result) > 1) removeSetAndAdjacentInterOp(result, fromSetIdx);
  return result;
}

export function isValidTermMove(tokens: readonly SearchBarToken[], fromSetIdx: number, fromTermIdx: number, toSetIdx: number, toTermIdx: number): boolean {
  const fromSet = tokens[fromSetIdx];
  const toSet = tokens[toSetIdx];
  if (!fromSet || fromSet.kind !== SearchBarTokenKind.Set || !toSet || toSet.kind !== SearchBarTokenKind.Set) return false;
  if (fromTermIdx < 0 || fromTermIdx >= fromSet.terms.length || toTermIdx < 0 || toTermIdx > toSet.terms.length) return false;
  if (fromSetIdx === toSetIdx && (toTermIdx === fromTermIdx || toTermIdx === fromTermIdx + 1)) return false;
  // Un conjunto no puede tener dos «desde» (ni dos «hasta»).
  const moved = fromSet.terms[fromTermIdx];
  if (fromSetIdx !== toSetIdx && isTime(moved.type) && setHasTermType(toSet, moved.type)) return false;
  return true;
}

/** Huecos válidos para soltar un término, como «conjunto:posición». */
export function getValidTermDropZones(tokens: readonly SearchBarToken[], fromSetIdx: number, fromTermIdx: number): Set<string> {
  const zones = new Set<string>();
  tokens.forEach((token, setIdx) => {
    if (token.kind !== SearchBarTokenKind.Set) return;
    for (let pos = 0; pos <= token.terms.length; pos++) if (isValidTermMove(tokens, fromSetIdx, fromTermIdx, setIdx, pos)) zones.add(`${setIdx}:${pos}`);
  });
  return zones;
}
