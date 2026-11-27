import { NotificationType } from '../../core/components/notifications-center/notification-center.model';
import { NotificationsCenterService } from '../../core/services/notifications-center.service';
import { SecondScreenService } from '../../core/services/second-screen/second-screen.service';
import { Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, viewChildren } from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { invoke } from '@tauri-apps/api/core';
import { of, switchMap } from 'rxjs';
import { InlineTextEditComponent } from '../../core/components/table/components/inline-text-edit/inline-text-edit.component';
import { CellDefDirective, HeaderCellDefDirective } from '../../core/components/table/directives/cell-def.directive';
import { MaxTableScale, MinTableScale, TableScaleStep } from '../../core/components/table/constants/table.constants';
import { rowHeightForScale } from '../../core/components/table/utils/table.utils';
import { ColumnType, type OpenElementEvent, type RowContextMenuEvent, type RowDropEvent, type TableColumn } from '../../core/components/table/models/table.model';
import { TableComponent } from '../../core/components/table/table.component';
import { ClipboardAction } from '../../core/models/clipboard.model';
import { ActionPopupType } from '../../core/models/blocking-popup/blocking-popup.model';
import { MediaType } from '../../core/models/database/media.model';
import { TimelineType } from '../../core/models/database/timeline.model';
import { GeneralShortcutAction, TableShortcutAction, TimelineShortcutAction, WorkspaceShortcutAction } from '../../core/models/shortcuts/shortcut-actions.model';
import { BlockingPopupService } from '../../core/services/blocking-popup.service';
import { ContextMenuSeparator, ContextMenuService, type ContextMenuElement } from '../../core/services/context-menu.service';
import type { WorkspaceDatabases } from '../../core/services/database/workspace-databases';
import type { ContainerDocument } from '../../core/services/database/container-database';
import type { TimelineDocument } from '../../core/services/database/timeline-database';
import { isSourceTimeline, VideoConversionService } from '../../core/services/export/video-conversion.service';
import { ExportVideoService } from '../../core/services/export/export-video.service';
import { ExportContainerService } from '../../core/services/export/export-container.service';
import { ShowcaseService } from '../../core/services/showcase.service';
import { FlexibleLayoutService } from '../../core/services/flexible-layout.service';
import { LocalStorageService } from '../../core/services/local-storage/local-storage.service';
import { getEditableLength, organizerOrderAccessors } from '../../core/services/organizer/organizer-element.utils';
import { OrganizerService } from '../../core/services/organizer/organizer.service';
import { ShortcutService, type ActionDescriptor } from '../../core/services/shortcut.service';
import { StatusBarService } from '../../core/services/status-bar.service';
import { getAncestors, findAllDescendants } from '../../core/utils/organizer/organizer-derived-element.utils';
import { hasError, hasWarning, isContainerElement, isDisabled, isTimelineElement, isVisible, type OrganizerElement } from '../../core/utils/organizer/organizer-item.utils';
import { resolveNestedMove } from '../../core/utils/tree.utils';
import { getAbsolutePath } from '../../core/utils/workspace.utils';
import { parseCssColor } from '../../core/utils/color.utils';

/** Una fila del organizador: el elemento más lo que se calcula para mostrarlo. */
export interface OrganizerRow {
  _id: string;
  parentId: string | null;
  element: OrganizerElement;
  name: string;
  kind: OrganizerKind;
  color: string;
  editableLength: number;
  fps: number | null;
  resolution: string;
  notes: string;
  tagsText: string;
  visible: boolean;
  filePath: string;
  dateUpdate: number;
  expanded: boolean;
  error: boolean;
  warning: boolean;
  order: number;
}

export type OrganizerKind = 'container' | 'video' | 'coding' | 'slide' | 'tactical-board';

/** Ícono de cada tipo; un video con problemas cambia de ícono (como en el organizador de referencia). */
export function organizerIcon(row: Pick<OrganizerRow, 'kind' | 'error' | 'warning'>): string {
  switch (row.kind) {
    case 'container': return '📁';
    case 'coding': return '☰';
    case 'slide': return '🖼';
    case 'tactical-board': return '⬚';
    default: return row.error ? '⛔' : row.warning ? '⚠' : '🎞';
  }
}

export function organizerKind(element: OrganizerElement): OrganizerKind {
  if (isContainerElement(element)) return 'container';
  switch (element.timelineType) {
    case TimelineType.Coding: return 'coding';
    case TimelineType.Slide: return 'slide';
    case TimelineType.TacticalBoard: return 'tactical-board';
    default: return 'video';
  }
}

/** No hay nada que mostrar: vacío, o todo oculto y sin "mostrar ocultos". */
export function organizerNothingToShow(rows: readonly Pick<OrganizerRow, 'visible'>[], showHidden: boolean): boolean {
  return rows.length === 0 || (!showHidden && rows.every((row) => !row.visible));
}

/** Etiquetas escritas en la celda: separadas por comas, sin vacías. */
export function parseTagsText(text: string): string[] {
  return text.split(',').map((tag) => tag.trim()).filter(Boolean);
}

/** Une el color del selector nativo con su opacidad en un CSS hexadecimal portable. */
export function organizerColorWithOpacity(color: string, opacity: number): string {
  const alpha = Math.max(0, Math.min(100, Math.round(opacity)));
  return `${color.slice(0, 7)}${Math.round(alpha / 100 * 255).toString(16).padStart(2, '0')}`;
}

const ComponentId = 'organizer-panel';

/** Letra de las celdas sin zoom. */
const CellFontPixels = 14;

/** Color con el que nace una secuencia de codificación (como en la referencia). */
export const CodingColor = '#A000C7';

/** Colores de la paleta del punto (el primero es "sin color"). */
const Colors: readonly { color: string; label: string }[] = [
  { color: '#ffffff', label: 'Blanco' }, { color: '#9b2fae', label: 'Violeta' }, { color: '#2f6fd6', label: 'Azul' },
  { color: '#1aa385', label: 'Verde' }, { color: '#f2c12e', label: 'Amarillo' }, { color: '#f28a2e', label: 'Naranja' },
  { color: '#d64545', label: 'Rojo' }, { color: '#8a8f98', label: 'Gris' },
];

/**
 * El organizador del proyecto: carpetas y secuencias en árbol, con el mismo
 * comportamiento que el de referencia (Metrica Nexus), escrito con las piezas
 * de Tobby. Se entra en las carpetas con doble clic o Enter y se sube con
 * Retroceso; las columnas son siempre las mismas (color, nombre, duración,
 * FPS, resolución, notas, etiquetas, visibilidad, ruta y modificación); el
 * punto de color y el ojo se cambian en la propia fila; notas y etiquetas se
 * editan en la celda. Los atajos sólo actúan con el foco dentro del panel.
 * Todo pasa por OrganizerService, así que deshacer y rehacer funcionan.
 */
