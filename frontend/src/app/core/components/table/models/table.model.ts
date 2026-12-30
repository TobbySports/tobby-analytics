// Tabla general de Tobby (inspirada en la de Metrica: mismas funciones, código propio).
import { InjectionToken } from '@angular/core';
export { ColumnType, OpenElementEventType, SortDirection, TableCell };
const TableCell = new InjectionToken('TABLE_CELL');
enum ColumnType {
  Integer = 'integer',
  Number = 'number',
  Text = 'text',
  Translation = 'translation',
  Expandable = 'expandable',
  Color = 'color',
  Date = 'date',
  Time = 'time',
  Progress = 'progress',
  Checkbox = 'checkbox',
  CheckboxEye = 'checkbox-eye',
  CheckboxMute = 'checkbox-mute',
  CheckboxLock = 'checkbox-lock',
}
enum SortDirection {
  Default = '',
  Ascendent = 'asc',
  Descendent = 'desc',
}
enum OpenElementEventType {
  Enter = 'enter',
  DoubleClick = 'double-click',
}

/** Una columna: qué campo muestra y cómo. */
export interface TableColumn<T = any> {
  /** Campo de la fila (también la clave de una plantilla propia `appCellDef`). */
  id: keyof T & string;
  label: string;
  type: ColumnType;
  /** Ancho en px; 0 o sin poner usa el de su tipo. La última columna ocupa el resto. */
  width?: number;
  /** Ancho en CSS (`100cqw` = el de la tabla); manda hasta que alguien ajuste la columna a mano. */
  track?: string;
  /** `false` = no se ordena al pulsar el encabezado. */
  sortable?: boolean;
  /** La celda recibe clics (botones, casillas); si no, el clic selecciona la fila. */
  actionable?: boolean;
  /** Ms → texto (columnas de tiempo); por defecto H:mm:ss. */
  format?: (value: unknown, row: T) => string;
}

/** Cómo leer cada fila. */
export interface TableAccessors<T> {
  getId(item: T): string;
  getParentId(item: T): string | null;
  isVisible(item: T): boolean;
  isDisabled(item: T): boolean;
  hasError(item: T): boolean;
  hasWarning(item: T): boolean;
  isContainer(item: T): boolean;
  isExpanded(item: T): boolean;
}

export interface SortState {
  columnId: string | null;
  direction: SortDirection;
}

export interface TableNode<T> {
  data: T;
  expanded: boolean;
  visible: boolean;
  disabled: boolean;
  error: boolean;
  warning: boolean;
  isContainer: boolean;
  level: number;
  /** Contenedor con hijos: muestra la flecha para plegar. */
  expandable: boolean;
}

export type DropPosition = 'above' | 'below' | 'center';

export interface RowDropEvent<T> {
  dragged: T[];
  target: T;
  parentId: string | null;
  position: DropPosition;
  event: DragEvent;
}

export interface FileDropEvent {
  event: DragEvent;
  files: File[];
  parentId: string | null;
}

export interface OpenElementEvent<T> {
  element: T;
  openElementEventType: OpenElementEventType;
}

export interface ExpansionEvent<T> {
  element: T;
  expanded: boolean;
}

export interface RowContextMenuEvent<T> {
  event: MouseEvent;
  elements: T[];
}
