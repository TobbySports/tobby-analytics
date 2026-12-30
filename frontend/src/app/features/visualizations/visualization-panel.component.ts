import { MessageComponent } from '../../shared/ui/message.component';
import { IconComponent } from '../../shared/ui/icon.component';
import { Component, output, computed, effect, ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { shortcutMatches } from '../../core/libs/shortcuts';
import { AutomatedTrackingDataService } from '../../core/services/automated-tracking-data.service';
import { DrawingSessionService } from '../../core/services/rendering/drawing-session.service';
import { BuiltinVisualization, VisualizationCategories } from '../../core/services/visualization-catalog';
import { VisualizationThumbnailService } from '../../core/services/visualization-thumbnail.service';
import { builtinUnavailableReason, VisualizationPreset, VisualizationService } from '../../core/services/visualization.service';
import { VisualizationGroupType } from './models/visualization-group.model';

/** Lo que se arrastra de una tarjeta al video. */
export const PresetDragMime = 'application/x-tobby-preset';

type Filter = 'all' | 'recent' | 'favorites' | 'showcase' | 'mine' | VisualizationGroupType | `group:${string}`;

/**
 * Catálogo de visualizaciones: las incluidas por categoría y los presets
 * propios, con buscador, miniaturas, favoritos y marca para la presentación.
 * Seleccionar una tarjeta muestra sus acciones; añadir la inserta en el centro
 * del video en el tiempo actual. También se puede arrastrar al video.
 */
@Component({
  selector: 'app-visualization-panel',
  imports: [FormsModule, IconComponent, MessageComponent],
  templateUrl: './visualization-panel.component.html',
  styleUrl: './visualization-panel.component.css',
})
export class VisualizationPanelComponent {
  protected readonly visualizations = inject(VisualizationService);
  protected readonly session = inject(DrawingSessionService);
  private readonly tracking = inject(AutomatedTrackingDataService);
  private readonly scene = this.visualizations.observeScene(this.session);
  readonly inserted = output<void>();
  protected readonly busy = signal(false);
  private readonly grid = viewChild<ElementRef<HTMLUListElement>>('grid');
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
    if (filter === 'all' || filter === 'recent') {
      const recent = this.visualizations.recentIds();
      const favorites = this.visualizations.favoriteIds();
      const rank = (id: string) => {
        if (filter === 'all' && favorites.has(id)) return -1;
        const index = recent.indexOf(id);
        return index < 0 ? recent.length : index;
      };
      list = (filter === 'all' ? all : all.filter(p => recent.includes(p.id)))
        .sort((a, b) => rank(a.id) - rank(b.id));
    }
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
    const words = normalize(this.query()).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    return words.length ? list.filter(p => {
      const name = normalize(p.name);
      const text = name + ('description' in p ? ' ' + normalize(p.description) : '');
      return words.every(word => text.includes(word));
    }) : list;
  });
  protected readonly displayed = computed(() => this.visible().slice(0, this.pageSize()));
  protected readonly selected = computed(() => this.visible().find((preset) => preset.id === this.selectedId()) ?? null);
  protected readonly isDrawable = computed(() => {
    const preset = this.selected();
    return !!preset && !!this.visualizations.drawingToolFor(preset.id);
  });
  protected readonly emptyMessage = computed(() => {
    if (this.query()) return 'No hay resultados con esos filtros.';
    switch (this.filter()) {
      case 'mine': return 'Selecciona dibujos en el vídeo y guárdalos en Presets propios.';
      case 'favorites': return 'Usa la estrella de una visualización para guardarla aquí.';
      case 'recent': return 'Aquí aparecerán las últimas visualizaciones que uses.';
      case 'showcase': return 'Selecciona una visualización y activa Usar en presentación.';
      default: return 'No hay visualizaciones en esta categoría.';
    }
  });

  protected quickFilter(filter: Filter): void {
    this.filter.set(this.filter() === filter ? 'all' : filter);
  }

  constructor() {
    // Dibuja solo las miniaturas cargadas en la lista. El resto se pide al desplazarse.
    effect(() => {
      const page = this.displayed();
      untracked(() => this.thumbnails.prioritize(page));
    });
    effect(() => {
      this.filter();
      this.query();
      this.pageSize.set(18);
      const grid = this.grid()?.nativeElement;
      if (grid) grid.scrollTop = 0;
    });
  }

  private readonly files = viewChild<ElementRef<HTMLDetailsElement>>('files');
  private readonly groupField = viewChild<ElementRef<HTMLInputElement>>('groupField');

  /** Teclas del panel mientras se usa, como Metrica. La F general es pantalla completa: aquí marca el favorito. */
  protected key(event: KeyboardEvent): void {
    if (event.repeat || (event.target as HTMLElement).closest('input, textarea, select')) return;
    const preset = this.selected();
    const openFiles = () => { const files = this.files()?.nativeElement; if (files) files.open = true; };
    let action: (() => void) | null = null;
    if (preset && shortcutMatches('V', event)) action = () => this.insertById(preset.id);
    else if (preset && shortcutMatches('F', event)) action = () => this.toggleFavorite(preset.id);
    else if (shortcutMatches('CmdOrCtrl+Shift+N', event)) action = () => { openFiles(); this.groupField()?.nativeElement.focus(); };
    else if (shortcutMatches('CmdOrCtrl+Shift+I', event)) action = () => { openFiles(); void this.importPresets(); };
    // Como sus botones: el grupo abierto o, si no hay, todos.
    else if (shortcutMatches('CmdOrCtrl+Shift+E', event) && this.visualizations.presets().length) action = () => { openFiles(); void this.exportPresets(this.currentGroup()?.id ?? null); };
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action();
  }

  protected loadMore(event: Event): void {
    const list = event.target as HTMLElement;
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 80 && this.pageSize() < this.visible().length) {
      this.more();
    }
  }

  protected more(): void {
    this.pageSize.update(size => size + 18);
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
    return this.isBuiltin(preset) ? builtinUnavailableReason(preset, this.scene()) : null;
  }

  protected isTracking(preset: VisualizationPreset): boolean {
    return this.unavailable(preset) !== null;
  }

  protected readonly measureNotice = computed(() => {
    const preset = this.selected();
    return preset && !this.scene().hasCalibration
      ? this.visualizations.measureNotice(preset.id, this.session.target(), this.session.currentTime()) : null;
  });

  protected insert(preset: VisualizationPreset): void {
    if (this.busy() || this.isTracking(preset)) return;
    const target = this.session.target();
    const tool = this.visualizations.drawingToolFor(preset.id);
    if (target && tool) {
      // Como la referencia: se dibuja sobre el video con su estilo.
      this.session.startPresetDrawing(preset.id, tool);
      return;
    }
    if (target) {
      const workspaceId = target.workspace.id;
      const timelineId = target.timeline._id;
      this.busy.set(true);
      void this.visualizations.insertPresetInteractive(preset.id, target, this.session.currentTime(), this.session.aspect()).then(ids => {
        const current = this.session.target();
        if (!ids.length || current?.workspace.id !== workspaceId || current?.timeline._id !== timelineId) return;
        this.session.select(ids);
        if (this.tracking.result(current.timeline.medias[0]?.id)) this.session.pickLinked(ids);
        if (this.selectedId() === preset.id) this.inserted.emit();
      }).catch((error: unknown) => this.run(() => { throw error; })).finally(() => this.busy.set(false));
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
      const id = this.visualizations.savePreset(this.presetName, items.filter(item => ids.has(item._id)), this.presetGroup);
      this.presetName = '';
      this.query.set('');
      this.filter.set('mine');
      this.selectedId.set(id);
      const files = this.files()?.nativeElement;
      if (files) files.open = false;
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
    this.error.set('');
    this.notice.set('');
    try {
      const count = await this.visualizations.exportPresets(groupId);
      if (count) this.notice.set(`${count} preset(s) exportados a .tbbpreset`);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected async importPresets(): Promise<void> {
    this.error.set('');
    this.notice.set('');
    try {
      const count = await this.visualizations.importPresets();
      if (count) {
        this.notice.set(`${count} preset(s) importados desde .tbbpreset`);
        this.query.set('');
        this.filter.set('mine');
      }
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected removeGroup(id: string): void {
    this.run(() => {
      this.visualizations.removeGroup(id);
      if (this.presetGroup === id) this.presetGroup = null;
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
