import { IconComponent } from '../../shared/ui/icon.component';
import { ExplorerEventPreviewComponent } from './explorer-event-preview.component';
import { ExplorerPreviewService } from './explorer-preview.service';
import { Component, ElementRef, computed, inject, output, signal, viewChild, ViewEncapsulation } from '@angular/core';
import { SortDirection } from '../../core/components/table/models/table.model';
import { InterSetOperator, SearchTermType, SetOperator } from '../../core/models/coding/search-query.model';
import { ContextMenuService } from '../../core/services/context-menu.service';
import { LocalStorageService } from '../../core/services/local-storage/local-storage.service';
import type { SearchTerm } from '../coding-search/utils/event-matcher.utils';
import { ExplorerPageSizes, type ExplorerSortColumn } from './core/explorer-results';
import { ExplorerService, ExplorerView } from './core/explorer.service';
import { computeExplorerSuggestions, InterSetOperatorLabels, SetOperatorLabels, type SuggestionItem } from './core/explorer-suggestions';
import { GroupColors, SearchBarTokenKind, type SearchBarToken } from './core/search-bar-tokens';
import { ExplorerExportService } from './explorer-export.service';
import { formatShortClock } from './explorer-format';
import { ExplorerSessionsSectionComponent } from './explorer-sessions-section.component';

const TermTypeLabels: Readonly<Record<string, string>> = {
  [SearchTermType.Code]: 'Código', [SearchTermType.Tag]: 'Etiqueta', [SearchTermType.TagGroup]: 'Grupo', [SearchTermType.Note]: 'Nota',
  [SearchTermType.TimeFrom]: 'DESDE', [SearchTermType.TimeUntil]: 'HASTA',
};
const isTime = (type: string) => type === SearchTermType.TimeFrom || type === SearchTermType.TimeUntil;

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * «Explorador de eventos» (como la referencia): la consulta como fichas con
 * sugerencias al escribir, qué secuencias entran, el filtro rápido, la tabla
 * de resultados con su selección y páginas, y las acciones de exportar.
 */
