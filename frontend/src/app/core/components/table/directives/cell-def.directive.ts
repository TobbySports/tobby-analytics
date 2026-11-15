import { Directive, TemplateRef, inject, input } from '@angular/core';

/** Contexto de una plantilla de celda. */
export interface TableCellContext<T = any> {
  $implicit: unknown;
  rowId: string;
  row: T;
  index: number;
  columnId: string;
  isSelected: () => boolean;
  toggle: () => void;
}

/**
 * Plantilla propia para una columna (por su id) o para un tipo de columna:
 * `<ng-template appCellDef="name" let-value let-row="row">…</ng-template>`.
 */
@Directive({ selector: 'ng-template[appCellDef]' })
export class CellDefDirective {
  readonly key = input.required<string>({ alias: 'appCellDef' });
  readonly template = inject<TemplateRef<TableCellContext>>(TemplateRef);
}

/** Plantilla propia para el encabezado de un tipo de columna. */
@Directive({ selector: 'ng-template[appHeaderCellDef]' })
export class HeaderCellDefDirective {
  readonly key = input.required<string>({ alias: 'appHeaderCellDef' });
  readonly template = inject<TemplateRef<{ $implicit: unknown }>>(TemplateRef);
}
