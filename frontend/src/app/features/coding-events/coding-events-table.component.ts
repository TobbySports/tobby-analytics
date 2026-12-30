import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal, viewChild } from '@angular/core';
import type { RenamePopupData } from '../../core/components/blocking-popup/blocking-popup.component';
import { ActionPopupType, ComponentPopupType } from '../../core/models/blocking-popup/blocking-popup.model';
import { BlockingPopupService } from '../../core/services/blocking-popup.service';
import { CodingService } from '../../core/services/coding/coding.service';
import { ContextMenuSeparator, ContextMenuService } from '../../core/services/context-menu.service';
import { StatusBarService } from '../../core/services/status-bar.service';
import { formatSequenceTime, formatShortDuration } from '../../core/utils/time.utils';
import { IconComponent } from '../../shared/ui/icon.component';
import { containerActionOfMenuId, flashStatus, saveAsClipMenuItems, saveEventsAsClips } from './save-events-as-clips';

/** Una fila de la tabla de eventos. */
export interface CodingEventRow {
  id: string;
  codeId: string;
  code: string;
  color: string;
  start: number;
  end: number;
  duration: number;
  notes: string;
  tags: string;
  tagIds: string[];
}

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

/** Cómo unir los eventos en secuencias. */
export interface MergeEventsOptions {
  ordered: boolean;
  strict: boolean;
  /** Segundos; `null` sin límite. */
  maxGap: number | null;
  interrupt: boolean;
}

const SortKey = 'tobby.coding-events.sort.v1';
const Sorts = { start: 'Inicio', end: 'Fin', duration: 'Duración', code: 'Código', tags: 'Etiquetas', notes: 'Notas' } as const;
type SortId = keyof typeof Sorts;

/**
 * Lo que se ha marcado en la secuencia: se eligen varios (Ctrl, Mayús o teclado), doble clic o
 * Intro lleva al evento, y el clic derecho ofrece ir, guardar como clips y eliminar. Al elegir uno
 * se cambian debajo su color, sus etiquetas y sus notas.
 */
