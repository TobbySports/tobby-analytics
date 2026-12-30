import { MessageComponent } from '../../shared/ui/message.component';
import {
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  OnDestroy,
  output,
  signal,
  viewChild,
} from '@angular/core';

import { CodingTagInsertionMode } from '../../core/models/database/coding-tag.model';
import { DatabaseType } from '../../core/models/database/database-type.model';

import { shortcutMatches } from '../../core/libs/shortcuts';

import {
  CodingPadService,
  PadUnit,
  type PadBounds,
  type PadAlignment,
  type PadLinkType,
  type PadLinksVisibility,
  type PadStaticPreset,
} from '../../core/services/coding/coding-pad.service';
import { CodingLinkType } from '../../core/models/rendering/coding-pad-link-options.model';

import { FileDialogService } from '../../core/services/file-dialog.service';
import { BlockingPopupService } from '../../core/services/blocking-popup.service';
import { ActionPopupType } from '../../core/models/blocking-popup/blocking-popup.model';
import { ContextMenuSeparator, ContextMenuService, type ContextMenuElement } from '../../core/services/context-menu.service';
import { formatSequenceTime, formatShortDuration } from '../../core/utils/time.utils';
import { IconComponent } from '../../shared/ui/icon.component';
import { PadPropertiesComponent, keyLabel } from './pad-properties.component';
import { PadStartComponent } from './pad-start.component';

import { MediaSourceService } from '../../core/services/playback/media-source.service';

import type { Playback } from '../../core/services/playback/playback.class';

/** Fondos con los que nace una secuencia: ninguno lo eligió el usuario. */
const FactoryBackgrounds: ReadonlySet<string> = new Set(['#000000', '#edf3f1']);

interface Gesture {
  id: string;
  timeline: string;
  pointer: number;
  x: number;
  y: number;
  width: number;
  /** Píxeles en pantalla de la altura lógica del tablero (400 px por el zoom). */
  height: number;
  resize: boolean;
  bounds: Map<string, PadBounds>;
  moved: boolean;
}

@Component({
  selector: 'app-coding-pad',
  // Los estilos están en styles/coding.css: los comparten el panel, sus ajustes y la lista de eventos.
  imports: [IconComponent, PadPropertiesComponent, PadStartComponent, MessageComponent],
  templateUrl: './coding-pad.component.html',
})
export class CodingPadComponent implements OnDestroy {
  readonly playback = input.required<Playback>();

  readonly disabled = input(false);

  readonly importEvents = output<void>();

  protected readonly pad = inject(CodingPadService);

  protected readonly codeType = DatabaseType.CodingCode;

  protected readonly tagType = DatabaseType.CodingTag;

  protected readonly staticType = DatabaseType.CodingStatic;

  /** Grabar o editar: compartido con el botón de la línea de tiempo. */
  protected readonly editing = this.pad.editing;

  protected readonly intervals = signal(false);
  /** Registrando, qué responde a los clics. */
  protected readonly padMode = signal<'all' | 'events' | 'tags' | 'statics'>('all');
  /** Compatibilidad con el control binario anterior; la visibilidad detallada añade frente/detrás. */
  protected readonly showLinks = signal(true);
  protected readonly linksVisibility = signal<PadLinksVisibility>('back');
  protected readonly zoom = signal(100);
  protected readonly background = signal('#edf3f1');
  /** El fondo elegido por el usuario; el de fábrica deja ver el del panel. */
  protected readonly ownBackground = computed(() => FactoryBackgrounds.has(this.background()) ? null : this.background());

  protected readonly selected = signal<readonly string[]>([]);

  protected readonly preview = signal<ReadonlyMap<string, PadBounds>>(new Map());

  protected readonly message = signal('');

  private readonly dialogs = inject(FileDialogService);
  private readonly popups = inject(BlockingPopupService);

  private readonly sources = inject(MediaSourceService);

  private readonly requestedImages = new Set<string>();

  private destroyed = false;

  protected readonly imageUrls = signal<Readonly<Record<string, string>>>({});

  private readonly board = viewChild<ElementRef<HTMLElement>>('board');

  private gesture: Gesture | null = null;

