import { Component, computed, inject, input, OnDestroy, OnInit, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { TimelineComponent, timelineShortcutLabel, type TimelineLane, type TimelineLaneEvent, type TimelineLaneMenuEvent, type TimelineStrip, type TimelineCommand, type TimelineIntervalEdit, type TimelineItem, type TimelineMenuEvent, type TimelineView } from '../../core/components/timeline/timeline.component';
import type { RenamePopupData } from '../../core/components/blocking-popup/blocking-popup.component';
import { ActionPopupType, ComponentPopupType } from '../../core/models/blocking-popup/blocking-popup.model';
import { BlockingPopupService } from '../../core/services/blocking-popup.service';
import { ContextMenuSeparator, ContextMenuService, type ContextMenuElement } from '../../core/services/context-menu.service';
import { VisualizationService } from '../../core/services/visualization.service';
import { DatabaseService } from '../../core/services/database/database-service/database.service';
import { DatabaseType } from '../../core/models/database/database-type.model';
import { FlexibleLayoutService } from '../../core/services/flexible-layout.service';
import { MediaType } from '../../core/models/database/media.model';
import { CodingService } from '../../core/services/coding/coding.service';
import type { Playback } from '../../core/services/playback/playback.class';
import { AnnotationEditorService } from '../../core/services/rendering/annotation-editor.service';
import { DrawingSessionService } from '../../core/services/rendering/drawing-session.service';
import { ComponentType } from '../../core/models/flexible-layout/component-type.model';
import { CodingTimelineShortcutAction } from '../../core/models/shortcuts/shortcut-actions.model';
import { ContainerActionType } from '../../core/services/coding/models/container-action.model';
import { ClipRecorderService } from '../../core/services/recording/clip-recorder.service';
import { ShortcutService } from '../../core/services/shortcut.service';
import { StatusBarService } from '../../core/services/status-bar.service';
import { FileDialogService } from '../../core/services/file-dialog.service';
import { CodingTemplateExtension } from '../../core/services/coding/coding-export';
import { containerActionOfMenuId, flashStatus, saveAsClipMenuItems, saveEventsAsClips } from '../coding-events/save-events-as-clips';

/** Conecta los carriles reutilizables con la secuencia abierta y su reproductor. */
@Component({
  selector: 'app-timeline-panel',
  imports: [TimelineComponent],
  template: `
    <app-timeline [items]="items()" [start]="range().start" [end]="range().end" [time]="time()" [fps]="playback().fps" [playing]="playing()"
      [focusStart]="focus().start" [focusEnd]="focus().end" [focusMax]="baseRange().end"
      [showMedia]="!!media()" [recordingStart]="clips.state()?.recordingStartTime ?? null" [lanes]="lanes()" (laneChoose)="chooseLane($event)" (laneMenu)="openLaneMenu($event)"
      (seek)="seek($event)" (scrub)="seek($event)" (focusEdit)="editFocus($event)" (choose)="choose($event)" (toggle)="toggle($event)"
      (clearSelection)="clearSelection()" (toggleExpand)="toggleExpand($event)" (menu)="openMenu($event)" (command)="runCommand($event)" [strips]="strips()" (stripMenu)="openStripMenu($event)" [mediaLabel]="mediaLabel()" [mediaTitle]="drawings.target()?.timeline?.name ?? ''" [codingTitle]="codingTitle()" (edit)="edit($event)" (editMany)="editMany($event)" (viewChange)="view.set($event)" />
    @if (error() || clips.error()) { <p role="alert">{{ error() || clips.error() }}</p> }
  `,
})
export class TimelinePanelComponent implements OnInit, OnDestroy {
  readonly playback = input.required<Playback>();
  protected readonly coding = inject(CodingService);
  protected readonly drawings = inject(DrawingSessionService);
  private readonly editor = inject(AnnotationEditorService);
  private readonly contextMenu = inject(ContextMenuService);
  private readonly popups = inject(BlockingPopupService);
  private readonly visualizations = inject(VisualizationService);
  private readonly layout = inject(FlexibleLayoutService);
  private readonly databases = inject(DatabaseService);
  protected readonly clips = inject(ClipRecorderService);
  private readonly shortcuts = inject(ShortcutService);
  private readonly statusBar = inject(StatusBarService);
  private readonly dialogs = inject(FileDialogService);
  private addedShortcuts: ReturnType<ShortcutService['addByScopes']> | null = null;
  /** Nombre de la secuencia de codificación abierta (para su pestaña). */
  protected readonly codingTitle = computed(() => {
    const ref = this.coding.timeline();
    if (!ref) return '';
    this.editor.revision();
    const doc = this.databases.get(ref.workspaceId)?.getById(DatabaseType.Timeline, ref._id) as { name?: string } | null | undefined;
    return doc?.name ?? '';
  });
  /** Franjas de arriba, como en Metrica. El tracking se ve pero todavía no funciona. */
  protected readonly strips = computed<readonly TimelineStrip[]>(() => {
    const chroma = this.drawings.chromaColors().length;
    return [
      { id: 'chroma', label: 'Croma', color: '#c3e64b', active: chroma > 0,
        hint: chroma ? `Croma: ${chroma} color${chroma > 1 ? 'es' : ''} recortado${chroma > 1 ? 's' : ''}` : 'Croma: sin colores' },
      { id: 'field-tracking', label: 'Tracking de campo', color: '#ff4fc4', active: false, disabled: true, hint: 'Próximamente' },
      { id: 'player-tracking', label: 'Tracking de jugadores', color: '#ff8a00', active: false, disabled: true, hint: 'Próximamente' },
      { id: 'clip-tracking', label: 'Tracking de clip completo', color: '#ffd84d', active: false, disabled: true, hint: 'Próximamente' },
    ];
  });
  /** Ocultar los códigos sin eventos (como «Ocultar códigos vacíos» de la referencia). */
  protected readonly hideEmptyCodes = signal(false);
  /** Una fila por código, en el orden de la secuencia. */
  protected readonly lanes = computed<readonly TimelineLane[]>(() => {
    const used = new Set(this.coding.events().map((event) => event.codeId));
    const selected = new Set(this.coding.selectedCodeIds());
    const hideEmpty = this.hideEmptyCodes();
    return this.coding.codes().filter((code) => !hideEmpty || used.has(code._id)).map((code) => ({
      id: code._id, label: code.name, color: String((code.options as Record<string, any>)['color']?.color ?? '#2e4580'), selected: selected.has(code._id),
    }));
  });
  private readonly subscriptions = new Subscription();
  protected readonly time = signal(0);
  protected readonly playing = signal(false);
  protected readonly error = signal('');
  protected readonly baseRange = signal({ start: 0, end: 60_000 });
  protected readonly focus = signal({ start: 0, end: 60_000 });
  /** Grupos desplegados en la línea de tiempo (empiezan plegados, como en Metrica). */
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());
  protected readonly mediaLabel = computed(() => {
    const target = this.drawings.target();
    const video = target?.timeline.medias.find((item) => item.type === MediaType.Video && item.video.filePath);
    return video ? (video.name || video.video.filePath.split(/[\/]/).pop() || '') : '';
  });
  protected readonly view = signal<TimelineView>({ start: 0, end: 30_000, zoom: 24 });
  /** La secuencia tiene video (se muestra su fila con el nombre). */
  protected readonly media = computed(() => !!this.drawings.target()?.timeline.medias.some((item) => item.type === MediaType.Video && item.video.filePath));
  protected readonly items = computed<readonly TimelineItem[]>(() => {
    const names = this.coding.codeNames();
    const selectedEvents = new Set(this.coding.selectedEventIds());
    const selection = new Set(this.drawings.selection());
    const target = this.drawings.target();
    const expanded = this.expanded();
    const all = this.drawings.items();
    const parents = new Set(all.map((item) => item.parentId).filter((id): id is string => !!id));
    return [
      ...this.coding.events().map((event) => ({
        id: event._id, kind: 'event' as const, label: names.get(event.codeId) ?? 'Evento', laneId: event.codeId,
        start: event.startTime, end: event.endTime, color: event.options.color?.color || '#08788a', selected: selectedEvents.has(event._id),
      })),
      // Pausas: no se arrastran (correrían todo lo de después); se agregan o se quitan.
      ...(target ? this.editor.pauses(target) : []).map((pause) => ({
        id: pause._id, kind: 'pause' as const, label: `Pausa ${((pause.endTime - pause.startTime) / 1000).toLocaleString('es', { maximumFractionDigits: 1 })} s`,
        start: pause.startTime, end: pause.endTime, color: '#c97a1e', locked: true,
      })),
      ...this.drawings.items().map((item) => ({
        id: item._id, kind: 'drawing' as const, label: item.name || 'Dibujo',
        start: item.startTime, end: item.endTime, color: '#664399',
        // Como en Metrica: en la línea de tiempo sólo frena el bloqueo (grupos y visualizaciones también se mueven).
        locked: !item.options || !!item.options['isLocked']?.checked, selected: selection.has(item._id),
        parentId: item.parentId, hasChildren: parents.has(item._id), expanded: expanded.has(item._id),
      })),
    ];
  });
  protected readonly range = computed(() => ({
    start: this.baseRange().start,
    end: this.items().reduce((end, item) => Math.max(end, item.end), this.baseRange().end),
  }));

  ngOnInit(): void {
    const playback = this.playback();
    const sync = () => {
      this.time.set(playback.time);
      this.playing.set(playback.isPlaying);
      const start = playback.start;
      const end = Math.max(start + 1, playback.end);
      if (start !== this.baseRange().start || end !== this.baseRange().end) this.baseRange.set({ start, end });
      if (playback.startFocus !== this.focus().start || playback.endFocus !== this.focus().end)
        this.focus.set({ start: playback.startFocus, end: playback.endFocus });
    };
    sync();
    this.subscriptions.add(playback.update$.subscribe(sync));
    this.subscriptions.add(playback.seek$.subscribe(sync));
    this.subscriptions.add(playback.times$.subscribe(sync));
    // Como Metrica: los eventos elegidos se guardan como clips con Shift+C (carpeta actual),
    // Alt+Shift+C (última carpeta) y Ctrl+Shift+C (lista nueva).
    this.addedShortcuts = this.shortcuts.addByScopes([ComponentType.CodingTimeline], [
      { shortcut: CodingTimelineShortcutAction.SaveAsClipToCurrentContainer, handler: () => void this.saveEvents(ContainerActionType.Current) },
      { shortcut: CodingTimelineShortcutAction.SaveAsClipToLastContainer, handler: () => void this.saveEvents(ContainerActionType.Last) },
      { shortcut: CodingTimelineShortcutAction.SaveAsClipToNewContainer, handler: () => void this.saveEvents(ContainerActionType.New) },
    ]);
  }

  /** Guarda los eventos elegidos como clips del organizador y avisa cuántos. */
  private async saveEvents(action: ContainerActionType): Promise<void> {
    try {
      const created = await saveEventsAsClips(this.coding, this.popups, action);
      this.error.set('');
      if (created) flashStatus(this.statusBar, `${created} clip${created === 1 ? '' : 's'} guardado${created === 1 ? '' : 's'} en el organizador`, 4000);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected clearSelection(): void {
    this.drawings.select([]);
    this.coding.selectEvents([]);
    this.coding.selectCodes([]);
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
    if (this.addedShortcuts) this.shortcuts.removeByScopes(this.addedShortcuts);
  }

  protected seek(time: number): void {
    this.playback().pause(false);
    this.playback().seekTime(time);
    this.time.set(this.playback().time);
  }

  protected editFocus({ start, end }: { start: number; end: number }): void {
    this.playback().setFocusTimes(start, end);
    this.focus.set({ start: this.playback().startFocus, end: this.playback().endFocus });
  }

  protected chooseLane({ lane, additive }: TimelineLaneEvent): void {
    const current = this.coding.selectedCodeIds();
    this.coding.selectCodes(additive ? (current.includes(lane.id) ? current.filter((id) => id !== lane.id) : [...current, lane.id]) : [lane.id]);
  }

  protected choose(item: TimelineItem): void {
    if (item.kind === 'drawing') {
      this.drawings.select([item.id]);
      this.coding.selectEvents([]);
    } else if (item.kind === 'event') {
      this.coding.selectEvents([item.id]);
      this.drawings.select([]);
    }
  }

  // -- Clic derecho y atajos (como Metrica) ---------------------------------------------

  protected openMenu({ item, time, x, y, track }: TimelineMenuEvent): void {
    const key = (command: TimelineCommand) => timelineShortcutLabel(command);
    if (item?.kind === 'pause') {
      this.contextMenu.open(x, y, { id: 'pause', label: item.label, children: [
        { id: 'seek', label: 'Ir al inicio', icon: '⏱', shortcutLabel: 'Doble clic' },
        { id: ContextMenuSeparator, label: '' },
        { id: 'remove', label: 'Quitar pausa', color: '#b42318' },
      ] }, (id) => this.run(() => {
        const target = this.drawings.target();
        if (id === 'seek') this.seek(item.start);
        else if (id === 'remove' && target) this.editor.removePause(target, item.id);
      }));
      return;
    }
    if (item?.kind === 'event') {
      this.contextMenu.open(x, y, { id: 'event', label: item.label, children: [
        { id: 'seek', label: 'Ir al inicio', icon: '⏱', shortcutLabel: 'Doble clic' },
        { id: ContextMenuSeparator, label: '' },
        ...saveAsClipMenuItems(this.coding, this.coding.selectedEventIds().length),
        { id: 'syncAll', label: 'Sincronizar eventos elegidos con la aguja' },
        { id: 'syncClicked', label: 'Sincronizar con la aguja a partir de este evento', disabled: this.coding.selectedEventIds().length < 2 },
        { id: ContextMenuSeparator, label: '' },
        { id: 'snapIn', label: 'Ajustar inicio a la aguja', shortcutLabel: key('snapIn') },
        { id: 'snapOut', label: 'Ajustar fin a la aguja', shortcutLabel: key('snapOut') },
        { id: 'alignIn', label: 'Alinear inicios con el primero', disabled: this.coding.selectedEventIds().length < 2 },
        { id: 'alignOut', label: 'Alinear fines con el primero', disabled: this.coding.selectedEventIds().length < 2 },
        { id: ContextMenuSeparator, label: '' },
        { id: 'delete', label: this.coding.selectedEventIds().length > 1 ? `Eliminar ${this.coding.selectedEventIds().length} eventos` : 'Eliminar evento', color: '#b42318', shortcutLabel: key('delete') },
      ] }, (id) => {
        const action = containerActionOfMenuId(id);
        if (action) void this.saveEvents(action);
        else if (id === 'delete') void this.deleteSelectedEvents(true);
        else this.run(() => this.eventAction(id, item));
      });
      return;
    }
    if (!item && track === 'event') {
      this.contextMenu.open(x, y, { id: 'coding', label: 'Secuencia de codificación', children: this.codingMenu(null) },
        (id) => void this.codeAction(id, null));
      return;
    }
    if (!item) {
      this.contextMenu.open(x, y, { id: 'timeline', label: 'Línea de tiempo', children: [
        { id: 'paste', label: 'Pegar aquí', shortcutLabel: key('paste') },
        { id: 'selectAll', label: 'Seleccionar todo', shortcutLabel: key('selectAll') },
        { id: 'deselect', label: 'Deseleccionar', shortcutLabel: key('deselect'), disabled: !this.drawings.selection().length },
        { id: ContextMenuSeparator, label: '' },
        { id: 'addPause', label: 'Añadir pausa aquí (5 s)', shortcutLabel: key('addPause') },
      ] }, (id) => void this.menuAction(id, time));
      return;
    }
    const selected = this.drawings.selectedItems();
    const many = selected.length > 1;
    const locked = selected.length > 0 && selected.every((doc) => !!doc.options?.['isLocked']?.checked);
    const menu: ContextMenuElement = { id: 'drawing', label: item.label, children: [
      { id: 'delete', label: many ? `Eliminar ${selected.length} dibujos` : 'Eliminar', color: '#b42318', shortcutLabel: key('delete') },
      { id: 'cut', label: 'Cortar', shortcutLabel: key('cut') },
      { id: 'copy', label: 'Copiar', shortcutLabel: key('copy') },
      { id: 'paste', label: 'Pegar', shortcutLabel: key('paste') },
      { id: 'duplicate', label: 'Duplicar', shortcutLabel: key('duplicate') },
      { id: 'rename', label: 'Renombrar…', disabled: many, shortcutLabel: key('rename') },
      { id: ContextMenuSeparator, label: '' },
      { id: 'group', label: 'Agrupar', disabled: !this.drawings.canGroup(), shortcutLabel: key('group') },
      { id: 'ungroup', label: 'Desagrupar', disabled: !this.drawings.canUngroup(), shortcutLabel: key('ungroup') },
      { id: 'locked', label: 'Bloqueado en el lienzo', checked: locked },
      ...(item.hasChildren ? [{ id: 'expand', label: item.expanded ? 'Plegar' : 'Desplegar' }] : []),
      { id: 'preset', label: 'Guardar como preset…' },
      { id: ContextMenuSeparator, label: '' },
      { id: 'snapIn', label: 'Ajustar inicio a la aguja', shortcutLabel: key('snapIn') },
      { id: 'snapOut', label: 'Ajustar fin a la aguja', shortcutLabel: key('snapOut') },
      { id: 'alignIn', label: 'Alinear inicios con el primero', disabled: !many },
      { id: 'alignOut', label: 'Alinear fines con el primero', disabled: !many },
      { id: ContextMenuSeparator, label: '' },
      { id: 'order', label: 'Orden', children: [
        { id: 'bringFront', label: 'Encima', icon: '↑', shortcutLabel: key('bringFront') },
        { id: 'sendBack', label: 'Debajo', icon: '↓', shortcutLabel: key('sendBack') },
      ] },
    ] };
    this.contextMenu.open(x, y, menu, (id) => void this.menuAction(id, time, item, locked));
  }

  /** Opciones sobre la secuencia de codificación; con `lane` también las del código. */
  private codingMenu(lane: TimelineLane | null): ContextMenuElement[] {
    const codes = this.coding.codes();
    const selected = this.coding.selectedCodeIds();
    const many = selected.length > 1;
    return [
      ...(lane ? [
        { id: 'rename', label: 'Renombrar…', disabled: many, shortcutLabel: timelineShortcutLabel('rename') },
        { id: 'duplicate', label: many ? `Duplicar ${selected.length} códigos` : 'Duplicar', shortcutLabel: timelineShortcutLabel('duplicate') },
        { id: 'delete', label: many ? `Eliminar ${selected.length} códigos` : 'Eliminar', color: '#b42318', shortcutLabel: timelineShortcutLabel('delete') },
        { id: ContextMenuSeparator, label: '' },
        { id: 'new-above', label: 'Código nuevo arriba' },
        { id: 'new-below', label: 'Código nuevo abajo' },
        { id: 'move', label: 'Mover', disabled: codes.length < 2, children: [
          { id: 'move-top', label: 'Al principio' },
          { id: 'move-bottom', label: 'Al final' },
        ] },
      ] : [{ id: 'new-element', label: 'Código nuevo' }]),
      { id: ContextMenuSeparator, label: '' },
      { id: 'sort', label: 'Ordenar códigos', disabled: codes.length < 2, children: [
        { id: 'sort-a-z', label: 'Alfabéticamente (A-Z)' },
        { id: 'sort-z-a', label: 'Alfabéticamente (Z-A)' },
        { id: 'sort-events', label: 'Por número de eventos (más primero)' },
        { id: 'sort-events-reverse', label: 'Por número de eventos (menos primero)' },
        { id: 'sort-color', label: 'Por color' },
        { id: 'sort-color-reverse', label: 'Por color (al revés)' },
        { id: ContextMenuSeparator, label: '' },
        { id: 'sort-reset', label: 'Orden original' },
      ] },
      { id: 'toggle-view-empty-codes', label: 'Ocultar códigos vacíos', checked: this.hideEmptyCodes() },
      { id: ContextMenuSeparator, label: '' },
      { id: 'load-template', label: 'Cargar plantilla…' },
      { id: 'save-template', label: 'Guardar plantilla…', disabled: !codes.length },
      { id: ContextMenuSeparator, label: '' },
      { id: 'export-as-xml', label: 'Exportar como XML…', disabled: !codes.length },
      { id: 'export-as-csv', label: 'Exportar como CSV…', disabled: !codes.length },
    ];
  }

  protected openLaneMenu({ lane, x, y }: TimelineLaneMenuEvent): void {
    this.contextMenu.open(x, y, { id: 'code', label: lane.label, children: this.codingMenu(lane) }, (id) => void this.codeAction(id, lane));
  }

  private async codeAction(id: string, lane: TimelineLane | null): Promise<void> {
    const codes = this.coding.codes();
    const selected = this.coding.selectedCodeIds();
    const index = lane ? codes.findIndex((code) => code._id === lane.id) : -1;
    const askName = async (title: string, name: string): Promise<string | null> => {
      const data: RenamePopupData = { title, name };
      const result = await this.popups.showComponentPopup<string>(ComponentPopupType.Rename, data);
      return result.actionType === 'ok' && result.returnData?.trim() ? result.returnData.trim() : null;
    };
    switch (id) {
      case 'new-element':
      case 'new-above':
      case 'new-below': {
        const name = await askName('Código nuevo', '');
        if (!name) return;
        return this.run(() => { this.coding.selectCodes([this.coding.addCodeAt(name, id === 'new-element' || index < 0 ? null : id === 'new-above' ? index : index + 1)]); });
      }
      case 'rename': {
        const code = codes.find((item) => item._id === (lane?.id ?? selected[0]));
        const name = code ? await askName('Renombrar código', code.name) : null;
        if (code && name) this.run(() => this.coding.renameCode(code._id, name));
        return;
      }
      case 'duplicate': return this.run(() => { this.coding.selectCodes(this.coding.duplicateCodes()); });
      case 'delete': {
        if ((await this.popups.showActionPopup(ActionPopupType.ConfirmDeleteElement)).actionType !== 'ok') return;
        return this.run(() => void this.coding.removeCodes());
      }
      case 'move-top': return this.run(() => this.coding.moveCodes(selected, 'top'));
      case 'move-bottom': return this.run(() => this.coding.moveCodes(selected, 'bottom'));
      case 'sort-a-z': return this.run(() => this.coding.sortCodes('name', 'asc'));
      case 'sort-z-a': return this.run(() => this.coding.sortCodes('name', 'desc'));
      case 'sort-events': return this.run(() => this.coding.sortCodes('events', 'desc'));
      case 'sort-events-reverse': return this.run(() => this.coding.sortCodes('events', 'asc'));
      case 'sort-color': return this.run(() => this.coding.sortCodes('color', 'asc'));
      case 'sort-color-reverse': return this.run(() => this.coding.sortCodes('color', 'desc'));
      case 'sort-reset': return this.run(() => this.coding.resetCodeOrder());
      case 'toggle-view-empty-codes': this.hideEmptyCodes.update((value) => !value); return;
      case 'load-template':
      case 'save-template':
      case 'export-as-xml':
      case 'export-as-csv': return this.fileAction(id);
    }
  }

  /** Plantillas y exportaciones: piden el archivo y avisan el resultado en la barra de estado. */
  private async fileAction(id: string): Promise<void> {
    const name = this.codingTitle() || 'codificacion';
    try {
      let message: string | null = null;
      if (id === 'load-template') {
        const path = await this.dialogs.showOpenDialog('Cargar plantilla de códigos', [{ name: 'Plantilla de códigos', extensions: [CodingTemplateExtension] }]);
        if (path) { const added = await this.coding.importTemplate(path); message = added ? `Plantilla cargada: ${added} elemento${added === 1 ? '' : 's'} nuevo${added === 1 ? '' : 's'}` : 'La plantilla no traía nada nuevo'; }
      } else if (id === 'save-template') {
        const path = await this.dialogs.showSaveDialog('Guardar plantilla de códigos', [{ name: 'Plantilla de códigos', extensions: [CodingTemplateExtension] }], `${name}.${CodingTemplateExtension}`);
        if (path) { const codes = await this.coding.exportTemplate(path); message = `Plantilla guardada con ${codes} código${codes === 1 ? '' : 's'}`; }
      } else if (id === 'export-as-xml') {
        const path = await this.dialogs.showSaveDialog('Exportar como XML', [{ name: 'XML', extensions: ['xml'] }], `${name}.xml`);
        if (path) { const events = await this.coding.exportXml(path); message = `XML exportado con ${events} evento${events === 1 ? '' : 's'}`; }
      } else {
        const path = await this.dialogs.showSaveDialog('Exportar como CSV', [{ name: 'CSV', extensions: ['csv'] }], `${name}.csv`);
        if (path) { const events = await this.coding.exportCsv(path); message = `CSV exportado con ${events} evento${events === 1 ? '' : 's'}`; }
      }
      this.error.set('');
      if (message) flashStatus(this.statusBar, message, 5000);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected openStripMenu({ strip, x, y }: { strip: TimelineStrip; x: number; y: number }): void {
    if (strip.id === 'chroma') {
      this.contextMenu.open(x, y, { id: 'chroma', label: 'Croma', children: [
        { id: 'settings', label: 'Ir a ajustes de croma', disabled: !this.media() },
      ] }, (id) => { if (id === 'settings') this.layout.reveal('canvas-options'); });
      return;
    }
    // Lo mismo que ofrece Metrica, deshabilitado hasta que llegue el tracking automático.
    const soon = 'próximamente';
    const children = strip.id === 'field-tracking'
      ? [{ id: 'manual', label: 'Tracking de campo manual', disabled: true, shortcutLabel: soon },
        { id: 'improve', label: 'Mejorar este cuadro', disabled: true, shortcutLabel: soon },
        { id: 'auto', label: 'Tracking de campo automático', disabled: true, shortcutLabel: soon },
        { id: ContextMenuSeparator, label: '' },
        { id: 'hint', label: 'Mostrar guía del tracking de campo', disabled: true }]
      : strip.id === 'player-tracking'
        ? [{ id: 'auto', label: 'Iniciar tracking de jugadores', disabled: true, shortcutLabel: soon },
          { id: ContextMenuSeparator, label: '' },
          { id: 'hint', label: 'Mostrar guía del tracking de jugadores', disabled: true }]
        : [{ id: 'auto', label: 'Procesar el clip completo', disabled: true, shortcutLabel: soon }];
    this.contextMenu.open(x, y, { id: strip.id, label: strip.label, children }, () => undefined);
  }

  protected runCommand(command: TimelineCommand): void {
    void this.menuAction(command, this.time(), null, false, true);
  }

  private async menuAction(id: string, time: number, item: TimelineItem | null = null, locked = false, fromKeyboard = false): Promise<void> {
    if (this.eventCommand(id) || this.codeCommand(id)) return;
    const target = this.drawings.target();
    if (!target) return;
    const ids = this.drawings.selection();
    switch (id) {
      // Con el teclado, en la aguja; desde el menú, donde se hizo clic.
      case 'addPause': return this.run(() => void this.editor.addPause(target, fromKeyboard ? this.time() : time));
      case 'delete': {
        if (!ids.length) return;
        // Con el teclado se borra directo (se puede deshacer), como en el lienzo; desde el menú se confirma, como en la lista.
        if (!fromKeyboard && (await this.popups.showActionPopup(ActionPopupType.ConfirmDeleteElement)).actionType !== 'ok') return;
        return this.run(() => this.drawings.remove());
      }
      case 'cut': return this.run(() => { if (ids.length && this.drawings.copy()) this.drawings.remove(); });
      case 'copy': return this.run(() => void this.drawings.copy());
      // Pegar desde el menú va al tiempo donde se hizo clic; con el teclado, a la aguja.
      case 'paste': return this.run(() => { if (!fromKeyboard) this.seek(time); this.drawings.paste(); });
      case 'duplicate': return this.run(() => { if (ids.length) this.drawings.duplicate(); });
      case 'selectAll': return this.drawings.select(this.drawings.items().filter((doc) => doc.options?.['isSelectable']?.checked !== false).map((doc) => doc._id));
      case 'deselect': return this.drawings.select([]);
      case 'group': return this.run(() => { if (this.drawings.canGroup()) this.drawings.group(); });
      case 'ungroup': return this.run(() => { if (this.drawings.canUngroup()) this.drawings.ungroup(); });
      case 'locked': return this.run(() => ids.forEach((doc) => this.editor.setLocked(target, doc, !locked)));
      case 'expand': if (item) this.toggleExpand(item); return;
      case 'bringFront':
      case 'sendBack': return this.run(() => ids.forEach((doc) => this.editor.moveOrder(target, doc, id === 'bringFront' ? 'up' : 'down')));
      case 'snapIn': return this.run(() => { if (ids.length) this.editor.setEdges(target, ids, this.time(), null); });
      case 'snapOut': return this.run(() => { if (ids.length) this.editor.setEdges(target, ids, null, this.time()); });
      case 'alignIn':
      case 'alignOut': {
        // Como Metrica: la referencia es el primero de la selección.
        const first = this.drawings.items().find((doc) => doc._id === ids[0]);
        if (!first || ids.length < 2) return;
        return this.run(() => this.editor.setEdges(target, ids, id === 'alignIn' ? first.startTime : null, id === 'alignOut' ? first.endTime : null));
      }
      case 'rename': {
        const doc = ids.length === 1 ? this.drawings.selectedItems()[0] : null;
        if (!doc) return;
        const data: RenamePopupData = { title: 'Renombrar dibujo', name: doc.name };
        const result = await this.popups.showComponentPopup<string>(ComponentPopupType.Rename, data);
        if (result.actionType === 'ok' && result.returnData?.trim()) this.run(() => this.editor.rename(target, doc._id, result.returnData!));
        return;
      }
      case 'preset': {
        const docs = this.drawings.selectedItems();
        if (!docs.length) return;
        const data: RenamePopupData = { title: 'Guardar como preset', name: docs.length === 1 ? docs[0].name : 'Visualización' };
        const result = await this.popups.showComponentPopup<string>(ComponentPopupType.Rename, data);
        if (result.actionType !== 'ok' || !result.returnData?.trim()) return;
        // El preset lleva también los hijos de los grupos elegidos.
        const all = this.drawings.items();
        const chosen = new Set(docs.map((doc) => doc._id));
        let grew = true;
        while (grew) {
          grew = false;
          for (const doc of all) if (doc.parentId && chosen.has(doc.parentId) && !chosen.has(doc._id)) { chosen.add(doc._id); grew = true; }
        }
        return this.run(() => void this.visualizations.savePreset(result.returnData!.trim(), all.filter((doc) => chosen.has(doc._id))));
      }
    }
  }

  /** Elimina los eventos elegidos (desde el menú se confirma; con la tecla, directo y se puede deshacer). */
  private async deleteSelectedEvents(confirm: boolean): Promise<void> {
    const ids = this.coding.selectedEventIds();
    if (!ids.length) return;
    if (confirm && (await this.popups.showActionPopup(ActionPopupType.ConfirmDeleteElement)).actionType !== 'ok') return;
    this.run(() => void this.coding.removeEvents(ids));
  }

  /** Atajos con eventos elegidos: eliminar, ajustar a la aguja y alinear actúan sobre ellos. */
  private eventCommand(command: string): boolean {
    const ids = this.coding.selectedEventIds();
    if (!ids.length || this.drawings.selection().length) return false;
    const now = Math.round(this.time());
    switch (command) {
      case 'delete': void this.deleteSelectedEvents(false); return true;
      case 'snapIn': this.run(() => void this.coding.setEventsEdges(ids, now, null)); return true;
      case 'snapOut': this.run(() => void this.coding.setEventsEdges(ids, null, now)); return true;
      default: return false;
    }
  }

  /** Con códigos elegidos (y nada más): F2 renombra, Ctrl+D duplica, Supr elimina. */
  private codeCommand(command: string): boolean {
    if (!this.coding.selectedCodeIds().length || this.coding.selectedEventIds().length || this.drawings.selection().length) return false;
    if (command !== 'rename' && command !== 'duplicate' && command !== 'delete') return false;
    void this.codeAction(command, null);
    return true;
  }

  private eventAction(id: string, item: TimelineItem): void {
    const now = Math.round(this.time());
    const ids = this.coding.selectedEventIds();
    const first = this.coding.events().find((event) => event._id === ids[0]);
    if (id === 'syncAll') this.coding.syncEventsToTime(now);
    else if (id === 'syncClicked') this.coding.syncEventsToTime(now, item.id);
    else if (id === 'alignIn' && first) this.coding.setEventsEdges(ids, first.startTime, null);
    else if (id === 'alignOut' && first) this.coding.setEventsEdges(ids, null, first.endTime);
    else if (id === 'seek') this.seek(item.start);
    else if (id === 'snapIn') {
      if (now >= item.end) throw new Error('La aguja está después del fin del evento');
      this.coding.setEventInterval(item.id, now, item.end);
    } else if (id === 'snapOut') {
      if (now <= item.start) throw new Error('La aguja está antes del inicio del evento');
      this.coding.setEventInterval(item.id, item.start, now);
    }
  }

  private run(action: () => void): void {
    try {
      action();
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected toggleExpand(item: TimelineItem): void {
    const next = new Set(this.expanded());
    if (next.has(item.id)) next.delete(item.id); else next.add(item.id);
    this.expanded.set(next);
  }

  /** Shift+clic: suma o quita la barra de la selección (dibujos con dibujos, eventos con eventos). */
  protected toggle(item: TimelineItem): void {
    if (item.kind === 'event') {
      const events = this.coding.selectedEventIds();
      this.drawings.select([]);
      return this.coding.selectEvents(events.includes(item.id) ? events.filter((id) => id !== item.id) : [...events, item.id]);
    }
    if (item.kind !== 'drawing') return this.choose(item);
    this.coding.selectEvents([]);
    const selection = this.drawings.selection();
    this.drawings.select(selection.includes(item.id) ? selection.filter((id) => id !== item.id) : [...selection, item.id]);
  }

  /** Mover varias barras: los dibujos en un solo paso de deshacer. */
  protected editMany(edits: TimelineIntervalEdit[]): void {
    try {
      const target = this.drawings.target();
      const drawings = edits.filter((edit) => edit.item.kind === 'drawing');
      if (drawings.length) {
        if (!target) throw new Error('No hay una secuencia de dibujos abierta');
        this.editor.updateIntervals(target, drawings.map(({ item, start, end }) => ({ id: item.id, ...this.clip(start, end) })), true);
      }
      for (const { item, start, end } of edits.filter((edit) => edit.item.kind === 'event')) {
        const clipped = this.clip(start, end);
        this.coding.setEventInterval(item.id, clipped.startTime, clipped.endTime);
      }
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  private clip(start: number, end: number): { startTime: number; endTime: number } {
    const lower = this.range().start;
    const upper = this.range().end;
    const startTime = Math.max(lower, Math.min(upper - 1, Math.round(start)));
    return { startTime, endTime: Math.max(startTime + 1, Math.min(upper, Math.round(end))) };
  }

  protected edit({ item, start, end }: TimelineIntervalEdit): void {
    try {
      const lower = this.range().start;
      const upper = this.range().end;
      const clippedStart = Math.max(lower, Math.min(upper - 1, Math.round(start)));
      const clippedEnd = Math.max(clippedStart + 1, Math.min(upper, Math.round(end)));
      if (item.kind === 'event') this.coding.setEventInterval(item.id, clippedStart, clippedEnd);
      else {
        const target = this.drawings.target();
        if (!target) throw new Error('No hay una secuencia de dibujos abierta');
        this.editor.updateIntervals(target, [{ id: item.id, startTime: clippedStart, endTime: clippedEnd }], true);
      }
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }
}
