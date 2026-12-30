import { computed, signal } from '@angular/core';
import { DragAutoExpandDelay, MinColumnWidth, MinTableScale } from '../constants/table.constants';
import { OpenElementEventType, SortDirection, type DropPosition, type ExpansionEvent, type FileDropEvent, type OpenElementEvent, type RowDropEvent, type SortState, type TableAccessors, type TableColumn, type TableNode } from '../models/table.model';
import { displayOrderedNodes, nextSortState, rowHeightForScale, sameIds } from '../utils/table.utils';

/** Avisos de la tabla hacia quien la usa (equivalen a las salidas de la de Metrica). */
export interface TableEvents<T> {
  selectElements(elements: T[]): void;
  sortColumn(state: SortState): void;
  expansionChanged(event: ExpansionEvent<T>): void;
  openElement(event: OpenElementEvent<T>): void;
  dropRows(event: RowDropEvent<T>): void;
  dropElements(event: FileDropEvent): void;
  scrollToIndex(index: number): void;
}

const noop = () => {};
const DefaultEvents: TableEvents<any> = { selectElements: noop, sortColumn: noop, expansionChanged: noop, openElement: noop, dropRows: noop, dropElements: noop, scrollToIndex: noop };

/**
 * Estado y reglas de la tabla: orden, selección (simple, Ctrl, Mayús),
 * navegación con teclado (saltando filas desactivadas), árbol plegable,
 * arrastrar filas y archivos, y columnas que se ensanchan o reordenan.
 * Sin DOM: la vista solo dibuja y le pasa los gestos.
 */
export class TableState<T> {
  readonly data = signal<readonly T[]>([]);
  readonly columns = signal<TableColumn<T>[]>([]);
  readonly sort = signal<SortState>({ columnId: null, direction: SortDirection.Default });
  readonly selection = signal<ReadonlySet<string>>(new Set());
  readonly hoveredId = signal<string | null>(null);
  readonly activeId = signal<string | null>(null);
  readonly showHidden = signal(false);
  readonly scale = signal(MinTableScale);
  readonly baseRowHeight = signal(22);
  readonly dragTarget = signal<{ id: string; position: DropPosition } | null>(null);
  readonly defaultOrderId = signal<string | null>(null);
  readonly externalSort = signal(false);
  disableSelection = false;
  disableRowDrag = false;
  acceptFileDrops = false;
  events: TableEvents<T> = DefaultEvents;

  private _accessors: TableAccessors<T> | null = null;
  private readonly _accessorsVersion = signal(0);
  private _anchorId: string | null = null;
  private _cursorId: string | null = null;
  private _appliedSelectedIds: ReadonlySet<string> = new Set();
  private _dragId: string | null = null;
  private _dragExpandId: string | null = null;
  private _dragExpandTime = 0;

  /** Filas a la vista, en orden (ordenadas, árbol abierto, sin ocultas). */
  readonly nodes = computed<TableNode<T>[]>(() => {
    this._accessorsVersion();
    const accessors = this._accessors;
    if (!accessors) return [];
    const sort = this.externalSort() ? { columnId: null, direction: SortDirection.Default } : this.sort();
    const nodes = displayOrderedNodes(this.data(), accessors, sort);
    return this.showHidden() ? nodes : nodes.filter((n) => n.visible);
  });
  readonly renderedIds = computed(() => this.nodes().map((n) => this._accessors!.getId(n.data)));
  private readonly _disabledIds = computed(() => new Set(this.nodes().filter((n) => n.disabled).map((n) => this._accessors!.getId(n.data))));
  readonly rowHeight = computed(() => rowHeightForScale(this.scale(), this.baseRowHeight()));
  readonly sortingEnabled = computed(() => this.externalSort() || this.defaultOrderId() !== null);

  configureAccessors(accessors: TableAccessors<T>): void {
    this._accessors = accessors;
    this._accessorsVersion.update((v) => v + 1);
  }

  getId(item: T): string {
    return this._accessors!.getId(item);
  }

  setData(data: readonly T[]): void {
    this.data.set(data);
    this._pruneSelection(data);
    this._applyPendingSelection(data);
  }

  /**
   * La selección pedida desde afuera puede llegar antes que las filas que
   * nombra (al entrar o salir de una carpeta, por ejemplo): se completa cuando
   * esas filas aparecen.
   */
  private _applyPendingSelection(data: readonly T[]): void {
    const requested = this._appliedSelectedIds;
    if (!this._accessors || !requested || !requested.size) return;
    const existing = new Set(data.map((item) => this.getId(item)));
    const selection = new Set([...requested].filter((id) => existing.has(id)));
    if (!selection.size || sameIds(selection, this.selection())) return;
    if (selection.size === 1) {
      const single = [...selection][0];
      this._anchorId = single;
      this._cursorId = single;
      this.hoveredId.set(single);
    }
    this.selection.set(selection);
  }