  private readonly menu = inject(ContextMenuService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly backdrop = viewChild<ElementRef<HTMLInputElement>>('backdrop');

  /** Reloj del vídeo en segundos; solo corre con un intervalo abierto. */
  private readonly clock = signal(0);
  protected readonly elapsed = computed(() => {
    const open = this.pad.coding.recordingEvent();
    return open ? formatSequenceTime(Math.max(0, this.clock() * 1000 - open.start)) : '';
  });

  private readonly openedAt = Date.now();
  /** Lo último que se marcó desde que se abrió el panel. */
  protected readonly last = computed(() => this.pad.coding.events()
    .reduce<ReturnType<typeof this.pad.coding.events>[number] | null>((best, event) => event.dateCreation >= this.openedAt && (!best || event.dateCreation >= best.dateCreation) ? event : best, null));

  /** Dónde va el rótulo de las etiquetas, si queda sitio encima de ellas. */
  protected readonly tagsTitleTop = computed(() => {
    if (this.editing()) return null;
    const views = this.views();
    const tags = views.filter((view) => view.item.type === DatabaseType.CodingTag);
    if (!tags.length) return null;
    const top = Math.min(...tags.map((view) => view.bounds.y));
    const above = Math.max(0, ...views.filter((view) => view.item.type !== DatabaseType.CodingTag && view.bounds.y < top).map((view) => view.bounds.y + view.bounds.height));
    return (top - above) * PadUnit >= 20 ? top * PadUnit - 22 : null;
  });

  /** Las etiquetas pueden ir en el próximo evento, en el último o en los dos. */
  protected readonly tagsTitle = computed(() => {
    const modes = new Set(this.pad.coding.tags().map((tag) => tag.options?.['insertionType']?.selected));
    return modes.size > 1 ? 'Etiquetas' : modes.has(CodingTagInsertionMode.AfterCode) ? 'Etiquetas del último evento' : 'Etiquetas del próximo evento';
  });

  protected readonly tagNames = (ids: readonly string[]): string =>
    this.pad.coding.tags().filter((tag) => ids.includes(tag._id)).map((tag) => ` · ${tag.name}`).join('');

  /** Ancho mínimo para que el botón más estrecho se lea; si no cabe, el panel se desplaza. */
  protected readonly boardWidth = computed(() => {
    const narrowest = Math.min(1, ...this.views().filter((view) => view.item.type !== DatabaseType.CodingStatic).map((view) => view.bounds.width));
    return Math.min(340, Math.round(72 / narrowest));
  });

  protected readonly views = computed(() =>
    this.pad
      .items()
      .map((view) => ({ ...view, bounds: this.preview().get(view.item._id) ?? view.bounds })),
  );

  private readonly boundsById = computed(
    () => new Map(this.views().map((view) => [view.item._id, view.bounds])),
  );

  protected readonly boardHeight = computed(() =>
    Math.max(120, ...this.views().map((view) => (view.bounds.y + view.bounds.height) * 400 + 16)),
  );

  protected readonly firstSelected = computed(() =>
    this.pad.items().find((view) => view.item._id === this.selected()[0]),
  );

  private readonly onBlur = () => this.cancel();

  constructor() {
    effect(() => {
      const available = new Set(this.pad.items().map((view) => view.item._id));
      this.selected.update((current) => {
        const next = current.filter((id) => available.has(id));
        return next.length === current.length ? current : next;
      });
    });
    // Cuando se edita el pad y se selecciona una etiqueta, exponer su id al inspector.
    effect(() => {
      const editing = this.editing();
      const sel = this.selected();
      if (!editing || sel.length !== 1) { this.pad.coding.selectTags([]); return; }
      const item = this.pad.items().find(v => v.item._id === sel[0]);
      if (item?.item.type === this.tagType) this.pad.coding.selectTags([sel[0]]);
      else this.pad.coding.selectTags([]);
    });
    effect(() => {
      const timeline = this.pad.coding.timeline();

      // El cambio de secuencia cancela un gesto sin guardar la previsualización.

      void timeline;

      this.cancel();
      this.selected.set([]);
      this.message.set('');
      if (timeline) {
        const settings = this.pad.panelSettings();
        this.background.set(settings.background);
        this.zoom.set(Math.round(settings.zoom * 100));
        this.linksVisibility.set(settings.linksVisibility);
      }
    });

    effect((onCleanup) => {
      const playback = this.playback();
      if (!this.pad.coding.recordingEvent()) return;
      const sync = () => this.clock.set(Math.floor(playback.time / 1000));
      sync();
      const subscriptions = [playback.update$.subscribe(sync), playback.seek$.subscribe(sync)];
      onCleanup(() => subscriptions.forEach((subscription) => subscription.unsubscribe()));
    });

    // Una imagen reemplazada en el disco se vuelve a pedir.
    effect(() => {
      const changed = this.sources.changedImages();
      for (const path of changed) if (this.requestedImages.has(path)) {
        void this.sources.getFileUrl(path).then((url) => {
          if (!this.destroyed) this.imageUrls.update((urls) => ({ ...urls, [path]: url }));
        }).catch(() => undefined);
      }
    });

    effect(() => {
      for (const view of this.pad.items()) {
        const path = view.item.options?.['image']?.path;

        if (!path || this.requestedImages.has(path)) continue;

        this.requestedImages.add(path);

        this.sources
          .getFileUrl(path)
          .then((url) => {
            if (!this.destroyed) this.imageUrls.update((urls) => ({ ...urls, [path]: url }));
          })
          .catch((error) => {
            this.requestedImages.delete(path);

            if (!this.destroyed) this.message.set(`No se pudo cargar la imagen: ${error}`);
          });
      }
    });

    window.addEventListener('blur', this.onBlur);
    document.addEventListener('keydown', this.onShortcut, true);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.cancel();
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('keydown', this.onShortcut, true);
  }

  /** Registrando, la tecla de un botón vale también con el foco en el vídeo o la línea de tiempo. */
  private readonly onShortcut = (event: KeyboardEvent): void => {
    const host = this.host.nativeElement;
    const target = event.target as HTMLElement;
    if (this.editing() || !host.getClientRects().length || host.contains(target)) return;
    if (target.closest?.('input,textarea,select,[contenteditable="true"],[role=menu],[role=dialog]') || this.popups.isVisible) return;
    if (this.shortcutView(event)) this.key(event);
  };

  private shortcutView(event: KeyboardEvent) {
    return this.pad.items().find(({ item }) =>
      item.type !== this.staticType && item.options?.['shortcut']?.text && shortcutMatches(item.options['shortcut'].text, event));
  }

  protected bounds(id: string): PadBounds | null {
    return this.boundsById().get(id) ?? null;
  }

  protected setEditing(value: boolean): void {
    this.cancel();
    this.editing.set(value);
    this.selected.set([]);
  }

  protected setZoom(value: number): void {
    this.previewZoom(value);
    this.savePanelSettings();
  }

  /** Mientras se arrastra el control solo cambia la vista; se guarda al soltar (`change`), no
   * con cada movimiento (antes era una escritura a la base por cada paso del arrastre). */
  protected previewZoom(value: number): void {
    this.zoom.set(Math.min(200, Math.max(50, Math.round(value / 10) * 10)));
  }

  protected zoomToFit(): void {
    const height = this.boardHeight();
    const available = this.board()?.nativeElement.parentElement?.clientHeight || 360;
    this.setZoom(Math.min(100, Math.floor((available / height) * 100 / 10) * 10));
  }

  protected setBackground(value: string): void {
    this.background.set(value);
    this.savePanelSettings();
  }

  protected setLinksVisibility(value: PadLinksVisibility): void {
    this.linksVisibility.set(value);
    this.showLinks.set(value !== 'hidden');
    this.savePanelSettings();
  }

  private savePanelSettings(): void {
    if (this.pad.coding.timeline()) void this.act(() => this.pad.savePanelSettings(this.background(), this.zoom() / 100, this.linksVisibility()));
  }

  protected applyTemplate(index: number): void {
    void this.act(() => this.pad.applyTemplate(index));
  }

  protected applySavedTemplate(index: number): void {
    void this.act(() => this.pad.applySavedTemplate(index));
  }

  protected async addCode(): Promise<void> {
    const name = await this.popups.askText('Añadir código', 'Nuevo código', { action: 'Añadir' });
    if (name) void this.act(() => this.selected.set([this.pad.addCode(name)]));
  }

  protected async addTag(): Promise<void> {
    const name = await this.popups.askText('Añadir etiqueta', 'Nueva etiqueta', { action: 'Añadir' });
    if (name) void this.act(() => this.selected.set([this.pad.addTag(name)]));
  }

  protected async addStatic(preset: PadStaticPreset): Promise<void> {
    const text = preset === 'heading' || preset === 'text'
      ? await this.popups.askText(preset === 'heading' ? 'Añadir encabezado' : 'Añadir texto', preset === 'heading' ? 'Encabezado' : 'Texto', { action: 'Añadir' }) : '';
    if (text || (text !== null && preset !== 'heading' && preset !== 'text')) void this.act(() => this.selected.set([this.pad.addStatic(preset, text)]));
  }

  protected async saveTemplate(): Promise<void> {
    const name = await this.popups.askText('Guardar plantilla', 'Mi panel');
    if (name) void this.act(() => this.pad.saveTemplate(name));
  }

  private async deleteSavedTemplate(index: number): Promise<void> {
    const answer = await this.popups.showActionPopup(ActionPopupType.ConfirmDeleteElement, { title: 'Borrar la plantilla', descriptions: [`Se borrará «${this.pad.savedTemplates()[index]?.name}». Esto no se puede deshacer; los paneles hechos con ella no cambian.`] });
    if (answer.actionType === 'ok') this.pad.deleteSavedTemplate(index);
  }

  protected async convertSelected(target: DatabaseType.CodingCode | DatabaseType.CodingTag | DatabaseType.CodingStatic): Promise<void> {
    const id = this.selected()[0];
    if (!id) return;
    // Convertir un código borra sus eventos (y una etiqueta sale de los eventos que la llevan):
    // como la referencia, se pide confirmación antes (igual se puede deshacer).
    const usedBy = this.pad.coding.events().filter((event) => event.codeId === id || event.tagIds.includes(id)).length;
    if (usedBy > 0) {
      const answer = await this.popups.showActionPopup(ActionPopupType.ConfirmConversionCodingPadElement);
      if (answer.actionType !== 'ok') return;
    }
    void this.act(() => this.selected.set([this.pad.convert(id, target)]));
  }

  protected async act(action: () => unknown): Promise<void> {
    this.message.set('');

    try {
      await action();

      const ref = this.pad.coding.timeline();

      if (ref) await this.pad.flush();
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : String(error));
    }
  }

