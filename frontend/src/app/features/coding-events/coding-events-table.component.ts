import { Component, computed, inject, input, output, signal } from '@angular/core';
import type { RenamePopupData } from '../../core/components/blocking-popup/blocking-popup.component';
import { InlineTextEditComponent } from '../../core/components/table/components/inline-text-edit/inline-text-edit.component';
import { CellDefDirective } from '../../core/components/table/directives/cell-def.directive';
import { ColumnType, type OpenElementEvent, type RowContextMenuEvent, type TableColumn } from '../../core/components/table/models/table.model';
import { TableComponent } from '../../core/components/table/table.component';
import { ActionPopupType, ComponentPopupType } from '../../core/models/blocking-popup/blocking-popup.model';
import { BlockingPopupService } from '../../core/services/blocking-popup.service';
import { CodingService } from '../../core/services/coding/coding.service';
import { ContextMenuSeparator, ContextMenuService } from '../../core/services/context-menu.service';
import { StatusBarService } from '../../core/services/status-bar.service';
import { formatSequenceTime } from '../../core/utils/time.utils';

/** Una fila de la tabla de eventos. */
export interface CodingEventRow {
  id: string;
  code: string;
  start: number;
  end: number;
  duration: number;
  notes: string;
  tags: string;
}

const time = (ms: unknown) => formatSequenceTime(Number(ms));

/**
 * Eventos codificados de la secuencia en la tabla general: se ordenan por
 * columna, se eligen varios (Ctrl/Mayús, teclado), doble clic o Enter va
 * al evento, las notas se editan en el lugar y el clic derecho ofrece ir,
 * crear recortes y eliminar.
 */
@Component({
  selector: 'app-coding-events-table',
  imports: [TableComponent, CellDefDirective, InlineTextEditComponent],
  template: `
    <app-table class="events" componentId="coding-events-table" [columns]="columns" [data]="rows()" [getId]="getId" defaultOrderId="start"
      [selectedElementIds]="selectedIds()" emptyText="No hay eventos con este filtro."
      (selectElements)="onSelect($event)" (openElement)="onOpen($event)" (contextMenuElements)="onContextMenu($event)"
      (mouseEnterElement)="showStatus($event)" (mouseLeaveElement)="clearStatus()">
      <ng-template appCellDef="notes" let-value let-row="row" let-isSelected="isSelected">
        <app-inline-text-edit [value]="value" [isRowSelected]="isSelected" (committed)="setNotes(row, $event)" />
      </ng-template>
    </app-table>
    <p class="summary">{{ summary() }}</p>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: .3rem; }
    .events { height: 18rem; }
    .summary { margin: 0; font-size: .85rem; opacity: .75; }
  `,
})
export class CodingEventsTableComponent {
  /** Solo los de este código (vacío = todos). */
  readonly codeId = input('');
  /** Pide llevar el reproductor a ese momento (ms). */
  readonly seek = output<number>();
  /** Pide crear recortes de esos eventos. */
  readonly createClips = output<string[]>();

  protected readonly coding = inject(CodingService);
  private readonly _menu = inject(ContextMenuService);
  private readonly _popups = inject(BlockingPopupService);
  private readonly _statusBar = inject(StatusBarService);
  private readonly _selected = signal<CodingEventRow[]>([]);
  protected readonly getId = (row: CodingEventRow) => row.id;
  protected readonly columns: TableColumn<CodingEventRow>[] = [
    { id: 'code', label: 'Código', type: ColumnType.Text, width: 150 },
    { id: 'start', label: 'Inicio', type: ColumnType.Time, width: 90, format: time },
    { id: 'end', label: 'Fin', type: ColumnType.Time, width: 90, format: time },
    { id: 'duration', label: 'Duración', type: ColumnType.Time, width: 90, format: time },
    { id: 'tags', label: 'Etiquetas', type: ColumnType.Text, width: 140 },
    { id: 'notes', label: 'Notas', type: ColumnType.Text, actionable: true },
  ];

  protected readonly rows = computed<CodingEventRow[]>(() => {
    const names = this.coding.codeNames();
    const tags = new Map(this.coding.tags().map((t) => [t._id, t.name]));
    const code = this.codeId();
    return this.coding
      .visibleEvents()
      .filter((event) => !code || event.codeId === code)
      .map((event) => ({
        id: event._id,
        code: names.get(event.codeId) ?? event.codeId,
        start: event.startTime,
        end: event.endTime,
        duration: event.endTime - event.startTime,
        notes: event.options.notes?.text ?? '',
        tags: event.tagIds.map((id) => tags.get(id) ?? '').filter(Boolean).join(', '),
      }));
  });
  protected readonly selectedIds = computed(() => new Set(this._selected().map((r) => r.id)));
  protected readonly summary = computed(() => {
    const rows = this.rows();
    const selected = this._selected().filter((r) => rows.some((row) => row.id === r.id));
    const total = rows.reduce((sum, r) => sum + r.duration, 0);
    return `${rows.length} evento${rows.length === 1 ? '' : 's'} · ${time(total)} en total` + (selected.length ? ` · ${selected.length} elegido${selected.length === 1 ? '' : 's'}` : '');
  });

  protected onSelect(rows: CodingEventRow[]): void {
    this._selected.set(rows);
  }

  protected onOpen(event: OpenElementEvent<CodingEventRow>): void {
    this.seek.emit(event.element.start);
  }

  protected setNotes(row: CodingEventRow, text: string): void {
    this.coding.setEventNotes(row.id, text);
  }

  protected onContextMenu({ event, elements }: RowContextMenuEvent<CodingEventRow>): void {
    const many = elements.length > 1;
    this._menu.open(event.clientX, event.clientY, {
      id: 'events',
      label: 'Eventos',
      children: [
        { id: 'seek', label: 'Ir al evento', icon: '⏱', disabled: many, shortcutLabel: 'Enter' },
        { id: 'notes', label: 'Editar notas…', disabled: many },
        { id: ContextMenuSeparator, label: '' },
        { id: 'clips', label: many ? `Crear ${elements.length} recortes` : 'Crear recorte' },
        { id: ContextMenuSeparator, label: '' },
        { id: 'delete', label: many ? `Eliminar ${elements.length} eventos` : 'Eliminar evento', color: '#b42318' },
      ],
    }, (id) => void this._onMenu(id, elements));
  }

  private async _onMenu(id: string, rows: CodingEventRow[]): Promise<void> {
    switch (id) {
      case 'seek':
        this.seek.emit(rows[0].start);
        return;
      case 'notes': {
        const data: RenamePopupData = { title: 'Notas del evento', name: rows[0].notes };
        const result = await this._popups.showComponentPopup<string>(ComponentPopupType.Rename, data);
        if (result.actionType === 'ok') this.coding.setEventNotes(rows[0].id, result.returnData ?? '');
        return;
      }
      case 'clips':
        this.createClips.emit(rows.map((r) => r.id));
        return;
      case 'delete': {
        const result = await this._popups.showActionPopup(ActionPopupType.ConfirmDeleteElement);
        if (result.actionType === 'ok') this.coding.removeEvents(rows.map((r) => r.id));
        return;
      }
    }
  }

  protected showStatus(row: CodingEventRow): void {
    this._statusBar.setMessage('coding-events', `${row.code} · ${time(row.start)}–${time(row.end)}${row.notes ? ' · ' + row.notes : ''} · doble clic: ir al evento`);
  }

  protected clearStatus(): void {
    this._statusBar.unsetMessage('coding-events');
  }
}
