import { Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DrawingSessionService } from '../../core/services/rendering/drawing-session.service';
import { ShowcaseService } from '../../core/services/showcase.service';
import { BuiltinVisualization, VisualizationCategories } from '../../core/services/visualization-catalog';
import { VisualizationThumbnailService } from '../../core/services/visualization-thumbnail.service';
import { VisualizationPreset, VisualizationService } from '../../core/services/visualization.service';
import { VisualizationGroupType } from './models/visualization-group.model';

/** Lo que se arrastra de una tarjeta al video. */
export const PresetDragMime = 'application/x-tobby-preset';

type Filter = 'all' | 'favorites' | 'showcase' | 'mine' | VisualizationGroupType | `group:${string}`;

/**
 * Catálogo de visualizaciones: las incluidas por categoría y los presets
 * propios, con buscador, miniaturas, favoritos y marca para la presentación.
 * Seleccionar una tarjeta muestra sus acciones; añadir la inserta en el centro
 * del video en el tiempo actual. También se puede arrastrar al video.
 */
@Component({
  selector: 'app-visualization-panel',
  imports: [FormsModule],
  template: `
    <section class="catalog" aria-label="Visualizaciones">
      <div class="catalog-header">
        <label class="search-label" for="visualization-search">Buscar visualización</label>
        <!-- Escape y la «x» del campo lo vacían sin pasar por ngModel: se sigue al valor real. -->
        <input id="visualization-search" class="search" type="search" placeholder="Buscar visualización" [ngModel]="query()" (ngModelChange)="query.set($event)"
          (search)="query.set($any($event.target).value ?? '')" (keyup.escape)="query.set($any($event.target).value ?? '')">
      </div>
      <nav class="sidebar" aria-label="Categorías">
        <button [attr.aria-pressed]="filter() === 'all'" (click)="filter.set('all')">Todo</button>
        <button [attr.aria-pressed]="filter() === 'favorites'" (click)="filter.set('favorites')">★ Favoritos</button>
        <button [attr.aria-pressed]="filter() === 'showcase'" (click)="filter.set('showcase')">▣ Presentación</button>
        <hr>
        @for (category of categories; track category.id) {
          <button [attr.aria-pressed]="filter() === category.id" (click)="filter.set(category.id)">{{ category.name }}</button>
        }
        <hr>
        <button [attr.aria-pressed]="filter() === 'mine'" (click)="filter.set('mine')">Mis presets</button>
        @for (group of visualizations.groups(); track group.id) {
          <button class="sub" [attr.aria-pressed]="filter() === 'group:' + group.id" (click)="filter.set($any('group:' + group.id))">{{ group.name }}</button>
        }
      </nav>
      <div class="main">
        <p class="result-count" aria-live="polite">{{ visible().length }} visualizaciones · {{ activeFilterName() }}</p>
        @if (!visible().length) {
          <p class="empty">{{ filter() === 'mine' && !query() ? 'Todavía no hay presets propios: selecciona dibujos y guárdalos abajo.' : 'Nada coincide con la búsqueda.' }}</p>
        }
        <ul class="grid" (scroll)="loadMore($event)">
          @for (preset of displayed(); track preset.id) {
            <li class="card" [class.selected]="selectedId() === preset.id" [class.unavailable]="isTracking(preset)" [attr.aria-selected]="selectedId() === preset.id" draggable="true" (dragstart)="dragStart($event, preset)">
              <button class="thumb" (click)="select(preset)" (dblclick)="run(() => insert(preset))" [attr.aria-label]="'Seleccionar ' + preset.name" [attr.aria-pressed]="selectedId() === preset.id">
                @if (thumbnails.images().get(preset.id); as image) {
                  <img [src]="image" alt="" width="160" height="90" loading="lazy">
                } @else {
                  <span class="placeholder">{{ preset.name.slice(0, 1) }}</span>
                }
                @if (unavailable(preset); as reason) { <span class="badge" [title]="reason">{{ $any(preset).requiresTracking ? 'Seguimiento' : 'Cancha' }}</span> }
                @if (visualizations.favoriteIds().has(preset.id)) { <span class="favorite-mark" aria-label="Favorito">★</span> }
              </button>
              <span class="name">{{ preset.name }}</span>
            </li>
          }
        </ul>
        @if (selected(); as preset) {
          <div class="selection" aria-label="Visualización seleccionada">
            <div class="selection-heading"><strong>{{ preset.name }}</strong><span>{{ description(preset) }}</span></div>
            @if (unavailable(preset); as reason) { <p class="unavailable-note">{{ reason }}. Se podrá insertar cuando la secuencia lo tenga.</p> }
            <div class="selection-actions">
              <button [disabled]="!session.target() || isTracking(preset)" (click)="insertById(preset.id)">Añadir al vídeo</button>
              <button [attr.aria-pressed]="visualizations.favoriteIds().has(preset.id)" (click)="toggleFavorite(preset.id)">{{ visualizations.favoriteIds().has(preset.id) ? '★ Favorito' : '☆ Favorito' }}</button>
              <button [disabled]="isTracking(preset)" [attr.aria-pressed]="visualizations.showcaseIds().has(preset.id)" (click)="toggleShowcase(preset.id)">{{ visualizations.showcaseIds().has(preset.id) ? '▣ Presentación' : '□ Presentación' }}</button>
              @if (!isBuiltin(preset)) {
                <button (click)="renaming.set(preset.id)">Renombrar</button>
                <button (click)="removeById(preset.id)">Quitar</button>
              }
            </div>
            @if (renaming() === preset.id) {
              <input class="rename" aria-label="Nombre del preset" [value]="preset.name" (keydown.enter)="finishRename(preset.id, $any($event.target).value, false)" (keydown.escape)="renaming.set(null)">
            }
            @if (!isBuiltin(preset)) {
              <label class="preset-group">Grupo
                <select [attr.aria-label]="'Grupo de ' + preset.name" [ngModel]="preset.groupId" (ngModelChange)="setGroup(preset.id, $event)">
                  <option [ngValue]="null">Sin grupo</option>
                  @for (group of visualizations.groups(); track group.id) { <option [ngValue]="group.id">{{ group.name }}</option> }
                </select>
              </label>
            }
          </div>
        }
        <details class="save">
          <summary>Presets propios y archivos .tbbpreset</summary>
          <p class="file-help">Guarda una selección para reutilizarla o transporta ajustes, grupos e imágenes entre proyectos y equipos con Tobby.</p>
          <form class="row" (ngSubmit)="save()">
            <label>Nombre <input name="presetName" [(ngModel)]="presetName" placeholder="Ej. Presión alta"></label>
            <label>Grupo
              <select name="presetGroup" [(ngModel)]="presetGroup">
                <option [ngValue]="null">Sin grupo</option>
                @for (group of visualizations.groups(); track group.id) { <option [ngValue]="group.id">{{ group.name }}</option> }
              </select>
            </label>
            <button type="submit" [disabled]="!session.selection().length || !presetName.trim()">Guardar</button>
          </form>
          <div class="row">
            <label>Nuevo grupo <input [(ngModel)]="groupName" name="groupName"></label>
            <button [disabled]="!groupName.trim()" (click)="addGroup()">Crear grupo</button>
            @if (currentGroup(); as group) {
              @if (renaming() === group.id) {
                <input aria-label="Nombre del grupo" [value]="group.name" (keydown.enter)="finishRename(group.id, $any($event.target).value, true)" (keydown.escape)="renaming.set(null)">
              } @else {
                <button (click)="renaming.set(group.id)">Renombrar grupo</button>
              }
              <button (click)="removeGroup(group.id)">Quitar grupo</button>
              <button (click)="exportPresets(group.id)">Exportar grupo (.tbbpreset)…</button>
            }
          </div>
          <div class="row">
            <button (click)="importPresets()">Importar .tbbpreset…</button>
            <button (click)="exportPresets(null)" [disabled]="!visualizations.presets().length">Exportar todos (.tbbpreset)…</button>
            @if (notice()) { <span role="status">{{ notice() }}</span> }
          </div>
        </details>
        @if (error()) { <p role="alert">{{ error() }}</p> }
      </div>
    </section>
  `,
  styles: `
    :host { display: block; container-type: inline-size; color: #e2e8f0; }
    .catalog { display: grid; grid-template-columns: minmax(8rem, 28%) minmax(0, 1fr); grid-template-rows: auto minmax(18rem, 1fr); background: #121b32; border-radius: .4rem; overflow: hidden; }
    .catalog-header { grid-column: 1 / -1; padding: .65rem; background: #0b1222; }
    .search-label { display: block; font-size: .78rem; margin-bottom: .3rem; color: #b9c9d8; }
    .search { width: 100%; box-sizing: border-box; margin: 0; background: #111b30; color: #fff; border: 1px solid #33445e; border-radius: .25rem; padding: .42rem .55rem; }
    .sidebar { display: flex; flex-direction: column; gap: .1rem; background: #0b1222; padding: .35rem; max-height: 36rem; overflow: auto; }
    .sidebar button { text-align: left; background: none; border: none; color: #e2e8f0; padding: .42rem .55rem; margin: 0; border-radius: .2rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .sidebar button:hover, .thumb:hover { background-color: #1a3045; }
    .sidebar button.sub { padding-left: 1.1rem; font-size: .9rem; }
    .sidebar button[aria-pressed='true'] { background: #087c87; color: #fff; }
    .sidebar hr { border: none; border-top: 1px solid #334155; margin: .3rem 0; width: 100%; }
    .main { min-width: 0; display: flex; flex-direction: column; gap: .5rem; padding: .6rem; }
    .result-count { margin: 0; color: #a9bbcd; font-size: .78rem; }
    .file-help { margin: .35rem 0; color: #a9bbcd; font-size: .82rem; }
    .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(7.5rem, 1fr)); grid-auto-rows: max-content; align-content: start; gap: .5rem; max-height: 25rem; overflow: auto; }
    .card { min-width: 0; padding: .2rem; border: 1px solid transparent; border-radius: .3rem; color: #f8fafc; cursor: grab; }
    .card.selected { background: #163448; border-color: #22b4c0; }
    .card.unavailable { opacity: .7; }
    .thumb { position: relative; display: grid; place-items: center; width: 100%; aspect-ratio: 16 / 9; padding: 0; margin: 0; border: none; border-radius: .2rem; background: #090e18; cursor: pointer; overflow: hidden; }
    .thumb img { width: 100%; height: 100%; object-fit: contain; display: block; }
    .placeholder { color: #74869a; font-size: 1.6rem; }
    .badge, .favorite-mark { position: absolute; top: .2rem; font-size: .65rem; padding: .1rem .3rem; border-radius: .2rem; }
    .badge { left: .2rem; background: #f59e0b; color: #111; }
    .favorite-mark { right: .2rem; background: #192335; color: #ffd65c; }
    .name { display: block; padding: .3rem .1rem .1rem; font-size: .86rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .selection { background: #0c1627; border: 1px solid #263d55; border-radius: .3rem; padding: .5rem; }
    .selection-heading { display: flex; flex-direction: column; gap: .15rem; font-size: .85rem; }
    .selection-heading span { color: #adc0d2; }
    .selection-actions { display: flex; flex-wrap: wrap; gap: .3rem; margin-top: .45rem; }
    .selection-actions button { margin: 0; font-size: .8rem; }
    .selection-actions button[aria-pressed='true'] { color: #ffd65c; border-color: #d5a52b; }
    .unavailable-note { margin: .35rem 0; color: #fbbf24; font-size: .8rem; }
    .preset-group, .rename { margin-top: .4rem; width: 100%; }
    .empty { opacity: .8; }
    .row { display: flex; flex-wrap: wrap; gap: .4rem; align-items: end; }
    label { display: flex; flex-direction: column; gap: .2rem; }
    @container (max-width: 24rem) {
      .catalog { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto minmax(18rem, 1fr); }
      .sidebar { flex-direction: row; gap: .25rem; overflow-x: auto; overflow-y: hidden; max-height: none; }
      .sidebar hr { display: none; }
      .sidebar button { flex: 0 0 auto; padding: .3rem .5rem; }
      .grid { grid-template-columns: repeat(auto-fill, minmax(7.5rem, 1fr)); }
    }
  `,
})
export class VisualizationPanelComponent {
  protected readonly visualizations = inject(VisualizationService);
  protected readonly session = inject(DrawingSessionService);
  protected readonly showcase = inject(ShowcaseService);
  protected readonly thumbnails = inject(VisualizationThumbnailService);
  protected readonly categories = VisualizationCategories;
  protected readonly filter = signal<Filter>('all');
  protected readonly query = signal('');
  protected readonly error = signal('');
  protected readonly renaming = signal<string | null>(null);
  protected readonly selectedId = signal<string | null>(null);
  protected readonly pageSize = signal(18);
  protected presetName = '';
  protected presetGroup: string | null = null;
  protected groupName = '';