@Component({
  selector: 'app-organizer-panel',
  imports: [TableComponent, CellDefDirective, HeaderCellDefDirective, InlineTextEditComponent],
  template: `
    <section class="organizer" aria-label="Organizador" (focusin)="onFocusIn()" (focusout)="onFocusOut($event)">
      <header>
        <span class="title" [title]="workspace()?.name ?? ''">Organizador: {{ workspace()?.name ?? '' }}</span>
        <button type="button" class="icon" aria-label="Menú del organizador" (click)="openPanelMenu($event)">≡</button>
      </header>
      <div class="tools">
        <button type="button" class="icon" title="Nuevo elemento" aria-label="Nuevo elemento" [disabled]="!workspace()" (click)="openNewMenu($event)">⊕</button>
        <button type="button" class="icon" title="Subir a la carpeta superior (Retroceso)" aria-label="Subir a la carpeta superior" [disabled]="!focused().hasParent && !focused().id" (click)="goUp()">⤴</button>
        <span class="path" [title]="focused().path || '/'">{{ focused().path || '/' }}</span>
        <span class="spacer"></span>
        <label class="scale" title="Tamaño del texto de la tabla">
          <span aria-hidden="true">A↕</span>
          <input type="range" [min]="minScale" [max]="maxScale" [step]="scaleStep" [value]="tableScale()" aria-label="Tamaño del texto de la tabla"
            (input)="onScale(+$any($event.target).value)">
        </label>
        <button type="button" class="icon" [attr.aria-pressed]="showHidden()" [title]="showHidden() ? 'Ocultar elementos ocultos (Ctrl+Alt+T)' : 'Mostrar elementos ocultos (Ctrl+Alt+T)'"
          aria-label="Mostrar elementos ocultos" (click)="toggleShowHidden()">◐</button>
      </div>
      <div class="search-row">
        <input class="search" type="search" placeholder="Buscar por nombre, notas o etiquetas" aria-label="Buscar en el organizador"
          [value]="search()" (input)="search.set($any($event.target).value)">
        <button type="button" class="icon" title="Reproducir en pantalla completa" aria-label="Reproducir en pantalla completa" [disabled]="!canPlay(selectionView())" (click)="run(() => playFullScreen(selectionView()[0]))">⛶</button>
        <button type="button" class="icon" title="Exportar como vídeo" aria-label="Exportar como vídeo" [disabled]="!canExport(selectionView())" (click)="run(() => exportAsVideo(selectionView()))">🎬</button>
      </div>
      @if (workspace() && nothingToShow()) {
        <button type="button" class="empty" (click)="openNewMenu($event)">⊕ Nuevo elemento</button>
      }
      <app-table class="table" [style.--table-cell-font-size]="cellFontSize()" [componentId]="tableId" [columns]="columns" [data]="rows()" [getId]="getId" [getParentId]="getParentId"
        [isVisible]="rowVisible" [isDisabled]="rowDisabled" [hasError]="rowError" [hasWarning]="rowWarning" [isContainer]="rowIsContainer" [isExpanded]="rowExpanded"
        [selectedElementIds]="selectedIds()" [activeElementId]="activeTimelineId()" [showHiddenElements]="showHidden()"
        [disableRowDrag]="false" defaultOrderId="order" [externalSort]="false" [tableScale]="tableScale()"
        emptyText="Sin elementos: usa ⊕ o arrastra videos aquí."
        (selectElements)="onSelect($event)" (openElement)="onOpen($event)" (contextMenuElements)="onElementMenu($event)"
        (contextMenu)="onBackgroundMenu($event)" (dropRows)="onDropRows($event)" (expansionChanged)="onExpand($event.element, $event.expanded)"
        (mouseEnterElement)="showPath($event)" (mouseLeaveElement)="hidePath($event)" (renderedElementIds)="onRendered($event)">
        <ng-template appHeaderCellDef="visible"><span title="Visibilidad" aria-label="Visibilidad">👁</span></ng-template>
        <ng-template appCellDef="color" let-row="row" let-isSelected="isSelected">
          <button type="button" class="swatch" [style.background]="row.color" [attr.aria-label]="'Color de ' + row.name"
            (click)="onSwatchClick($event, $any(row), isSelected)"></button>
        </ng-template>
        <ng-template appCellDef="name" let-row="row" let-isSelected="isSelected" let-toggle="toggle">
          <span class="name" [style.padding-left.px]="depth($any(row)) * 14">
            @if (row.kind === 'container') {
              <span class="chevron" role="button" [attr.aria-label]="row.expanded ? 'Plegar' : 'Desplegar'" (pointerdown)="$event.stopPropagation(); toggle()" (click)="$event.stopPropagation()">{{ row.expanded ? '▾' : '▸' }}</span>
            } @else { <span class="chevron"></span> }
            @if (row.error || row.warning) {
              <span class="kind" [class]="row.kind" [class.error]="row.error" [class.warning]="row.warning" role="button" tabindex="-1"
                [attr.aria-label]="row.error ? 'Falta el archivo de video: enlazar' : 'Conviene convertir este video'"
                [title]="row.error ? 'Falta el archivo de video. Clic para enlazarlo' : 'Conviene convertir este video. Clic para convertirlo'"
                (pointerup)="$event.stopPropagation(); onStatusIconClick($any(row))">{{ icon($any(row)) }}</span>
            } @else {
              <span class="kind" [class]="row.kind" aria-hidden="true">{{ icon($any(row)) }}</span>
            }
            <app-inline-text-edit [attr.data-element-id]="row._id" [value]="row.name" [isRowSelected]="isSelected" (committed)="commit($any(row), 'name', $event)" />
          </span>
        </ng-template>
        <ng-template appCellDef="notes" let-row="row" let-isSelected="isSelected">
          <app-inline-text-edit [value]="row.notes" [isRowSelected]="isSelected" (committed)="commit($any(row), 'notes', $event)" />
        </ng-template>
        <ng-template appCellDef="tagsText" let-row="row" let-isSelected="isSelected">
          <app-inline-text-edit [value]="row.tagsText" [isRowSelected]="isSelected" (committed)="commit($any(row), 'tagsText', $event)" />
        </ng-template>
        <ng-template appCellDef="visible" let-row="row">
          <button type="button" class="eye" [attr.aria-pressed]="row.visible" [attr.aria-label]="(row.visible ? 'Ocultar ' : 'Mostrar ') + row.name"
            (click)="$event.stopPropagation(); setVisible([$any(row).element], !row.visible)">{{ row.visible ? '👁' : '◌' }}</button>
        </ng-template>
      </app-table>
      @if (colorEditor(); as editor) {
        <div class="color-editor" role="dialog" aria-label="Color del elemento" [style.left.px]="editor.x" [style.top.px]="editor.y" (pointerdown)="$event.stopPropagation()">
          <label>Color <input type="color" [value]="editor.color" (input)="setDraftColor($any($event.target).value)"></label>
          <label>Opacidad <input type="range" min="0" max="100" step="1" [value]="editor.opacity" (input)="setDraftOpacity(+$any($event.target).value)"></label>
          <output>{{ editor.opacity }} %</output>
          <div class="color-actions"><button type="button" (click)="cancelColor()">Cancelar</button><button type="button" (click)="applyColor()">Aplicar</button></div>
        </div>
      }
      @if (error()) { <p role="alert" class="error">{{ error() }}</p> }
    </section>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .organizer { display: flex; flex-direction: column; gap: .35rem; }
    header { display: flex; align-items: center; gap: .4rem; }
    .title { flex: 1; font-weight: 600; color: #0b7f93; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tools { display: flex; align-items: center; gap: .3rem; min-width: 0; }
    .icon { min-width: 2rem; font-size: 1rem; }
    .icon[aria-pressed="true"] { background: #08788a; color: #fff; }
    .path { font-size: .8rem; opacity: .75; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .spacer { flex: 1; }
    .search-row { display: flex; align-items: center; gap: .3rem; }
    .search { flex: 1; min-width: 0; box-sizing: border-box; }
    .scale { display: inline-flex; align-items: center; gap: .2rem; font-size: .8rem; }
    .scale input { width: 4.5rem; margin: 0; }
    .empty { align-self: flex-start; }
    .table { height: 16rem; }
    .name { display: inline-flex; align-items: center; gap: .3rem; min-width: 0; }
    .chevron { width: .9rem; text-align: center; cursor: pointer; }
    .kind { width: 1.1rem; text-align: center; }
    .kind.coding { color: #9b2fae; font-weight: 700; }
    .kind.error, .kind.warning { cursor: pointer; }
    .swatch { width: .8rem; height: .8rem; min-width: 0; padding: 0; border-radius: 50%; border: 1px solid #8a8f98; cursor: pointer; }
    .eye { padding: 0 .2rem; background: none; border: none; cursor: pointer; }
    .color-editor { position: fixed; z-index: 1000; width: 13rem; padding: .65rem; display: grid; gap: .45rem; color: #e5edf7; background: #111a2b; border: 1px solid #4f6079; border-radius: .35rem; box-shadow: 0 .5rem 1.5rem #0008; }
    .color-editor label { display: grid; grid-template-columns: 4.5rem 1fr; align-items: center; gap: .4rem; }
    .color-editor input[type="color"] { width: 100%; min-height: 2rem; }
    .color-editor output { text-align: right; font-variant-numeric: tabular-nums; }
    .color-actions { display: flex; justify-content: flex-end; gap: .4rem; }
    .error { color: #b42318; margin: 0; }
  `,
})
export class OrganizerPanelComponent {
  readonly workspace = input<WorkspaceDatabases | null>(null);
  /** La secuencia abierta (se resalta). */
  readonly activeTimelineId = input<string | null>(null);
  /** Abrir esta secuencia en el reproductor. */
  readonly openTimeline = output<string>();
  /** Cerrar la secuencia abierta. */
  readonly closeTimeline = output<void>();
  /** Pedidos al resto de la app (proyecto, importar video en una carpeta). */
  /** Nuevo / abrir proyecto: `true` en una pestaña nueva (como la referencia). */
  readonly newWorkspace = output<boolean>();
  readonly openWorkspace = output<boolean>();
  readonly closeWorkspace = output<void>();
  readonly closeTab = output<void>();
  /** Pestañas de proyecto abiertas («Cerrar pestaña» sólo con más de una). */
  readonly tabCount = input(1);
  readonly importVideo = output<string | null>();