@Component({
  selector: 'app-explorer-search',
  imports: [ExplorerSessionsSectionComponent, ExplorerEventPreviewComponent, IconComponent],
  template: `
    <header class="head with-actions">
      <div>
        <h2>Explorador de eventos</h2>
        <p>Explorar eventos en los proyectos y secuencias de codificación seleccionados.</p>
      </div>
      <div class="popover-anchor">
        <button type="button" class="select-button" [attr.aria-expanded]="sessionsOpen()" (click)="sessionsOpen.set(!sessionsOpen())">Sesiones… ▾</button>
        @if (sessionsOpen()) {
          <div class="popover" role="dialog" aria-label="Sesiones">
            <p class="popover-sub">Guarda y restaura tus proyectos, selección y consulta.</p>
            <app-explorer-sessions-section />
          </div>
        }
      </div>
    </header>

    <div class="search-row">
      <div class="search-area" (click)="focusInput()">
        <div class="tokens">
          <span class="lens"><tb-icon name="search"/></span>
          @for (token of explorer.query.tokens(); track $index; let i = $index) {
            @if (dragBracket() !== null) {
              <span class="gap" [class.valid]="bracketZones().has(i)" (dragover)="allowDrop($event, bracketZones().has(i))" (drop)="dropBracket($event, i)"></span>
            }
            @switch (token.kind) {
              @case (kinds.Set) {
                <span class="set" [class.none]="token.operator === setOps.None">
                  <button type="button" class="chip op" title="Cambiar operador de conjunto" (click)="$event.stopPropagation(); setMenu($event, i)">{{ setLabel(token.operator) }}</button>
                  @for (term of token.terms; track $index; let t = $index) {
                    @if (dragTerm()) {
                      <span class="slot" [class.valid]="termZones().has(i + ':' + t)" (dragover)="allowDrop($event, termZones().has(i + ':' + t))" (drop)="dropTerm($event, i, t)"></span>
                    }
                    @if (isTime(term.type)) {
                      <span class="chip time" draggable="true" (dragstart)="startTermDrag($event, i, t)" (dragend)="endDrag()">
                        <button type="button" class="time-type" title="Cambiar entre desde y hasta" (click)="$event.stopPropagation(); toggleTimeType(i, t, term)">{{ termLabel(term.type) }}</button>
                        <input type="number" min="0" [max]="maxMinutes()" [value]="term.value" aria-label="Minuto" (click)="$event.stopPropagation()"
                          (input)="setMinutes(i, t, $any($event.target).value, true)" (change)="setMinutes(i, t, $any($event.target).value, false)">'
                        <button type="button" class="x" aria-label="Quitar" (click)="$event.stopPropagation(); explorer.query.removeTerm(i, t)">×</button>
                      </span>
                    } @else {
                      <span class="chip term" [attr.data-type]="term.type" draggable="true" title="Arrastra para moverlo a otro conjunto" (dragstart)="startTermDrag($event, i, t)" (dragend)="endDrag()">
                        <span class="term-type">{{ termLabel(term.type) }}:</span> {{ term.value }}
                        <button type="button" class="x" [attr.aria-label]="'Quitar ' + term.value" (click)="$event.stopPropagation(); explorer.query.removeTerm(i, t)">×</button>
                      </span>
                    }
                  }
                  @if (dragTerm()) {
                    <span class="slot" [class.valid]="termZones().has(i + ':' + token.terms.length)" (dragover)="allowDrop($event, termZones().has(i + ':' + token.terms.length))" (drop)="dropTerm($event, i, token.terms.length)"></span>
                  }
                </span>
              }
              @case (kinds.InterOp) {
                <button type="button" class="chip inter" title="Cambiar operador" (click)="$event.stopPropagation(); interMenu($event, i, token)">{{ interLabel(token.operator) }}</button>
              }
              @default {
                <button type="button" class="bracket" [style.color]="bracketColor(token)" title="Clic: quitar paréntesis · Arrastrar: moverlo" draggable="true" (dragstart)="startBracketDrag($event, i)" (dragend)="endDrag()" (click)="$event.stopPropagation(); removeGroup(token)">{{ token.kind === kinds.GroupStart ? '(' : ')' }}</button>
              }
            }
          }
          @if (dragBracket() !== null) {
            <span class="gap" [class.valid]="bracketZones().has(explorer.query.tokens().length)" (dragover)="allowDrop($event, bracketZones().has(explorer.query.tokens().length))" (drop)="dropBracket($event, explorer.query.tokens().length)"></span>
          }
          <input #input class="search-input" type="text" placeholder="Buscar..." aria-label="Buscar" [value]="text()"
            (input)="text.set($any($event.target).value); suggestionsOpen.set(true); active.set(0)" (focus)="suggestionsOpen.set(true)" (blur)="closeSuggestionsSoon()"
            (keydown)="onKey($event)">
        </div>
        <div class="toolbar" (click)="$event.stopPropagation()">
          <span class="muted caps">Añadir:</span>
          <button type="button" [disabled]="!state().canAddSet" title="Coincide con eventos que contengan todos los elementos seleccionados. Ejemplo: Córner + Primera Parte → el evento debe contener ambos." (click)="explorer.query.addSetOperator(setOps.All); focusInput()">TODOS</button>
          <button type="button" [disabled]="!state().canAddSet" title="Coincide con eventos que contengan al menos uno de los elementos seleccionados. Ejemplo: Córner + Tiro Libre → el evento puede contener cualquiera de ellos." (click)="explorer.query.addSetOperator(setOps.One); focusInput()">UNO</button>
          <button type="button" [disabled]="!state().canAddSet" title="Excluye los eventos que contengan cualquiera de los elementos seleccionados." (click)="explorer.query.addSetOperator(setOps.None); focusInput()">NINGUNO</button>
          <span class="sep">|</span>
          <button type="button" [disabled]="!state().canAddInterOp" title="Combina dos condiciones. Ambas condiciones deben cumplirse. Ejemplo: (Córner) Y (Primera Parte)." (click)="explorer.query.addInterSetOperator(interOps.And); focusInput()">Y</button>
          <button type="button" [disabled]="!state().canAddInterOp" title="Combina dos condiciones. Al menos una condición debe cumplirse. Ejemplo: (Córner) O (Tiro Libre)." (click)="explorer.query.addInterSetOperator(interOps.Or); focusInput()">O</button>
          <span class="sep">|</span>
          <button type="button" [disabled]="!canAddTime(termTypes.TimeFrom)" title="Encuentra eventos desde un minuto dado en adelante. Ejemplo: Desde 100 → eventos que empiezan en el minuto 100." (click)="addTime(termTypes.TimeFrom)">DESDE</button>
          <button type="button" [disabled]="!canAddTime(termTypes.TimeUntil)" title="Encuentra eventos hasta un minuto dado. Ejemplo: Hasta 15 → eventos hasta el minuto 15." (click)="addTime(termTypes.TimeUntil)">HASTA</button>
          <span class="sep">|</span>
          <button type="button" [disabled]="!state().canAddGroup" title="Agrupa condiciones para controlar cómo se evalúan Y y O. Ejemplo: (Córner O Tiro Libre) Y Primera Parte." (click)="explorer.query.createGroup()">( )</button>
          <button type="button" class="link help-link" [attr.aria-expanded]="helpOpen()" (click)="helpOpen.set(!helpOpen())">Cómo buscar</button>
        </div>
        @if (suggestionsOpen() && suggestions().totalCount > 0) {
          <div class="suggestions" role="listbox" aria-label="Sugerencias" (mousedown)="$event.preventDefault()">
            @for (group of suggestions().groups; track group.key) {
              <div class="suggestion-group">{{ group.label }}</div>
              @for (item of group.items; track item.value + item.type) {
                @let index = flatIndex(group.key, $index);
                <button type="button" role="option" class="suggestion" [class.active]="index === active()" [attr.aria-selected]="index === active()" (click)="pick(item)">
                  @for (step of item.combo ?? [item]; track $index) {
                    <span class="chip mini" [attr.data-type]="step.type" [class.op]="step.type === 'set-operator'" [class.inter]="step.type === 'inter-set-operator'">
                      @if (isTime(step.type)) { {{ termLabel(step.type) }} } {{ step.label }}
                    </span>
                  }
                </button>
              }
            }
          </div>
        }
        @if (helpOpen()) {
          <div class="help" role="dialog" aria-label="Cómo usar la búsqueda" (click)="$event.stopPropagation()">
            <h4>Cómo usar la búsqueda</h4>
            <ul>
              <li>Escribe para buscar en códigos, etiquetas y notas</li>
              <li>Haz clic en los elementos para añadirlos a tu consulta</li>
              <li>Usa TODOS/UNO/NINGUNO para definir grupos lógicos</li>
              <li>Combina condiciones con los operadores Y/O</li>
              <li>Agrupación con paréntesis: los pares coincidentes comparten el mismo color; cada nivel de anidamiento tiene otro color</li>
              <li>Colores de las fichas: <span class="chip mini" data-type="tag">Etiquetas</span>, <span class="chip mini" data-type="code">Códigos</span> y <span class="chip mini" data-type="note">Notas</span></li>
              <li>Elimina fichas con el botón ×; con la barra vacía, Retroceso quita la última; Ctrl+Z deshace</li>
            </ul>
            <h4>Consultas de ejemplo</h4>
            <ul>
              <li>Todos los córners del primer tiempo: <span class="chip mini op">TODOS</span> <span class="chip mini" data-type="code">Córner</span> <span class="chip mini inter">Y</span> <span class="chip mini op">TODOS</span> <span class="chip mini" data-type="time-until">HASTA 45'</span></li>
              <li>Tiros o penaltis con notas de presión: <span class="chip mini op">UNO</span> <span class="chip mini" data-type="code">Tiro</span> <span class="chip mini" data-type="code">Penalti</span> <span class="chip mini inter">Y</span> <span class="chip mini op">TODOS</span> <span class="chip mini" data-type="note">presión</span></li>
              <li>Eventos sin balón parado ni defensa: <span class="chip mini op">NINGUNO</span> <span class="chip mini" data-type="tag">Balón parado</span> <span class="chip mini" data-type="tag">Defensivo</span></li>
            </ul>
          </div>
        }
      </div>

      <div class="popover-anchor">
        <button type="button" class="select-button" [attr.aria-expanded]="sequencesOpen()" (click)="sequencesOpen.set(!sequencesOpen())">{{ sequencesLabel() }} ▾</button>
        @if (sequencesOpen()) {
          <div class="popover wide" role="dialog" aria-label="Secuencias de codificación">
            <h4>Secuencias de codificación</h4>
            <p class="popover-sub">Filtrar eventos por secuencia de codificación · {{ explorer.selectedTimelineIds().size }} de {{ totalSequences() }} seleccionados</p>
            @for (ws of explorer.loadedWorkspaces(); track ws.id) {
              @let timelines = explorer.codingTimelines(ws.id);
              @let selected = explorer.selectedIn(ws.id);
              <div class="seq-group">
                <label class="seq-group-head"><input type="checkbox" [checked]="selected.size === timelines.length && timelines.length > 0" [indeterminate]="selected.size > 0 && selected.size < timelines.length"
                  (change)="selected.size === timelines.length ? explorer.deselectAllWorkspaceTimelines(ws.id) : explorer.selectAllWorkspaceTimelines(ws.id)">
                  <strong>{{ ws.name }}</strong><span class="muted">{{ selected.size }}/{{ timelines.length }} secuencias</span></label>
                @for (t of timelines; track t._id) {
                  <label class="sequence"><input type="checkbox" [checked]="selected.has(t._id)" (change)="explorer.toggleTimeline(ws.id, t._id)"> {{ t.name }}</label>
                }
              </div>
            }
          </div>
        }
      </div>
    </div>

    <label class="filter">
      <span aria-hidden="true">⏷</span>
      <input type="search" placeholder="Filtrar resultados (código, etiquetas, notas…)" aria-label="Filtrar resultados" [value]="explorer.query.filterText()"
        (input)="explorer.query.setFilterText($any($event.target).value); explorer.results.setPage(0)">
    </label>

    <p class="summary" role="status">{{ summaryText() }}</p>
    <div class="selection-bar">
      <span>{{ count(explorer.results.selection().size, 'evento seleccionado', 'eventos seleccionados') }}</span>
      <button type="button" class="link" [disabled]="!explorer.results.selection().size" title="Borra todos los eventos seleccionados en todas las consultas y restablece toda la selección." (click)="explorer.results.clearSelection()">Borrar todo</button>
      <span class="sep">|</span>
      <button type="button" class="link" [disabled]="!explorer.results.filtered().length" title="Selecciona todos los eventos de los resultados de la consulta actual. Los eventos seleccionados previamente en otras consultas permanecen seleccionados." (click)="explorer.results.selectAll()">Seleccionar todo</button>
      <span class="sep">|</span>
      <button type="button" class="link" [disabled]="!anyVisibleSelected()" title="Deselecciona todos los eventos de los resultados de la consulta actual. Las selecciones de otras consultas permanecen sin cambios." (click)="explorer.results.deselectMany(explorer.results.orderedEventIds())">Quitar la selección</button>
    </div>

    <div class="table-wrap">
      <table class="results" aria-label="Tabla de resultados">
        <thead>
          <tr>
            <th class="check"><input type="checkbox" aria-label="Seleccionar la página" [checked]="pageAllSelected()" (change)="togglePage()"></th>
            @for (col of columns; track col.id) {
              <th [style.width.px]="col.width"><button type="button" class="sort" (click)="sortBy(col.id)">{{ col.label }} {{ sortMark(col.id) }}</button></th>
            }
          </tr>
        </thead>
        <tbody>
          @for (row of explorer.results.rows(); track row._id) {
            <tr [class.selected]="explorer.results.selection().has(row._id)" [class.previewed]="preview.activeEventId() === row._id" title="Ver en la vista previa" (click)="preview.open(row._id)">
              <td class="check"><input type="checkbox" [checked]="explorer.results.selection().has(row._id)" [attr.aria-label]="'Añadir o quitar ' + row.codeName + ' de la selección'" (click)="$event.stopPropagation()" (change)="explorer.results.toggleSelection(row._id)"></td>
              <td><span class="code-dot" [style.background]="row.codeColor"></span><strong>{{ row.codeName }}</strong></td>
              <td>@for (tag of row.tags; track $index) { <span class="tag">{{ tag }}</span> }</td>
              <td class="ellipsis" [title]="row.codingSequenceName">{{ row.codingSequenceName }}</td>
              <td class="ellipsis" [title]="row.workspaceName">{{ row.workspaceName }}</td>
              <td>{{ clock(row.eventTime) }}</td>
              <td>{{ clock(row.duration) }}</td>
              <td class="ellipsis" [title]="row.notes">{{ row.notes }}</td>
            </tr>
          } @empty {
            <tr><td [attr.colspan]="columns.length + 1" class="empty">{{ explorer.results.sorted().length ? 'Ningún resultado coincide con el filtro' : 'Sin resultados' }}</td></tr>
          }
        </tbody>
      </table>
    </div>

    <div class="paginator">
      <span>{{ count(explorer.results.filtered().length, 'evento', 'eventos') }}</span>
      <span class="muted">Página {{ explorer.results.pageIndex() + 1 }} de {{ explorer.results.pageCount() }}</span>
      <span class="grow"></span>
      <button type="button" class="page" aria-label="Página anterior" [disabled]="explorer.results.pageIndex() === 0" (click)="explorer.results.previousPage()">‹</button>
      @for (p of pageWindow(); track $index) {
        @if (p >= 0) { <button type="button" class="page" [class.current]="p === explorer.results.pageIndex()" [attr.aria-current]="p === explorer.results.pageIndex() ? 'page' : null" [attr.aria-label]="'Página ' + (p + 1)" (click)="explorer.results.setPage(p)">{{ p + 1 }}</button> }
      }
      <button type="button" class="page" aria-label="Página siguiente" [disabled]="explorer.results.pageIndex() >= explorer.results.pageCount() - 1" (click)="explorer.results.nextPage()">›</button>
      <label>Filas por página
        <select [value]="explorer.results.pageSize()" (change)="setPageSize(+$any($event.target).value)">
          @for (size of pageSizes; track size) { <option [value]="size" [selected]="size === explorer.results.pageSize()">{{ size }}</option> }
        </select>
      </label>
    </div>

    <app-explorer-event-preview />

    <footer class="foot">
      <button type="button" class="action" (click)="preview.close(); explorer.setView(view.WorkspaceSelection)">Volver a los proyectos</button>
      <span class="grow"></span>
      <span class="split">
        <button type="button" class="action" [disabled]="!exports.canExport()" title="Crea una nueva carpeta de lista de reproducción dentro de la carpeta abierta en el Organizador." (click)="exports.createPlaylist()">Crear lista de reproducción</button>
        <button type="button" class="action caret" [disabled]="!exports.canExport()" aria-label="Más opciones de lista" (click)="playlistMenu($event)">▾</button>
      </span>
      <button type="button" class="action" [disabled]="!exports.canExport()" title="Exportar un vídeo con los eventos seleccionados." (click)="exports.exportVideo()">Exportar vídeo</button>
      <button type="button" class="action" [disabled]="!exports.canExport()" title="Exportar un contenedor con los eventos seleccionados." (click)="exports.exportContainer()">Exportar contenedor</button>
    </footer>
  `,
  styleUrl: './explorer-search.css',
  encapsulation: ViewEncapsulation.None,
})
export class ExplorerSearchComponent {
  protected readonly explorer = inject(ExplorerService);
  protected readonly exports = inject(ExplorerExportService);
  protected readonly preview = inject(ExplorerPreviewService);
  private readonly _menu = inject(ContextMenuService);
  private readonly _storage = inject(LocalStorageService);
  private readonly _input = viewChild<ElementRef<HTMLInputElement>>('input');
  readonly back = output<void>();