  setDefaultOrder(columnId: string | null): void {
    this.defaultOrderId.set(columnId);
    const state = this.sort();
    if (state.direction === SortDirection.Default && state.columnId !== columnId) this.sort.set({ columnId, direction: SortDirection.Default });
  }

  /** Selección pedida desde afuera (solo ids que existen). */
  setSelectedElementIds(ids: ReadonlySet<string> | null): void {
    if (ids === null || sameIds(ids, this._appliedSelectedIds)) return;
    this._appliedSelectedIds = ids;
    const existing = new Set(this.data().map((item) => this.getId(item)));
    const selection = new Set([...ids].filter((id) => existing.has(id)));
    if (sameIds(selection, this.selection())) return;
    const single = selection.size === 1 ? [...selection][0] : undefined;
    if (single !== undefined) {
      this._anchorId = single;
      this._cursorId = single;
      this.hoveredId.set(single);
    }
    this.selection.set(selection);
    if (single !== undefined) this._scrollIdIntoView(single);
  }

  // -- Columnas -------------------------------------------------------------

  resizeColumn(columnId: string, width: number): void {
    this.columns.update((columns) => columns.map((c) => (c.id === columnId ? { ...c, track: undefined, width: Math.max(MinColumnWidth, Math.round(width)) } : c)));
  }

  reorderColumn(fromIndex: number, toIndex: number): void {
    const columns = [...this.columns()];
    if (fromIndex < 0 || fromIndex >= columns.length || toIndex < 0 || toIndex >= columns.length || fromIndex === toIndex) return;
    const [moved] = columns.splice(fromIndex, 1);
    columns.splice(toIndex, 0, moved);
    this.columns.set(columns);
  }

  /** Ordenar por esa columna; con orden externo solo se avisa. */
  sortBy(columnId: string): void {
    const next = nextSortState(this.sort(), columnId, this.defaultOrderId());
    if (this.externalSort()) this.events.sortColumn(next);
    else this.sort.set(next);
  }

  // -- Selección ------------------------------------------------------------

  isSelected(id: string): boolean {
    return this.selection().has(id);
  }

