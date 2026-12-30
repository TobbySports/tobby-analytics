import { NgTemplateOutlet } from '@angular/common';
import { AfterViewInit, Component, DestroyRef, ElementRef, OnDestroy, OnInit, computed, contentChildren, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { GeneralShortcutAction, TableShortcutAction } from '../../models/shortcuts/shortcut-actions.model';
import { LanguageService } from '../../services/language.service';
import { ShortcutService, type ActionDescriptor } from '../../services/shortcut.service';
import { CellDefDirective, HeaderCellDefDirective, type TableCellContext } from './directives/cell-def.directive';
import { ColumnType, SortDirection, type ExpansionEvent, type FileDropEvent, type OpenElementEvent, type RowContextMenuEvent, type RowDropEvent, type SortState, type TableColumn, type TableNode } from './models/table.model';
import { TableState } from './services/table-state';
import { columnTrack, dropPositionIn, formatTableTime, sortArrow, visibleRange } from './utils/table.utils';

const ColumnDragMime = 'application/x-tobby-table-column';

/**
 * Tabla general de Tobby, con las funciones de la tabla de Metrica: orden
 * por columna (natural para textos), selección con Ctrl y Mayús, teclado
 * (flechas, Mayús+flechas, Espacio, Enter, Ctrl+A), árbol plegable, filas
 * desactivadas, con error o aviso, arrastrar filas y archivos, columnas que
 * se ensanchan y se reordenan, zoom, celdas por tipo o plantillas propias, y
 * desplazamiento virtual (dibuja solo las filas a la vista).
 */
@Component({
  selector: 'app-table',
  imports: [NgTemplateOutlet],
  host: { '[style.--table-columns]': 'tracks()', '[style.--table-row-height.px]': 'state.rowHeight()' },
  template: `
    <div class="table" role="grid" [attr.aria-rowcount]="state.nodes().length" [attr.aria-multiselectable]="!disableSelection()" [class]="customClassName()"
      tabindex="0" (focusin)="onFocusIn()" (focusout)="onFocusOut($event)">
      <div #scroller class="scroll" (scroll)="onScroll()" (click)="state.clearSelection()" (contextmenu)="onBackgroundContextMenu($event)"
        (dragover)="onBackgroundDragOver($event)" (dragleave)="onBackgroundDragLeave($event)" (drop)="onBackgroundDrop($event)">
        <div #header class="header" role="row" (dragover)="onHeaderDragOver($event)" (drop)="onHeaderDrop($event)">
          @for (column of state.columns(); track column.id; let i = $index) {
            <div class="header-cell" role="columnheader" [class.sortable]="isSortable(column)" draggable="true"
              [attr.aria-sort]="ariaSort(column)" [attr.data-index]="i" [attr.data-column]="column.id" (click)="onSort(column, $event)" (dragstart)="onColumnDragStart(i, $event)">
              @if (headerTemplate(column); as template) {
                <ng-container *ngTemplateOutlet="template; context: { $implicit: column }" />
              } @else {
                <span class="label" [title]="column.label">{{ column.label }}</span>
              }
              @if (arrow(column); as a) { <span class="arrow" aria-hidden="true">{{ a }}</span> }
              <span class="resize" aria-hidden="true" (pointerdown)="onResizeStart(column, $event)" (click)="$event.stopPropagation()"></span>
            </div>
          }
        </div>
        <div class="body" [style.height.px]="state.nodes().length * state.rowHeight()">
          @for (node of visibleNodes(); track rowId(node); let i = $index) {
            <div class="row" role="row" [attr.data-row-id]="rowId(node)" [attr.aria-selected]="state.isSelected(rowId(node))" [attr.aria-level]="node.level + 1"
              [attr.aria-expanded]="node.expandable ? node.expanded : null" [attr.aria-disabled]="node.disabled || null"
              [style.top.px]="(range().start + i) * state.rowHeight()" [draggable]="!disableRowDrag() && !node.disabled"
              [class.selected]="state.isSelected(rowId(node))" [class.active]="state.activeId() === rowId(node)" [class.hovered]="!disableSelection() && state.hoveredId() === rowId(node)"
              [class.disabled]="node.disabled" [class.error]="node.error" [class.warning]="node.warning"
              [class.drop-above]="dropAt(node) === 'above'" [class.drop-below]="dropAt(node) === 'below'" [class.drop-center]="dropAt(node) === 'center'"
              (click)="onRowClick(node, $event)" (dblclick)="onRowDoubleClick(node, $event)" (contextmenu)="onRowContextMenu(node, $event)"
              (mouseenter)="mouseEnterElement.emit(node.data)" (mouseleave)="mouseLeaveElement.emit(node.data)"
              (dragstart)="onRowDragStart(node, $event)" (dragover)="onRowDragOver(node, $event)" (dragend)="onRowDragEnd()" (drop)="onRowDrop(node, $event)">
              @for (column of state.columns(); track column.id) {
                <div class="cell" role="gridcell" [class.actionable]="column.actionable" [attr.data-type]="column.type" [attr.data-column]="column.id">
                  @if (cellTemplate(column); as template) {
                    <ng-container *ngTemplateOutlet="template; context: cellContext(node, column, range().start + i)" />
                  } @else {
                    @switch (column.type) {
                      @case (types.Expandable) {
                        <span class="expandable" [style.padding-left.px]="node.level * 14">
                          @if (node.expandable) {
                            <span class="chevron" role="button" [attr.aria-label]="node.expanded ? 'Plegar' : 'Desplegar'" (pointerdown)="$event.stopPropagation(); state.toggleNode(node)" (click)="$event.stopPropagation()">{{ node.expanded ? '▾' : '▸' }}</span>
                          } @else { <span class="chevron-space"></span> }
                          <span class="text" [title]="text(node, column)">{{ text(node, column) }}</span>
                        </span>
                      }
                      @case (types.Color) { <span class="swatch" [style.background]="value(node, column)"></span> }
                      @case (types.Progress) {
                        <span class="progress"><span [style.width.%]="(+(value(node, column) ?? 0)) * 100"></span></span>
                        <span class="percent">{{ text(node, column) }}</span>
                      }
                      @case (types.Checkbox) { <span class="icon" [attr.aria-label]="value(node, column) ? 'Sí' : 'No'">{{ value(node, column) ? '☑' : '☐' }}</span> }
                      @case (types.CheckboxEye) { <span class="icon" [attr.aria-label]="value(node, column) ? 'Oculto' : 'Visible'">{{ value(node, column) ? '◌' : '👁' }}</span> }
                      @case (types.CheckboxMute) { <span class="icon" [attr.aria-label]="value(node, column) ? 'Sin sonido' : 'Con sonido'">{{ value(node, column) ? '🔇' : '🔊' }}</span> }
                      @case (types.CheckboxLock) { <span class="icon" [attr.aria-label]="value(node, column) ? 'Bloqueado' : 'Libre'">{{ value(node, column) ? '🔒' : '🔓' }}</span> }
                      @default { <span class="text" [class.numeric]="isNumeric(column)" [title]="text(node, column)">{{ text(node, column) }}</span> }
                    }
                  }
                </div>
              }
            </div>
          }
          @if (!state.nodes().length) {
            <ng-content select="[tableEmpty]" />
            @if (emptyText()) { <div class="empty">{{ emptyText() }}</div> }
          }
        </div>
      </div>
    </div>
  `,
  styles: `
    :host { display: block; min-height: 0; height: 100%; }
    .table { height: 100%; display: flex; flex-direction: column; overflow: hidden; border: 1px solid #cbd4d7; border-radius: .3rem; background: #fff; outline: none; }
    .table:focus-visible { outline: 2px solid #2f7d6d; outline-offset: 1px; }
    .scroll { flex: 1 1 auto; min-height: 0; overflow: auto; position: relative; container-type: inline-size; }
    .header, .row { display: grid; grid-template-columns: var(--table-columns); width: max-content; min-width: 100%; }
    .header { position: sticky; top: 0; z-index: 1; background: #edf3f2; border-bottom: 1px solid #cbd4d7; }
    .header-cell { position: relative; display: flex; align-items: center; gap: .25rem; height: 24px; padding: 0 .5rem; font-size: .85rem; font-weight: 600; white-space: nowrap; overflow: hidden; user-select: none; }
    .header-cell:not(:last-child) { border-right: 1px solid #cbd4d7; }
    .header-cell.sortable { cursor: pointer; }
    .header-cell .label { overflow: hidden; text-overflow: ellipsis; }
    .arrow { font-size: .6rem; }
    .resize { position: absolute; top: 0; right: 0; bottom: 0; width: 6px; cursor: col-resize; }
    .body { position: relative; }
    .row { position: absolute; left: 0; right: 0; height: var(--table-row-height); box-sizing: border-box; font-size: var(--table-cell-font-size, .9rem); border-bottom: 1px solid #eef2f2; cursor: default; }
    .row:hover { background: #f1f7f5; }
    .row.selected { background: #cfe7e1; }
    .row.hovered, .row.active { outline: 1px solid #8fa5a0; outline-offset: -2px; }
    .row.active { outline-color: #2f7d6d; }
    .row.disabled { opacity: .5; }
    .row.error { color: #b42318; }
    .row.warning { color: #a15c07; }
    .row.drop-above::after, .row.drop-below::after { content: ''; position: absolute; left: 0; width: 100%; height: 2px; background: #2f7d6d; }
    .row.drop-above::after { top: 0; }
    .row.drop-below::after { bottom: 0; }
    .row.drop-center { outline: 2px solid #2f7d6d; outline-offset: -2px; }
    .cell { display: flex; align-items: center; gap: .3rem; min-width: 0; padding: 0 .5rem; white-space: nowrap; overflow: hidden; }
    .cell:not(.actionable) > * { pointer-events: none; }
    .cell .chevron { pointer-events: auto; cursor: pointer; width: 1rem; text-align: center; }
    .chevron-space { display: inline-block; width: 1rem; }
    .expandable { display: flex; align-items: center; gap: .15rem; min-width: 0; }
    .text { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    .numeric { margin-left: auto; font-variant-numeric: tabular-nums; }
    .swatch { width: 1rem; height: 1rem; border: 1px solid #8a9599; border-radius: .2rem; }
    .progress { flex: 1; height: .45rem; background: #e3e9e9; border-radius: .3rem; overflow: hidden; }
    .progress span { display: block; height: 100%; background: #2f7d6d; }
    .percent { font-variant-numeric: tabular-nums; font-size: .85em; }
    .empty { padding: .75rem; opacity: .7; }
  `,
})
export class TableComponent<T = any> implements OnInit, AfterViewInit, OnDestroy {
  readonly columns = input.required<TableColumn<T>[]>();
  readonly data = input.required<readonly T[]>();
  readonly getId = input<(item: T) => string>((item) => (item as { id?: string; _id?: string }).id ?? (item as { _id: string })._id);
  readonly getParentId = input<(item: T) => string | null>(() => null);
  readonly isVisible = input<(item: T) => boolean>(() => true);
  readonly isDisabled = input<(item: T) => boolean>(() => false);
  readonly hasError = input<(item: T) => boolean>(() => false);
  readonly hasWarning = input<(item: T) => boolean>(() => false);
  readonly isContainer = input<(item: T) => boolean>(() => false);
  readonly isExpanded = input<(item: T) => boolean>(() => false);
  /** Con esto la tabla tiene atajos de teclado (activos mientras tiene el foco). */
  readonly componentId = input<string | null>(null);
  readonly customClassName = input('');
  readonly selectedElementIds = input<ReadonlySet<string> | null>(null);
  readonly disableSelection = input(false);
  readonly showHiddenElements = input(false);
  /** Columna del orden por defecto; sin esto no se ordena al pulsar encabezados. */
  readonly defaultOrderId = input<string | null>(null);
  readonly sortState = input<SortState | null>(null);
  /** El orden lo hace quien usa la tabla (recibe `sortColumn`). */
  readonly externalSort = input(false);
  readonly acceptFileDrops = input(false);
  readonly disableRowDrag = input(true);
  readonly activeElementId = input<string | null>(null);
  readonly hoveredElementId = input<string | null>(null);
  readonly baseRowHeight = input(22);
  readonly tableScale = input(1);
  readonly emptyText = input('');

  readonly sortColumn = output<SortState>();
  readonly selectElements = output<T[]>();
  readonly contextMenuElements = output<RowContextMenuEvent<T>>();
  readonly contextMenu = output<MouseEvent>();
  readonly dropRows = output<RowDropEvent<T>>();
  readonly dropElements = output<FileDropEvent>();
  readonly openElement = output<OpenElementEvent<T>>();
  readonly expansionChanged = output<ExpansionEvent<T>>();
  readonly renderedElementIds = output<string[]>();
  readonly mouseEnterElement = output<T>();
  readonly mouseLeaveElement = output<T>();

  protected readonly types = ColumnType;
  readonly state = new TableState<T>();
  private readonly _language = inject(LanguageService);
  private readonly _shortcuts = inject(ShortcutService);
  private readonly _host = inject(ElementRef<HTMLElement>);
  private readonly _scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly _header = viewChild<ElementRef<HTMLElement>>('header');
  private readonly _cellDefs = contentChildren(CellDefDirective);
  private readonly _headerDefs = contentChildren(HeaderCellDefDirective);
  private readonly _scrollTop = signal(0);
  private readonly _viewportHeight = signal(600);
  private _descriptors: ActionDescriptor[] = [];
  private _resize: { columnId: string; startWidth: number; startX: number } | null = null;
  private _observer: ResizeObserver | null = null;

  protected readonly tracks = computed(() => {
    const columns = this.state.columns();
    return columns.map((c, i) => columnTrack(c, i === columns.length - 1)).join(' ');
  });
  /** Desplazamiento virtual: solo las filas a la vista (y un margen). */
  protected readonly range = computed(() => visibleRange(this._scrollTop(), this._viewportHeight(), this.state.rowHeight(), this.state.nodes().length));
  protected readonly visibleNodes = computed(() => this.state.nodes().slice(this.range().start, this.range().end));
  private readonly _cellTemplates = computed(() => new Map(this._cellDefs().map((d) => [d.key(), d.template])));
  private readonly _headerTemplates = computed(() => new Map(this._headerDefs().map((d) => [d.key(), d.template])));

  constructor() {
    this.state.events = {
      selectElements: (elements) => this.selectElements.emit(elements),
      sortColumn: (state) => this.sortColumn.emit(state),
      expansionChanged: (event) => this.expansionChanged.emit(event),
      openElement: (event) => this.openElement.emit(event),
      dropRows: (event) => this.dropRows.emit(event),
      dropElements: (event) => this.dropElements.emit(event),
      scrollToIndex: (index) => this.scrollToIndex(index),
    };
    // Las entradas pasan al estado.
    effect(() => {
      const accessors = { getId: this.getId(), getParentId: this.getParentId(), isVisible: this.isVisible(), isDisabled: this.isDisabled(), hasError: this.hasError(), hasWarning: this.hasWarning(), isContainer: this.isContainer(), isExpanded: this.isExpanded() };
      untracked(() => this.state.configureAccessors(accessors));
    });
    effect(() => {
      const columns = this.columns();
      untracked(() => this.state.columns.set(columns.map((c) => ({ ...c }))));
    });
    effect(() => {
      const data = this.data();
      untracked(() => this.state.setData(data));
    });
    effect(() => {
      const ids = this.selectedElementIds();
      untracked(() => this.state.setSelectedElementIds(ids));
    });
    effect(() => {
      const sort = this.sortState();
      if (sort) untracked(() => this.state.sort.set(sort));
    });
    effect(() => {
      const [defaultOrder, external, active, hidden, scale, base] = [this.defaultOrderId(), this.externalSort(), this.activeElementId(), this.showHiddenElements(), this.tableScale(), this.baseRowHeight()];
      untracked(() => {
        this.state.setDefaultOrder(defaultOrder);
        this.state.externalSort.set(external);
        this.state.activeId.set(active);
        this.state.showHidden.set(hidden);
        this.state.scale.set(scale);
        this.state.baseRowHeight.set(base);
      });
    });
    effect(() => {
      const hovered = this.hoveredElementId();
      untracked(() => this.state.hoveredId.set(hovered));
    });
    effect(() => {
      this.state.disableSelection = this.disableSelection();
      this.state.disableRowDrag = this.disableRowDrag();
      this.state.acceptFileDrops = this.acceptFileDrops();
    });
    effect(() => {
      const ids = this.state.renderedIds();
      untracked(() => this.renderedElementIds.emit(ids));
    });
    inject(DestroyRef).onDestroy(() => this._endResize());
  }

  ngOnInit(): void {
    const id = this.componentId();
    if (id && !this.disableSelection()) {
      this._descriptors = this._buildShortcuts();
      this._shortcuts.addByComponentId(id, this._descriptors);
    }
  }

  ngAfterViewInit(): void {
    const scroller = this._scroller()?.nativeElement;
    if (scroller && typeof ResizeObserver !== 'undefined') {
      this._observer = new ResizeObserver(() => this._viewportHeight.set(scroller.clientHeight || 600));
      this._observer.observe(scroller);
    }
  }

  ngOnDestroy(): void {
    const id = this.componentId();
    if (id && this._descriptors.length) {
      this._shortcuts.disableComponentId(id);
      this._shortcuts.removeByComponentId(id, this._descriptors);
    }
    this._observer?.disconnect();
  }

  /** Lleva esa fila a la vista. */
  scrollToIndex(index: number): void {
    const scroller = this._scroller()?.nativeElement;
    if (!scroller) return;
    const height = this.state.rowHeight();
    const header = this._header()?.nativeElement.offsetHeight || 24;
    const top = index * height;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (top + height > scroller.scrollTop + scroller.clientHeight - header) scroller.scrollTop = top + height - scroller.clientHeight + header;
    this._scrollTop.set(scroller.scrollTop);
  }

  /** Ids en el orden en que se ven (para quien la usa). */
  getDisplayOrderedIds(): string[] {
    return this.state.renderedIds();
  }

  // -- Plantilla ------------------------------------------------------------

  protected rowId(node: TableNode<T>): string {
    return this.state.getId(node.data);
  }

  protected value(node: TableNode<T>, column: TableColumn<T>): any {
    return (node.data as Record<string, unknown>)[column.id];
  }

  protected text(node: TableNode<T>, column: TableColumn<T>): string {
    const value = this.value(node, column);
    if (column.format) return column.format(value, node.data);
    if (value === null || value === undefined) return '';
    switch (column.type) {
      case ColumnType.Integer:
        return String(Math.round(Number(value)));
      case ColumnType.Number:
        return Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 });
      case ColumnType.Time:
        return formatTableTime(Number(value));
      case ColumnType.Date:
        return new Date(Number(value)).toLocaleString();
      case ColumnType.Progress:
        return `${Math.round(Number(value) * 100)} %`;
      case ColumnType.Translation:
        return this._language.translate(value as string);
      default:
        return String(value);
    }
  }

  protected isNumeric(column: TableColumn<T>): boolean {
    return column.type === ColumnType.Integer || column.type === ColumnType.Number || column.type === ColumnType.Time;
  }

  protected cellTemplate(column: TableColumn<T>) {
    return this._cellTemplates().get(column.id) ?? this._cellTemplates().get(column.type) ?? null;
  }

  protected headerTemplate(column: TableColumn<T>) {
    return this._headerTemplates().get(column.id) ?? this._headerTemplates().get(column.type) ?? null;
  }

  protected cellContext(node: TableNode<T>, column: TableColumn<T>, index: number): TableCellContext<T> {
    const id = this.rowId(node);
    return { $implicit: this.value(node, column), rowId: id, row: node.data, node, index, columnId: column.id, isSelected: () => this.state.isSelected(id), toggle: () => this.state.toggleNode(node) };
  }

  protected isSortable(column: TableColumn<T>): boolean {
    return this.state.sortingEnabled() && column.sortable !== false;
  }

  protected arrow(column: TableColumn<T>): string | null {
    return sortArrow(column, this.state.sort());
  }

  protected ariaSort(column: TableColumn<T>): string | null {
    const sort = this.state.sort();
    if (sort.columnId !== column.id || sort.direction === SortDirection.Default) return this.isSortable(column) ? 'none' : null;
    return sort.direction === SortDirection.Ascendent ? 'ascending' : 'descending';
  }

  protected dropAt(node: TableNode<T>): string | null {
    const target = this.state.dragTarget();
    return target && target.id === this.rowId(node) ? target.position : null;
  }

  // -- Gestos ---------------------------------------------------------------

  protected onScroll(): void {
    this._scrollTop.set(this._scroller()?.nativeElement.scrollTop ?? 0);
  }

  protected onSort(column: TableColumn<T>, event: MouseEvent): void {
    event.stopPropagation();
    if (this.isSortable(column)) this.state.sortBy(column.id);
  }

  protected onRowClick(node: TableNode<T>, event: MouseEvent): void {
    event.stopPropagation();
    this.state.select(this.rowId(node), { additive: event.ctrlKey || event.metaKey, range: event.shiftKey });
  }

  protected onRowDoubleClick(node: TableNode<T>, event: MouseEvent): void {
    event.stopPropagation();
    this.state.openElementByRow(this.rowId(node));
  }

  protected onRowContextMenu(node: TableNode<T>, event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    const elements = this.state.contextMenuElements(this.rowId(node));
    if (elements.length) this.contextMenuElements.emit({ event, elements });
  }

  protected onBackgroundContextMenu(event: MouseEvent): void {
    event.preventDefault();
    this.contextMenu.emit(event);
  }

  protected onRowDragStart(node: TableNode<T>, event: DragEvent): void {
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    this.state.startRowDrag(this.rowId(node));
  }

  protected onRowDragOver(node: TableNode<T>, event: DragEvent): void {
    if (!this._acceptsDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const row = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.state.dragOverRow(this.rowId(node), dropPositionIn(node.isContainer, event.clientY, row));
  }

  protected onRowDrop(node: TableNode<T>, event: DragEvent): void {
    if (!this._acceptsDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    this.state.dropOnRow(this.rowId(node), event);
  }

  protected onRowDragEnd(): void {
    this.state.endRowDrag();
  }

  protected onBackgroundDragOver(event: DragEvent): void {
    if (!this._acceptsDrag(event)) return;
    event.preventDefault();
    const rows = [...(this._host.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.row')];
    const first = rows[0]?.getBoundingClientRect();
    const last = rows[rows.length - 1]?.getBoundingClientRect();
    this.state.dragOverEdge(first && event.clientY < first.top ? 'start' : last && event.clientY > last.bottom ? 'end' : null);
  }

  protected onBackgroundDragLeave(event: DragEvent): void {
    const scroller = this._scroller()?.nativeElement;
    if (this.state.isDraggingRow || !scroller) return;
    const r = scroller.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) this.state.clearDropTarget();
  }

  protected onBackgroundDrop(event: DragEvent): void {
    if (!this._acceptsDrag(event)) return;
    event.preventDefault();
    this.state.dropOnBackground(event);
  }

  /** Columnas: arrastrar el encabezado lo cambia de lugar. */
  protected onColumnDragStart(index: number, event: DragEvent): void {
    if (this._resize) {
      event.preventDefault();
      return;
    }
    event.dataTransfer?.setData(ColumnDragMime, String(index));
  }

  protected onHeaderDragOver(event: DragEvent): void {
    if (event.dataTransfer?.types.includes(ColumnDragMime)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  protected onHeaderDrop(event: DragEvent): void {
    const from = event.dataTransfer?.getData(ColumnDragMime);
    if (!from) return;
    event.preventDefault();
    event.stopPropagation();
    const cell = (event.target as HTMLElement).closest<HTMLElement>('.header-cell');
    const to = cell ? Number(cell.dataset['index']) : this.state.columns().length - 1;
    this.state.reorderColumn(Number(from), to);
  }

  /** Columnas: arrastrar el borde derecho cambia el ancho. */
  protected onResizeStart(column: TableColumn<T>, event: PointerEvent): void {
    event.preventDefault();
    event.stopPropagation();
    const cell = (event.target as HTMLElement).closest('.header-cell');
    if (!cell) return;
    this._resize = { columnId: column.id, startWidth: cell.getBoundingClientRect().width, startX: event.clientX };
    document.addEventListener('pointermove', this._onResizeMove);
    document.addEventListener('pointerup', this._endResize);
  }

  private readonly _onResizeMove = (event: PointerEvent) => {
    if (this._resize) this.state.resizeColumn(this._resize.columnId, this._resize.startWidth + (event.clientX - this._resize.startX));
  };

  private readonly _endResize = () => {
    document.removeEventListener('pointermove', this._onResizeMove);
    document.removeEventListener('pointerup', this._endResize);
    this._resize = null;
  };

  /** Con el foco en la tabla sus atajos mandan; al salir, se apagan. */
  protected onFocusIn(): void {
    const id = this.componentId();
    if (id && this._descriptors.length) this._shortcuts.enableComponentId(id, false);
  }

  protected onFocusOut(event: FocusEvent): void {
    const id = this.componentId();
    if (!id || !this._descriptors.length) return;
    if (event.relatedTarget && (this._host.nativeElement as HTMLElement).contains(event.relatedTarget as Node)) return;
    this._shortcuts.disableComponentId(id);
  }

  private _acceptsDrag(event: DragEvent): boolean {
    const types = event.dataTransfer?.types ?? [];
    if (types.includes(ColumnDragMime)) return false;
    return this.state.isDraggingRow || (this.acceptFileDrops() && types.includes('Files'));
  }

  private _buildShortcuts(): ActionDescriptor[] {
    const s = this.state;
    const prevent = (fn: () => void) => (event: KeyboardEvent) => {
      event?.preventDefault();
      fn();
    };
    const descriptors: ActionDescriptor[] = [
      { shortcut: TableShortcutAction.NavigateUp, handler: prevent(() => s.navigateSelection(false)) },
      { shortcut: TableShortcutAction.NavigateDown, handler: prevent(() => s.navigateSelection(true)) },
      { shortcut: TableShortcutAction.ToHoveredUp, handler: prevent(() => s.navigateHover(false)) },
      { shortcut: TableShortcutAction.ToHoveredDown, handler: prevent(() => s.navigateHover(true)) },
      { shortcut: TableShortcutAction.ExtendSelectionUp, handler: prevent(() => s.extendSelection(false)) },
      { shortcut: TableShortcutAction.ExtendSelectionDown, handler: prevent(() => s.extendSelection(true)) },
      // Solo se consume la tecla si había una carpeta que abrir o cerrar.
      { shortcut: TableShortcutAction.CloseContainer, handler: (event) => s.expandCollapseHovered(false) && event?.preventDefault() },
      { shortcut: TableShortcutAction.OpenContainer, handler: (event) => s.expandCollapseHovered(true) && event?.preventDefault() },
      { shortcut: TableShortcutAction.ToggleSelection, handler: prevent(() => s.toggleHoveredSelection()) },
      { shortcut: TableShortcutAction.OpenElement, handler: () => s.requestOpenSelectedElement() },
      { shortcut: GeneralShortcutAction.SelectAll, handler: prevent(() => s.selectAll()) },
      { shortcut: GeneralShortcutAction.DeselectAll, handler: () => s.clearSelection() },
    ];
    return descriptors;
  }
}
