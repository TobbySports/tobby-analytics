import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { LanguageService } from '../../services/language.service';
import { ShortcutService } from '../../services/shortcut.service';
import { InlineTextEditComponent, RenameClickDelayMs } from './components/inline-text-edit/inline-text-edit.component';
import { CellDefDirective } from './directives/cell-def.directive';
import { ColumnType, OpenElementEventType, SortDirection, type TableAccessors, type TableColumn } from './models/table.model';
import { TableState } from './services/table-state';
import { Paginator, computePaginatorState } from './table-pagination/paginator.class';
import { TableComponent } from './table.component';
import { displayOrderedNodes, dropPositionIn, nextSortState, visibleRange } from './utils/table.utils';

interface Row {
  id: string;
  name: string;
  value: number;
  parent: string | null;
  folder?: boolean;
  open?: boolean;
  hidden?: boolean;
  off?: boolean;
}

const accessors: TableAccessors<Row> = {
  getId: (r) => r.id,
  getParentId: (r) => r.parent,
  isVisible: (r) => !r.hidden,
  isDisabled: (r) => !!r.off,
  hasError: () => false,
  hasWarning: () => false,
  isContainer: (r) => !!r.folder,
  isExpanded: (r) => !!r.open,
};

const flat = (): Row[] => [
  { id: 'a', name: 'Clip 11', value: 3, parent: null },
  { id: 'b', name: 'Clip 2', value: 1, parent: null },
  { id: 'c', name: 'Clip 1', value: 2, parent: null, off: true },
  { id: 'd', name: 'Clip 3', value: 5, parent: null },
];

function makeState(rows = flat()) {
  const state = new TableState<Row>();
  const events = { selectElements: vi.fn(), sortColumn: vi.fn(), expansionChanged: vi.fn(), openElement: vi.fn(), dropRows: vi.fn(), dropElements: vi.fn(), scrollToIndex: vi.fn() };
  state.events = events;
  state.configureAccessors(accessors);
  state.setData(rows);
  return { state, events };
}

describe('utilidades de la tabla', () => {
  it('ordena textos en orden natural y arma el árbol', () => {
    const nodes = displayOrderedNodes(flat(), accessors, { columnId: 'name', direction: SortDirection.Ascendent });
    expect(nodes.map((n) => n.data.name)).toEqual(['Clip 1', 'Clip 2', 'Clip 3', 'Clip 11']);
    const tree: Row[] = [
      { id: 'f', name: 'Carpeta', value: 0, parent: null, folder: true, open: false },
      { id: 'x', name: 'Hijo', value: 0, parent: 'f' },
      { id: 'y', name: 'Huérfano', value: 0, parent: 'no-existe' },
    ];
    expect(displayOrderedNodes(tree, accessors, { columnId: null, direction: SortDirection.Default }).map((n) => [n.data.id, n.level, n.expandable])).toEqual([['f', 0, true], ['y', 0, false]]);
    tree[0].open = true;
    expect(displayOrderedNodes(tree, accessors, { columnId: null, direction: SortDirection.Default }).map((n) => [n.data.id, n.level])).toEqual([['f', 0], ['x', 1], ['y', 0]]);
  });

  it('el orden pasa por ascendente, descendente y vuelve al de por defecto', () => {
    let s = nextSortState({ columnId: 'start', direction: SortDirection.Default }, 'name', 'start');
    expect(s).toEqual({ columnId: 'name', direction: SortDirection.Ascendent });
    s = nextSortState(s, 'name', 'start');
    expect(s.direction).toBe(SortDirection.Descendent);
    expect(nextSortState(s, 'name', 'start')).toEqual({ columnId: 'start', direction: SortDirection.Default });
  });

  it('posición al soltar y filas visibles', () => {
    expect(dropPositionIn(true, 105, { top: 100, height: 40 })).toBe('above');
    expect(dropPositionIn(true, 120, { top: 100, height: 40 })).toBe('center');
    expect(dropPositionIn(false, 125, { top: 100, height: 40 })).toBe('below');
    expect(visibleRange(220, 110, 22, 1000, 2)).toEqual({ start: 8, end: 17 });
    expect(visibleRange(0, 100, 22, 0)).toEqual({ start: 0, end: 0 });
  });

  it('paginador: ajusta la página si la lista se achica', () => {
    expect(computePaginatorState(51, 9, 25)).toMatchObject({ pageIndex: 2, totalPages: 3, startIndex: 50, endIndex: 51, hasNextPage: false });
    const items = signal(Array.from({ length: 30 }, (_, i) => i));
    const paginator = new Paginator(items, (n) => `#${n}`, 10);
    paginator.nextPage();
    paginator.nextPage();
    expect(paginator.page()[0]).toBe('#20');
    items.set(items().slice(0, 12));
    expect(paginator.state().pageIndex).toBe(1);
    paginator.setPageSize(5);
    expect(paginator.state()).toMatchObject({ pageIndex: 0, totalPages: 3 });
  });
});

