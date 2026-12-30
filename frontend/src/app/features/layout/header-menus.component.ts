import { ChangeDetectionStrategy, Component, computed, ElementRef, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { getVersion } from '@tauri-apps/api/app';
import { GeneralShortcutAction, WorkspaceShortcutAction } from '../../core/models/shortcuts/shortcut-actions.model';
import { LayoutPosition } from '../../core/models/showcase.model';
import { ContextMenuSeparator, ContextMenuService, type ContextMenuElement } from '../../core/services/context-menu.service';
import { FlexibleLayoutService } from '../../core/services/flexible-layout.service';
import type { MenuBarActions } from '../../core/services/menu-bar/menu-bar.service';
import { NotificationsCenterService } from '../../core/services/notifications-center.service';
import { UndoRedoService } from '../../core/services/undo-redo.service';

const line = { id: ContextMenuSeparator, label: '' };

/** Paneles que se pueden abrir desde «Paneles», por grupos. */
const PanelGroups: readonly (readonly { id: string; label: string }[])[] = [
  [{ id: 'inspector', label: 'Propiedades' }, { id: 'presets', label: 'Catálogo' }, { id: 'annotations', label: 'Capas' }, { id: 'canvas-options', label: 'Opciones del lienzo' }],
  [{ id: 'coding', label: 'Panel de codificación' }, { id: 'events', label: 'Eventos' }],
  [{ id: 'capture', label: 'Cámara' }, { id: 'communication', label: 'Compartir en vivo' }],
  [{ id: 'export', label: 'Exportar vídeo' }],
];

/** Archivo, Edición, Ver y Paneles: reúnen todo lo del menú de la ventana y lo propio del estudio. */
@Component({
  selector: 'tb-header-menus',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    @for (menu of menus; track menu.id) {
      <!-- Sin quitarle el foco al panel: «Copiar» o «Eliminar» se aplican donde se estaba trabajando. -->
      <button type="button" tbButton="quiet" aria-haspopup="menu" [attr.aria-expanded]="shown() === menu.id"
        [attr.data-menu]="menu.id" (mousedown)="$event.preventDefault()" (pointerdown)="wasOpen = shown() === menu.id" (click)="toggle(menu.id, $event)" (pointerenter)="follow(menu.id, $event)">{{ menu.label }}</button>
    }
  `,
  styles: `
    :host { display: flex; align-items: center; gap: 2px; }
    button { font-size: var(--body, inherit); }
    button[aria-expanded=true] { background: var(--hover); color: var(--ink); }
  `,
})
export class HeaderMenusComponent {
  readonly actions = input.required<MenuBarActions>();
  /** Hay una secuencia abierta: sólo entonces hay paneles que mostrar. */
  readonly hasTimeline = input(false);
  /** Proyectos abiertos en pestañas: con uno solo no hay pestaña que cerrar. */
  readonly tabs = input(0);

  private readonly _host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly _menu = inject(ContextMenuService);
  private readonly _layout = inject(FlexibleLayoutService);
  private readonly _history = inject(UndoRedoService);
  private readonly _notifications = inject(NotificationsCenterService);
  private readonly _notified = toSignal(this._notifications.notifications$, { initialValue: [] });
  private _version = '';
  private readonly _isOpen = toSignal(this._menu.isOpen$, { initialValue: false });
  private readonly _state = toSignal(this._menu.menu$, { requireSync: true });

  protected readonly menus = [{ id: 'file', label: 'Archivo' }, { id: 'edit', label: 'Edición' }, { id: 'view', label: 'Ver' }, { id: 'panels', label: 'Paneles' }] as const;
  protected readonly shown = computed(() => (this._isOpen() ? this._state().element.id.replace('header-', '') : null));
  protected wasOpen = false;

  constructor() {
    getVersion().then((version) => (this._version = `v${version}`)).catch(() => undefined);
  }

  protected toggle(id: string, event: Event): void {
    if (this.wasOpen) this.wasOpen = false;
    else this._open(id, event.currentTarget as HTMLElement);
  }

  /** Con un menú abierto, pasar a otro lo abre (como en cualquier barra de menús). */
  protected follow(id: string, event: Event): void {
    if (this.menus.some((menu) => menu.id === this.shown()) && this.shown() !== id) this._open(id, event.currentTarget as HTMLElement);
  }

  /** Con un menú abierto, ← y → pasan al de al lado. */
  protected onKey(event: KeyboardEvent): void {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const at = this.menus.findIndex((menu) => menu.id === this.shown());
    if (!step || at < 0 || event.defaultPrevented) return;
    event.preventDefault();
    const { id } = this.menus[(at + step + this.menus.length) % this.menus.length];
    const button = this._host.nativeElement.querySelector<HTMLElement>(`[data-menu=${id}]`);
    if (button) this._open(id, button);
  }

  private _open(id: string, button: HTMLElement): void {
    const run = new Map<string, () => void>();
    const item = (label: string, action: () => void, extra: Partial<ContextMenuElement> = {}): ContextMenuElement => {
      const key = `${id}-${run.size}`;
      run.set(key, action);
      return { id: key, label, ...extra };
    };
    const children = { file: () => this._file(item), edit: () => this._edit(item), view: () => this._view(item), panels: () => this._panels(item) }[id]!();
    const rect = button.getBoundingClientRect();
    // Tras cerrarse el menú, que es cuando el foco vuelve a donde estaba.
    this._menu.open(rect.left, rect.bottom + 4, { id: `header-${id}`, label: '', children }, (key) => setTimeout(() => run.get(key)?.()));
  }

  private _file(item: MenuItem): ContextMenuElement[] {
    const a = this.actions();
    return [
      item('Crear proyecto', () => a.newWorkspace(), { shortcut: WorkspaceShortcutAction.NewWorkspace }),
      item('Abrir proyecto', () => a.openWorkspace(), { shortcut: WorkspaceShortcutAction.OpenWorkspace }),
      item('Crear en otra pestaña', () => a.newWorkspaceInNewTab(), { shortcut: WorkspaceShortcutAction.NewWorkspaceInNewTab }),
      item('Abrir en otra pestaña', () => a.openWorkspaceInNewTab(), { shortcut: WorkspaceShortcutAction.OpenWorkspaceInNewTab }),
      line,
      item('Añadir vídeo…', () => a.addVideo()),
      item('Nueva secuencia de codificación', () => a.addCodingSequence()),
      item('Importar eventos de codificación…', () => a.importCodingEvents()),
      item('Exportar vídeo…', () => this._layout.reveal('export'), { disabled: !this.hasTimeline() }),
      line,
      item('Respaldar preferencias…', () => a.backupPreferences()),
      item('Restaurar preferencias…', () => a.restorePreferences()),
      line,
      item('Cerrar proyecto', () => a.closeWorkspace()),
      item('Cerrar pestaña', () => a.closeTab(), { shortcutLabel: 'Ctrl+W', disabled: this.tabs() < 2 }),
    ];
  }

  private _edit(item: MenuItem): ContextMenuElement[] {
    const a = this.actions();
    return [
      item('Deshacer', () => a.undo(), { shortcut: GeneralShortcutAction.Undo, disabled: !this._history.hasUndo() }),
      item('Rehacer', () => a.redo(), { shortcut: GeneralShortcutAction.Redo, disabled: !this._history.hasRedo() }),
      line,
      item('Cortar', () => a.edit('cut'), { shortcut: GeneralShortcutAction.Cut }),
      item('Copiar', () => a.edit('copy'), { shortcut: GeneralShortcutAction.Copy }),
      item('Pegar', () => a.edit('paste'), { shortcut: GeneralShortcutAction.Paste }),
      item('Duplicar', () => a.edit('duplicate'), { shortcut: GeneralShortcutAction.Duplicate }),
      item('Eliminar', () => a.edit('delete'), { shortcutLabel: 'Supr' }),
      line,
      item('Seleccionar todo', () => a.edit('selectAll'), { shortcut: GeneralShortcutAction.SelectAll }),
    ];
  }

  private _view(item: MenuItem): ContextMenuElement[] {
    const a = this.actions();
    const studio = this._layout.studio;
    const option = (label: string, get: () => boolean, set: (value: boolean) => void) => item(label, () => set(!get()), { checked: get(), keepOpen: true });
    const positions = [[LayoutPosition.Left, 'Izquierda'], [LayoutPosition.Right, 'Derecha'], [LayoutPosition.Both, 'Ambos'], [LayoutPosition.Hidden, 'Ninguno']] as const;
    return [
      ...(studio.enabled() && this.hasTimeline() ? [
        item('Proyecto', () => studio.project.update((v) => !v), { checked: studio.project() }),
        item('Propiedades y herramientas', () => studio.inspector.update((v) => !v), { checked: studio.inspector() }),
        item('Línea de tiempo', () => studio.timeline.update((v) => !v), { checked: studio.timeline() }),
        item('Ampliar el vídeo', () => studio.toggleWide(), { checked: studio.wide() }),
        line,
      ] : []),
      item('Explorador', () => a.openExplorer(), { shortcut: GeneralShortcutAction.ToggleExplorer }),
      { id: 'showcase', label: 'Presentación', children: [
        item('Presentar', () => a.openShowcase(), { shortcutLabel: 'Ctrl+P', disabled: !this.hasTimeline() }),
        line,
        { id: 'showcase-controls', label: 'Controles', children: positions.map(([value, label]) => item(label, () => a.setShowcaseLayout(value), { checked: a.getShowcaseLayout() === value, keepOpen: true })) },
        option('Modo táctil', () => a.getShowcaseTouch(), (v) => a.setShowcaseTouch(v)),
        option('Avanzar solo al siguiente elemento', () => a.getShowcaseAutoAdvance(), (v) => a.setShowcaseAutoAdvance(v)),
        option('Reanudar después de las pausas', () => a.getShowcaseAutoPlayPauses(), (v) => a.setShowcaseAutoPlayPauses(v)),
        option('Mostrar recuadros de jugadores', () => a.getShowcasePlayerTracks(), (v) => a.setShowcasePlayerTracks(v)),
        option('Borrar lo dibujado al reproducir', () => a.getShowcaseAutoClear(), (v) => a.setShowcaseAutoClear(v)),
      ] },
      line,
      item('Notificaciones', () => this._notifications.toggleVisibility(), { shortcutLabel: String(this._notified().length || '') }),
      item('Novedades', () => a.showNews(), { shortcutLabel: this._version }),
    ];
  }

  private _panels(item: MenuItem): ContextMenuElement[] {
    const studio = this._layout.studio;
    const free = studio.enabled();
    const disabled = !this.hasTimeline();
    return [
      ...PanelGroups.flatMap((group) => [
        ...group.map(({ id, label }) => item(label, () => this._layout.reveal(id), { disabled, checked: free && studio.inspector() && studio.active() === id })),
        line,
      ]),
      { id: 'free-layout', label: 'Paneles libres', disabled, children: [
        free ? item('Usar paneles libres', () => studio.enabled.set(false)) : item('Volver al estudio', () => studio.enabled.set(true)),
        line,
        ...this._layout.presets.map((preset, index) => item(preset.name, () => this._layout.applyPreset(index), { tooltip: preset.description, shortcut: `layout-${index + 1}` })),
      ] },
    ];
  }
}

type MenuItem = (label: string, action: () => void, extra?: Partial<ContextMenuElement>) => ContextMenuElement;