  protected readonly currentGroup = computed(() => {
    const filter = this.filter();
    return filter.startsWith('group:') ? (this.visualizations.groups().find((g) => `group:${g.id}` === filter) ?? null) : null;
  });

  protected readonly visible = computed<readonly (VisualizationPreset | BuiltinVisualization)[]>(() => {
    const filter = this.filter();
    const mine = this.visualizations.presets();
    const all = [...this.visualizations.builtins(), ...mine];
    let list: readonly (VisualizationPreset | BuiltinVisualization)[];
    if (filter === 'all') list = all;
    else if (filter === 'favorites') list = all.filter((p) => this.visualizations.favoriteIds().has(p.id));
    else if (filter === 'showcase') list = all.filter((p) => this.visualizations.showcaseIds().has(p.id));
    else if (filter === 'mine') list = mine;
    else if (filter.startsWith('group:')) list = mine.filter((p) => `group:${p.groupId}` === filter);
    else {
      // En cada categoria, el mismo orden que la referencia.
      const category = filter as VisualizationGroupType;
      const at = (p: BuiltinVisualization) => p.categoryOrder[category] ?? Number.MAX_SAFE_INTEGER;
      list = this.visualizations.builtins().filter((p) => p.categories.includes(category)).sort((a, b) => at(a) - at(b));
    }
    const query = normalize(this.query());
    return query ? list.filter((p) => normalize(`${p.name} ${'description' in p ? p.description : ''}`).includes(query)) : list;
  });
  protected readonly displayed = computed(() => this.visible().slice(0, this.pageSize()));
  protected readonly selected = computed(() => this.visible().find((preset) => preset.id === this.selectedId()) ?? null);
  protected readonly activeFilterName = computed(() => {
    const filter = this.filter();
    if (filter === 'all') return 'Todo';
    if (filter === 'favorites') return 'Favoritos';
    if (filter === 'showcase') return 'Presentación';
    if (filter === 'mine') return 'Mis presets';
    if (filter.startsWith('group:')) return this.currentGroup()?.name ?? 'Grupo';
    return this.categories.find((category) => category.id === filter)?.name ?? 'Todo';
  });

