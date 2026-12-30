import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { IconComponent } from '../../shared/ui/icon.component';
import { DrawnMarks, MarkArtComponent } from '../../shared/ui/mark-art.component';
import type { ToolArt } from '../../shared/ui/tool-art.component';
import type { IconName } from '../../shared/ui/icons';
import { ContextMenuSeparator, ContextMenuService } from '../../core/services/context-menu.service';
import type { AnnotationDocument } from '../../core/services/database/annotation-database';
import type { DrawingTool } from '../../core/services/rendering/annotation-editor.service';
import { DrawingSessionService } from '../../core/services/rendering/drawing-session.service';
import { CatalogBreak, DrawingFamilies, DrawingTrayService, MaxColors, type DrawingFamily, type VariantId } from '../../core/services/rendering/drawing-tray.service';
import { StudioState } from '../../core/services/studio-state';
import { UndoRedoService } from '../../core/services/undo-redo.service';
import { VisualizationThumbnailService } from '../../core/services/visualization-thumbnail.service';
import { toolName, VisualizationService, VisualizationToolGroups, type VisualizationPreset } from '../../core/services/visualization.service';

const pinsKey = 'tobby.drawing.pins.v2';
const placeKey = 'tobby.drawing.dock.v2';
const tools = new Set(VisualizationToolGroups.flatMap((group) => group.tools));
/** Arriba y al centro del vídeo. */
const Home = { x: 0.5, y: 0 };

function read<T>(key: string, parse: (saved: any) => T | null, fallback: T): T {
  try {
    return parse(JSON.parse(localStorage.getItem(key) ?? 'null')) ?? fallback;
  } catch {
    return fallback; // Sin almacenamiento, la barra vuelve a su sitio en cada sesión.
  }
}

function write(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Sesión local. */ }
}

export function fraction(offset: number, space: number): number {
  return space > 0 ? Math.max(0, Math.min(1, offset / space)) : 0.5;
}

interface VariantRow {
  id: VariantId;
  name: string;
  icon: IconName;
  /** Figura propia; si no tiene, su miniatura real. */
  art: string | null;
  image: string | null;
  current: boolean;
  /** `null`: las herramientas sueltas no van a favoritas. */
  starred: boolean | null;
  reason: string | null;
}

let serial = 0;

/**
 * La barra flotante: deshacer, lazo, lápices, borrador y puntero; flechas, anillos, formas y textos
 * con sus variantes, y los colores a mano. Se arrastra por el vídeo y recuerda dónde quedó.
 */
