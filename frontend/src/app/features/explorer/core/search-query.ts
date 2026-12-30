import { computed, signal } from '@angular/core';
import { InterSetOperator, SearchTermType, SetOperator } from '../../../core/models/coding/search-query.model';
import { UndoRedoManager } from '../../../core/services/undo-redo-manager';
import { getUndoRedoId } from '../../../core/utils/undo-redo.utils';
import type { SearchExpression, SearchTerm } from '../../coding-search/utils/event-matcher.utils';
import {
  countSetTokens, createGroupTokens, expressionToTokens, getSearchBarState, getValidTermDropZones, isValidBracketMove, isValidTermMove,
  moveBracketToken, moveTermToken, removeGroupTokens, removeInterOpAndRightOperand, removeLastToken, removeSetAndAdjacentInterOp,
  SearchBarTokenKind, setHasTermType, tokensToExpression, type SearchBarToken,
} from './search-bar-tokens';

const isTime = (type: SearchTermType) => type === SearchTermType.TimeFrom || type === SearchTermType.TimeUntil;

/**
 * La consulta del Explorador, como la referencia (SearchQueryHandler): las
 * fichas de la barra, la expresión que salen de ellas, el filtro de texto de
 * los resultados y su propio deshacer (Ctrl+Z dentro de la barra).
 */
export class ExplorerSearchQuery {
  private readonly _tokens = signal<readonly SearchBarToken[]>([]);
  private readonly _filterText = signal('');
  private readonly _history = new UndoRedoManager();
  private readonly _historyVersion = signal(0);
  private _groupIdCounter = 0;
  /** Antes de una serie sin confirmar (arrastrar el minuto): el deshacer la toma como un solo paso. */
  private _uncommittedBefore: readonly SearchBarToken[] | null = null;

  readonly tokens = this._tokens.asReadonly();
  readonly expression = computed<SearchExpression | null>(() => tokensToExpression(this._tokens()));
  readonly searchBarState = computed(() => getSearchBarState(this._tokens()));
  readonly filterText = this._filterText.asReadonly();
  readonly canUndo = computed(() => (this._historyVersion(), this._history.hasUndo()));
  readonly canRedo = computed(() => (this._historyVersion(), this._history.hasRedo()));

  constructor() {
    this._history.setCallback(() => this._historyVersion.update((v) => v + 1));
  }

  setFilterText(text: string): void {
    this._filterText.set(text);
  }

  /** Reemplazo que no se deshace (ej. al cargar una sesión). */
  replaceExpression(expression: SearchExpression | null): void {
    this._resetHistory();
    const tokens = expressionToTokens(expression);
    this._tokens.set(tokens);
    // Los grupos restaurados ya usan g0, g1…: los nuevos siguen desde ahí.
    this._groupIdCounter = tokens.filter((token) => token.kind === SearchBarTokenKind.GroupStart).length;
  }

  clear(): void {
    this._resetHistory();
    this._tokens.set([]);
  }

  async undo(): Promise<void> {
    this._uncommittedBefore = null;
    await this._history.undo();
  }

  async redo(): Promise<void> {
    this._uncommittedBefore = null;
    await this._history.redo();
  }

  /** TODOS / UNO / NINGUNO: empieza un conjunto (sólo al principio o tras Y/O). */
  addSetOperator(operator: SetOperator): void {
    const tokens = [...this._tokens()];
    const last = tokens[tokens.length - 1];
    if (last && last.kind !== SearchBarTokenKind.InterOp) return;
    tokens.push({ kind: SearchBarTokenKind.Set, operator, terms: [] });
    this._update(tokens);
  }

  /** Y / O entre conjuntos. */
  addInterSetOperator(operator: InterSetOperator): void {
    this._update([...this._tokens(), { kind: SearchBarTokenKind.InterOp, operator }]);
  }

  /** Agrega el término al último conjunto (un conjunto no repite «desde» ni «hasta»). */
  addTermToLastSet(term: SearchTerm): void {
    const tokens = [...this._tokens()];
    for (let i = tokens.length - 1; i >= 0; i--) {
      const token = tokens[i];
      if (token.kind !== SearchBarTokenKind.Set) continue;
      if (isTime(term.type) && setHasTermType(token, term.type)) return;
      tokens[i] = { ...token, terms: [...token.terms, term] };
      break;
    }
    this._update(tokens);
  }

  /** DESDE / HASTA: va al conjunto actual o abre uno TODOS. Devuelve dónde quedó (para editar el minuto). */
  addTimeTermToCurrentSet(term: SearchTerm): { setIdx: number; termIdx: number } | null {
    const tokens = [...this._tokens()];
    const last = tokens[tokens.length - 1];
    let setIdx: number;
    if (last && last.kind === SearchBarTokenKind.Set) {
      if (setHasTermType(last, term.type)) return null;
      setIdx = tokens.length - 1;
      tokens[setIdx] = { ...last, terms: [...last.terms, term] };
    } else if (!last || last.kind === SearchBarTokenKind.InterOp) {
      tokens.push({ kind: SearchBarTokenKind.Set, operator: SetOperator.All, terms: [term] });
      setIdx = tokens.length - 1;
    } else {
      return null;
    }
    const termIdx = (tokens[setIdx] as { terms: SearchTerm[] }).terms.length - 1;
    this._update(tokens);
    return { setIdx, termIdx };
  }