describe('estado de la tabla', () => {
  it('clic, Ctrl+clic y Mayús+clic (sin filas desactivadas)', () => {
    const { state, events } = makeState();
    state.select('a', { additive: false, range: false });
    state.select('d', { additive: false, range: true });
    expect([...state.selection()]).toEqual(['a', 'b', 'd']);
    state.select('b', { additive: true, range: false });
    expect([...state.selection()]).toEqual(['a', 'd']);
    expect(events.selectElements).toHaveBeenLastCalledWith([expect.objectContaining({ id: 'a' }), expect.objectContaining({ id: 'd' })]);
    state.select('c', { additive: false, range: false });
    expect([...state.selection()]).toEqual(['a', 'd']);
  });

  it('teclado: flechas saltan las desactivadas, Mayús extiende, Espacio alterna, Ctrl+A y Enter', () => {
    const { state, events } = makeState();
    state.navigateSelection(true);
    expect([...state.selection()]).toEqual(['a']);
    state.navigateSelection(true);
    state.navigateSelection(true);
    expect([...state.selection()]).toEqual(['d']);
    expect(events.scrollToIndex).toHaveBeenLastCalledWith(3);
    // La desactivada se salta: un paso hacia arriba ya llega a «b».
    state.extendSelection(false);
    expect([...state.selection()].sort()).toEqual(['b', 'd']);
    state.toggleHoveredSelection();
    expect(state.isSelected('b')).toBe(false);
    state.selectAll();
    expect(state.selection().size).toBe(3);
    state.select('b', { additive: false, range: false });
    state.requestOpenSelectedElement();
    expect(events.openElement).toHaveBeenCalledWith({ element: expect.objectContaining({ id: 'b' }), openElementEventType: OpenElementEventType.Enter });
  });

  it('ordenar, quitar de la selección lo que ya no está y abrir carpetas', () => {
    const { state, events } = makeState();
    state.setDefaultOrder('value');
    state.sortBy('name');
    expect(state.nodes().map((n) => n.data.id)).toEqual(['c', 'b', 'd', 'a']);
    state.select('a', { additive: false, range: false });
    state.setData(flat().filter((r) => r.id !== 'a'));
    expect(state.selection().size).toBe(0);
    state.externalSort.set(true);
    state.sortBy('value');
    expect(events.sortColumn).toHaveBeenCalled();
    const tree = makeState([{ id: 'f', name: 'F', value: 0, parent: null, folder: true }, { id: 'x', name: 'X', value: 0, parent: 'f' }]);
    tree.state.hoveredId.set('f');
    expect(tree.state.expandCollapseHovered(true)).toBe(true);
    expect(tree.events.expansionChanged).toHaveBeenCalledWith({ element: expect.objectContaining({ id: 'f' }), expanded: true });
  });

  it('arrastrar filas avisa a dónde caen; columnas se ensanchan y reordenan', () => {
    const { state, events } = makeState();
    state.columns.set([{ id: 'name', label: 'Nombre', type: ColumnType.Text }, { id: 'value', label: 'Valor', type: ColumnType.Number }]);
    state.startRowDrag('a');
    state.dragOverRow('d', 'above');
    state.dropOnRow('d', { dataTransfer: { files: [] } } as unknown as DragEvent);
    expect(events.dropRows).toHaveBeenCalledWith(expect.objectContaining({ dragged: [expect.objectContaining({ id: 'a' })], position: 'above', parentId: null }));
    state.resizeColumn('name', 10);
    expect(state.columns()[0].width).toBe(40);
    state.reorderColumn(0, 1);
    expect(state.columns().map((c) => c.id)).toEqual(['value', 'name']);
  });
});