  private readonly organizer = inject(OrganizerService);
  private readonly menus = inject(ContextMenuService);
  private readonly popups = inject(BlockingPopupService);
  private readonly conversions = inject(VideoConversionService);
  private readonly layout = inject(FlexibleLayoutService);
  private readonly storage = inject(LocalStorageService);
  private readonly shortcuts = inject(ShortcutService);
  private readonly statusBar = inject(StatusBarService);
  private readonly exports = inject(ExportVideoService);
  private readonly containerExports = inject(ExportContainerService);
  private readonly showcase = inject(ShowcaseService);
  protected readonly secondScreens = inject(SecondScreenService);
  private readonly notifications = inject(NotificationsCenterService);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly nameEditors = viewChildren(InlineTextEditComponent);
  private readonly nameEditorHosts = viewChildren(InlineTextEditComponent, { read: ElementRef });

  protected readonly tableId = `${ComponentId}-table`;
  protected readonly search = signal('');
  protected readonly showHidden = signal(false);
  /** Tamaño del texto de la tabla (preferencia de la app, como en la referencia). */
  protected readonly tableScale = signal(MinTableScale);
  protected readonly minScale = MinTableScale;
  protected readonly maxScale = MaxTableScale;
  protected readonly scaleStep = TableScaleStep;
  private scaleSaveTimer: ReturnType<typeof setTimeout> | null = null;
  /** La letra crece con el zoom, en la misma proporción que la fila (como en la referencia). */
  protected readonly cellFontSize = computed(() => `${CellFontPixels * rowHeightForScale(this.tableScale(), 1)}px`);
  private renderedIds: readonly string[] = [];
  protected readonly error = signal('');
  private colorTarget: OrganizerElement | null = null;
  protected readonly colorEditor = signal<{ color: string; opacity: number; x: number; y: number } | null>(null);
  private pathMessageId: string | null = null;

  private readonly workspaceId$ = toObservable(computed(() => this.workspace()?.id ?? null));
  private readonly elements = toSignal(this.workspaceId$.pipe(switchMap((id) => (id ? this.organizer.getElements$ByWorkspaceId(id) : of([])))), { initialValue: [] as OrganizerElement[] });
  protected readonly focused = toSignal(this.workspaceId$.pipe(switchMap((id) => (id ? this.organizer.getFocusedContainer$ByWorkspaceId(id) : of({ id: null, path: '/', hasParent: false })))),
    { initialValue: { id: null as string | null, path: '/', hasParent: false } });
  private readonly selected = toSignal(this.workspaceId$.pipe(switchMap((id) => (id ? this.organizer.getSelectedElements$ByWorkspaceId(id) : of([])))), { initialValue: [] as OrganizerElement[] });
  protected readonly selectedIds = computed(() => new Set(this.selected().map((element) => element._id)));
  /** La selección actual (para los botones de la barra). */
  protected readonly selectionView = computed(() => this.selected());

  /** Siempre las mismas columnas, en el mismo orden que el organizador de referencia. */
  protected readonly columns: TableColumn<OrganizerRow>[] = [
    { id: 'color', label: '', type: ColumnType.Color, width: 26, sortable: false, actionable: true },
    { id: 'name', label: 'Nombre', type: ColumnType.Expandable, width: 220, actionable: true },
    { id: 'editableLength', label: 'Duración', type: ColumnType.Time, width: 80 },
    { id: 'fps', label: 'FPS', type: ColumnType.Number, width: 56, format: (value) => (value === null || value === undefined ? '' : Number(value).toLocaleString('es', { minimumFractionDigits: 1, maximumFractionDigits: 2 })) },
    { id: 'resolution', label: 'Resolución', type: ColumnType.Text, width: 90 },
    { id: 'notes', label: 'Notas', type: ColumnType.Text, width: 140, actionable: true },
    { id: 'tagsText', label: 'Etiquetas', type: ColumnType.Text, width: 120, actionable: true },
    { id: 'visible', label: '', type: ColumnType.CheckboxEye, width: 30, sortable: false, actionable: true },
    { id: 'filePath', label: 'Ruta del archivo', type: ColumnType.Text, width: 240 },
    { id: 'dateUpdate', label: 'Última modificación', type: ColumnType.Date, width: 140 },
  ];

