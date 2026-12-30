import { Component, computed, inject, input, output } from '@angular/core';
import { barTone } from '../../core/components/timeline/timeline-bar-tone';
import { IconComponent } from '../../shared/ui/icon.component';
import { CodingService } from '../../core/services/coding/coding.service';
import type { CodingFilters } from './utils/coding-filter.utils';

/** Duración en mm:ss (o h:mm:ss). */
function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/**
 * Bloque «Filtros» de la codificación, como la referencia (coding-filters-options):
 * fichas de códigos, etiquetas e importaciones (× quita, + agrega) y una caja de texto con dónde
 * buscar (código, etiqueta, notas). Al final, cuántos eventos pasan y cuánto duran. En una fila,
 * para no quitarle alto a la línea de tiempo.
 */
@Component({
  selector: 'app-coding-filters',
  imports: [IconComponent],
  template: `
    <section class="filters" aria-label="Filtros">
      <tb-icon name="filter"/>
      @for (chip of chips(); track chip.key) {
        <span class="chip" [style.--chip]="chip.color">{{ chip.label }}<button type="button" class="remove" [title]="'Quitar ' + chip.label" [attr.aria-label]="'Quitar ' + chip.label + ' del filtro'" (click)="remove(chip.kind, chip.id)"><tb-icon name="close"/></button></span>
      }
      <button type="button" class="add" aria-label="Agregar al filtro" title="Agregar código, etiqueta o importación" (click)="add.emit($event)"><tb-icon name="add"/>@if (!chips().length) {Código o etiqueta}</button>
      <input type="search" aria-label="Texto a buscar" placeholder="Buscar en códigos, etiquetas y notas"
        [value]="filters().searchString" (input)="setText($any($event.target).value)">
      <span class="search-by" role="group" aria-label="Buscar en">
        <button type="button" [attr.aria-pressed]="filters().searchByCode" title="Buscar en códigos" (click)="toggle('searchByCode')">Código</button>
        <button type="button" [attr.aria-pressed]="filters().searchByTag" title="Buscar en etiquetas" (click)="toggle('searchByTag')">Etiqueta</button>
        <button type="button" [attr.aria-pressed]="filters().searchByNotes" title="Buscar en notas" (click)="toggle('searchByNotes')">Notas</button>
      </span>
      <p class="summary" role="status">{{ count() }} evento{{ count() === 1 ? '' : 's' }} · {{ duration() }}</p>
    </section>
  `,
  styles: `
    .filters { display:flex; flex-wrap:wrap; align-items:center; gap:5px 8px; padding:5px 12px; border-top:1px solid var(--edge,#343a44); background:var(--surface,#191c22); color:var(--ink,#f1f4f8); font-size:var(--label,12px); --icon:14px }
    .filters > tb-icon { color:var(--muted,#adb6c5) }
    button { display:inline-flex; align-items:center; gap:4px; height:23px; margin:0; padding:0 9px; border:0; border-radius:5px; background:none; color:inherit; font:inherit; cursor:pointer }
    button:focus-visible, input:focus-visible { outline:2px solid var(--focus,#89f8ca); outline-offset:-1px }
    .chip { display:inline-flex; align-items:center; height:23px; padding-left:9px; border-radius:12px; background:var(--chip); color:#fff; --icon:11px }
    .remove { padding:0 7px 0 5px; border-radius:12px; opacity:.75 }
    .remove:hover { opacity:1 }
    .add { border:1px dashed var(--edge,#343a44); color:var(--muted,#adb6c5) }
    .add:hover { border-color:var(--mint,#63edb0); color:var(--mint,#63edb0) }
    input { flex:1; min-width:11rem; height:23px; box-sizing:border-box; padding:0 9px; border:1px solid var(--edge,#343a44); border-radius:5px; background:var(--base,#101216); color:inherit; font:inherit }
    input::placeholder { color:var(--muted,#adb6c5) }
    .search-by { display:flex; border-radius:6px; background:var(--raised,#23272f) }
    .search-by button { color:var(--muted,#adb6c5) }
    .search-by button[aria-pressed='true'] { background:var(--selected,#21463e); color:var(--ink,#f1f4f8) }
    .summary { margin:0; color:var(--muted,#adb6c5); font-variant-numeric:tabular-nums }
  `,
})
export class CodingFiltersComponent {
  readonly filters = input.required<CodingFilters>();
  /** Duración de cada evento que pasa el filtro (ms). */
  readonly passingDurations = input.required<readonly number[]>();
  readonly filtersChange = output<CodingFilters>();
  /** Abrir el menú para agregar códigos, etiquetas o importaciones. */
  readonly add = output<MouseEvent>();

  private readonly _coding = inject(CodingService);

  protected readonly chips = computed(() => {
    const f = this.filters();
    const codes = new Map(this._coding.codes().map((code) => [code._id, code]));
    const tags = new Map(this._coding.tags().map((tag) => [tag._id, tag]));
    const imports = new Map(this._coding.imports().map((item) => [item._id, item]));
    return [
      ...f.codeIds.map((id) => ({ kind: 'codeIds' as const, id, key: `c|${id}`, label: codes.get(id)?.name ?? 'Código', color: barTone((codes.get(id)?.options as { color?: { color?: string } } | undefined)?.color?.color ?? '#5b6b7a').fill })),
      ...f.tagIds.map((id) => ({ kind: 'tagIds' as const, id, key: `t|${id}`, label: tags.get(id)?.name ?? 'Etiqueta', color: '#3d5a80' })),
      ...f.importIds.map((id) => ({ kind: 'importIds' as const, id, key: `i|${id}`, label: imports.get(id)?.name || 'Importación', color: '#6b4f8a' })),
    ];
  });
  protected readonly count = computed(() => this.passingDurations().length);
  protected readonly duration = computed(() => formatDuration(this.passingDurations().reduce((sum, ms) => sum + ms, 0)));

  protected remove(kind: 'codeIds' | 'tagIds' | 'importIds', id: string): void {
    const f = this.filters();
    this.filtersChange.emit({ ...f, [kind]: f[kind].filter((item) => item !== id) });
  }

  protected toggle(key: 'searchByCode' | 'searchByTag' | 'searchByNotes'): void {
    const f = this.filters();
    this.filtersChange.emit({ ...f, [key]: !f[key] });
  }

  protected setText(text: string): void {
    this.filtersChange.emit({ ...this.filters(), searchString: text });
  }
}