  private openMenu(event: MouseEvent, children: ContextMenuElement[], choose: (id: string) => void): void {
    const { left, bottom } = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.menu.open(left, bottom + 4, { id: 'coding-pad', label: '', children }, choose);
  }

  protected openAdd(event: MouseEvent): void {
    this.openMenu(event, [
      { id: 'code', label: 'Código…' },
      { id: 'tag', label: 'Etiqueta…', shortcutLabel: 'T' },
      { id: 'image', label: 'Imagen…', shortcutLabel: 'I' },
      { id: ContextMenuSeparator, label: '' },
      { id: 'text', label: 'Texto…' },
      { id: 'heading', label: 'Encabezado…' },
      { id: 'divider', label: 'Separador' },
      { id: 'pitch', label: 'Dibujo de fútbol', children: [
        { id: 'field', label: 'Campo (bordes)' }, { id: 'field-filled', label: 'Campo (relleno)' }, { id: 'half-field', label: 'Medio campo' },
        { id: 'goal', label: 'Portería' }, { id: 'shirt', label: 'Camiseta' },
      ] },
    ], (id) => {
      if (id === 'code') void this.addCode();
      else if (id === 'tag') void this.addTag();
      else if (id === 'image') void this.addImage();
      else void this.addStatic(id as PadStaticPreset);
    });
  }