  protected readonly view = ExplorerView;
  protected readonly kinds = SearchBarTokenKind;
  protected readonly setOps = SetOperator;
  protected readonly interOps = InterSetOperator;
  protected readonly termTypes = SearchTermType;
  protected readonly pageSizes = ExplorerPageSizes;
  protected readonly isTime = isTime;
  protected readonly clock = formatShortClock;
  protected readonly columns: { id: ExplorerSortColumn; label: string; width: number }[] = [
    { id: 'codeName', label: 'Código', width: 190 }, { id: 'tags', label: 'Etiquetas', width: 200 },
    { id: 'codingSequenceName', label: 'Secuencia', width: 180 }, { id: 'workspaceName', label: 'Proyecto', width: 160 },
    { id: 'eventTime', label: 'Momento', width: 95 }, { id: 'duration', label: 'Duración', width: 95 }, { id: 'notes', label: 'Notas', width: 210 },
  ];

  protected readonly text = signal('');
  protected readonly suggestionsOpen = signal(false);
  protected readonly active = signal(0);
  protected readonly helpOpen = signal(false);
  protected readonly sessionsOpen = signal(false);
  protected readonly sequencesOpen = signal(false);
  protected readonly state = this.explorer.query.searchBarState;

  /** Minuto más alto que tiene sentido: la secuencia más larga cargada. */
  protected readonly maxMinutes = computed(() => {
    const data = this.explorer.data();
    let max = 0;
    for (const t of data?.timelines.values() ?? []) max = Math.max(max, (t.end - t.endOffset - t.start - t.startOffset) / 60000);
    return Math.max(1, Math.ceil(max));
  });
  /** «desde»/«hasta» que ya tiene el conjunto actual (el último). */
  private readonly _currentSetTimeTypes = computed(() => {
    const last = this.explorer.query.tokens().at(-1);
    return new Set(last?.kind === SearchBarTokenKind.Set ? last.terms.filter((t) => isTime(t.type)).map((t) => t.type) : []);
  });
  protected readonly suggestions = computed(() => {
    const data = this.explorer.data();
    const unique = (names: Iterable<string>) => [...new Set(names)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return computeExplorerSuggestions(this.text().trim(), {
      codes: unique([...(data?.codes.values() ?? [])].map((c) => c.name)),
      tags: unique([...(data?.tags.values() ?? [])].map((t) => t.name)),
      tagGroups: unique([...(data?.tagGroups.values() ?? [])].map((g) => g.name)),
    }, this.state(), this.maxMinutes(), this._currentSetTimeTypes());
  });
  private readonly _flat = computed(() => this.suggestions().groups.flatMap((g) => g.items.map((item, i) => ({ key: `${g.key}:${i}`, item }))));

  protected readonly totalSequences = computed(() => this.explorer.loadedWorkspaces().reduce((sum, ws) => sum + this.explorer.codingTimelines(ws.id).length, 0));
  protected readonly count = count;
  protected readonly sequencesLabel = computed(() => (this.explorer.selectedTimelineIds().size === this.totalSequences() ? 'Todas las secuencias' : `${this.explorer.selectedTimelineIds().size} de ${this.totalSequences()} secuencias`));

  protected readonly summaryText = computed(() => {
    const s = this.explorer.results.summary();
    return s.isFiltered
      ? `${s.filteredEvents} de ${s.events} eventos coinciden con el filtro en ${s.filteredSequences} de ${s.sequences} secuencias de codificación y ${s.filteredWorkspaces} de ${s.workspaces} proyectos`
      : `${count(s.events, 'evento encontrado', 'eventos encontrados')} en ${count(s.sequences, 'secuencia', 'secuencias')} y ${count(s.workspaces, 'proyecto', 'proyectos')}`;
  });
  protected readonly anyVisibleSelected = computed(() => this.explorer.results.orderedEventIds().some((id) => this.explorer.results.selection().has(id)));
  protected readonly pageAllSelected = computed(() => {
    const rows = this.explorer.results.rows();
    return rows.length > 0 && rows.every((r) => this.explorer.results.selection().has(r._id));
  });
  /** Hasta 5 páginas alrededor de la actual (y «·» si faltan). */
  protected readonly pageWindow = computed(() => {
    const count = this.explorer.results.pageCount();
    const current = this.explorer.results.pageIndex();
    const start = Math.max(0, Math.min(current - 2, count - 5));
    return Array.from({ length: 5 }, (_, i) => (start + i < count ? start + i : -1));
  });

  protected setLabel(op: SetOperator): string {
    return SetOperatorLabels[op];
  }

  protected interLabel(op: InterSetOperator): string {
    return InterSetOperatorLabels[op];
  }

  protected termLabel(type: string): string {
    return TermTypeLabels[type] ?? type;
  }

  protected bracketColor(token: SearchBarToken): string {
    return 'colorIdx' in token ? GroupColors[token.colorIdx % GroupColors.length] : '';
  }

  protected flatIndex(groupKey: string, index: number): number {
    return this._flat().findIndex((v) => v.key === `${groupKey}:${index}`);
  }

  protected focusInput(): void {
    this._input()?.nativeElement.focus();
  }

  protected closeSuggestionsSoon(): void {
    setTimeout(() => this.suggestionsOpen.set(false), 120);
  }

  /** Elegir una sugerencia: un paso o toda la combinación (operadores y término). */
  protected pick(item: SuggestionItem): void {
    for (const step of item.combo ?? [item]) {
      if (step.type === 'set-operator') this.explorer.query.addSetOperator(step.value as SetOperator);
      else if (step.type === 'inter-set-operator') this.explorer.query.addInterSetOperator(step.value as InterSetOperator);
      else if (isTime(step.type)) this.explorer.query.addTimeTermToCurrentSet({ type: step.type as SearchTermType, value: Number(step.value) });
      else this.explorer.query.addTermToLastSet({ type: step.type as SearchTermType, value: step.value });
    }
    this.text.set('');
    this.active.set(0);
    this.focusInput();
  }

  protected onKey(event: KeyboardEvent): void {
    const flat = this._flat();
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      void (event.shiftKey ? this.explorer.query.redo() : this.explorer.query.undo());
    } else if (ctrl && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      void this.explorer.query.redo();
    } else if (event.key === 'ArrowDown' && flat.length) {
      event.preventDefault();
      this.active.set((this.active() + 1) % flat.length);
    } else if (event.key === 'ArrowUp' && flat.length) {
      event.preventDefault();
      this.active.set((this.active() - 1 + flat.length) % flat.length);
    } else if (event.key === 'Enter' && flat.length) {
      event.preventDefault();
      this.pick(flat[Math.min(this.active(), flat.length - 1)].item);
    } else if (event.key === 'Backspace' && this.text() === '') {
      event.preventDefault();
      this.explorer.query.removeLastToken();
    } else if (event.key === 'Escape') {
      this.suggestionsOpen.set(false);
    }
  }

