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
import { containerActionOfMenuId, flashStatus, saveAsClipMenuItems, saveEventsAsClips } from './save-events-as-clips';

/** Una fila de la tabla de eventos. */
export interface CodingEventRow {
  id: string;
  codeId: string;
  code: string;
  start: number;
  end: number;
  duration: number;
  notes: string;
  tags: string;
  tagIds: string[];
}

const time = (ms: unknown) => formatSequenceTime(Number(ms));

const normalizeSearch = (value: unknown) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();

/**
 * Búsqueda visible de eventos. Los términos libres buscan en todos los campos;
 * `id:`, `code:`, `tag:` y `note:` restringen el campo. Varios términos se
 * combinan con AND y las frases entre comillas se conservan.
 */
export function matchesCodingEventQuery(row: CodingEventRow, query: string): boolean {
  // Las comillas agrupan una frase, también tras el campo (code:"Gol local").
  const terms = query.match(/(?:[^\s"]+|"[^"]*")+/g)?.map((term) => term.replaceAll('"', '')) ?? [];
  if (!terms.length) return true;
  const fields = {
    id: normalizeSearch(row.id),
    code: normalizeSearch(`${row.code} ${row.codeId}`),
    tag: normalizeSearch(`${row.tags} ${row.tagIds.join(' ')}`),
    note: normalizeSearch(row.notes),
  };
  const all = Object.values(fields).join(' ');
  return terms.every((raw) => {
    const separator = raw.indexOf(':');
    const prefix = separator > 0 ? normalizeSearch(raw.slice(0, separator)) : '';
    const needle = normalizeSearch(separator > 0 ? raw.slice(separator + 1) : raw);
    if (!needle) return true;
    return prefix === 'id' || prefix === 'code' || prefix === 'tag' || prefix === 'note'
      ? fields[prefix].includes(needle)
      : all.includes(normalizeSearch(raw));
  });
}

/**
 * Eventos codificados de la secuencia en la tabla general: se ordenan por
 * columna, se eligen varios (Ctrl/Mayús, teclado), doble clic o Enter va
 * al evento, las notas se editan en el lugar y el clic derecho ofrece ir,
 * guardar como clips (carpeta actual, última o lista nueva) y eliminar.
 */
@Component({
  selector: 'app-coding-events-table',
  imports: [TableComponent, CellDefDirective, InlineTextEditComponent],
  template: `
    <div class="search">
      <label for="coding-event-search">Buscar eventos</label>
      <input id="coding-event-search" type="search" [value]="query()" (input)="setQuery($event)"
        placeholder="Texto o ID · id: code: tag: note:" autocomplete="off" />
      @if (query()) { <button type="button" aria-label="Limpiar búsqueda" (click)="query.set('')">Limpiar</button> }
    </div>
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
    .search { display: flex; align-items: center; gap: .35rem; flex-wrap: wrap; }
    .search input { flex: 1 1 16rem; min-width: 10rem; }
    .events { height: 18rem; }
    .summary { margin: 0; font-size: .85rem; opacity: .75; }
  `,
})
export class CodingEventsTableComponent {
  /** Solo los de este código (vacío = todos). */
  readonly codeId = input('');
  /** Pide llevar el reproductor a ese momento (ms). */
  readonly seek = output<number>();
  protected readonly query = signal('');

  protected readonly coding = inject(CodingService);
  private readonly _menu = inject(ContextMenuService);
  private readonly _popups = inject(BlockingPopupService);
  private readonly _statusBar = inject(StatusBarService);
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
        codeId: event.codeId,
        code: names.get(event.codeId) ?? event.codeId,
        start: event.startTime,
        end: event.endTime,
        duration: event.endTime - event.startTime,
        notes: event.options.notes?.text ?? '',
        tags: event.tagIds.map((id) => tags.get(id) ?? '').filter(Boolean).join(', '),
        tagIds: [...event.tagIds],
      }))
      .filter((row) => matchesCodingEventQuery(row, this.query()));
  });
  /** La selección es la misma que la de la línea de tiempo. */
  protected readonly selectedIds = computed(() => new Set(this.coding.selectedEventIds()));
  protected readonly summary = computed(() => {
    const rows = this.rows();
    const chosen = this.selectedIds();
    const selected = rows.filter((row) => chosen.has(row.id));
    const total = rows.reduce((sum, r) => sum + r.duration, 0);
    return `${rows.length} evento${rows.length === 1 ? '' : 's'} · ${time(total)} en total` + (selected.length ? ` · ${selected.length} elegido${selected.length === 1 ? '' : 's'}` : '');
  });

  protected onSelect(rows: CodingEventRow[]): void {
    this.coding.selectEvents(rows.map((row) => row.id));
  }

  protected setQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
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
        ...saveAsClipMenuItems(this.coding, elements.length),
        { id: 'delete', label: many ? `Eliminar ${elements.length} eventos` : 'Eliminar evento', color: '#b42318' },
      ],
    }, (id) => void this._onMenu(id, elements));
  }

  private async _onMenu(id: string, rows: CodingEventRow[]): Promise<void> {
    const clipAction = containerActionOfMenuId(id);
    if (clipAction) {
      try {
        const created = await saveEventsAsClips(this.coding, this._popups, clipAction, rows.map((r) => r.id));
        if (created) flashStatus(this._statusBar, `${created} clip${created === 1 ? '' : 's'} guardado${created === 1 ? '' : 's'} en el organizador`, 4000);
      } catch (error) {
        flashStatus(this._statusBar, error instanceof Error ? error.message : String(error), 6000);
      }
      return;
    }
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