  protected openTemplates(event: MouseEvent): void {
    // Una plantilla llena un panel vacío; con botones se ve, pero no se puede usar.
    const disabled = !!this.pad.items().length;
    const tooltip = disabled ? 'Solo en un panel vacío' : undefined;
    this.openMenu(event, [
      { id: 'save', label: 'Guardar este panel como plantilla…' },
      { id: ContextMenuSeparator, label: '' },
      ...this.pad.savedTemplates().map((item, index) => ({ id: `mine-${index}`, label: item.name, children: [
        { id: `use-${index}`, label: 'Usar en este panel', disabled, tooltip },
        { id: `delete-${index}`, label: 'Borrar la plantilla…', color: 'var(--danger)' },
      ] })),
      ...this.pad.templates.map((item, index) => ({ id: `factory-${index}`, label: item.name, disabled, tooltip: tooltip ?? item.description })),
    ], (id) => {
      const [action, index] = id.split('-');
      if (action === 'save') void this.saveTemplate();
      if (action === 'use') this.applySavedTemplate(+index);
      if (action === 'delete') void this.deleteSavedTemplate(+index);
      if (action === 'factory') this.applyTemplate(+index);
    });
  }

  protected openOptions(event: MouseEvent): void {
    const mode = this.padMode(), links = this.linksVisibility();
    this.openMenu(event, [
      { id: 'enabled', label: 'Pausar el panel', checked: !this.pad.enabled() },
      { id: 'mode', label: 'Responden a los clics', children: [
        { id: 'mode-all', label: 'Todos los botones', checked: mode === 'all' }, { id: 'mode-events', label: 'Solo los códigos', checked: mode === 'events' },
        { id: 'mode-tags', label: 'Solo las etiquetas', checked: mode === 'tags' }, { id: 'mode-statics', label: 'Solo los textos y dibujos', checked: mode === 'statics' },
      ] },
      { id: ContextMenuSeparator, label: '' },
      { id: 'zoom', label: `Tamaño de los botones: ${this.zoom()} %`, children: [
        { id: 'zoom-in', label: 'Más grandes', disabled: this.zoom() >= 200 }, { id: 'zoom-out', label: 'Más pequeños', disabled: this.zoom() <= 50 },
        { id: 'zoom-fit', label: 'Ajustar para verlos todos' }, { id: ContextMenuSeparator, label: '' },
        ...[50, 80, 100, 120, 150, 200].map((value) => ({ id: `zoom-${value}`, label: `${value} %`, checked: this.zoom() === value })),
      ] },
      { id: 'background', label: 'Color de fondo…' },
      ...(this.ownBackground() ? [{ id: 'background-reset', label: 'Quitar el color de fondo' }] : []),
      { id: 'links', label: 'Vínculos entre botones', children: [
        { id: 'links-front', label: 'Delante', checked: links === 'front', shortcutLabel: 'Alt+C' }, { id: 'links-back', label: 'Detrás', checked: links === 'back' }, { id: 'links-hidden', label: 'Ocultos', checked: links === 'hidden' },
      ] },
      ...(this.editing() ? [
        { id: ContextMenuSeparator, label: '' },
        { id: 'all', label: 'Seleccionar todo', shortcutLabel: 'Ctrl+A', disabled: this.disabled() },
        { id: 'paste', label: 'Pegar', shortcutLabel: 'Ctrl+V', disabled: this.disabled() || !this.pad.canPaste() },
        { id: 'arrange', label: 'Ordenar en dos columnas', disabled: this.disabled() },
      ] : []),
    ], (id) => {
      const value = id.slice(id.indexOf('-') + 1);
      if (id === 'enabled') this.pad.enabled.update((on) => !on);
      else if (id.startsWith('mode-')) this.padMode.set(value as 'all');
      else if (id === 'zoom-fit') this.zoomToFit();
      else if (id.startsWith('zoom-')) this.setZoom(value === 'in' ? this.zoom() + 10 : value === 'out' ? this.zoom() - 10 : +value);
      else if (id === 'background') this.backdrop()?.nativeElement.click();
      else if (id === 'background-reset') this.setBackground('#000000');
      else if (id.startsWith('links-')) this.setLinksVisibility(value as PadLinksVisibility);
      else if (id === 'all') this.selectAll();
      else if (id === 'paste') this.pasteSelection();
      else if (id === 'arrange') void this.act(() => this.pad.arrange());
    });
  }