  /** Lo que se ve: el contenido de la carpeta abierta (toda su rama), filtrado por el buscador. */
  protected readonly rows = computed<OrganizerRow[]>(() => {
    const db = this.workspace();
    const all = this.elements();
    const containerId = this.focused().id;
    let elements = containerId ? findAllDescendants(all, containerId) : all;
    const text = this.search().trim().toLowerCase();
    if (text) elements = elements.filter((e) => e.name.toLowerCase().includes(text) || (e.notes ?? '').toLowerCase().includes(text) || (e.tags ?? []).some((tag) => tag.toLowerCase().includes(text)));
    const ids = new Set(elements.map((e) => e._id));
    const children = new Map<string, OrganizerElement[]>();
    for (const e of all) if (e.parentId) children.set(e.parentId, [...(children.get(e.parentId) ?? []), e]);
    return elements.map((element) => {
      const media = isTimelineElement(element) ? element.medias[0] : undefined;
      return {
        _id: element._id,
        // Lo que está por encima de lo visible queda como raíz (al entrar en una carpeta o al buscar).
        parentId: element.parentId && ids.has(element.parentId) && element.parentId !== containerId ? element.parentId : null,
        element, name: element.name, kind: organizerKind(element), color: element.color || '#ffffff',
        editableLength: getEditableLength(element, children),
        fps: isTimelineElement(element) && element.fps ? Math.round(element.fps * 100) / 100 : null,
        resolution: isTimelineElement(element) && element.width ? `${element.width}x${element.height}` : '',
        notes: element.notes ?? '', tagsText: (element.tags ?? []).join(', '),
        visible: isVisible(element),
        filePath: db && media?.type === MediaType.Video && media.video.filePath ? getAbsolutePath(db.workspace, media.video) : '',
        dateUpdate: element.dateUpdate,
        expanded: isContainerElement(element) ? !!element.expanded : false,
        error: hasError(element), warning: hasWarning(element),
        order: element.order,
      };
    });
  });

  protected readonly nothingToShow = computed(() => organizerNothingToShow(this.rows(), this.showHidden()));
  private readonly depths = computed(() => {
    const byId = new Map(this.rows().map((row) => [row._id, row]));
    const depth = (row: OrganizerRow): number => (row.parentId && byId.has(row.parentId) ? depth(byId.get(row.parentId)!) + 1 : 0);
    return new Map(this.rows().map((row) => [row._id, depth(row)]));
  });

  protected readonly getId = (row: OrganizerRow) => row._id;
  protected readonly getParentId = (row: OrganizerRow) => row.parentId;
  protected readonly rowVisible = (row: OrganizerRow) => row.visible;
  protected readonly rowError = (row: OrganizerRow) => row.error;
  protected readonly rowDisabled = (row: OrganizerRow) => isDisabled(row.element);
  protected readonly rowWarning = (row: OrganizerRow) => row.warning;
  protected readonly rowIsContainer = (row: OrganizerRow) => row.kind === 'container';
  protected readonly rowExpanded = (row: OrganizerRow) => row.expanded;
  protected readonly icon = organizerIcon;
  protected readonly depth = (row: OrganizerRow) => this.depths().get(row._id) ?? 0;

  constructor() {
    // Al cambiar de proyecto se limpia el buscador (la carpeta abierta la guarda el servicio por proyecto).
    effect(() => {
      this.workspace();
      this.search.set('');
    });
    // "Mostrar ocultos" es una preferencia de la app, como en la referencia.
    this.storage.app.data$.pipe(takeUntilDestroyed()).subscribe((data) => {
      this.showHidden.set(!!data.organizerViewHidden);
      if (!this.scaleSaveTimer) this.tableScale.set(data.organizerTableScale || MinTableScale);
    });
    const descriptors = this.shortcutDescriptors();
    this.shortcuts.addByComponentId(ComponentId, descriptors);
    inject(DestroyRef).onDestroy(() => {
      this.shortcuts.disableComponentId(ComponentId);
      this.shortcuts.removeByComponentId(ComponentId, descriptors);
      this.hidePath();
      if (this.scaleSaveTimer) clearTimeout(this.scaleSaveTimer);
    });
  }

  private get db(): WorkspaceDatabases {
    const db = this.workspace();
    if (!db) throw new Error('Abre un proyecto');
    return db;
  }

  private all(): OrganizerElement[] {
    return this.workspace() ? this.organizer.getElementsByWorkspaceId(this.db.id) : [];
  }