  protected canAddTime(type: SearchTermType): boolean {
    const last = this.explorer.query.tokens().at(-1);
    if (!last || last.kind === SearchBarTokenKind.InterOp) return true;
    return last.kind === SearchBarTokenKind.Set && !last.terms.some((t) => t.type === type);
  }

  protected addTime(type: SearchTermType): void {
    this.explorer.query.addTimeTermToCurrentSet({ type, value: type === SearchTermType.TimeFrom ? 0 : this.maxMinutes() });
  }

  protected toggleTimeType(setIdx: number, termIdx: number, term: SearchTerm): void {
    this.explorer.query.setTimeTermType(setIdx, termIdx, term.type === SearchTermType.TimeFrom ? SearchTermType.TimeUntil : SearchTermType.TimeFrom);
  }

  protected setMinutes(setIdx: number, termIdx: number, raw: string, dragging: boolean): void {
    const minutes = Math.max(0, Math.min(this.maxMinutes(), Math.round(Number(raw) || 0)));
    this.explorer.query.setTimeTermMinutes(setIdx, termIdx, minutes, dragging);
  }

  // -- Arrastrar fichas y paréntesis (como la referencia) ----------------------
  protected readonly dragTerm = signal<{ setIdx: number; termIdx: number } | null>(null);
  protected readonly dragBracket = signal<number | null>(null);
  protected readonly termZones = computed(() => {
    const drag = this.dragTerm();
    return drag ? this.explorer.query.getValidTermDropZones(drag.setIdx, drag.termIdx) : new Set<string>();
  });
  protected readonly bracketZones = computed(() => {
    const idx = this.dragBracket();
    return idx === null ? new Set<number>() : this.explorer.query.getValidDropZones(idx);
  });