  protected openAlign(event: MouseEvent): void {
    this.openMenu(event, [
      { id: 'left', label: 'A la izquierda' }, { id: 'center', label: 'Al centro' }, { id: 'right', label: 'A la derecha' }, { id: ContextMenuSeparator, label: '' },
      { id: 'top', label: 'Arriba' }, { id: 'middle', label: 'En medio' }, { id: 'bottom', label: 'Abajo' },
    ], (id) => this.alignSelection(id as PadAlignment));
  }

  protected openLink(event: MouseEvent): void {
    const types = this.pad.items().filter((view) => this.selected().includes(view.item._id)).map((view) => view.item.type);
    // Añadir o quitar una etiqueta solo tiene sentido entre un código y una etiqueta.
    const disabled = !types.includes(DatabaseType.CodingCode) || !types.includes(DatabaseType.CodingTag);
    this.openMenu(event, [
      { id: CodingLinkType.Activation, label: 'El código añade la etiqueta', disabled }, { id: CodingLinkType.Deactivation, label: 'El código quita la etiqueta', disabled },
      { id: CodingLinkType.Absolute, label: 'Unirlos con una línea' },
    ], (id) => this.linkSelection(id as PadLinkType));
  }

  protected openMore(event: MouseEvent): void {
    const only = this.selected().length === 1 ? this.firstSelected()?.item.type : null;
    this.openMenu(event, [
      { id: 'copy', label: 'Copiar', shortcutLabel: 'Ctrl+C' },
      { id: 'paste', label: 'Pegar', shortcutLabel: 'Ctrl+V', disabled: !this.pad.canPaste() },
      { id: 'all', label: 'Seleccionar todo', shortcutLabel: 'Ctrl+A' },
      { id: 'convert', label: 'Convertir en', disabled: !only, children: [
        { id: `to:${DatabaseType.CodingCode}`, label: 'Código', disabled: only === DatabaseType.CodingCode }, { id: `to:${DatabaseType.CodingTag}`, label: 'Etiqueta', disabled: only === DatabaseType.CodingTag },
        { id: `to:${DatabaseType.CodingStatic}`, label: 'Texto fijo', disabled: only === DatabaseType.CodingStatic },
      ] },
    ], (id) => {
      if (id === 'copy') this.copySelection();
      if (id === 'paste') this.pasteSelection();
      if (id === 'all') this.selectAll();
      if (id.startsWith('to:')) void this.convertSelected(id.slice(3) as DatabaseType.CodingCode);
    });
  }