  protected run(action: () => unknown): void {
    try {
      const result = action();
      if (result instanceof Promise) result.then(() => this.error.set('')).catch((error) => this.error.set(String(error instanceof Error ? error.message : error)));
      else this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  // -- Foco y atajos --------------------------------------------------------------

  /** Los atajos del organizador sólo actúan con el foco dentro del panel. */
  protected onFocusIn(): void {
    this.shortcuts.enableComponentId(ComponentId, false);
  }

  protected onFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget as Node | null;
    if (next && (this.host.nativeElement as HTMLElement).contains(next)) return;
    this.shortcuts.disableComponentId(ComponentId);
  }

  private shortcutDescriptors(): ActionDescriptor[] {
    const when = (fn: () => unknown) => (event: KeyboardEvent) => {
      if (!this.workspace()) return;
      event?.preventDefault();
      this.run(fn);
    };
    const chosen = () => this.selection();
    return [
      { shortcut: GeneralShortcutAction.Back, handler: when(() => this.goUp()) },
      { shortcut: GeneralShortcutAction.DeleteSelected, handler: when(() => this.remove(chosen())) },
      { shortcut: GeneralShortcutAction.Copy, handler: when(() => this.clipboard(ClipboardAction.Copy, chosen())) },
      { shortcut: GeneralShortcutAction.Cut, handler: when(() => this.clipboard(ClipboardAction.Cut, chosen())) },
      { shortcut: GeneralShortcutAction.Paste, handler: when(() => this.paste()) },
      { shortcut: GeneralShortcutAction.Duplicate, handler: when(() => this.duplicate(chosen())) },
      { shortcut: WorkspaceShortcutAction.DuplicateIntoNewContainer, handler: when(() => this.duplicateIntoNewFolder(chosen())) },
      { shortcut: WorkspaceShortcutAction.ImportVideoFileAsClip, handler: when(() => this.importVideo.emit(this.target())) },
      { shortcut: WorkspaceShortcutAction.NewContainer, handler: when(() => this.newFolder()) },
      { shortcut: WorkspaceShortcutAction.NewSlide, handler: when(() => void this.organizer.addTimelineWithType(this.db.id, TimelineType.Slide, this.target())) },
      { shortcut: WorkspaceShortcutAction.NewCodingSequence, handler: when(() => this.newCodingSequence()) },
      { shortcut: WorkspaceShortcutAction.ImportContainerPlaylist, handler: when(() => void this.organizer.importContainer(this.db.id, this.target())) },
      { shortcut: WorkspaceShortcutAction.ViewShowHidden, handler: when(() => this.toggleShowHidden()) },
      { shortcut: WorkspaceShortcutAction.ExportAsVideo, handler: when(() => (this.canExport(chosen()) ? this.exportAsVideo(chosen()) : undefined)) },
      { shortcut: WorkspaceShortcutAction.ConvertVideo, handler: when(() => (chosen().length === 1 ? this.convertOrTrim(chosen()[0]) : undefined)) },
      { shortcut: WorkspaceShortcutAction.LinkVideo, handler: when(() => (chosen().length === 1 ? this.linkVideo(chosen()[0]) : undefined)) },
      { shortcut: WorkspaceShortcutAction.ShowInFolder, handler: when(() => (chosen().length === 1 ? this.showInFolder(chosen()[0]) : undefined)) },
      { shortcut: TimelineShortcutAction.Rename, handler: when(() => (chosen().length === 1 ? this.startRenaming(chosen()[0]) : undefined)) },
      { shortcut: GeneralShortcutAction.PlayInFullScreen, handler: when(() => (this.canPlay(chosen()) ? this.playFullScreen(chosen()[0]) : undefined)) },
      { shortcut: GeneralShortcutAction.PlayInShowcase, handler: when(() => (this.canPlay(chosen()) ? this.playFullScreen(chosen()[0]) : undefined)) },
    ];
  }

  // -- Navegación y selección -----------------------------------------------------

  protected onSelect(rows: OrganizerRow[]): void {
    if (this.workspace()) this.organizer.selectElements(this.db.id, rows.map((row) => row._id));
  }

  protected onOpen(event: OpenElementEvent<OrganizerRow>): void {
    this.open(event.element.element);
  }

  private open(element: OrganizerElement): void {
    if (isContainerElement(element)) this.enter(element);
    else this.openTimeline.emit(element._id);
  }

  /** Entrar en una carpeta: se ve sólo su contenido y arriba su ruta. */
  private enter(container: OrganizerElement): void {
    const path = getAncestors(container._id, this.all()).map((v) => v.name).join('/');
    this.organizer.setWorkspaceFocusedContainer(this.db.id, container._id, `/${path}`, true);
  }

  /** Subir de carpeta; la carpeta de la que se sale queda seleccionada. */
  protected goUp(): void {
    const exited = this.focused().id;
    if (!exited) return;
    const ancestors = getAncestors(exited, this.all());
    const parent = ancestors[ancestors.length - 1];
    if (!parent) return;
    const names = ancestors.slice(0, -1).map((v) => v.name);
    this.organizer.setWorkspaceFocusedContainer(this.db.id, parent.parentId ?? null, `/${names.join('/')}`, names.length > 0);
    this.organizer.selectElements(this.db.id, [exited]);
  }

  /** Las filas a la vista, en orden: con ellas el reproductor sabe cuál es la anterior y la siguiente. */
  protected onRendered(ids: string[]): void {
    const db = this.workspace();
    if (!db) return;
    if (ids.length !== this.renderedIds.length || ids.some((id, i) => id !== this.renderedIds[i])) {
      this.renderedIds = ids;
      this.organizer.setWorkspaceRenderedElements(db.id, ids);
    }
    const active = this.activeTimelineId();
    if (active) this.organizer.updateCanNavigateFocusedPath(db.id, active);
  }

  /** El tamaño se aplica enseguida y se guarda al dejar de moverlo. */
  protected onScale(scale: number): void {
    if (!Number.isFinite(scale)) return;
    this.tableScale.set(scale);
    if (this.scaleSaveTimer) clearTimeout(this.scaleSaveTimer);
    this.scaleSaveTimer = setTimeout(() => {
      this.scaleSaveTimer = null;
      this.storage.app.setOrganizerTableScale(scale);
    }, 300);
  }

  protected onExpand(row: OrganizerRow, expanded: boolean): void {
    this.run(() => this.organizer.updateElements([row.element], [{ expanded } as Partial<OrganizerElement>]));
  }

  /** Arrastrar filas: reordenar o meter en una carpeta (un paso de deshacer). */
  protected onDropRows(drop: RowDropEvent<OrganizerRow>): void {
    this.run(() => {
      const update = resolveNestedMove(this.all(), organizerOrderAccessors, {
        nodes: drop.dragged.map((row) => row.element),
        target: drop.target.element,
        parentId: drop.parentId,
        placement: drop.position === 'center' ? 'inside' : drop.position === 'above' ? 'before' : 'after',
      });
      if (update.nodes.length) this.organizer.updateElements(update.nodes, update.payloads as Partial<OrganizerElement>[]);
    });
  }

  /** La ruta del archivo (o el problema) en la barra de estado al pasar por una fila. */
  protected showPath(row: OrganizerRow): void {
    this.hidePath();
    if (row.kind === 'container') return;
    this.pathMessageId = `organizer-path-${row._id}`;
    const message = row.error ? (row.filePath ? `Falta el archivo: ${row.filePath}` : 'Sin archivo de video') : row.filePath;
    if (message) this.statusBar.setMessage(this.pathMessageId, message);
  }

  protected hidePath(_row?: OrganizerRow): void {
    if (this.pathMessageId) this.statusBar.unsetMessage(this.pathMessageId);
    this.pathMessageId = null;
  }

  // -- Edición en la fila -----------------------------------------------------------

  /** Valor escrito en una celda: nombre (nunca vacío), notas o etiquetas. */
  protected commit(row: OrganizerRow, column: 'name' | 'notes' | 'tagsText', value: string): void {
    if (column === 'name' && !value.trim()) return;
    const payload = column === 'tagsText' ? { tags: parseTagsText(value) } : { [column]: column === 'name' ? value.trim() : value };
    this.run(() => this.organizer.updateElements([row.element], [payload as Partial<OrganizerElement>]));
  }

  /** El punto de color abre el selector sólo si la fila ya estaba seleccionada (el primer clic la selecciona). */
  protected onSwatchClick(event: MouseEvent, row: OrganizerRow, isSelected: () => boolean): void {
    if (!isSelected()) return;
    event.stopPropagation();
    this.colorTarget = row.element;
    const rgba = parseCssColor(row.color) ?? { r: 255, g: 255, b: 255, a: 1 };
    const color = `#${[rgba.r, rgba.g, rgba.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
    this.colorEditor.set({ color, opacity: Math.round(rgba.a * 100), x: Math.max(8, Math.min(event.clientX, window.innerWidth - 225)), y: Math.max(8, Math.min(event.clientY, window.innerHeight - 210)) });
  }

  protected setDraftColor(color: string): void { this.colorEditor.update((value) => value ? { ...value, color } : value); }
  protected setDraftOpacity(opacity: number): void { this.colorEditor.update((value) => value ? { ...value, opacity } : value); }
  protected cancelColor(): void { this.colorTarget = null; this.colorEditor.set(null); }
  protected applyColor(): void {
    const element = this.colorTarget;
    const draft = this.colorEditor();
    this.cancelColor();
    if (element && draft) this.run(() => this.setColor([element], organizerColorWithOpacity(draft.color, draft.opacity)));
  }

  /** Empieza a renombrar en la celda (Ctrl+R o el menú), como al hacer clic sobre el nombre seleccionado. */
  private startRenaming(element: OrganizerElement): void {
    this.organizer.selectElements(this.db.id, [element._id]);
    // El elemento puede ser nuevo: se espera a que la fila exista.
    const tryStart = (retries: number) => setTimeout(() => {
      const index = this.nameEditorHosts().findIndex((ref) => (ref.nativeElement as HTMLElement).getAttribute('data-element-id') === element._id);
      if (index >= 0) this.nameEditors()[index].startEditing();
      else if (retries > 0) tryStart(retries - 1);
    });
    tryStart(2);
  }

  // -- Acciones -------------------------------------------------------------------

  private selection(): OrganizerElement[] {
    const ids = this.selectedIds();
    return this.all().filter((e) => ids.has(e._id));
  }

  /** Carpeta donde va lo nuevo: la abierta (o la raíz). */
  private target(): string | null {
    return this.focused().id;
  }

  private async remove(elements: OrganizerElement[]): Promise<void> {
    if (!elements.length) return;
    const result = await this.popups.showActionPopup(ActionPopupType.ConfirmDeleteElement);
    if (result.actionType === 'ok') this.organizer.removeElements(elements);
  }

  private clipboard(action: ClipboardAction, elements: OrganizerElement[]): void {
    if (elements.length) this.organizer.setClipboard(action, this.db.id, elements.map((e) => e._id));
  }

  /** Pegar en la carpeta abierta, o dentro de la carpeta seleccionada si es la única selección. */
  private async paste(): Promise<void> {
    const chosen = this.selection();
    const parentId = chosen.length === 1 && isContainerElement(chosen[0]) ? chosen[0]._id : this.target();
    await this.organizer.pasteElementsFromClipboard(this.db.id, parentId);
  }

  /** Duplicar: cada copia queda junto a su original. */
  private async duplicate(elements: OrganizerElement[]): Promise<void> {
    if (!elements.length) return;
    this.clipboard(ClipboardAction.Copy, elements);
    await this.organizer.pasteElementsFromClipboard(this.db.id);
  }

  /** Duplicar dentro de una carpeta nueva, creada en la carpeta abierta y lista para renombrar. */
  private async duplicateIntoNewFolder(elements: OrganizerElement[]): Promise<void> {
    if (!elements.length) return;
    const [folder] = this.organizer.addContainers(this.db.id, [{ parentId: this.target() }], undefined, true);
    this.clipboard(ClipboardAction.Copy, elements);
    await this.organizer.pasteElementsFromClipboard(this.db.id, folder._id);
    this.startRenaming(folder);
  }

  /** Carpeta nueva en la carpeta abierta, lista para renombrar. */
  private newFolder(): void {
    const [folder] = this.organizer.addContainers(this.db.id, [{ parentId: this.target() }], undefined, true);
    if (folder) this.startRenaming(folder);
  }

  /** Como en la referencia: se elige el video y la secuencia nace violeta. */
  private async newCodingSequence(): Promise<void> {
    const [timeline] = await this.organizer.addTimelinesFromVideoPaths(this.db.id, { parentId: this.target(), timelineType: TimelineType.Coding, color: CodingColor });
    if (timeline) this.openTimeline.emit(timeline._id);
  }

  /** Una secuencia reproducible o una carpeta que contenga al menos una: Showcase carga la ruta completa. */
  protected canPlay(elements: readonly OrganizerElement[]): boolean {
    if (elements.length !== 1) return false;
    return this.playableTimelines(elements[0]).length > 0;
  }

  private playableTimelines(element: OrganizerElement): OrganizerElement[] {
    const candidates = isTimelineElement(element) ? [element] : findAllDescendants(this.all(), element._id);
    return candidates.filter((candidate) => isTimelineElement(candidate) && !hasError(candidate) && !isDisabled(candidate));
  }

  /** Abre la secuencia y la muestra en la segunda pantalla (la abre si hace falta). */
  protected async playInSecondScreen(element: OrganizerElement | undefined): Promise<void> {
    if (!element || !this.canPlay([element])) return;
    const first = this.playableTimelines(element)[0];
    if (isContainerElement(element)) this.enter(element);
    this.openTimeline.emit(first._id);
    await this.secondScreens.openFocused();
  }

  /** Abre la secuencia y entra en presentación a pantalla completa. */
  protected playFullScreen(element: OrganizerElement | undefined): void {
    if (!element || !this.canPlay([element])) return;
    const clips = this.playableTimelines(element);
    if (isContainerElement(element)) {
      this.enter(element);
      this.organizer.setWorkspaceRenderedElements(this.db.id, clips.map((clip) => clip._id));
    }
    this.openTimeline.emit(clips[0]._id);
    this.showcase.requestStart();
  }

  /** Deja elegidas en Exportar las secuencias con video (también las de dentro de las carpetas) y muestra el panel. */
  protected exportAsVideo(elements: readonly OrganizerElement[]): void {
    const all = this.all();
    const ids = new Set<string>();
    for (const element of elements) {
      const candidates = isTimelineElement(element) ? [element] : findAllDescendants(all, element._id);
      for (const candidate of candidates) if (isTimelineElement(candidate) && this.hasVideo(candidate)) ids.add(candidate._id);
    }
    if (!ids.size) return;
    this.exports.requestedTimelineIds.set([...ids]);
    this.layout.reveal('export');
  }

  /** Exporta selecciones y carpetas completas conservando el árbol del proyecto. */
  private exportAsContainer(elements: readonly OrganizerElement[]): void {
    const all = this.all();
    const timelines = new Map<string, TimelineDocument>();
    const folders = new Map<string, ContainerDocument>();
    for (const element of elements) {
      const candidates = isTimelineElement(element) ? [element] : findAllDescendants(all, element._id);
      if (isContainerElement(element)) folders.set(element._id, element);
      for (const candidate of candidates) {
        if (isTimelineElement(candidate)) timelines.set(candidate._id, candidate);
        else if (isContainerElement(candidate)) folders.set(candidate._id, candidate);
      }
    }
    const selected = [...timelines.values()];
    if (!selected.length) return;
    const name = elements.length === 1 ? elements[0].name : `Selección de ${elements.length} elementos`;
    this.containerExports.prepareItems(selected.map((timeline) => ({ source: { workspace: this.db.workspace, timeline }, timeline })), name,
      [...folders.values()].map((folder) => ({ workspaceId: this.db.workspace.id, folder })));
  }

  private setColor(elements: OrganizerElement[], color: string): void {
    if (elements.length) this.organizer.updateElements(elements, elements.map(() => ({ color } as Partial<OrganizerElement>)));
  }

  protected setVisible(elements: OrganizerElement[], visible: boolean): void {
    if (elements.length) this.run(() => this.organizer.updateElements(elements, elements.map(() => ({ visible } as Partial<OrganizerElement>))));
  }

  protected toggleShowHidden(): void {
    this.storage.app.setOrganizerViewHidden(!this.showHidden());
  }

  /** Sólo se exporta lo que tiene video (en Tobby, también las secuencias de codificación con video). */
  protected canExport(elements: readonly OrganizerElement[]): boolean {
    const all = this.all();
    return elements.some((e) => (isTimelineElement(e) ? this.hasVideo(e) : findAllDescendants(all, e._id).some((d) => isTimelineElement(d) && this.hasVideo(d))));
  }

  /** Un contenedor también puede guardar diapositivas, pizarras y sesiones sólo de codificación. */
  private canExportContainer(elements: readonly OrganizerElement[]): boolean {
    const all = this.all();
    return elements.some((element) => isTimelineElement(element) || findAllDescendants(all, element._id).some(isTimelineElement));
  }

  private hasVideo(element: OrganizerElement): boolean {
    return isTimelineElement(element) && element.medias.some((m) => m.type === MediaType.Video && !!m.video.filePath);
  }

  /** Abre el Explorador con el archivo de video marcado. */
  private async showInFolder(element: OrganizerElement): Promise<void> {
    const media = isTimelineElement(element) ? element.medias.find((m) => m.type === MediaType.Video && m.video.filePath) : undefined;
    if (!media) return;
    const path = getAbsolutePath(this.db.workspace, media.video);
    // Como la referencia: si el archivo ya no está, se avisa en vez de abrir una carpeta vacía.
    if (!(await invoke<boolean>('path_exists', { path }).catch(() => true))) {
      this.notifications.notify('fileNoLongerExists', NotificationType.Warning, { path });
      return;
    }
    await invoke('reveal_in_folder', { path });
  }

  /**
   * "Convertir vídeo", como en la referencia: si la secuencia usa el archivo
   * entero se convierte; si es un recorte de otra, se guarda sólo su tramo
   * (pidiendo confirmación cuando el video no necesitaba conversión).
   */
  private async convertOrTrim(element: OrganizerElement): Promise<void> {
    if (!isTimelineElement(element) || hasError(element) || !element.medias[0]?.video.filePath) return;
    const target = { workspace: this.db.workspace, timeline: element };
    if (isSourceTimeline(element)) {
      await this.conversions.convertTimelineVideo(target);
      return;
    }
    const video = element.medias[0].video;
    if (video.isConverted || !video.needsConversion) {
      const { actionType } = await this.popups.showActionPopup(ActionPopupType.ConfirmTrim);
      if (actionType !== 'ok') return;
    }
    await this.conversions.trimTimelineVideo(target);
  }

  /** Volver a encontrar el video de la secuencia (archivo movido o perdido). */
  private async linkVideo(element: OrganizerElement): Promise<void> {
    if (!isTimelineElement(element) || !element.medias[0] || element.medias[0].video.isCapturing) return;
    await this.conversions.linkTimelineVideo({ workspace: this.db.workspace, timeline: element });
  }

  /** Ícono de estado del nombre: con error se enlaza el video; con advertencia se convierte. */
  protected onStatusIconClick(row: OrganizerRow): void {
    this.run(() => (row.error ? this.linkVideo(row.element) : this.convertOrTrim(row.element)));
  }

  // -- Menús ----------------------------------------------------------------------

  /** "Nuevo elemento", en el mismo orden que la referencia. Imagen, diapositiva y tablero esperan al reproductor. */
  private newItems(): ContextMenuElement[] {
    return [
      { id: 'import-video', label: 'Importar archivo de vídeo como clip…', shortcut: WorkspaceShortcutAction.ImportVideoFileAsClip },
      { id: 'import-image', label: 'Importar imagen…' },
      { id: 'new-slide', label: 'Nueva diapositiva', shortcut: WorkspaceShortcutAction.NewSlide },
      { id: 'new-board', label: 'Nuevo tablero táctico' },
      { id: 'new-folder', label: 'Nueva carpeta', shortcut: WorkspaceShortcutAction.NewContainer },
      { id: 'new-coding', label: 'Nueva secuencia de codificación…', shortcut: WorkspaceShortcutAction.NewCodingSequence },
    ];
  }

  private hasClipboard(): boolean {
    return this.organizer.getClipboardAction() !== ClipboardAction.None;
  }

  private showHiddenItem(): ContextMenuElement {
    return { id: 'show-hidden', label: this.showHidden() ? 'Ocultar elementos ocultos' : 'Ver elementos ocultos', checked: this.showHidden(), shortcut: WorkspaceShortcutAction.ViewShowHidden };
  }

  protected openNewMenu(event: MouseEvent): void {
    if (!this.workspace()) return;
    this.menus.open(event.clientX, event.clientY, { id: 'organizer-new', label: 'Nuevo elemento', children: this.newItems() }, (id) => this.run(() => this.action(id, [])));
  }

  protected openPanelMenu(event: MouseEvent): void {
    this.menus.open(event.clientX, event.clientY, { id: 'organizer-panel', label: 'Organizador', children: [
      { id: 'open-workspace', label: 'Abrir proyecto', shortcut: WorkspaceShortcutAction.OpenWorkspace },
      { id: 'new-workspace', label: 'Nuevo proyecto', shortcut: WorkspaceShortcutAction.NewWorkspace },
      { id: 'close-workspace', label: 'Cerrar proyecto', disabled: !this.workspace() },
      { id: ContextMenuSeparator, label: '' },
      { id: 'new-workspace-tab', label: 'Nuevo proyecto en nueva pestaña', shortcut: WorkspaceShortcutAction.NewWorkspaceInNewTab },
      { id: 'open-workspace-tab', label: 'Abrir proyecto en nueva pestaña', shortcut: WorkspaceShortcutAction.OpenWorkspaceInNewTab },
      // Como la referencia, sólo con más de una pestaña.
      ...(this.tabCount() > 1 ? [{ id: 'close-tab', label: 'Cerrar pestaña' }] : []),
      { id: ContextMenuSeparator, label: '' },
      { id: 'reveal-workspace', label: 'Mostrar proyecto en el explorador', disabled: !this.workspace() },
    ] }, (id) => this.run(() => this.action(id, [])));
  }

  /** Clic derecho en vacío: pegar (si hay algo copiado), nuevo elemento y ver ocultos. */
  protected onBackgroundMenu(event: MouseEvent): void {
    event.preventDefault();
    if (!this.workspace()) return;
    const items: ContextMenuElement[] = [];
    if (this.hasClipboard()) items.push({ id: 'paste', label: 'Pegar', shortcut: GeneralShortcutAction.Paste }, { id: ContextMenuSeparator, label: '' });
    items.push({ id: 'new', label: 'Nuevo elemento', children: this.newItems() }, { id: ContextMenuSeparator, label: '' }, this.showHiddenItem(),
      // Como la referencia: importar contenedor va en el menú del fondo, después de ver ocultos.
      { id: 'import-container', label: 'Importar contenedor…', shortcut: WorkspaceShortcutAction.ImportContainerPlaylist });
    this.menus.open(event.clientX, event.clientY, { id: 'organizer-background', label: 'Organizador', children: items }, (id) => this.run(() => this.action(id, [])));
  }

  /** Clic derecho sobre elementos: mismo orden y mismas condiciones que la referencia. */
  protected onElementMenu({ event, elements }: RowContextMenuEvent<OrganizerRow>): void {
    event.preventDefault();
    const chosen = elements.map((row) => row.element);
    if (!chosen.length) return;
    const one = chosen.length === 1 ? chosen[0] : null;
    const items: ContextMenuElement[] = [
      { id: 'delete', label: 'Eliminar', color: '#b42318', shortcut: GeneralShortcutAction.DeleteSelected },
      { id: ContextMenuSeparator, label: '' },
    ];
    if (one) items.push({ id: 'open', label: 'Abrir', shortcut: TableShortcutAction.OpenElement });
    if (chosen.every(isTimelineElement) && chosen.some((e) => e._id === this.activeTimelineId())) items.push({ id: 'close', label: 'Cerrar' });
    items.push(
      { id: 'rename', label: 'Renombrar', shortcut: TimelineShortcutAction.Rename, disabled: !one },
      { id: ContextMenuSeparator, label: '' },
      { id: 'cut', label: 'Cortar', shortcut: GeneralShortcutAction.Cut },
      { id: 'copy', label: 'Copiar', shortcut: GeneralShortcutAction.Copy },
    );
    if (this.hasClipboard()) items.push({ id: 'paste', label: 'Pegar', shortcut: GeneralShortcutAction.Paste });
    if (one) items.push({ id: ContextMenuSeparator, label: '' }, { id: 'new', label: 'Nuevo elemento', children: this.newItems() }, { id: ContextMenuSeparator, label: '' }, this.showHiddenItem());
    items.push(
      { id: ContextMenuSeparator, label: '' },
      { id: 'duplicate', label: 'Duplicar', shortcut: GeneralShortcutAction.Duplicate },
      { id: 'duplicate-folder', label: 'Duplicar en una nueva carpeta', shortcut: WorkspaceShortcutAction.DuplicateIntoNewContainer },
    );
    if (this.canPlay(chosen)) {
      items.push({ id: ContextMenuSeparator, label: '' }, { id: 'play-full-screen', label: 'Reproducir en pantalla completa', shortcut: GeneralShortcutAction.PlayInFullScreen });
      // Como la referencia: la abre en la ventana de la segunda pantalla.
      if (this.secondScreens.available) items.push({ id: 'play-second-screen', label: 'Reproducir en Segunda Pantalla' });
    }
    const canExportVideo = this.canExport(chosen), canExportContainer = this.canExportContainer(chosen);
    if (canExportVideo || canExportContainer) items.push({ id: ContextMenuSeparator, label: '' });
    if (canExportVideo) items.push({ id: 'export', label: 'Exportar como vídeo…', shortcut: WorkspaceShortcutAction.ExportAsVideo });
    if (canExportContainer) items.push({ id: 'export-container', label: 'Exportar como contenedor de Tobby…' });
    if (one && isTimelineElement(one) && one.medias[0]) {
      const media = one.medias[0];
      const withFile = this.hasVideo(one);
      const capturing = media.video.isCapturing;
      const needsConversion = media.type === MediaType.Video && !!media.video.needsConversion && !media.video.isConverted;
      items.push({ id: ContextMenuSeparator, label: '' });
      if (withFile && !hasError(one) && !capturing) {
        items.push({ id: 'convert', label: needsConversion ? 'Convertir vídeo… (recomendado)' : 'Convertir vídeo…', shortcut: WorkspaceShortcutAction.ConvertVideo, ...(needsConversion ? { icon: '⚠', tooltip: 'Este video conviene convertirlo para reproducirlo bien' } : {}) });
      }
      if (!capturing) items.push({ id: 'link-video', label: 'Enlazar vídeo…', shortcut: WorkspaceShortcutAction.LinkVideo });
      if (withFile && media.type === MediaType.Video) items.push({ id: ContextMenuSeparator, label: '' }, { id: 'show-in-folder', label: 'Mostrar en carpeta', shortcut: WorkspaceShortcutAction.ShowInFolder });
    }
    this.menus.open(event.clientX, event.clientY, { id: 'organizer-element', label: one?.name ?? `${chosen.length} elementos`, children: items }, (id) => this.run(() => this.action(id, chosen)));
  }

  private async action(id: string, chosen: OrganizerElement[]): Promise<void> {
    switch (id) {
      case 'open-workspace': return this.openWorkspace.emit(false);
      case 'new-workspace': return this.newWorkspace.emit(false);
      case 'open-workspace-tab': return this.openWorkspace.emit(true);
      case 'new-workspace-tab': return this.newWorkspace.emit(true);
      case 'close-workspace': return this.closeWorkspace.emit();
      case 'close-tab': return this.closeTab.emit();
      case 'reveal-workspace': return void (await invoke('open_folder', { path: this.db.workspace.folderPath }));
      case 'import-video': return this.importVideo.emit(this.target());
      case 'import-container': return void this.organizer.importContainer(this.db.id, this.target());
      // Como la referencia: dentro de la carpeta elegida (o la abierta).
      case 'import-image': return void this.organizer.addTimelinesFromImagePaths(this.db.id, { parentId: this.target() });
      case 'new-slide': return void this.organizer.addTimelineWithType(this.db.id, TimelineType.Slide, this.target());
      case 'new-board': return void this.organizer.addTimelineWithType(this.db.id, TimelineType.TacticalBoard, this.target());
      case 'new-folder': return this.newFolder();
      case 'new-coding': return this.newCodingSequence();
      case 'show-hidden': return this.toggleShowHidden();
      case 'open': return chosen[0] ? this.open(chosen[0]) : undefined;
      case 'close': return this.closeTimeline.emit();
      case 'rename': return chosen[0] ? this.startRenaming(chosen[0]) : undefined;
      case 'cut': return this.clipboard(ClipboardAction.Cut, chosen);
      case 'copy': return this.clipboard(ClipboardAction.Copy, chosen);
      case 'paste': return this.paste();
      case 'duplicate': return this.duplicate(chosen);
      case 'duplicate-folder': return this.duplicateIntoNewFolder(chosen);
      case 'export': return this.exportAsVideo(chosen);
      case 'export-container': return this.exportAsContainer(chosen);
      case 'play-full-screen': return this.playFullScreen(chosen[0]);
      case 'play-second-screen': return this.playInSecondScreen(chosen[0]);
      case 'convert': return chosen[0] ? this.convertOrTrim(chosen[0]) : undefined;
      case 'link-video': return chosen[0] ? this.linkVideo(chosen[0]) : undefined;
      case 'show-in-folder': return chosen[0] ? this.showInFolder(chosen[0]) : undefined;
      case 'delete': return this.remove(chosen);
    }
  }
}
