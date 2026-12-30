import { compareNaturalSortKeys, naturalSortKey } from '../../../utils/natural-compare.utils';
import { BaseRowHeightPixels, DefaultColumnWidths, FallbackColumnWidth } from '../constants/table.constants';
import { ColumnType, SortDirection, type DropPosition, type SortState, type TableAccessors, type TableColumn, type TableNode } from '../models/table.model';

type BaseNode<T> = Omit<TableNode<T>, 'level' | 'expandable'>;

export function rowNode<T>(item: T, accessors: TableAccessors<T>): BaseNode<T> {
  return {
    data: item,
    expanded: accessors.isExpanded(item),
    visible: accessors.isVisible(item),
    disabled: accessors.isDisabled(item),
    error: accessors.hasError(item),
    warning: accessors.hasWarning(item),
    isContainer: accessors.isContainer(item),
  };
}

/**
 * Ordena por una columna. La clave de cada fila se arma una sola vez (no en
 * cada comparación); los textos usan orden natural («Clip 2» antes que «Clip 11»).
 */
export function sortedRows<T>(data: readonly T[], sort: SortState): readonly T[] {
  const columnId = sort.columnId;
  if (columnId === null) return data;
  const factor = sort.direction === SortDirection.Descendent ? -1 : 1;
  const rows = data.map((item) => {
    const value = (item as Record<string, unknown>)[columnId] as any;
    return { item, value, key: typeof value === 'string' ? naturalSortKey(value) : null };
  });
  rows.sort((a, b) => {
    if (a.key !== null && b.key !== null) return compareNaturalSortKeys(a.key, b.key) * factor;
    if (a.value > b.value) return factor;
    if (a.value < b.value) return -factor;
    return 0;
  });
  return rows.map((v) => v.item);
}

/** Filas en el orden en que se ven: ordenadas y con los hijos debajo de su padre abierto. */
export function displayOrderedNodes<T>(data: readonly T[], accessors: TableAccessors<T>, sort: SortState, ignoreExpansion = false): TableNode<T>[] {
  const nodes = sortedRows(data, sort).map((item) => {
    const node = rowNode(item, accessors);
    return ignoreExpansion ? { ...node, expanded: true } : node;
  });
  return flattenTree(nodes, accessors);
}

/** Árbol a lista: un padre que no está entre los datos cuenta como raíz. */
export function flattenTree<T>(nodes: readonly BaseNode<T>[], accessors: TableAccessors<T>): TableNode<T>[] {
  const ids = new Set(nodes.map((n) => accessors.getId(n.data)));
  const byParent = new Map<string | null, BaseNode<T>[]>();
  for (const node of nodes) {
    const raw = accessors.getParentId(node.data);
    const parent = raw !== null && ids.has(raw) ? raw : null;
    const siblings = byParent.get(parent);
    if (siblings) siblings.push(node);
    else byParent.set(parent, [node]);
  }
  const result: TableNode<T>[] = [];
  const visit = (node: BaseNode<T>, level: number) => {
    const children = byParent.get(accessors.getId(node.data)) ?? [];
    // Un contenedor muestra la flecha solo si tiene hijos.
    const expandable = node.isContainer && children.length > 0;
    result.push({ ...node, level, expandable });
    if (expandable && node.expanded) children.forEach((child) => visit(child, level + 1));
  };
  (byParent.get(null) ?? []).forEach((root) => visit(root, 0));
  return result;
}

/** Al pulsar un encabezado: ascendente → descendente → orden por defecto. */
export function nextSortState(current: SortState, columnId: string, defaultOrderId: string | null): SortState {
  if (current.columnId !== columnId || current.direction === SortDirection.Default) return { columnId, direction: SortDirection.Ascendent };
  if (current.direction === SortDirection.Ascendent) return { columnId, direction: SortDirection.Descendent };
  return { columnId: defaultOrderId, direction: SortDirection.Default };
}

export function sortArrow(column: TableColumn, sort: SortState): string | null {
  if (sort.columnId !== column.id || sort.direction === SortDirection.Default) return null;
  return sort.direction === SortDirection.Ascendent ? '▲' : '▼';
}

/** Dónde caería lo arrastrado según la altura del puntero en la fila. */
export function dropPositionIn(isContainer: boolean, clientY: number, rect: { top: number; height: number } | null): DropPosition {
  if (!rect || rect.height <= 0) return 'below';
  const ratio = (clientY - rect.top) / rect.height;
  if (isContainer) {
    if (ratio < 0.25) return 'above';
    if (ratio > 0.75) return 'below';
    return 'center';
  }
  return ratio < 0.5 ? 'above' : 'below';
}

export function rowHeightForScale(scale: number, base = BaseRowHeightPixels): number {
  return Math.max(base, base * scale * 0.6);
}

/** Ancho de la columna en la grilla; la última ocupa el resto. */
export function columnTrack(column: TableColumn, isLast: boolean): string {
  const width = column.width && column.width > 0 ? column.width : ((DefaultColumnWidths as Partial<Record<ColumnType, number>>)[column.type] ?? FallbackColumnWidth);
  if (column.track) return column.track;
  return isLast ? `minmax(${width}px, 1fr)` : `${width}px`;
}

export function sameIds(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false;
  for (const id of left) if (!right.has(id)) return false;
  return true;
}

/** Ms → «H:mm:ss» (como el formato de tiempo de las tablas de Metrica). */
export function formatTableTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Filas visibles con desplazamiento virtual (alto fijo): con un margen arriba y abajo. */
export function visibleRange(scrollTop: number, viewportHeight: number, rowHeight: number, total: number, overscan = 8): { start: number; end: number } {
  if (rowHeight <= 0 || total === 0) return { start: 0, end: 0 };
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const end = Math.min(total, Math.ceil((scrollTop + viewportHeight) / rowHeight) + overscan);
  return { start, end };
}