  constructor() {
    // Dibuja solo las miniaturas cargadas en la lista. El resto se pide al desplazarse.
    effect(() => this.displayed().forEach((preset) => this.thumbnails.request(preset)));
    effect(() => { this.filter(); this.query(); this.pageSize.set(18); });
  }

  protected loadMore(event: Event): void {
    const list = event.target as HTMLElement;
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 80 && this.pageSize() < this.visible().length) {
      this.pageSize.update((size) => size + 18);
    }
  }

  protected select(preset: VisualizationPreset): void {
    this.selectedId.set(preset.id);
    this.error.set('');
  }

  protected isBuiltin(preset: VisualizationPreset): preset is BuiltinVisualization {
    return 'builtin' in preset;
  }

  /** Por qué no se puede usar (calibración o seguimiento que falta), o null. */
  protected unavailable(preset: VisualizationPreset): string | null {
    return this.visualizations.unavailableReason(preset.id, this.session.target(), this.session.currentTime());
  }

  protected isTracking(preset: VisualizationPreset): boolean {
    return this.unavailable(preset) !== null;
  }

  protected description(preset: VisualizationPreset): string {
    return this.isBuiltin(preset) ? preset.description : `${preset.items.length} dibujo${preset.items.length === 1 ? '' : 's'}`;
  }

  protected insert(preset: VisualizationPreset): void {
    if (this.isTracking(preset)) return;
    const target = this.session.target();
    const tool = this.visualizations.drawingToolFor(preset.id);
    if (target && tool) {
      // Como la referencia: se dibuja sobre el video con su estilo.
      this.session.startPresetDrawing(preset.id, tool);
      return;
    }
    if (target) {
      void this.visualizations.insertPresetInteractive(preset.id, target, this.session.currentTime(), this.session.aspect()).then((ids) => {
        if (ids.length) this.session.select(ids);
      }).catch((error: unknown) => this.run(() => { throw error; }));
    }
  }

  protected insertById(id: string): void {
    this.run(() => { const preset = this.visualizations.find(id); if (preset) this.insert(preset); });
  }

  protected toggleFavorite(id: string): void { this.run(() => this.visualizations.toggleFavorite(id)); }
  protected toggleShowcase(id: string): void { this.run(() => this.visualizations.toggleShowcase(id)); }
  protected setGroup(id: string, groupId: string | null): void { this.run(() => this.visualizations.setPresetGroup(id, groupId)); }
  protected removeById(id: string): void { this.run(() => this.removePreset(id)); }

  protected dragStart(event: DragEvent, preset: VisualizationPreset): void {
    if (this.isTracking(preset) || !this.session.target()) { event.preventDefault(); return; }
    event.dataTransfer?.setData(PresetDragMime, preset.id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy';
  }

  protected removePreset(id: string): void {
    this.visualizations.removePreset(id);
    this.selectedId.set(null);
  }

  protected save(): void {
    const target = this.session.target();
    if (!target) return;
    this.run(() => {
      const items = this.session.items();
      const ids = new Set(this.session.selection());
      // Con los hijos de los grupos elegidos.
      let changed = true;
      while (changed) {
        changed = false;
        for (const item of items) if (item.parentId && ids.has(item.parentId) && !ids.has(item._id)) { ids.add(item._id); changed = true; }
      }
      this.visualizations.savePreset(this.presetName, items.filter((item) => ids.has(item._id)), this.presetGroup);
      this.presetName = '';
      this.filter.set('mine');
    });
  }

  protected addGroup(): void {
    this.run(() => {
      const id = this.visualizations.addGroup(this.groupName);
      this.groupName = '';
      this.filter.set(`group:${id}`);
    });
  }

  protected readonly notice = signal('');

  protected async exportPresets(groupId: string | null): Promise<void> {
    this.notice.set('');
    try {
      const count = await this.visualizations.exportPresets(groupId);
      if (count) this.notice.set(`${count} preset(s) exportados a .tbbpreset`);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected async importPresets(): Promise<void> {
    this.notice.set('');
    try {
      const count = await this.visualizations.importPresets();
      if (count) {
        this.notice.set(`${count} preset(s) importados desde .tbbpreset`);
        this.filter.set('mine');
      }
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected removeGroup(id: string): void {
    this.run(() => {
      this.visualizations.removeGroup(id);
      this.filter.set('mine');
    });
  }

  /** Enter guarda el nombre nuevo (del preset o del grupo). */
  protected finishRename(id: string, name: string, isGroup: boolean): void {
    this.renaming.set(null);
    this.run(() => (isGroup ? this.visualizations.renameGroup(id, name) : this.visualizations.renamePreset(id, name)));
  }

  protected run(action: () => void): void {
    try {
      action();
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }
}

/** Para buscar sin importar mayúsculas ni tildes. */
function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}