  protected readonly keyLabel = keyLabel;

  protected removeEvent(id: string): void {
    void this.act(() => this.pad.coding.removeEvents([id]));
  }

  protected time(ms: number): string {
    return formatSequenceTime(ms);
  }

  protected seconds(ms: number): string {
    return formatShortDuration(ms);
  }

  /** Un clic en el fondo suelta lo elegido. */
  protected clearSelection(event: PointerEvent): void {
    if (this.editing() && event.target === event.currentTarget && !event.shiftKey) this.selected.set([]);
  }

  /** Lo que se puede registrar con lo que muestra el tablero (con el ratón y con el teclado). */
  private allowedByMode(type: DatabaseType | undefined): boolean {
    const mode = this.padMode();
    if (mode === 'events') return type !== this.tagType;
    if (mode === 'tags') return type !== this.codeType;
    return mode !== 'statics' || type === this.staticType;
  }

  protected activate(event: MouseEvent, id: string): void {
    if (this.disabled() || !this.pad.enabled()) return;

    if (this.editing()) {
      if (event.detail === 0) this.selected.set([id]);

      return;
    }

    const item = this.pad.items().find(v => v.item._id === id);
    if (!this.allowedByMode(item?.item.type)) return;

    void this.act(() => this.pad.activate(id, Math.round(this.playback().time), this.intervals()));
  }