  protected startTermDrag(event: DragEvent, setIdx: number, termIdx: number): void {
    event.stopPropagation();
    event.dataTransfer?.setData('text/plain', 'term');
    this.dragTerm.set({ setIdx, termIdx });
  }

  protected startBracketDrag(event: DragEvent, tokenIdx: number): void {
    event.stopPropagation();
    event.dataTransfer?.setData('text/plain', 'bracket');
    this.dragBracket.set(tokenIdx);
  }

  protected allowDrop(event: DragEvent, valid: boolean): void {
    if (valid) event.preventDefault();
  }

  protected dropTerm(event: DragEvent, setIdx: number, termIdx: number): void {
    event.preventDefault();
    const drag = this.dragTerm();
    if (drag) this.explorer.query.moveTerm(drag.setIdx, drag.termIdx, setIdx, termIdx);
    this.endDrag();
  }

  protected dropBracket(event: DragEvent, zone: number): void {
    event.preventDefault();
    const from = this.dragBracket();
    if (from !== null) this.explorer.query.moveBracket(from, zone);
    this.endDrag();
  }

  protected endDrag(): void {
    this.dragTerm.set(null);
    this.dragBracket.set(null);
  }

  protected removeGroup(token: SearchBarToken): void {
    if ('groupId' in token) this.explorer.query.removeGroup(token.groupId);
  }