  /** Cambia un «desde» por «hasta» (o al revés), conservando el minuto. */
  setTimeTermType(setIdx: number, termIdx: number, type: SearchTermType): void {
    const tokens = [...this._tokens()];
    const token = tokens[setIdx];
    if (!token || token.kind !== SearchBarTokenKind.Set) return;
    const term = token.terms[termIdx];
    if (!term || !isTime(term.type) || term.type === type || setHasTermType(token, type)) return;
    const terms = [...token.terms];
    terms[termIdx] = { type, value: term.value };
    tokens[setIdx] = { ...token, terms };
    this._update(tokens);
  }

  /** El minuto de un término de tiempo; mientras se arrastra no se registra, al soltar es un solo paso. */
  setTimeTermMinutes(setIdx: number, termIdx: number, minutes: number, isDragging: boolean): void {
    const tokens = [...this._tokens()];
    const token = tokens[setIdx];
    if (!token || token.kind !== SearchBarTokenKind.Set) return;
    const term = token.terms[termIdx];
    if (!term || !isTime(term.type)) return;
    const terms = [...token.terms];
    terms[termIdx] = { ...term, value: minutes };
    tokens[setIdx] = { ...token, terms };
    if (isDragging) {
      this._uncommittedBefore ??= this._tokens();
      this._update(tokens, undefined, null);
    } else {
      this._update(tokens, this._uncommittedBefore ?? this._tokens());
    }
  }

  removeLastToken(): void {
    this._update(removeLastToken(this._tokens()));
  }

  setSetOperator(tokenIdx: number, operator: SetOperator): void {
    const tokens = [...this._tokens()];
    const token = tokens[tokenIdx];
    if (!token || token.kind !== SearchBarTokenKind.Set) return;
    tokens[tokenIdx] = { ...token, operator };
    this._update(tokens);
  }

  setInterSetOperator(tokenIdx: number, operator: InterSetOperator): void {
    const tokens = [...this._tokens()];
    const token = tokens[tokenIdx];
    if (!token || token.kind !== SearchBarTokenKind.InterOp) return;
    tokens[tokenIdx] = { ...token, operator };
    this._update(tokens);
  }

  /** × de un término; si el conjunto queda vacío y hay otros, se va con su operador. */
  removeTerm(tokenIdx: number, termIdx: number): void {
    const tokens = [...this._tokens()];
    const token = tokens[tokenIdx];
    if (!token || token.kind !== SearchBarTokenKind.Set) return;
    const terms = token.terms.filter((_, i) => i !== termIdx);
    if (terms.length === 0 && countSetTokens(tokens) > 1) removeSetAndAdjacentInterOp(tokens, tokenIdx);
    else tokens[tokenIdx] = { ...token, terms };
    this._update(tokens);
  }

  removeSet(tokenIdx: number): void {
    const tokens = [...this._tokens()];
    if (tokens[tokenIdx]?.kind !== SearchBarTokenKind.Set) return;
    removeSetAndAdjacentInterOp(tokens, tokenIdx);
    this._update(tokens);
  }

  removeInterOp(tokenIdx: number): void {
    const tokens = [...this._tokens()];
    if (tokens[tokenIdx]?.kind !== SearchBarTokenKind.InterOp) return;
    removeInterOpAndRightOperand(tokens, tokenIdx);
    this._update(tokens);
  }

  /** ( ): agrupa los dos últimos conjuntos o grupos. */
  createGroup(): boolean {
    const { tokens, nextCounter } = createGroupTokens(this._tokens(), this._groupIdCounter);
    if (nextCounter === this._groupIdCounter) return false;
    this._groupIdCounter = nextCounter;
    this._update(tokens);
    return true;
  }

  removeGroup(groupId: string): void {
    this._update(removeGroupTokens(this._tokens(), groupId));
  }

  moveBracket(fromIdx: number, toZone: number): boolean {
    if (!isValidBracketMove(this._tokens(), fromIdx, toZone)) return false;
    this._update(moveBracketToken(this._tokens(), fromIdx, toZone));
    return true;
  }

  getValidDropZones(tokenIdx: number): Set<number> {
    const tokens = this._tokens();
    const zones = new Set<number>();
    for (let zone = 0; zone <= tokens.length; zone++) if (isValidBracketMove(tokens, tokenIdx, zone)) zones.add(zone);
    return zones;
  }

  moveTerm(fromSetIdx: number, fromTermIdx: number, toSetIdx: number, toTermIdx: number): boolean {
    if (!isValidTermMove(this._tokens(), fromSetIdx, fromTermIdx, toSetIdx, toTermIdx)) return false;
    this._update(moveTermToken(this._tokens(), fromSetIdx, fromTermIdx, toSetIdx, toTermIdx));
    return true;
  }

  getValidTermDropZones(fromSetIdx: number, fromTermIdx: number): Set<string> {
    return getValidTermDropZones(this._tokens(), fromSetIdx, fromTermIdx);
  }

  private _update(tokens: readonly SearchBarToken[], before: readonly SearchBarToken[] = this._tokens(), undoRedoId: string | null = getUndoRedoId('explorer-search-query')): void {
    this._tokens.set(tokens);
    if (undoRedoId === null) return;
    this._uncommittedBefore = null;
    this._history.add({ groupId: undoRedoId, undo: () => this._tokens.set(before), redo: () => this._tokens.set(tokens) });
  }

  private _resetHistory(): void {
    this._history.clear();
    this._uncommittedBefore = null;
  }
}