  protected down(event: PointerEvent, id: string, resize = false): void {
    if (!this.editing() || this.disabled() || this.gesture || event.button !== 0) return;

    const additive = event.shiftKey || event.ctrlKey || event.metaKey;

    let ids = [...this.selected()];

    if (additive && ids.includes(id) && !resize) {
      this.selected.set(ids.filter((value) => value !== id));
      return;
    }

    if (!ids.includes(id)) ids = additive ? [...ids, id] : [id];

    if (resize) ids = [id];

    this.selected.set(ids);

    const board = this.board()!.nativeElement;

    const width = board.getBoundingClientRect().width;

    if (width <= 0) return;

    this.gesture = {
      id,
      timeline: JSON.stringify(this.pad.coding.timeline()),
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      width,
      // Con zoom el tablero se ve más grande o más chico: el arrastre tiene que seguir al ratón.
      height: 400 * (this.zoom() / 100),
      resize,
      bounds: new Map(
        this.pad
          .items()
          .filter((view) => ids.includes(view.item._id))
          .map((view) => [view.item._id, { ...view.bounds }]),
      ),
      moved: false,
    };

    board.setPointerCapture(event.pointerId);

    board.focus({ preventScroll: true });

    event.preventDefault();
    event.stopPropagation();
  }

  protected move(event: PointerEvent): void {
    const gesture = this.gesture;

    if (!gesture || gesture.pointer !== event.pointerId) return;

    const dx = (event.clientX - gesture.x) / gesture.width;

    const dy = (event.clientY - gesture.y) / gesture.height;

    if (!gesture.moved && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 3)
      return;

    gesture.moved = true;

    const bounds = [...gesture.bounds.values()];

    const x = Math.min(
      1 - Math.max(...bounds.map((b) => b.x + b.width)),
      Math.max(-Math.min(...bounds.map((b) => b.x)), dx),
    );

    const y = Math.max(-Math.min(...bounds.map((b) => b.y)), dy);

    this.preview.set(
      new Map(
        [...gesture.bounds].map(([id, b]) => [
          id,
          gesture.resize
            ? {
                ...b,
                width: Math.max(0.08, Math.min(1 - b.x, b.width + dx)),
                height: Math.max(0.07, Math.min(1, b.height + dy)),
              }
            : { ...b, x: b.x + x, y: b.y + y },
        ]),
      ),
    );

    event.preventDefault();
  }

  protected up(event: PointerEvent): void {
    const gesture = this.gesture;

    if (!gesture || gesture.pointer !== event.pointerId) return;

    const changes = new Map(this.preview());

    this.release();

    // Un clic sin arrastrar sobre uno de varios elegidos deja solo ese.
    if (!gesture.moved && !event.shiftKey && !event.ctrlKey && !event.metaKey) this.selected.set([gesture.id]);

    if (gesture.moved && gesture.timeline === JSON.stringify(this.pad.coding.timeline()))
      void this.act(() => this.pad.saveBounds(changes));
  }

  protected cancel(event?: PointerEvent): void {
    if (event && this.gesture && event.pointerId !== this.gesture.pointer) return;

    this.release();
  }

  private release(): void {
    const gesture = this.gesture;

    this.gesture = null;

    this.preview.set(new Map());

    const board = this.board()?.nativeElement;

    if (gesture && board?.hasPointerCapture(gesture.pointer))
      board.releasePointerCapture(gesture.pointer);
  }