  /** Clic: solo esta; con Ctrl alterna; con Mayús, el rango desde la última. */
  select(id: string, options: { additive: boolean; range: boolean }): void {
    if (this.disableSelection || this._isDisabled(id)) return;
    const selection = new Set(this.selection());
    if (options.range && this._anchorId !== null) {
      const ids = this.renderedIds();
      const a = ids.indexOf(this._anchorId);
      const b = ids.indexOf(id);
      if (a !== -1 && b !== -1) {
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) if (!this._isDisabled(ids[i])) selection.add(ids[i]);
      } else {
        selection.add(id);
      }
    } else if (options.additive) {
      if (!selection.delete(id)) selection.add(id);
    } else {
      selection.clear();
      selection.add(id);
    }
    this._anchorId = id;
    this.hoveredId.set(id);
    // Ctrl+clic que la quitó deja el cursor donde estaba.
    if (selection.has(id)) this._cursorId = id;
    this._applySelection(selection);
  }

  clearSelection(): void {
    if (this.disableSelection) return;
    this._anchorId = null;
    this._cursorId = null;
    this.hoveredId.set(null);
    if (this.selection().size > 0) this._applySelection(new Set());
  }

  selectAll(): void {
    if (this.disableSelection) return;
    this._cursorId = null;
    this.hoveredId.set(null);
    this._applySelection(new Set(this.renderedIds().filter((id) => !this._isDisabled(id))));
  }

  /** Flecha: mueve la selección a la fila anterior/siguiente. */
  navigateSelection(next: boolean): void {
    if (this.disableSelection || !this.renderedIds().length) return;
    const index = this._stepIndex(this._cursorId, next);
    this._selectSingle(this.renderedIds()[index]);
    this.events.scrollToIndex(index);
  }

  /** Ctrl+flecha: mueve solo el foco (sin seleccionar). */
  navigateHover(next: boolean): void {
    if (this.disableSelection || !this.renderedIds().length) return;
    const index = this._stepIndex(this.hoveredId(), next);
    this.hoveredId.set(this.renderedIds()[index]);
    this.events.scrollToIndex(index);
  }

  /** Mayús+flecha: agranda o achica el rango desde el ancla. */
  extendSelection(next: boolean): void {
    if (this.disableSelection) return;
    const ids = this.renderedIds();
    if (!ids.length) return;
    const cursorIndex = this.hoveredId() !== null ? ids.indexOf(this.hoveredId()!) : 0;
    const anchorIndex = this._anchorId !== null ? ids.indexOf(this._anchorId) : -1;
    const validRun = anchorIndex !== -1 && cursorIndex !== -1 && this._isSelectionExactlyRange(anchorIndex, cursorIndex);
    const runAnchor = validRun ? anchorIndex : cursorIndex;
    const newCursor = this._skipDisabled(this._clamp(cursorIndex + (next ? 1 : -1)), next);
    const selection = new Set<string>();
    for (let i = Math.min(runAnchor, newCursor); i <= Math.max(runAnchor, newCursor); i++) if (!this._isDisabled(ids[i])) selection.add(ids[i]);
    this._anchorId = ids[runAnchor];
    this._cursorId = ids[newCursor];
    this.hoveredId.set(ids[newCursor]);
    this._applySelection(selection);
    this.events.scrollToIndex(newCursor);
  }

  /** Espacio: suma o quita la fila con foco. */
  toggleHoveredSelection(): void {
    const id = this.hoveredId();
    if (this.disableSelection || id === null || this._isDisabled(id)) return;
    const selection = new Set(this.selection());
    if (!selection.delete(id)) {
      selection.add(id);
      this._cursorId = id;
    }
    this._applySelection(selection);
  }

  /** Flecha derecha/izquierda: abre o cierra la carpeta con foco; cerrada, va al padre. */
  expandCollapseHovered(expand: boolean): boolean {
    const id = this.hoveredId();
    const accessors = this._accessors;
    const target = id !== null ? this._find(id) : null;
    if (!accessors || target === null) return false;
    if (accessors.isContainer(target) && accessors.isExpanded(target) !== expand) {
      this.events.expansionChanged({ element: target, expanded: expand });
    } else if (!expand) {
      const parentId = accessors.getParentId(target);
      if (parentId !== null) this._selectSingle(parentId);
    }
    return true;
  }

  toggleNode(node: TableNode<T>): void {
    this.events.expansionChanged({ element: node.data, expanded: !node.expanded });
  }

  openElementByRow(id: string): void {
    const data = this._isDisabled(id) ? null : this._find(id);
    if (data !== null) this.events.openElement({ element: data, openElementEventType: OpenElementEventType.DoubleClick });
  }

  /** Enter: abre la fila elegida (si hay una sola). */
  requestOpenSelectedElement(): void {
    const selection = this.selection();
    if (selection.size !== 1) return;
    const id = [...selection][0];
    const data = this._isDisabled(id) ? null : this._find(id);
    if (data !== null) this.events.openElement({ element: data, openElementEventType: OpenElementEventType.Enter });
  }

  /** Lo que recibe el menú del clic derecho: la selección (eligiendo la fila si no estaba). */
  contextMenuElements(id: string): T[] {
    if (this._isDisabled(id)) return [];
    if (!this.isSelected(id)) this.select(id, { additive: false, range: false });
    const selected = this._collect(this.selection());
    return selected.length ? selected : this._collect(new Set([id]));
  }

  // -- Arrastrar ------------------------------------------------------------

  startRowDrag(id: string): void {
    if (this._isDisabled(id)) return;
    if (!this.isSelected(id)) this.select(id, { additive: false, range: false });
    this._dragId = id;
  }

  get isDraggingRow(): boolean {
    return this._dragId !== null;
  }

  dragOverRow(id: string, position: DropPosition): void {
    if (id === this._dragId) return;
    const current = this.dragTarget();
    if (!current || current.id !== id || current.position !== position) this.dragTarget.set({ id, position });
    this._maybeAutoExpand(id, position);
  }

  /** Arrastrando por encima de la primera o debajo de la última fila. */
  dragOverEdge(edge: 'start' | 'end' | null): void {
    if (this._dragId === null) return;
    if (edge === null) {
      this.clearDropTarget();
      return;
    }
    this._dragExpandId = null;
    const id = edge === 'start' ? (this.renderedIds()[0] ?? null) : this._lastRootRenderedId();
    if (id === null) return;
    const position = edge === 'start' ? 'above' : 'below';
    const target = this.dragTarget();
    if (!target || target.id !== id || target.position !== position) this.dragTarget.set({ id, position });
  }

  clearDropTarget(): void {
    this._dragExpandId = null;
    if (this.dragTarget() !== null) this.dragTarget.set(null);
  }

  endRowDrag(): void {
    this._dragId = null;
    this.clearDropTarget();
  }

  dropOnRow(id: string, event: DragEvent): void {
    const target = this.dragTarget();
    const position: DropPosition = target && target.id === id ? target.position : 'below';
    const item = this._find(id);
    this.endRowDrag();
    if (!item) return;
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length) {
      if (this.acceptFileDrops) this.events.dropElements({ event, files, parentId: this._dropParentId(item, 'center') });
      return;
    }
    if (this.isSelected(id)) return;
    const dragged = this._collect(this.selection());
    if (dragged.length) this.events.dropRows({ dragged, target: item, parentId: this._dropParentId(item, position), position, event });
  }

  dropOnBackground(event: DragEvent): void {
    const target = this.dragTarget();
    this.endRowDrag();
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length) {
      if (this.acceptFileDrops) this.events.dropElements({ event, files, parentId: null });
      return;
    }
    if (target === null || this.isSelected(target.id)) return;
    const item = this._find(target.id);
    const dragged = this._collect(this.selection());
    if (item && dragged.length) this.events.dropRows({ dragged, target: item, parentId: this._dropParentId(item, target.position), position: target.position, event });
  }

  // -- Internos -------------------------------------------------------------

  private _isDisabled(id: string): boolean {
    return this._disabledIds().has(id);
  }

  private _find(id: string): T | null {
    return this.data().find((item) => this.getId(item) === id) ?? null;
  }

  private _collect(selection: ReadonlySet<string>): T[] {
    if (!this._accessors || !selection.size) return [];
    const byId = new Map(this.data().map((item) => [this.getId(item), item] as const));
    return [...selection].map((id) => byId.get(id)).filter((v): v is T => v !== undefined);
  }

  private _selectSingle(id: string): void {
    this._anchorId = id;
    this._cursorId = id;
    this.hoveredId.set(id);
    this._applySelection(new Set([id]));
  }

  private _applySelection(selection: Set<string>): void {
    this.selection.set(selection);
    this._appliedSelectedIds = selection;
    this.events.selectElements(this._collect(selection));
  }

  private _scrollIdIntoView(id: string): void {
    const index = this.renderedIds().indexOf(id);
    if (index !== -1) this.events.scrollToIndex(index);
  }

  private _stepIndex(currentId: string | null, next: boolean): number {
    const found = currentId !== null ? this.renderedIds().indexOf(currentId) : -1;
    // Sin cursor: la primera (o la última hacia arriba).
    if (found === -1) return this._skipDisabled(next ? 0 : this.renderedIds().length - 1, next);
    return this._skipDisabled(this._clamp(found + (next ? 1 : -1)), next);
  }

  /** Salta filas desactivadas; si se acaba la lista, busca hacia el otro lado. */
  private _skipDisabled(index: number, next: boolean): number {
    const ids = this.renderedIds();
    const step = next ? 1 : -1;
    for (let i = index; i >= 0 && i < ids.length; i += step) if (!this._isDisabled(ids[i])) return i;
    for (let j = index; j >= 0 && j < ids.length; j -= step) if (!this._isDisabled(ids[j])) return j;
    return index;
  }

  private _clamp(index: number): number {
    return Math.max(0, Math.min(index, this.renderedIds().length - 1));
  }

  private _isSelectionExactlyRange(a: number, b: number): boolean {
    const ids = this.renderedIds();
    const selection = this.selection();
    let expected = 0;
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
      const id = ids[i];
      if (id === undefined) return false;
      if (this._isDisabled(id)) continue;
      expected++;
      if (!selection.has(id)) return false;
    }
    return selection.size === expected;
  }

  private _dropParentId(target: T, position: DropPosition): string | null {
    const accessors = this._accessors!;
    return position === 'center' && accessors.isContainer(target) ? accessors.getId(target) : accessors.getParentId(target);
  }

  private _lastRootRenderedId(): string | null {
    const accessors = this._accessors;
    if (!accessors) return null;
    const ids = new Set(this.data().map((item) => this.getId(item)));
    const rendered = this.renderedIds();
    for (let i = rendered.length - 1; i >= 0; i--) {
      const item = this._find(rendered[i]);
      const parentId = item ? accessors.getParentId(item) : null;
      if (item && (parentId === null || !ids.has(parentId))) return rendered[i];
    }
    return rendered[rendered.length - 1] ?? null;
  }

  /** Arrastrando sobre una carpeta cerrada, se abre tras un momento. */
  private _maybeAutoExpand(id: string, position: DropPosition): void {
    if (position !== 'center') {
      this._dragExpandId = null;
      return;
    }
    const accessors = this._accessors;
    const target = this._find(id);
    if (!accessors || !target || !accessors.isContainer(target) || accessors.isExpanded(target)) return;
    const now = Date.now();
    if (this._dragExpandId !== id) {
      this._dragExpandId = id;
      this._dragExpandTime = now;
      return;
    }
    if (now - this._dragExpandTime >= DragAutoExpandDelay) {
      this.events.expansionChanged({ element: target, expanded: true });
      this._dragExpandId = null;
    }
  }

  private _pruneSelection(data: readonly T[]): void {
    const current = this.selection();
    if (!this._accessors || !current.size) return;
    const ids = new Set(data.map((item) => this.getId(item)));
    const next = new Set([...current].filter((id) => ids.has(id)));
    if (next.size !== current.size) this.selection.set(next);
  }
}
