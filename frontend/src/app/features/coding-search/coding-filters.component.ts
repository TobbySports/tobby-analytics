import { Component, computed, inject, input, output } from '@angular/core';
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
 * «Filtro por ID» con fichas de códigos, etiquetas e importaciones (× quita, + agrega) y
 * «Filtro por Texto» con los botones de dónde buscar (código, etiqueta, notas) y la caja
 * de texto. Debajo, cuántos eventos pasan y cuánto duran.
 */
@Component({
  selector: 'app-coding-filters',
  template: `
    <section class="filters" aria-label="Filtros">
      <div class="row">
        <span class="title">Filtro por ID</span>
        <div class="chips">
          @for (chip of chips(); track chip.key) {
            <span class="chip" [style.--chip]="chip.color">
              {{ chip.label }}
              <button type="button" class="remove" [attr.aria-label]="'Quitar ' + chip.label + ' del filtro'" (click)="remove(chip.kind, chip.id)">×</button>
            </span>
          }
          <button type="button" class="add" aria-label="Agregar al filtro" title="Agregar código, etiqueta o importación" (click)="add.emit($event)">+</button>
        </div>
      </div>
      <div class="row">
        <span class="title">Filtro por Texto</span>
        <span class="search-by" role="group" aria-label="Buscar en">
          <button type="button" [attr.aria-pressed]="filters().searchByCode" title="Buscar en códigos" (click)="toggle('searchByCode')">Código</button>
          <button type="button" [attr.aria-pressed]="filters().searchByTag" title="Buscar en etiquetas" (click)="toggle('searchByTag')">Etiqueta</button>
          <button type="button" [attr.aria-pressed]="filters().searchByNotes" title="Buscar en notas" (click)="toggle('searchByNotes')">Notas</button>
        </span>
        <input type="search" aria-label="Texto a buscar" placeholder="Escribe para buscar en códigos, etiquetas y notas"
          [value]="filters().searchString" (input)="setText($any($event.target).value)">
      </div>
      <p class="summary" role="status">{{ count() }} evento{{ count() === 1 ? '' : 's' }} · {{ duration() }}</p>
    </section>
  `,
  styles: `
    .filters { display: grid; gap: .3rem; padding: .35rem .5rem; border-bottom: 1px solid #d5dde0; font-size: .85rem; }
    .row { display: flex; flex-wrap: wrap; gap: .4rem; align-items: center; }
    .title { min-width: 7.5rem; font-weight: 600; }
    .chips { display: flex; flex-wrap: wrap; gap: .3rem; align-items: center; flex: 1; min-height: 1.6rem; padding: .15rem .3rem; border-radius: .25rem; background: #1d2a3a; }
    .chip { display: inline-flex; align-items: center; gap: .2rem; padding: .05rem .4rem; border-radius: 1rem; background: var(--chip, #5b6b7a); color: #fff; }
    .remove, .add { border: 0; background: transparent; color: inherit; cursor: pointer; padding: 0 .2rem; }
    .add { color: #fff; font-weight: 700; }
    .search-by button[aria-pressed='true'] { background: #164c44; color: #fff; }
    input[type='search'] { flex: 1; min-width: 12rem; }
    .summary { margin: 0; opacity: .75; }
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
      ...f.codeIds.map((id) => ({ kind: 'codeIds' as const, id, key: `c|${id}`, label: codes.get(id)?.name ?? 'Código', color: (codes.get(id)?.options as { color?: { color?: string } } | undefined)?.color?.color ?? '#5b6b7a' })),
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