  protected key(event: KeyboardEvent): void {
    const target = event.target as HTMLElement;

    if (target.closest('input,textarea,select,[contenteditable="true"]')) return;

    if (event.key === 'Escape') {
      this.cancel();
      event.preventDefault();
      return;
    }

    if (this.disabled() || !this.pad.enabled() || event.repeat) return;

    if (this.editing()) {
      if (shortcutMatches('CmdOrCtrl+A', event)) {
        event.preventDefault();
        this.selected.set(this.pad.items().map((view) => view.item._id));
        return;
      }
      if (shortcutMatches('CmdOrCtrl+C', event)) {
        event.preventDefault();
        if (this.selected().length) this.pad.copy(this.selected());
        return;
      }
      if (shortcutMatches('CmdOrCtrl+V', event)) {
        event.preventDefault();
        void this.act(() => this.selected.set(this.pad.paste()));
        return;
      }
      if (shortcutMatches('CmdOrCtrl+D', event)) {
        event.preventDefault();
        event.stopPropagation();
        this.duplicateSelection();
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && this.selected().length) {
        event.preventDefault();
        const ids = this.selected();
        void this.act(() => { this.pad.remove(ids); this.selected.set([]); });
        return;
      }
      // T añade una etiqueta e I una imagen.
      const add = shortcutMatches('T', event) ? () => this.addTag() : shortcutMatches('I', event) ? () => void this.addImage() : null;
      if (add) {
        event.preventDefault();
        event.stopPropagation();
        void add();
        return;
      }
      if (this.linksShortcut(event)) return;
      const moves: Record<string, [number, number]> = {
        ArrowLeft: [-0.005, 0],
        ArrowRight: [0.005, 0],
        ArrowUp: [0, -0.01],
        ArrowDown: [0, 0.01],
      };

      const delta = moves[event.key];

      if (!delta || !this.selected().length) return;

      event.preventDefault();
      event.stopPropagation();

      if (event.shiftKey) {
        void this.act(() =>
          this.pad.saveBounds(
            new Map(
              this.pad
                .items()
                .filter((view) => this.selected().includes(view.item._id))
                .map((view) => [
                  view.item._id,
                  {
                    ...view.bounds,
                    width: Math.min(1 - view.bounds.x, view.bounds.width + delta[0]),
                    height: view.bounds.height + delta[1],
                  },
                ]),
            ),
          ),
        );
      } else {
        void this.act(() => this.pad.translate(this.selected(), delta[0], delta[1]));
      }

      return;
    }

    const view = this.shortcutView(event);

    // Grabando, primero los atajos de los códigos.
    if (!view) {
      this.linksShortcut(event);
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    if (!this.allowedByMode(view.item.type)) return;

    void this.act(() =>
      this.pad.activate(view.item._id, Math.round(this.playback().time), this.intervals()),
    );
  }

  /** Alt+C: vínculos delante, detrás u ocultos, uno tras otro. */
  private linksShortcut(event: KeyboardEvent): boolean {
    if (!shortcutMatches('Alt+C', event)) return false;
    event.preventDefault();
    event.stopPropagation();
    const order: readonly PadLinksVisibility[] = ['front', 'back', 'hidden'];
    this.setLinksVisibility(order[(order.indexOf(this.linksVisibility()) + 1) % order.length]);
    return true;
  }

  protected duplicateSelection(): void {
    if (this.disabled() || !this.selected().length) return;
    this.cancel();
    void this.act(() => this.selected.set(this.pad.duplicate(this.selected())));
  }

  protected alignSelection(alignment: PadAlignment): void {
    if (this.disabled()) return;
    this.cancel();
    void this.act(() => this.pad.align(this.selected(), alignment));
  }

  protected linkSelection(type: PadLinkType): void {
    if (this.disabled()) return;
    void this.act(() => this.pad.linkSelection(this.selected(), type));
  }

  protected selectAll(): void {
    this.selected.set(this.pad.items().map((view) => view.item._id));
  }

  protected copySelection(): void {
    if (this.selected().length) this.pad.copy(this.selected());
  }

  protected pasteSelection(): void {
    void this.act(() => this.selected.set(this.pad.paste()));
  }

  protected deleteSelection(): void {
    const ids = this.selected();
    if (!ids.length) return;
    void this.act(() => { this.pad.remove(ids); this.selected.set([]); });
  }

  protected async chooseImage(): Promise<void> {
    const selected = this.firstSelected()?.item._id;

    const path = await this.dialogs.showOpenDialog('Imagen del botón', [
      { name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'webp'] },
    ]);

    if (path && selected) await this.act(() => this.pad.saveAppearance(selected, { ...this.pad.appearance(selected), imagePath: path }));
  }

  protected async addImage(): Promise<void> {
    const path = await this.dialogs.showOpenDialog('Imagen del panel', [
      { name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'webp'] },
    ]);
    if (path) await this.act(() => this.selected.set([this.pad.addImage(path)]));
  }
}