@Component({
  imports: [TableComponent, CellDefDirective, InlineTextEditComponent],
  template: `
    <app-table [columns]="columns" [data]="rows()" [getId]="getId" defaultOrderId="value" componentId="tabla-prueba" emptyText="Vacía"
      (selectElements)="selected = $event" (openElement)="opened = $event.element.id" (contextMenuElements)="menu = $event.elements.length">
      <ng-template appCellDef="name" let-value let-isSelected="isSelected" let-row="row">
        <app-inline-text-edit [value]="value" [isRowSelected]="isSelected" (committed)="renamed = row.id + ':' + $event" />
      </ng-template>
    </app-table>
  `,
})
class HostComponent {
  readonly rows = signal(flat());
  readonly getId = (r: Row) => r.id;
  readonly columns: TableColumn<Row>[] = [
    { id: 'name', label: 'Nombre', type: ColumnType.Text, actionable: true },
    { id: 'value', label: 'Valor', type: ColumnType.Integer },
  ];
  selected: Row[] = [];
  opened = '';
  menu = 0;
  renamed = '';
}

describe('componente tabla', () => {
  it('dibuja, ordena con el encabezado, elige, abre con doble clic y edita en el lugar', async () => {
    vi.useFakeTimers();
    const shortcuts = { addByComponentId: vi.fn(), removeByComponentId: vi.fn(), enableComponentId: vi.fn(), disableComponentId: vi.fn() };
    TestBed.configureTestingModule({ providers: [{ provide: ShortcutService, useValue: shortcuts }, { provide: LanguageService, useValue: { translate: (k: string) => k } }] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const names = () => [...root.querySelectorAll('.row')].map((r) => r.querySelector('.cell')!.textContent!.trim());
    expect(names()).toEqual(['Clip 2', 'Clip 1', 'Clip 11', 'Clip 3']);
    expect(shortcuts.addByComponentId).toHaveBeenCalledWith('tabla-prueba', expect.any(Array));
    const nameHeader = root.querySelector('.header-cell') as HTMLElement;
    nameHeader.click();
    fixture.detectChanges();
    expect(names()).toEqual(['Clip 1', 'Clip 2', 'Clip 3', 'Clip 11']);
    expect(nameHeader.getAttribute('aria-sort')).toBe('ascending');
    const rows = () => [...root.querySelectorAll<HTMLElement>('.row')];
    rows()[1].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.selected.map((r) => r.id)).toEqual(['b']);
    rows()[3].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    fixture.detectChanges();
    expect(fixture.componentInstance.selected.map((r) => r.id).sort()).toEqual(['a', 'b', 'd']);
    rows()[2].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(fixture.componentInstance.opened).toBe('d');
    rows()[2].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(fixture.componentInstance.menu).toBe(3);
    // Clic sobre el nombre de una fila ya elegida: se edita.
    rows()[1].click();
    fixture.detectChanges();
    (rows()[1].querySelector('.text') as HTMLElement).click();
    vi.advanceTimersByTime(RenameClickDelayMs + 10);
    fixture.detectChanges();
    const field = root.querySelector('input.edit') as HTMLInputElement;
    expect(field.value).toBe('Clip 2');
    field.value = 'Gol';
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(fixture.componentInstance.renamed).toBe('b:Gol');
    // Foco: los atajos de la tabla se encienden y se apagan.
    root.querySelector<HTMLElement>('.table')!.dispatchEvent(new FocusEvent('focusin'));
    expect(shortcuts.enableComponentId).toHaveBeenCalledWith('tabla-prueba', false);
    root.querySelector<HTMLElement>('.table')!.dispatchEvent(new FocusEvent('focusout'));
    expect(shortcuts.disableComponentId).toHaveBeenCalledWith('tabla-prueba');
    fixture.componentInstance.rows.set([]);
    fixture.detectChanges();
    expect(root.querySelector('.empty')?.textContent).toContain('Vacía');
    vi.useRealTimers();
  });
});

describe('selección pedida desde afuera', () => {
  it('se completa cuando llegan las filas que nombra (p. ej. al subir de carpeta)', () => {
    const { state, events } = makeState([{ id: 'a', name: 'A', value: 1, parent: null }]);
    // La selección llega antes que la fila 'x'.
    state.setSelectedElementIds(new Set(['x']));
    expect([...state.selection()]).toEqual([]);
    state.setData([{ id: 'a', name: 'A', value: 1, parent: null }, { id: 'x', name: 'X', value: 2, parent: null }]);
    expect([...state.selection()]).toEqual(['x']);
    // No se vuelve a avisar hacia afuera: la selección ya venía de afuera.
    expect(events.selectElements).not.toHaveBeenCalled();
  });

  it('una selección hecha en la tabla no la pisa la pedida antes', () => {
    const rows = flat();
    const { state } = makeState(rows);
    state.setSelectedElementIds(new Set(['a']));
    state.clearSelection();
    state.setData([...rows]);
    expect([...state.selection()]).toEqual([]);
  });
});