@Component({
  selector: 'app-coding-events-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    <div class="find">
      <span class="search"><tb-icon name="search"/><input type="search" aria-label="Buscar eventos" placeholder="Buscar eventos" autocomplete="off"
        title="Busca en todo, o en un campo con code:, tag:, note: o id:" [value]="query()" (input)="setQuery($event)"></span>
      <button type="button" class="ico framed" title="Filtrar por código" aria-label="Filtrar por código" aria-haspopup="menu" [attr.aria-pressed]="!!codeName()" (click)="openFilter($event)"><tb-icon name="filter"/></button>
      <button type="button" class="ico" title="Más opciones de los eventos" aria-label="Más opciones de los eventos" aria-haspopup="menu" (click)="openOptions($event)"><tb-icon name="dots"/></button>
    </div>
    @if (codeName(); as name) {
      <p class="notice">Solo «{{ name }}» <button type="button" class="link" (click)="codeId.set('')">Ver todos</button></p>
    }
    @if (merging()) {
      <form class="merge" aria-label="Unir secuencias" (submit)="$event.preventDefault(); merge.emit({ ordered: ordered.checked, strict: strict.checked, maxGap: gap.value === '' ? null : +gap.value, interrupt: interrupt.checked })">
        <header><b>Unir secuencias</b><button type="button" class="ico" title="Cerrar" aria-label="Cerrar" (click)="merging.set(false)"><tb-icon name="close"/></button></header>
        <label class="row"><span title="Sigue el orden de los códigos">En el orden de los códigos</span><input #ordered type="checkbox" checked></label>
        <label class="row"><span title="Sin eventos de otros códigos en medio">Sin otros códigos en medio</span><input #strict type="checkbox" checked></label>
        <label class="row"><span>Cortar si aparece otro código</span><input #interrupt type="checkbox"></label>
        <label class="row"><span>Separación máx. (s)</span><input #gap type="number" min="0" step="1" placeholder="Sin límite"></label>
        <button type="submit" class="box" [disabled]="disabled() || coding.codes().length < 2">Unir</button>
      </form>
    }
    <div #list class="list" role="listbox" aria-label="Eventos" aria-multiselectable="true" [tabindex]="rows().length ? 0 : -1" [attr.aria-activedescendant]="active() ? 'event-' + active() : null" (keydown)="key($event)">
      @for (row of rows(); track row.id) {
        <div class="event" role="option" [id]="'event-' + row.id" [attr.aria-selected]="selectedIds().has(row.id)" [style.--code]="row.color"
          [title]="time(row.start) + ' – ' + time(row.end) + (row.notes ? '\n' + row.notes : '')"
          (click)="pick($event, row)" (dblclick)="seek.emit(row.start)" (contextmenu)="onContextMenu($event, row)">
          <b>{{ row.code }}</b><time>{{ time(row.start) }}</time>
          <span class="extra">{{ row.tags || (row.notes ? '' : 'Sin etiquetas') }}@if (row.notes) {<i>{{ row.tags ? ' · ' : '' }}{{ row.notes }}</i>}</span><time>{{ duration(row.duration) }}</time>
        </div>
      } @empty {
        @if (coding.events().length) { <p class="none">Ningún evento coincide.</p> }
        @else { <p class="none"><b>Todavía no hay eventos</b>Márcalos en Panel con «Registrar», o impórtalos.</p>
          <button type="button" class="box" [disabled]="disabled()" (click)="importEvents.emit()">Importar XML o CSV</button> }
      }
    </div>
    @if (selected(); as event) {
      <div class="details" aria-label="Ajustes del evento">
        <div class="row"><span>Color</span><span class="color">
          <input type="color" aria-label="Color del evento" [value]="hexOf(event)" [disabled]="disabled()" (change)="setColor(event._id, $any($event.target).value)">
          <span>{{ hexOf(event).toUpperCase() }}</span></span></div>
        @if (coding.tags().length) {
          <div class="tags" role="group" aria-label="Etiquetas del evento">
            @for (tag of coding.tags(); track tag._id) {
              <button type="button" [attr.aria-pressed]="event.tagIds.includes(tag._id)" [disabled]="disabled()" (click)="toggleTag(event._id, event.tagIds, tag._id)">{{ tag.name }}</button>
            }
          </div>
        }
        <label class="row"><span>Notas</span><input type="text" placeholder="Añade una nota" [value]="event.options.notes?.text ?? ''" [disabled]="disabled()"
          (change)="coding.setEventNotes(event._id, $any($event.target).value)" (keydown.enter)="$any($event.target).blur()"></label>
      </div>
    }
    @if (rows().length) {
      <div class="total"><span role="status">{{ summary() }}</span>
        <button type="button" class="main" [disabled]="disabled()" [title]="chosen().length > 1 ? 'Un clip por cada evento elegido' : 'Un clip por cada evento de la lista'" (click)="clips.emit(clipIds())">Crear {{ clipIds().length }} clip{{ clipIds().length === 1 ? '' : 's' }}</button></div>
    }
  `,
})
export class CodingEventsTableComponent {
  readonly disabled = input(false);
  /** Pide llevar el reproductor a ese momento (ms). */
  readonly seek = output<number>();
  readonly importEvents = output<void>();
  readonly merge = output<MergeEventsOptions>();
  /** Crear un clip por cada uno de estos eventos. */
  readonly clips = output<string[]>();

  protected readonly coding = inject(CodingService);
  private readonly _menu = inject(ContextMenuService);
  private readonly _popups = inject(BlockingPopupService);
  private readonly _statusBar = inject(StatusBarService);
  private readonly _list = viewChild<ElementRef<HTMLElement>>('list');
  protected readonly query = signal('');
  /** Solo los de este código (vacío = todos). */
  protected readonly codeId = signal('');
  protected readonly merging = signal(false);
  protected readonly active = signal('');
  private readonly _sort = signal(readSort());
  protected readonly time = formatSequenceTime;
  protected readonly duration = formatShortDuration;

  /** Nombre del código del filtro; si ya no existe (otra secuencia, borrado), no se filtra. */
  protected readonly codeName = computed(() => this.coding.codeNames().get(this.codeId()) ?? '');

  protected readonly rows = computed<CodingEventRow[]>(() => {
    const codes = new Map(this.coding.codes().map((code) => [code._id, code]));
    const tags = new Map(this.coding.tags().map((t) => [t._id, t.name]));
    const only = this.codeName() ? this.codeId() : '';
    const { by, descending } = this._sort();
    const rows = this.coding
      .visibleEvents()
      .filter((event) => !only || event.codeId === only)
      .map((event) => ({
        id: event._id,
        codeId: event.codeId,
        code: codes.get(event.codeId)?.name ?? event.codeId,
        color: ownColor(event) ?? String(codes.get(event.codeId)?.options?.['color']?.color ?? '#2e4580'),
        start: event.startTime,
        end: event.endTime,
        duration: event.endTime - event.startTime,
        notes: event.options.notes?.text ?? '',
        tags: event.tagIds.map((id) => tags.get(id) ?? '').filter(Boolean).join(' · '),
        tagIds: [...event.tagIds],
      }))
      .filter((row) => matchesCodingEventQuery(row, this.query()));
    const text = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
    rows.sort((a, b) => {
      const x = a[by], y = b[by];
      const order = typeof x === 'string' ? text.compare(x, y as string) : x - (y as number);
      return (descending ? -order : order) || a.start - b.start;
    });
    return rows;
  });
  /** La selección es la misma que la de la línea de tiempo. */
  protected readonly selectedIds = computed(() => new Set(this.coding.selectedEventIds()));
  protected readonly chosen = computed(() => this.rows().filter((row) => this.selectedIds().has(row.id)));
  protected readonly clipIds = computed(() => (this.chosen().length > 1 ? this.chosen() : this.rows()).map((row) => row.id));
  protected readonly selected = computed(() => {
    const ids = this.coding.selectedEventIds();
    return ids.length === 1 ? this.coding.events().find((event) => event._id === ids[0]) ?? null : null;
  });
  protected readonly summary = computed(() => {
    const rows = this.chosen().length > 1 ? this.chosen() : this.rows();
    const total = formatShortDuration(rows.reduce((sum, r) => sum + r.duration, 0));
    return this.chosen().length > 1 ? `${rows.length} elegidos · ${total}` : `${rows.length} evento${rows.length === 1 ? '' : 's'} · ${total}`;
  });

  protected hexOf(event: { codeId: string; options: unknown }): string {
    return ownColor(event) ?? String(this.coding.codes().find((code) => code._id === event.codeId)?.options?.['color']?.color ?? '#2e4580');
  }

  protected setQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }

  protected setColor(id: string, color: string): void {
    this.coding.setEventColor(id, color);
  }

  protected toggleTag(eventId: string, current: readonly string[], tagId: string): void {
    this.coding.setEventTags(eventId, current.includes(tagId) ? current.filter((id) => id !== tagId) : [...current, tagId]);
  }

  protected pick(event: MouseEvent, row: CodingEventRow): void {
    if (event.shiftKey) { this._extend(row.id); return; }
    const toggle = event.ctrlKey || event.metaKey;
    const ids = this.coding.selectedEventIds();
    this.coding.selectEvents(!toggle ? [row.id] : ids.includes(row.id) ? ids.filter((id) => id !== row.id) : [...ids, row.id]);
    this._anchor = row.id;
    this.active.set(row.id);
  }

  /** Desde dónde se extiende con Mayús. */
  private _anchor = '';

  private _extend(id: string): void {
    const ids = this.rows().map((row) => row.id);
    const from = Math.max(0, ids.indexOf(this._anchor)), to = ids.indexOf(id);
    this.coding.selectEvents(ids.slice(Math.min(from, to), Math.max(from, to) + 1));
    this.active.set(id);
  }

  protected key(event: KeyboardEvent): void {
    const rows = this.rows();
    if (!rows.length) return;
    const at = rows.findIndex((row) => row.id === this.active());
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? 0 : at - 1, Home: 0, End: rows.length - 1 }[event.key];
    if (to !== undefined) {
      const next = rows[Math.min(rows.length - 1, Math.max(0, to))];
      if (event.shiftKey) this._extend(next.id);
      else { this.coding.selectEvents([next.id]); this._anchor = next.id; this.active.set(next.id); }
      this._list()?.nativeElement.querySelector(`[id="event-${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && at >= 0) this.seek.emit(rows[at].start);
    else if (event.key.toLowerCase() === 'a' && (event.ctrlKey || event.metaKey)) this.coding.selectEvents(rows.map((row) => row.id));
    else if (event.key === 'Delete' && this.chosen().length && !this.disabled()) void this._onMenu('delete', this.chosen());
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  protected openFilter(event: MouseEvent): void {
    const { left, bottom } = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const used = new Map<string, number>();
    for (const { codeId } of this.coding.visibleEvents()) used.set(codeId, (used.get(codeId) ?? 0) + 1);
    this._menu.open(left, bottom + 4, { id: 'events-filter', label: '', children: [
      { id: '', label: 'Todos los códigos', checked: !this.codeName() },
      { id: ContextMenuSeparator, label: '' },
      ...this.coding.codes().map((code) => ({ id: code._id, label: code.name, checked: code._id === this.codeId(), shortcutLabel: String(used.get(code._id) ?? 0) })),
    ] }, (id) => this.codeId.set(id));
  }

  protected openOptions(event: MouseEvent): void {
    const { left, bottom } = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const sort = this._sort();
    this._menu.open(left, bottom + 4, { id: 'events-options', label: '', children: [
      { id: 'sort', label: 'Ordenar por', children: [
        ...Object.entries(Sorts).map(([id, label]) => ({ id: `sort-${id}`, label, checked: sort.by === id })),
        { id: ContextMenuSeparator, label: '' },
        { id: 'descending', label: 'De mayor a menor', checked: sort.descending },
      ] },
      { id: 'merge', label: 'Unir secuencias…', disabled: this.coding.codes().length < 2, tooltip: 'Junta eventos seguidos de códigos distintos en uno' },
      { id: 'import', label: 'Importar XML o CSV…', disabled: this.disabled() },
    ] }, (id) => {
      if (id === 'merge') this.merging.set(true);
      else if (id === 'import') this.importEvents.emit();
      else {
        this._sort.update((now) => (id === 'descending' ? { ...now, descending: !now.descending } : { ...now, by: id.slice(5) as SortId }));
        localStorage.setItem(SortKey, JSON.stringify(this._sort()));
      }
    });
  }

  protected onContextMenu(event: MouseEvent, row: CodingEventRow): void {
    event.preventDefault();
    if (!this.selectedIds().has(row.id)) this.pick(event, row);
    const elements = this.chosen();
    const many = elements.length > 1;
    this._menu.open(event.clientX, event.clientY, {
      id: 'events',
      label: 'Eventos',
      children: [
        { id: 'seek', label: 'Ir al evento', icon: '⏱', disabled: many, shortcutLabel: 'Doble clic' },
        { id: 'notes', label: 'Editar notas…', disabled: many },
        { id: ContextMenuSeparator, label: '' },
        ...saveAsClipMenuItems(this.coding, elements.length),
        { id: 'delete', label: many ? `Eliminar ${elements.length} eventos` : 'Eliminar evento', color: 'var(--danger, #b42318)' },
      ],
    }, (id) => void this._onMenu(id, elements));
  }

  private async _onMenu(id: string, rows: CodingEventRow[]): Promise<void> {
    const clipAction = containerActionOfMenuId(id);
    if (clipAction) {
      try {
        const created = await saveEventsAsClips(this.coding, this._popups, clipAction, rows.map((r) => r.id));
        if (created) flashStatus(this._statusBar, `${created} clip${created === 1 ? '' : 's'} guardado${created === 1 ? '' : 's'} en el organizador`);
      } catch (error) {
        flashStatus(this._statusBar, error instanceof Error ? error.message : String(error));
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
}

/** El color propio del evento, si se le puso uno. */
function ownColor(event: { options: unknown }): string | null {
  const color = (event.options as Record<string, { color?: string } | undefined> | undefined)?.['color']?.color;
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color : null;
}

function readSort(): { by: SortId; descending: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem(SortKey) ?? 'null');
    if (saved && saved.by in Sorts) return { by: saved.by, descending: !!saved.descending };
  } catch { /* preferencia ilegible */ }
  return { by: 'start', descending: false };
}