@Component({
  selector: 'tb-drawing-dock',
  imports: [IconComponent, MarkArtComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './drawing-dock.component.html',
  styleUrl: './drawing-dock.component.css',
})
export class DrawingDockComponent {
  protected readonly session = inject(DrawingSessionService);
  protected readonly tray = inject(DrawingTrayService);
  private readonly _undo = inject(UndoRedoService);
  private readonly _visualizations = inject(VisualizationService);
  private readonly _thumbnails = inject(VisualizationThumbnailService);
  private readonly _menu = inject(ContextMenuService);
  private readonly _studio = inject(StudioState);

  readonly hint = input('');
  /** Una herramienta de la lista completa. */
  readonly choose = output<DrawingTool | null>();
  /** Una visualización que se pone sola en su sitio. */
  readonly insert = output<string>();
  readonly failed = output<string>();

  protected readonly menuId = `drawing-tools-${++serial}`;
  protected readonly name = toolName;
  protected readonly groups = VisualizationToolGroups;
  protected readonly families = DrawingFamilies;
  protected readonly maxColors = MaxColors;
  protected readonly utensils: readonly { id: ToolArt; name: string; use: string }[] = [
    { id: 'lasso', name: 'Lazo', use: 'rodea dibujos para elegirlos' },
    { id: 'pen', name: 'Lápiz', use: 'dibuja a mano alzada' },
    { id: 'marker', name: 'Resaltador', use: 'trazo ancho y transparente' },
    { id: 'eraser', name: 'Borrador', use: 'pásalo sobre un dibujo para quitarlo' },
    { id: 'laser', name: 'Puntero láser', use: 'señala sin dejar nada guardado' },
  ];
  protected readonly history = toSignal(this._undo.availability$, { initialValue: { canUndo: false, canRedo: false } });

  readonly pins = signal<readonly DrawingTool[]>(read(pinsKey, (saved) => (Array.isArray(saved) && saved.every((t) => tools.has(t)) ? [...new Set<DrawingTool>(saved)] : null), []));
  readonly pos = signal(read(placeKey, (saved) => (saved && [saved.x, saved.y].every((v) => typeof v === 'number' && v >= 0 && v <= 1) ? { x: saved.x as number, y: saved.y as number } : null), Home));
  readonly folded = signal(false);
  protected readonly opened = signal<DrawingFamily | null>(null);
  private readonly _panel = viewChild.required<ElementRef<HTMLElement>>('variants');
  private readonly _more = viewChild<ElementRef<HTMLElement>>('more');
  private _anchor: HTMLElement | null = null;
  private _closed = { id: '', at: 0 };
  private _drag?: { id: number; dx: number; dy: number };

  /** Filas del desplegable abierto; las miniaturas llegan a medida que se dibujan. */
  protected readonly rows = computed<readonly VariantRow[]>(() => {
    const family = this.opened();
    if (!family) return [];
    const images = this._thumbnails.images();
    const favorites = this._visualizations.favoriteIds();
    const current = this.tray.variantOf(family);
    return this._shown(family).flatMap((id): VariantRow[] => {
      const builtin = id.startsWith('builtin|');
      if (builtin && !this._visualizations.find(id)) return [];
      return [{
        id,
        name: this.tray.name(id),
        icon: this.tray.icon(id, family.id),
        art: builtin && DrawnMarks.has(id.slice(8)) ? id.slice(8) : null,
        image: images.get(this._imageId(id)) ?? null,
        current: id === current,
        starred: builtin ? favorites.has(id) : null,
        reason: this.tray.reason(id),
      }];
    });
  });
  /** Se piden también las del catálogo que no son las de siempre. */
  protected readonly expanded = signal(false);
  protected readonly rest = computed(() => {
    const all = this.opened()?.variants ?? [];
    return Math.max(0, all.length - all.indexOf(CatalogBreak) - 1);
  });

  private _shown(family: DrawingFamily): readonly VariantId[] {
    return this.expanded() ? family.variants.filter((id) => id !== CatalogBreak) : family.variants.slice(0, family.variants.indexOf(CatalogBreak));
  }

  constructor() {
    // En la captura: los atajos de toda la app se quedan con Escape antes de que llegue al documento.
    const release = (event: KeyboardEvent) => this._release(event);
    document.addEventListener('keydown', release, true);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('keydown', release, true);
      this._studio.drawingBar.set(false);
    });
    effect(() => this._studio.drawingBar.set(!this.folded()));
    // Las miniaturas se piden al abrir el desplegable y al cambiar de color con él abierto.
    effect(() => {
      const family = this.opened();
      this.tray.color();
      if (!family) return;
      const ids = this._shown(family);
      untracked(() => ids.forEach((id) => this._requestImage(id)));
    });
  }

  // -- Herramientas -----------------------------------------------------------------

  protected undo(): void {
    this._try(() => this._undo.undo());
  }

  protected redo(): void {
    this._try(() => this._undo.redo());
  }

  /** Repetir el botón encendido vuelve a seleccionar y mover. */
  protected toggle(id: ToolArt): void {
    if (this.tray.active() === id) this.tray.stop();
    else if (id === 'pen' || id === 'marker') this.tray.startBrush(id);
    else this.session.setGesture(id);
    this._toCanvas();
  }

  protected toggleFamily(family: DrawingFamily): void {
    if (this.tray.active() === family.id) {
      this.tray.stop();
      this._toCanvas();
    } else this.begin(this.tray.variantOf(family));
  }

  protected begin(id: VariantId): void {
    const reason = this.tray.reason(id);
    if (reason) {
      this.failed.emit(`${this.tray.name(id)}: ${reason}`);
      return;
    }
    // La imagen se pide antes de dibujar: eso lo hace el reproductor.
    if (id === 'tool|image') {
      this.tray.remember(id);
      this.choose.emit('image');
      return;
    }
    const now = this.tray.start(id);
    if (now) this.insert.emit(now);
    this._toCanvas();
  }

  /** Escape suelta la herramienta; un menú abierto, un texto a medias o un polígono empezado van primero. */
  private _release(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || (!this.tray.active() && !this.session.tool()) || this.session.polygonPoints()) return;
    if (document.querySelector(':popover-open, dialog[open], app-context-menu .menu, app-select-field [role=listbox]')) return;
    if ((event.target as Element | null)?.closest?.('input, textarea, select, [contenteditable=true]')) return;
    this.tray.stop();
    event.preventDefault();
    event.stopPropagation();
  }

  /** Las teclas siguen valiendo sobre el vídeo después de tocar la barra. */
  private _toCanvas(): void {
    this.session.controller?.input.focus();
  }

  private _try(action: () => void): void {
    try {
      action();
    } catch (error) {
      this.failed.emit(error instanceof Error ? error.message : String(error));
    }
  }

  // -- Variantes --------------------------------------------------------------------

  protected openVariants(family: DrawingFamily, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    // El clic que cierra el desplegable no lo vuelve a abrir.
    if (event.type === 'click' && this._closed.id === family.id && performance.now() - this._closed.at < 250) return;
    this._anchor = (event.currentTarget as HTMLElement).closest('.family');
    this.expanded.set(family.variants.indexOf(this.tray.variantOf(family)) > family.variants.indexOf(CatalogBreak));
    this.opened.set(family);
    setTimeout(() => {
      if (this.opened() === family && this._anchor?.isConnected) this._panel().nativeElement.showPopover?.();
    });
  }

  protected expand(panel: HTMLElement): void {
    const family = this.opened();
    if (!family) return;
    this.expanded.set(true);
    setTimeout(() => this._anchor && this.place(panel, this._anchor));
  }

  /** Encuadra la miniatura en lo que tiene dibujado: todas se ven del mismo tamaño. */
  protected frame(event: Event): void {
    const image = event.target as HTMLImageElement;
    const [width, height] = [96, 54];
    const context = Object.assign(document.createElement('canvas'), { width, height }).getContext?.('2d', { willReadFrequently: true });
    if (!context) return;
    context.drawImage(image, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    let [left, top, right, bottom] = [width, height, 0, 0];
    for (let i = 0; i < data.length; i += 4) {
      if (Math.max(data[i], data[i + 1], data[i + 2]) < 26) continue;
      const [x, y] = [(i / 4) % width, Math.floor(i / 4 / width)];
      [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x + 1), Math.max(bottom, y + 1)];
    }
    if (right <= left || bottom <= top) return;
    const edge = (value: number, size: number) => `${(Math.max(0, value - 1.5) / size) * 100}%`;
    image.style.setProperty('object-view-box', `inset(${edge(top, height)} ${edge(width - right, width)} ${edge(height - bottom, height)} ${edge(left, width)})`);
  }

  protected onVariantsToggle(event: Event): void {
    const panel = this._panel().nativeElement;
    if ((event as ToggleEvent).newState === 'open') {
      if (this._anchor) this.place(panel, this._anchor);
      panel.querySelector('.variant.on')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    this._closed = { id: this.opened()?.id ?? '', at: performance.now() };
    this.opened.set(null);
  }

  protected star(id: VariantId): void {
    this._try(() => this._visualizations.toggleFavorite(id));
  }

  /** Las piezas de una variante y el color con que saldrán (`null`: los suyos). */
  private _painted(id: VariantId): { pieces: AnnotationDocument[]; color: string | null } {
    const pieces = (this._visualizations.find(id)?.items ?? []).map((item) => ({ _id: item.key, innerType: item.innerType, options: structuredClone(item.options), originalOptions: item.options }) as unknown as AnnotationDocument);
    return { pieces, color: this.tray.colorFor(pieces) };
  }

  private _imageId(id: VariantId): string {
    const { color } = this._painted(id);
    return color ? `${id}${color}` : id;
  }

  /** La miniatura de cada variante, ya con el color de la barra. */
  private _requestImage(id: VariantId): void {
    const preset = this._visualizations.find(id);
    const { pieces, color } = this._painted(id);
    if (!preset || DrawnMarks.has(id.replace('builtin|', ''))) return;
    if (!color) return this._thumbnails.request(preset);
    this.tray.tint(pieces, color);
    this._thumbnails.request({ ...preset, id: this._imageId(id), items: preset.items.map((item, i) => ({ ...item, options: pieces[i].options! })) } as VisualizationPreset);
  }

  // -- Colores y herramientas fijadas -------------------------------------------------

  protected colorMenu(index: number, tone: HTMLInputElement, event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    const color = this.tray.colors()[index];
    this._menu.open(event.clientX, event.clientY, { id: 'color', label: color, children: [
      { id: 'change', label: 'Cambiar el tono…' },
      { id: 'remove', label: 'Quitarlo de la barra', disabled: this.tray.colors().length < 2 },
      { id: ContextMenuSeparator, label: '' },
      { id: 'own', label: 'Dejar los colores de cada visualización', checked: this.tray.color() === null },
      { id: 'reset', label: 'Restablecer los colores de la barra' },
    ] }, (id) => {
      if (id === 'change') tone.showPicker?.();
      else if (id === 'remove') this.tray.removeColor(color);
      else if (id === 'own') this.tray.useOwnColors();
      else if (id === 'reset') this.tray.resetColors();
    });
  }

  pin(tool: DrawingTool): void {
    this.pins.update((list) => (list.includes(tool) ? list.filter((t) => t !== tool) : [...list, tool]));
    write(pinsKey, this.pins());
  }

  // -- Mover la barra ----------------------------------------------------------------

  start(e: PointerEvent, bar: HTMLElement): void {
    if (e.button !== 0 || this._drag) return;
    const rect = bar.getBoundingClientRect();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this._drag = { id: e.pointerId, dx: e.clientX - rect.left, dy: e.clientY - rect.top };
  }

  move(e: PointerEvent, bar: HTMLElement): void {
    if (this._drag?.id !== e.pointerId) return;
    const bounds = bar.parentElement!.getBoundingClientRect();
    this.pos.set({
      x: fraction(e.clientX - bounds.left - this._drag.dx, bounds.width - bar.offsetWidth),
      y: fraction(e.clientY - bounds.top - this._drag.dy, bounds.height - bar.offsetHeight),
    });
  }

  stop(): void {
    if (!this._drag) return;
    this._drag = undefined;
    write(placeKey, this.pos());
  }

  reset(): void {
    this.pos.set(Home);
    write(placeKey, Home);
  }

  protected dockBelow(): void {
    const position = { x: 0.5, y: 1 };
    this.pos.set(position);
    write(placeKey, position);
  }

  protected placeMenu(menu: HTMLElement): void {
    const button = this._more()?.nativeElement;
    if (button) this.place(menu, button);
  }

  /** El panel sale hacia donde hay sitio y su pico señala al botón. */
  place(panel: HTMLElement, anchor: HTMLElement): void {
    const r = anchor.getBoundingClientRect();
    const middle = r.left + r.width / 2;
    const left = Math.max(8, Math.min(middle - panel.offsetWidth / 2, innerWidth - panel.offsetWidth - 8));
    const aboveSpace = r.top - 24;
    const belowSpace = innerHeight - r.bottom - 24;
    panel.style.removeProperty('--panel-height');
    const below = belowSpace >= panel.offsetHeight || belowSpace > aboveSpace;
    // Mantener el botón accesible aun si la barra está en el centro de una ventana baja.
    const room = Math.max(0, below ? belowSpace : aboveSpace);
    panel.style.setProperty('--panel-height', Math.min(innerHeight - 16, Math.max(175, room)) + 'px');
    panel.style.left = `${left}px`;
    panel.style.top = Math.max(6, Math.min(below ? r.bottom + 16 : r.top - panel.offsetHeight - 16, innerHeight - panel.offsetHeight - 6)) + 'px';
    panel.style.setProperty('--tip', `${Math.max(18, Math.min(middle - left, panel.offsetWidth - 18))}px`);
    panel.dataset['side'] = below ? 'below' : 'above';
  }
}