  protected setMenu(event: MouseEvent, index: number): void {
    this._menu.open(event.clientX, event.clientY, { id: 'explorer-set', label: 'Conjunto', children: [
      ...[SetOperator.All, SetOperator.One, SetOperator.None].map((op) => ({ id: op, label: SetOperatorLabels[op] })),
      { id: 'remove', label: 'Quitar conjunto', color: '#b42318' },
    ] }, (id) => (id === 'remove' ? this.explorer.query.removeSet(index) : this.explorer.query.setSetOperator(index, id as SetOperator)));
  }

  protected interMenu(event: MouseEvent, index: number, token: SearchBarToken): void {
    this._menu.open(event.clientX, event.clientY, { id: 'explorer-inter', label: 'Operador', children: [
      { id: InterSetOperator.And, label: 'Y', checked: 'operator' in token && token.operator === InterSetOperator.And },
      { id: InterSetOperator.Or, label: 'O', checked: 'operator' in token && token.operator === InterSetOperator.Or },
      { id: 'remove', label: 'Quitar operador y lo que sigue', color: '#b42318' },
    ] }, (id) => (id === 'remove' ? this.explorer.query.removeInterOp(index) : this.explorer.query.setInterSetOperator(index, id as InterSetOperator)));
  }

  protected sortBy(column: ExplorerSortColumn): void {
    const { column: current, direction } = this.explorer.results.sort();
    const next = current !== column ? SortDirection.Ascendent : direction === SortDirection.Ascendent ? SortDirection.Descendent : direction === SortDirection.Descendent ? SortDirection.Default : SortDirection.Ascendent;
    this.explorer.results.setSort(column, next);
  }

  protected sortMark(column: ExplorerSortColumn): string {
    const { column: current, direction } = this.explorer.results.sort();
    return current !== column ? '' : direction === SortDirection.Ascendent ? '▲' : direction === SortDirection.Descendent ? '▼' : '';
  }

  /** Filas por página: se recuerda (como la referencia). */
  protected setPageSize(size: number): void {
    this.explorer.results.setPageSize(size);
    this._storage.explorer.setResultsPageSize(size);
  }

  protected togglePage(): void {
    const ids = this.explorer.results.rows().map((r) => r._id);
    if (this.pageAllSelected()) this.explorer.results.deselectMany(ids);
    else this.explorer.results.selectMany(ids);
  }

  protected playlistMenu(event: MouseEvent): void {
    this._menu.open(event.clientX, event.clientY, { id: 'explorer-playlist', label: 'Lista de reproducción', children: this.exports.playlistMenu() }, (id) => void this.exports.playlistAction(id));
  }
}
