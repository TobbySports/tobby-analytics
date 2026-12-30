import { MessageComponent } from './shared/ui/message.component';
import { IconComponent } from './shared/ui/icon.component';
import { AnalysisPacingService } from './core/services/analysis-pacing.service';
import { ClipRecorderService } from './core/services/recording/clip-recorder.service';
import { Component, computed, effect, inject, Injector, OnDestroy, OnInit, signal, untracked } from '@angular/core';
import { LiveCaptureService } from './core/services/capture/live-capture.service';
import { LiveClockService } from './core/services/capture/live-clock.service';
import { FormsModule } from '@angular/forms';
import { ComponentType } from './core/models/flexible-layout/component-type.model';
import { DatabaseType } from './core/models/database/database-type.model';
import { TimelineType } from './core/models/database/timeline.model';
import { CodingService } from './core/services/coding/coding.service';
import { DuplicateCodingImportError } from './core/services/coding/coding-import';
import { FileDialogService } from './core/services/file-dialog.service';
import { LanguageService } from './core/services/language.service';
import { LocalStorageService } from './core/services/local-storage/local-storage.service';
import { OrganizerService } from './core/services/organizer/organizer.service';
import type { WorkspaceDatabases } from './core/services/database/workspace-databases';
import { DatabaseService } from './core/services/database/database-service/database.service';
import { UndoRedoService } from './core/services/undo-redo.service';
import { PlaybackKind } from './core/services/organizer/organizer-bridges';
import { MetaPlaybackService } from './core/services/playback/meta-playback.service';
import { ShortcutService } from './core/services/shortcut.service';
import { GeneralShortcutAction, WorkspaceShortcutAction } from './core/models/shortcuts/shortcut-actions.model';
import { Scope } from './core/models/shortcuts/shortcut.model';
import { CodingPadComponent } from './features/coding-pad/coding-pad.component';
import { PlaybackPanelComponent } from './features/playback/playback-panel.component';
import { ExplorerComponent } from './features/explorer/explorer.component';
import { ExplorerService } from './features/explorer/core/explorer.service';
import { ExplorerImportService } from './features/explorer/explorer-import.service';
import { ElementSettingsComponent } from './features/playback/element-settings/element-settings.component';
import { AnnotationListComponent } from './features/playback/annotation-list.component';
import { CanvasOptionsComponent } from './features/playback/canvas-options.component';
import { VisualizationPanelComponent } from './features/visualizations/visualization-panel.component';
import { HeaderMenusComponent } from './features/layout/header-menus.component';
import { HeaderNoticesComponent } from './features/layout/header-notices.component';
import { FlexibleLayoutComponent, LayoutPanelDirective } from './features/layout/flexible-layout.component';
import { ExportPanelComponent } from './features/export/export-panel.component';
import { MenuBarService, type MenuBarActions } from './core/services/menu-bar/menu-bar.service';
import { NewFeaturesService } from './core/services/new-features/new-features.service';
import { CapturePanelComponent } from './features/capture/capture-panel.component';
import { CommunicationPanelComponent } from './features/communication/communication-panel.component';
import { CodingEventsTableComponent, type MergeEventsOptions } from './features/coding-events/coding-events-table.component';
import { TimelinePanelComponent } from './features/timeline/timeline-panel.component';
import { OrganizerPanelComponent } from './features/organizer/organizer-panel.component';
import { formatSequenceTime } from './core/utils/time.utils';
import { BlockingPopupComponent, type BlockingProgressData } from './core/components/blocking-popup/blocking-popup.component';
import type { BlockingPopupService } from './core/services/blocking-popup.service';
import { ContextMenuSeparator, ContextMenuService } from './core/services/context-menu.service';
import { ContextMenuComponent } from './core/components/context-menu/context-menu.component';
import { NotificationsCenterComponent } from './core/components/notifications-center/notifications-center.component';
import { StatusNoteComponent } from './core/components/status-note/status-note.component';
import { StatusBarService } from './core/services/status-bar.service';
import { filter, map, takeWhile } from 'rxjs';
import { VideoExtensions } from './core/constants/app.constants';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { DrawingSessionService } from './core/services/rendering/drawing-session.service';
import { invoke, isTauri } from '@tauri-apps/api/core';
import type { ExportJobOrigin } from './core/services/export/export-video.service';
import { FlexibleLayoutService } from './core/services/flexible-layout.service';
import { NotificationsCenterService, classifyDiskError } from './core/services/notifications-center.service';
import { NotificationType } from './core/components/notifications-center/notification-center.model';
import { errorText } from './core/utils/describe-error';
import { displayNotificationFromError } from './core/services/notifications-center.utils';
import { closeSafely } from './core/utils/safe-close.utils';
import { openProjectInTabs, projectTabAfterClose, type ProjectTab } from './project-tabs.utils';
import { ShowcaseService } from './core/services/showcase.service';
import { StartupComponent } from './features/startup/startup.component';
import { ExportContainerDialogComponent } from './features/export/export-container-dialog.component';
import type { WorkspaceInfo } from './core/utils/workspace.utils';
import type { Subscription } from 'rxjs';
import { CodingStreamService } from './core/services/communication/coding-stream.service';

@Component({ imports: [MessageComponent, IconComponent, HeaderMenusComponent, FormsModule, PlaybackPanelComponent, CodingPadComponent, FlexibleLayoutComponent, LayoutPanelDirective, AnnotationListComponent, ElementSettingsComponent, VisualizationPanelComponent, CanvasOptionsComponent, ExportPanelComponent, CapturePanelComponent, CommunicationPanelComponent, BlockingPopupComponent, ContextMenuComponent, NotificationsCenterComponent, StatusNoteComponent, HeaderNoticesComponent, CodingEventsTableComponent, TimelinePanelComponent, OrganizerPanelComponent, ExplorerComponent, StartupComponent, ExportContainerDialogComponent], selector: 'app-root', styleUrl: './app.css', templateUrl: './app.html' })
export class App implements OnInit, OnDestroy {
  protected readonly formatTime = (ms: number) => formatSequenceTime(ms, 2);
  protected readonly coding = inject(CodingService);
  protected readonly history = inject(UndoRedoService);
  private readonly organizer = inject(OrganizerService);
  private readonly databases = inject(DatabaseService);
  private readonly injector = inject(Injector);
  private readonly dialogs = inject(FileDialogService);
  private readonly storage = inject(LocalStorageService);
  private readonly language = inject(LanguageService);
  private readonly playbacks = inject(MetaPlaybackService);
  private readonly shortcuts = inject(ShortcutService);
  private readonly menuBar = inject(MenuBarService);
  private readonly contextMenu = inject(ContextMenuService);
  protected readonly showcase = inject(ShowcaseService);
  protected readonly layout = inject(FlexibleLayoutService);
  private readonly notifications = inject(NotificationsCenterService);
  protected readonly explorer = inject(ExplorerService);
  protected readonly live = inject(LiveCaptureService);
  /** Codificación en vivo con los celulares de la sala local (se crea al arrancar). */
  private readonly codingStream = inject(CodingStreamService);
  /** Solo para que exista: lleva el reproductor de codificación al reloj de Live. */
  private readonly liveClock = inject(LiveClockService);
  /**
   * La secuencia de Live se abre sola: la preparada al abrir la fuente (como «01» en la
   * referencia) y la que se graba. La codificación marca sobre ella.
   */
  private readonly openLiveTimeline = effect(() => {
    const recording = this.live.timelineId();
    const prepared = this.live.preparedTimelineId();
    // Al grabar se vuelve a abrir aunque ya estuviera abierta: la preparada cambió de nombre y de archivo.
    if (recording) untracked(() => void this.select(recording));
    else if (prepared && prepared !== untracked(() => this.coding.timeline()?._id)) untracked(() => void this.select(prepared));
  });
  protected readonly news = inject(NewFeaturesService);
  private readonly nativeMenu = effect(() => this.menuBar.setVisible(!this.layout.studio.enabled()));
  protected readonly integrated = signal(false);
  private readonly windowFrame = effect(() => {
    if (!isTauri() || !/Windows/i.test(navigator.userAgent)) return;
    const win = getCurrentWindow();
    if (win.label !== 'main') return;
    const studio = this.layout.studio.enabled();
    void win.setDecorations(!studio).then(() => this.integrated.set(studio))
      .catch(error => console.warn('Se conserva el marco actual de Windows', error));
  });

  protected windowAction(action: 'minimize' | 'toggleMaximize' | 'close'): void {
    void getCurrentWindow()[action]();
  }

  protected dragHeader(event: MouseEvent): void {
    if (!this.integrated() || event.button !== 0 || !(event.target instanceof Element)) return;
    if (!event.target.matches('header, header > nav, header > h1')) return;
    event.preventDefault();
    if (event.detail === 2) this.windowAction('toggleMaximize');
    else void getCurrentWindow().startDragging();
  }
  /** Reproductor de codificacion: el tiempo de los eventos sale de aca. */
  protected readonly playback = this.playbacks.getOrCreateFocusedPlaybackByType(PlaybackKind.Coding);
  /**
   * Si el reproductor cambia de secuencia por otra vía (elemento anterior/siguiente,
   * también desde la segunda pantalla), la codificación la sigue como al abrirla.
   */
  private readonly followPlaybackTimeline = this.playbacks.getBridge(this.playback.id)?.workspaceTimeline$.subscribe((target) => {
    const timeline = target?.timeline ?? null;
    if ((timeline?._id ?? null) !== (this.coding.timeline()?._id ?? null)) this.coding.selectTimeline(timeline);
  });
  protected readonly workspace = signal<WorkspaceDatabases | null>(null);
  /** Pestañas de proyecto, como los organizadores de la referencia (una puede quedar sin proyecto). */
  protected readonly projectTabs = signal<readonly ProjectTab<WorkspaceDatabases>[]>([]);
  protected readonly activeTabKey = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly status = signal('');
  /** Con una secuencia abierta, el estudio ocupa toda la ventana. */
  protected readonly working = computed(() => this.layout.studio.enabled() && !!this.workspace() && !!this.coding.timeline());
  private readonly followDrawing = effect(() => {
    const studio = this.layout.studio;
    if (!this.working() || !studio.inspector()) return;
    const selected = this.injector.get(DrawingSessionService).selection().length > 0;
    // Abrir el catálogo a propósito con una selección debe seguir siendo posible.
    const panel = selected ? untracked(studio.active) : studio.active();
    if (!selected && panel === 'inspector') untracked(() => studio.reveal('presets'));
    if (selected && panel === 'presets') untracked(() => studio.reveal('inspector'));
  });
  private readonly notes = inject(StatusBarService);
  private readonly pacing = inject(AnalysisPacingService);
  /** Trabajando, lo que pasó sale como aviso; en las pantallas de inicio queda escrito en la página. */
  private readonly statusNote = effect(() => {
    const text = this.status();
    if (text && this.working()) this.notes.setMessage('app', text);
  });
  protected readonly startupReady = signal(false);
  protected readonly recentWorkspaces = signal<readonly WorkspaceInfo[]>([]);
  protected readonly repairCandidate = signal<string | null>(null);
  protected readonly repairBackup = signal<{ path: string; suffix: string } | null>(null);
  protected readonly pendingImportPath = signal<string | null>(null);
  private initialized = false;
  private initialization: Promise<void> | null = null;
  private recentWorkspacesSubscription: Subscription | null = null;
  private readonly activeTimelineByWorkspace = new Map<string, string>();
  private readonly databaseRepairs = this.databases.repaired$.subscribe(({ workspaceName, backupSuffix, discarded }) => this.notifications.addNotification({
    type: NotificationType.Warning, title: 'Proyecto reparado con pérdidas',
    description: [`${workspaceName}: ${discarded === 1 ? 'un elemento estaba dañado y no se pudo rescatar' : `${discarded} elementos estaban dañados y no se pudieron rescatar`}. La base anterior quedó guardada en «databases/documents-backup${backupSuffix}.sqlite3».`],
  }));
  private readonly databaseErrors = this.databases.errors$.subscribe((error) => displayNotificationFromError(this.notifications, error, true));
  private unlistenFileDrop: (() => void) | null = null;
  private unlistenCloseRequest: (() => void) | null = null;
  private closingWindow = false;

  /** Lo que hacen los menús, tanto el de la ventana como los de la cabecera. */
  protected readonly menuActions: MenuBarActions = {
    newWorkspace: () => void this.run(() => this.open(true)),
    newWorkspaceInNewTab: () => void this.run(() => this.open(true, null, true)),
    openWorkspace: () => void this.run(() => this.open(false)),
    openWorkspaceInNewTab: () => void this.run(() => this.open(false, null, true)),
    closeWorkspace: () => void this.run(() => this.closeActiveProject()),
    closeTab: () => void this.run(() => this.closeActiveTab()),
    // Como la referencia: sin proyecto, se avisa que hace falta uno.
    addVideo: () => { if (this.workspace()) void this.run(() => this.newTimeline(true)); else this.notifications.notify('workspaceRequired', NotificationType.Warning); },
    addCodingSequence: () => { if (this.workspace()) void this.run(() => this.newTimeline(false)); else this.notifications.notify('workspaceRequired', NotificationType.Warning); },
    importCodingEvents: () => { if (this.workspace()) void this.run(() => this.importEvents()); else this.notifications.notify('workspaceRequired', NotificationType.Warning); },
    backupPreferences: () => void this.run(() => this.backupPreferences()),
    restorePreferences: () => void this.run(() => this.restorePreferences()),
    undo: () => { if (this.workspace()) void this.run(() => this.history.undo()); },
    redo: () => { if (this.workspace()) void this.run(() => this.history.redo()); },
    edit: (command) => this.dispatchEditCommand(command),
    showNews: () => this.news.show(),
    openExplorer: () => this.openExplorer(),
    openShowcase: () => this.showcase.requestStart(),
    getShowcaseLayout: () => this.showcase.layoutPosition(),
    setShowcaseLayout: (value) => this.showcase.setLayoutPosition(value),
    getShowcaseTouch: () => this.showcase.touchMode(),
    setShowcaseTouch: (value) => this.showcase.setTouchMode(value),
    getShowcaseAutoAdvance: () => this.showcase.autoAdvance(),
    setShowcaseAutoAdvance: (value) => this.showcase.setAutoAdvance(value),
    getShowcaseAutoPlayPauses: () => this.showcase.autoPlayPauses(),
    setShowcaseAutoPlayPauses: (value) => this.showcase.setAutoPlayPauses(value),
    getShowcasePlayerTracks: () => this.showcase.showPlayerTracks(),
    setShowcasePlayerTracks: (value) => this.showcase.setShowPlayerTracks(value),
    getShowcaseAutoClear: () => this.showcase.autoClearAnnotations(),
    setShowcaseAutoClear: (value) => this.showcase.setAutoClearAnnotations(value),
  };

  ngOnInit(): void {
    this.pacing.start();
    if (isTauri()) {
      void this.initialize().catch((error) => this.status.set(errorText(`No se pudo preparar Tobby: ${String(error)}`))).finally(() => this.startupReady.set(true));
      void getCurrentWindow().onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type !== 'drop') return;
        // Con el Explorador a la vista, lo soltado es para él (como la referencia).
        if (this.explorer.isOpen() && !this.explorer.minimized()) void this.injector.get(ExplorerImportService).handle(payload.paths);
        else void this.run(() => this.importDroppedFiles(payload.paths, this.dropFolderAt(payload.position)));
      }).then((unlisten) => { this.unlistenFileDrop = unlisten; }).catch(() => undefined);
      // Al cerrar la app con la sesión del Explorador modificada, se pregunta antes (como al
      // cerrar el Explorador): antes los cambios se perdían sin aviso.
      void getCurrentWindow().onCloseRequested(async (event) => {
        event.preventDefault();
        await this.closeWindow();
      }).then((unlisten) => { this.unlistenCloseRequest = unlisten; }).catch(() => undefined);
    } else this.startupReady.set(true);
    void this.menuBar.setup(this.menuActions).catch((error) => this.status.set(errorText(`No se pudo abrir el menú: ${String(error)}`)));
  }

  ngOnDestroy(): void {
    this.unlistenFileDrop?.();
    this.unlistenCloseRequest?.();
    this.pacing.stop();
    this.followPlaybackTimeline?.unsubscribe();
    this.databaseErrors.unsubscribe();
    this.databaseRepairs.unsubscribe();
    this.recentWorkspacesSubscription?.unsubscribe();
    void this.menuBar.tearDown();
  }

  /** Cierra la app cuando todo quedó en disco; si no se pudo, avisa y deja elegir. */
  private async closeWindow(): Promise<void> {
    if (this.closingWindow) return;
    this.closingWindow = true;
    try {
      const result = await closeSafely({
        confirmExit: async () => {
          const { ExplorerFlowsService } = await import('./features/explorer/explorer-flows.service');
          return (await this.injector.get(ExplorerFlowsService).confirmExit()) && (await this.stopRunningWork());
        },
        save: () => Promise.all([this.databases.flush(), this.storage.flush()]),
        onSaveError: (error) => displayNotificationFromError(this.notifications, error, true),
        confirmDiscard: () => this._confirm('close-without-saving'),
        // Ya está todo en disco: si Tauri no puede cerrar la ventana, se termina la app.
        destroy: () => getCurrentWindow().destroy().catch(() => invoke<void>('quit_now')),
      });
      if (result === 'unsaved') this.status.set('No se pudo guardar. El proyecto sigue abierto y se reintenta cada pocos segundos.');
    } catch (error) {
      this.status.set(errorText(`No se pudo cerrar la ventana: ${String(error)}`));
    } finally {
      this.closingWindow = false;
    }
  }

  /** Con algo en marcha, dice qué y pregunta. Al aceptar lo detiene, para no dejar un vídeo a medias. */
  private async stopRunningWork(): Promise<boolean> {
    const { RunningWorkService } = await import('./core/services/running-work.service');
    const work = this.injector.get(RunningWorkService);
    const running = work.describe();
    if (!running.length) return true;
    const { service, model } = await this._popups();
    const question = 'play.popups.closeWhileWorking.question';
    const answer = await service.showActionPopup(model.ActionPopupType.CloseWhileWorking, { descriptions: [...running, question] });
    if (answer.actionType !== 'ok') return false;
    this.status.set('Deteniendo lo que estaba en marcha…');
    await work.stop();
    return true;
  }

  /** El nombre del proyecto, en la cabecera: los últimos abiertos y lo que se hace con el proyecto. */
  protected openProjectMenu(event: MouseEvent): void {
    const current = this.workspace()?.path;
    const recents = this.recentWorkspaces().slice(0, 8);
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.contextMenu.open(rect.left, rect.bottom + 4, { id: 'project', label: '', children: [
      ...recents.map((recent, index) => ({ id: `recent-${index}`, label: recent.name, tooltip: recent.path, checked: recent.path === current })),
      { id: ContextMenuSeparator, label: '' },
      { id: 'open', label: 'Abrir otro proyecto…', shortcut: WorkspaceShortcutAction.OpenWorkspace },
      { id: 'new', label: 'Crear proyecto…', shortcut: WorkspaceShortcutAction.NewWorkspace },
      { id: ContextMenuSeparator, label: '' },
      { id: 'close', label: 'Cerrar proyecto' },
    ] }, (id) => {
      const recent = recents[Number(id.replace('recent-', ''))];
      if (id === 'open' || id === 'new') void this.run(() => this.open(id === 'new'));
      else if (id === 'close') void this.run(() => this.closeActiveProject());
      else if (recent && recent.path !== current) void this.run(() => this.open(false, recent.path));
    });
  }

  /**
   * «Abrir Explorador» (Ctrl+Alt+E), como la referencia: lo abre con el proyecto
   * activo ya cargado; si estaba minimizado, lo vuelve a mostrar.
   */
  protected openExplorer(): void {
    if (this.explorer.isOpen()) {
      this.explorer.minimized.set(false);
      return;
    }
    void this.explorer.open(this.workspace()?.path ?? null);
  }

  /**
   * El menú nativo vive fuera del DOM. Reenvía la operación como el mismo
   * atajo que usan la línea de tiempo, el organizador y el lienzo, de modo
   * que actúa sobre el panel que conserva el foco/puntero y no duplica sus
   * reglas de selección, portapapeles ni deshacer.
   */
  private dispatchEditCommand(command: 'cut' | 'copy' | 'paste' | 'duplicate' | 'selectAll' | 'delete'): void {
    const active = document.activeElement as HTMLElement | null;
    // En un campo de texto, la operación del navegador (una tecla sintética no escribe ni pega).
    const editable = active && (active.isContentEditable || active.matches('textarea, input:not([type=range], [type=checkbox], [type=radio], [type=color], [type=button])'));
    if (editable && command !== 'duplicate') {
      document.execCommand(command);
      return;
    }
    const init: KeyboardEventInit = { bubbles: true, cancelable: true };
    const keys: Record<typeof command, KeyboardEventInit> = {
      cut: { key: 'x', ctrlKey: true }, copy: { key: 'c', ctrlKey: true }, paste: { key: 'v', ctrlKey: true },
      duplicate: { key: 'd', ctrlKey: true }, selectAll: { key: 'a', ctrlKey: true }, delete: { key: 'Delete' },
    };
    const target = this.editSurface(active);
    // «Eliminar» en el organizador es Ctrl+Supr (en el lienzo y el panel, Supr).
    const inOrganizer = target instanceof Element && !!target.closest('app-organizer-panel');
    const init2 = command === 'delete' && inOrganizer ? { ...keys[command], ctrlKey: true } : keys[command];
    target.dispatchEvent(new KeyboardEvent('keydown', { ...init, ...init2 }));
  }

  /**
   * Quien atiende las teclas en el último panel usado: elegir una barra o un dibujo no deja el foco
   * en ellos, y al abrir el menú el puntero ya salió del panel. Propiedades, catálogo y capas
   * trabajan sobre los dibujos elegidos, que son los de la línea de tiempo.
   */
  private editSurface(active: Element | null): EventTarget {
    const surfaces: Partial<Record<string, string>> = { organizer: 'app-table [tabindex="0"]', events: 'app-table [tabindex="0"]', coding: '.coding-pad', player: 'canvas' };
    const used = this.layout.focusedPanelId() ?? active?.closest('[data-panel-id]')?.getAttribute('data-panel-id') ?? 'timeline';
    const surface = document.querySelector<HTMLElement>(surfaces[used] ? `[data-panel-id="${used}"] ${surfaces[used]}` : 'app-timeline .timeline')
      // Sin una secuencia abierta sólo está la tabla del proyecto.
      ?? document.querySelector<HTMLElement>('app-organizer-panel app-table [tabindex="0"]');
    if (active && surface?.contains(active)) return active;
    surface?.focus({ preventScroll: true });
    return surface ?? document;
  }

  protected async run(action: () => unknown): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.status.set('');
    try {
      await action();
      await this.workspace()?.flush();
    } catch (error) {
      this.status.set(errorText(error));
      // Disco lleno o sin permiso: además del mensaje, su aviso (como la referencia).
      if (classifyDiskError(error)) this.notifications.notifyError(error);
    } finally {
      this.busy.set(false);
    }
  }

  /** Abre o crea un proyecto: en la pestaña activa o, con `newTab`, en una nueva (como la referencia). */
  protected async open(create: boolean, path: string | null = null, newTab = false): Promise<void> {
    await this.initialize();
    const db = create ? await this.organizer.createAndOpenWorkspace() : (await this.organizer.openWorkspace(path)).workspaceDatabases;
    if (create && !db && this.organizer.lastCreateError) throw new Error(this.organizer.lastCreateError);
    if (!db && this.organizer.lastOpenError) {
      // Reparar solo sirve si el archivo existe y no se pudo leer; no ante una ruta inválida o borrada.
      const failed = this.organizer.lastOpenError;
      this.repairCandidate.set((await invoke<boolean>('path_exists', { path: failed.path }).catch(() => false)) ? failed.path : null);
      throw new Error(`No se pudo abrir el proyecto: ${this.organizer.lastOpenError.message}`);
    }
    if (!db) return;
    this.repairCandidate.set(null);
    const isNew = !this.projectTabs().some((tab) => tab.project?.id === db.id);
    const placed = openProjectInTabs(this.projectTabs(), this.activeTabKey(), db, newTab, crypto.randomUUID());
    this.projectTabs.set(placed.tabs);
    await this.activateTab(placed.activeKey, true);
    // El que estaba en la pestaña se cierra (como la referencia al abrir otro en el mismo organizador).
    if (placed.replaced && placed.replaced.id !== db.id) await this._closeProject(placed.replaced);
    if (isNew) {
      this.notifications.addNotification({ type: NotificationType.Info, title: create ? 'Proyecto creado' : 'Proyecto abierto', description: [db.name, db.path] });
      // Capturas que quedaron a medias por un cierre de la app.
      const recovered = await this.live.recoverInterrupted(db.id);
      if (recovered) this.status.set(`${recovered} captura${recovered === 1 ? '' : 's'} recuperada${recovered === 1 ? '' : 's'} tras un cierre.`);
    }
  }

  /** Carga preferencias y atajos antes de mostrar o ejecutar una acción de la bienvenida. */
  private initialize(): Promise<void> {
    if (this.initialized) return Promise.resolve();
    if (this.initialization) return this.initialization;
    this.initialization = this.initializeOnce().catch((error) => {
      this.initialization = null;
      throw error;
    });
    return this.initialization;
  }

  /** Si los ajustes estaban dañados al arrancar, dice qué se rescató. */
  private async reportDamagedSettings(): Promise<void> {
    const notice = await this.storage.startupNotice().catch(() => null);
    if (!notice) return;
    this.notifications.addNotification({
      type: NotificationType.Warning, title: 'Los ajustes de Tobby estaban dañados', timeout: 0,
      description: [notice.kind === 'rebuilt'
        ? `Se recuperó lo que se podía leer; el resto vuelve a sus valores de fábrica. Tus proyectos no se tocaron. Copia del archivo dañado: ${notice.damagedCopy}`
        : `No se pudieron abrir (${notice.reason}). Tobby funciona, pero los cambios en los ajustes se perderán al cerrar. Tus proyectos no se tocaron.`],
    });
  }

  private async initializeOnce(): Promise<void> {
    await this.storage.setup(true);
    await this.language.setup(true);
    await this.reportDamagedSettings();
    this.recentWorkspacesSubscription?.unsubscribe();
    this.recentWorkspacesSubscription = this.storage.workspaces.data$.subscribe((data) => this.recentWorkspaces.set([...data.recents]));
    this.shortcuts.setup();
    this.injector.get(ClipRecorderService).setup();
    this.playbacks.setup(true);
    this.playbacks.focusPlaybackById(this.playback.id);
    this.shortcuts.enableScopes([ComponentType.CodingCanvas, ComponentType.CodingTimeline, ComponentType.CodingPad], true);
    this.shortcuts.addByScopes([Scope.Global], [
      { shortcut: GeneralShortcutAction.Undo, handler: () => void this.run(() => this.history.undo()) },
      { shortcut: GeneralShortcutAction.Redo, handler: () => void this.run(() => this.history.redo()) },
      { shortcut: GeneralShortcutAction.CloseSelectedModule, handler: () => this.layout.closeFocused() },
      { shortcut: GeneralShortcutAction.ToggleExplorer, handler: () => this.openExplorer() },
      { shortcut: WorkspaceShortcutAction.NewWorkspaceInNewTab, handler: () => void this.run(() => this.open(true, null, true)) },
      { shortcut: WorkspaceShortcutAction.OpenWorkspaceInNewTab, handler: () => void this.run(() => this.open(false, null, true)) },
      ...([
        GeneralShortcutAction.Layout1, GeneralShortcutAction.Layout2, GeneralShortcutAction.Layout3,
        GeneralShortcutAction.Layout4, GeneralShortcutAction.Layout5, GeneralShortcutAction.Layout6,
        GeneralShortcutAction.Layout7, GeneralShortcutAction.Layout8, GeneralShortcutAction.Layout9,
      ] as const).map((shortcut, index) => ({ shortcut, handler: () => this.layout.applyPreset(index) })),
    ]);
    this.initialized = true;
    this.startupReady.set(true);
  }

  protected async forgetRecent(workspaceId: string): Promise<void> {
    await this.initialize();
    this.storage.workspaces.removeRecentWorkspace(workspaceId);
    await this.storage.workspaces.flush();
  }

  /** Muestra la pestaña: su proyecto y la secuencia que tenía abierta. */
  protected async activateTab(key: string, force = false): Promise<void> {
    const tab = this.projectTabs().find((item) => item.key === key);
    if (!tab || (!force && this.activeTabKey() === key)) return;
    const previous = this.workspace();
    const next = tab.project;
    if (previous && previous.id !== next?.id) {
      this.activeTimelineByWorkspace.set(previous.id, this.coding.timeline()?._id ?? '');
      await previous.flush();
      // Sin proyecto en la pestaña nueva, el reproductor no sigue mostrando el anterior.
      if (!next) await this.organizer.setTimeline(null, previous.workspace, { timelineType: TimelineType.Coding });
    }
    this.activeTabKey.set(key);
    if (previous?.id === next?.id) return;
    this.history.clear();
    this.workspace.set(next);
    if (!next) {
      this.coding.selectTimeline(null);
      return;
    }
    this.organizer.setFocusedWorkspace(next.id);
    const remembered = this.activeTimelineByWorkspace.get(next.id) ?? '';
    const timelineId = next.getById(DatabaseType.Timeline, remembered)?._id ?? this.timelines()[0]?._id ?? '';
    await this.select(timelineId);
  }

  /** «Cerrar proyecto»: la pestaña queda vacía (como la referencia). */
  protected async closeActiveProject(): Promise<void> {
    const key = this.activeTabKey();
    const db = this.workspace();
    if (!key || !db) return;
    // Antes de tocar la vista: si falla, el proyecto sigue en su pestaña con los cambios.
    await db.flush();
    await this.organizer.setTimeline(null, db.workspace, { timelineType: TimelineType.Coding });
    this.workspace.set(null);
    this.coding.selectTimeline(null);
    this.projectTabs.update((tabs) => tabs.map((tab) => (tab.key === key ? { key, project: null } : tab)));
    await this._closeProject(db);
  }

  /** «Cerrar pestaña»: cierra su proyecto y pasa a la vecina. */
  protected async closeTab(key: string): Promise<void> {
    const tabs = this.projectTabs();
    const tab = tabs.find((item) => item.key === key);
    if (!tab) return;
    await tab.project?.flush();
    const nextKey = projectTabAfterClose(tabs.map((item) => item.key), this.activeTabKey(), key);
    if (this.activeTabKey() === key) {
      if (tab.project) await this.organizer.setTimeline(null, tab.project.workspace, { timelineType: TimelineType.Coding });
      this.workspace.set(null);
      this.coding.selectTimeline(null);
      this.activeTabKey.set(null);
    }
    this.projectTabs.set(tabs.filter((item) => item.key !== key));
    if (tab.project) await this._closeProject(tab.project);
    if (nextKey && nextKey !== this.activeTabKey()) await this.activateTab(nextKey);
  }

  protected async closeActiveTab(): Promise<void> {
    const key = this.activeTabKey();
    if (key && this.projectTabs().length > 1) await this.closeTab(key);
  }

  private async _closeProject(db: WorkspaceDatabases): Promise<void> {
    await db.flush();
    await this.organizer.closeWorkspace(db.id);
    this.activeTimelineByWorkspace.delete(db.id);
    this.notifications.addNotification({ type: NotificationType.Info, title: 'Proyecto cerrado', description: [db.name] });
  }

  protected async repairFailedWorkspace(): Promise<void> {
    const path = this.repairCandidate();
    if (!path) return;
    if (!(await this._confirm('repair'))) return;
    await this._showTaskProgress('repair', 'Reparando el proyecto');
    const report = await this.databases.repair(path);
    if (report) this.repairBackup.set({ path, suffix: report.backupSuffix });
    await this.open(false, path);
    this.status.set('Proyecto reparado y abierto. Se guardó una copia de la base anterior.');
  }

  protected async restoreRepairedWorkspace(): Promise<void> {
    const backup = this.repairBackup();
    if (!backup) return;
    if (!(await this._confirm('restore-backup'))) return;
    // Se cierra el proyecto reparado, esté o no en la pestaña activa, y también si el Explorador
    // lo tiene cargado: restaurar con la base abierta mezclaba los dos estados.
    const id = await this.databases.getId(backup.path);
    const repaired = id ? this.databases.get(id) : null;
    if (repaired && this.workspace()?.id === repaired.id) await this.closeActiveProject();
    else if (repaired) await this.organizer.closeWorkspace(repaired.id);
    if (id && (await this.databases.isOpened(backup.path))) await this.databases.forceClose(id);
    await this._showTaskProgress('restore-backup', 'Restaurando la copia anterior');
    const restored = await this.databases.restoreBackup(backup.path, backup.suffix);
    if (!restored) throw new Error('No se encontró la copia anterior del proyecto');
    await this.open(false, backup.path);
    this.repairBackup.set(null);
    this.status.set('Copia anterior restaurada.');
  }

  /** Las ventanas bloqueantes se cargan al usarlas (no pesan en el arranque). */
  private async _popups(): Promise<{ service: BlockingPopupService; model: typeof import('./core/models/blocking-popup/blocking-popup.model') }> {
    const [{ BlockingPopupService }, model] = await Promise.all([import('./core/services/blocking-popup.service'), import('./core/models/blocking-popup/blocking-popup.model')]);
    return { service: this.injector.get(BlockingPopupService), model };
  }

  private async _confirm(task: 'repair' | 'restore-backup' | 'close-without-saving'): Promise<boolean> {
    const { service, model } = await this._popups();
    const type = {
      repair: model.ActionPopupType.RepairWorkspace,
      'restore-backup': model.ActionPopupType.RestoreWorkspaceBackup,
      'close-without-saving': model.ActionPopupType.CloseWithoutSaving,
    }[task];
    return (await service.showActionPopup(type)).actionType === 'ok';
  }

  /** Ventana de progreso de una tarea de la base; se cierra sola al terminar. */
  private async _showTaskProgress(task: 'repair' | 'restore-backup', title: string): Promise<void> {
    const { service, model } = await this._popups();
    const progress$ = this.databases.taskProgress$.pipe(filter((p) => p.task === task), takeWhile((p) => !p.done, true), map((p) => p.progress));
    const data: BlockingProgressData = { title, description: 'No cierres la aplicación.', progress$ };
    void service.showComponentPopup(model.ComponentPopupType.BlockingProgress, data);
  }

  protected async backupPreferences(): Promise<void> {
    const path = await this.dialogs.showSaveDialog('Guardar respaldo de preferencias', [{ name: 'Respaldo JSON', extensions: ['json'] }], 'tobby-preferencias.json');
    if (!path) return;
    await this.storage.backup(path);
    this.status.set('Preferencias respaldadas.');
  }

  protected async restorePreferences(): Promise<void> {
    const path = await this.dialogs.showOpenDialog('Restaurar preferencias', [{ name: 'Respaldo JSON', extensions: ['json'] }]);
    if (!path) return;
    await this.storage.restore(path);
    this.status.set('Preferencias restauradas.');
  }

  protected timelines() {
    return this.workspace()?.getAll(DatabaseType.Timeline).filter(t => t.timelineType === TimelineType.Coding || t.timelineType === TimelineType.Video) ?? [];
  }

  /** Abre la secuencia en el reproductor de codificacion y en el panel. */
  protected async select(id: string): Promise<void> {
    this.pendingImportPath.set(null);
    const db = this.workspace();
    const timeline = db?.getById(DatabaseType.Timeline, id) ?? null;
    this.coding.selectTimeline(timeline);
    if (db) this.activeTimelineByWorkspace.set(db.id, timeline?._id ?? '');
    if (db) await this.organizer.setTimeline(timeline, db.workspace, { timelineType: TimelineType.Coding });
  }

  /** Vuelve desde un trabajo de exportación a la secuencia y tramo que lo originó. */
  protected async openExportOrigin(origin: ExportJobOrigin): Promise<void> {
    const db = this.workspace();
    if (!db || db.workspace.id !== origin.workspaceId) throw new Error('Abre el proyecto de origen para volver a este tramo');
    if (!db.getById(DatabaseType.Timeline, origin.timelineId)) throw new Error('La secuencia de origen ya no existe');
    await this.select(origin.timelineId);
    this.playback.pause(false);
    this.playback.seekTime(origin.start);
    this.layout.reveal('player');
    this.layout.reveal('timeline');
  }

  protected async newTimeline(withVideo: boolean): Promise<void> {
    const db = this.workspace()!;
    // Lo nuevo va a la carpeta abierta del organizador (como "Importar vídeo" del organizador).
    const parentId = this.focusedFolderId();
    const timelines = withVideo ? await this.organizer.addTimelinesFromVideoPaths(db.id, { timelineType: TimelineType.Coding, parentId }) : await this.organizer.addCodingSequence(db.id, parentId);
    if (timelines.length) await this.select(timelines[0]._id);
  }

  /** Carpeta abierta en el organizador (null = raíz). */
  private focusedFolderId(): string | null {
    const db = this.workspace();
    return db ? this.organizer.getFocusedContainerByWorkspaceId(db.id).id : null;
  }

  /** El organizador pide importar videos en una carpeta. */
  protected async importVideoInto(parentId: string | null): Promise<void> {
    const db = this.workspace();
    if (!db) return;
    const timelines = await this.organizer.addTimelinesFromVideoPaths(db.id, { timelineType: TimelineType.Coding, parentId });
    if (timelines.length) await this.select(timelines[0]._id);
  }

  /** La grabación terminada aparece inmediatamente como secuencia analizable. */
  /**
   * Carpeta donde caen los videos soltados (como en el organizador de referencia):
   * sobre una carpeta, dentro de ella; sobre una secuencia, junto a ella; en otro
   * lugar, en la carpeta abierta del organizador.
   */
  private dropFolderAt(position: { x: number; y: number } | undefined): string | null {
    const db = this.workspace();
    if (!db) return null;
    const fallback = this.focusedFolderId();
    if (!position) return fallback;
    // Tauri da la posición en píxeles físicos.
    const ratio = window.devicePixelRatio || 1;
    const target = document.elementFromPoint(position.x / ratio, position.y / ratio);
    const row = target?.closest('app-organizer-panel [data-row-id]')?.getAttribute('data-row-id');
    if (!row) return fallback;
    const element = this.organizer.getElementsByWorkspaceId(db.id).find((e) => e._id === row);
    if (!element) return fallback;
    return element.type === DatabaseType.Container ? element._id : (element.parentId ?? null);
  }

  private async importDroppedFiles(paths: string[], parentId: string | null = this.focusedFolderId()): Promise<void> {
    const db = this.workspace();
    if (!db) throw new Error('Abre un proyecto antes de soltar archivos');
    const videos = paths.filter(path => VideoExtensions.some(extension => extension === path.split('.').pop()?.toLowerCase()));
    const events = paths.filter(path => /\.(csv|xml)$/i.test(path));
    if (!videos.length && !events.length) throw new Error('Suelta videos o archivos de eventos XML/CSV');
    if (videos.length) {
      const timelines = await this.organizer.addTimelinesFromVideoPaths(db.id, { timelineType: TimelineType.Coding, parentId }, videos);
      if (timelines.length) await this.select(timelines[0]._id);
    }
    if (events.length && !this.coding.timeline()) throw new Error('Selecciona una secuencia para importar eventos');
    let count = 0;
    for (const path of events) {
      try { count += await this.coding.importFile(path); }
      catch (error) {
        if (!(error instanceof DuplicateCodingImportError)) throw error;
        this.pendingImportPath.set(path);
        this.status.set(`${error.count} eventos ya existen. Usa “Importar duplicados” si los necesitas.`);
        return;
      }
    }
    this.status.set(`${videos.length} video(s) y ${count} evento(s) importados.`);
  }

  protected async importEvents(): Promise<void> {
    const path = await this.dialogs.showOpenDialog('Importar eventos', [{ name: 'Eventos XML o CSV', extensions: ['xml', 'csv'] }]);
    if (!path) return;
    this.pendingImportPath.set(null);
    try { this.status.set(`${await this.coding.importFile(path)} eventos importados.`); }
    catch (error) {
      if (!(error instanceof DuplicateCodingImportError)) throw error;
      this.pendingImportPath.set(path);
      this.status.set(`${error.count} eventos ya existen. Revisa el archivo antes de importar duplicados.`);
    }
  }

  protected async importDuplicates(): Promise<void> {
    const path = this.pendingImportPath();
    if (!path) return;
    this.status.set(`${await this.coding.importFile(path, undefined, true)} eventos importados, incluidos los duplicados.`);
    this.pendingImportPath.set(null);
  }

  protected async merge({ ordered, strict, maxGap: seconds, interrupt }: MergeEventsOptions): Promise<void> {
    const used = new Set(this.coding.events().map(event => event.codeId));
    const codes = this.coding.codes().filter(code => used.has(code._id)).map(code => code._id);
    if (codes.length < 2) {
      this.status.set('Se necesitan eventos de al menos dos códigos para unir secuencias.');
      return;
    }
    const maxGap = seconds !== null && Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : null;
    const count = await this.coding.mergeSequences(codes,
      { ordered, strict },
      { maxGap, interruptOnForeignEvent: interrupt });
    this.status.set(`${count} secuencias creadas.`);
  }

  protected async clips(ids: readonly string[]): Promise<void> {
    const made = await this.coding.exportEventTimelines(ids);
    const skipped = ids.length - made;
    this.status.set(`${made} ${made === 1 ? 'clip creado' : 'clips creados'}.${skipped > 0 ? ` ${skipped} ${skipped === 1 ? 'evento queda' : 'eventos quedan'} fuera del vídeo de esta secuencia.` : ''}`);
  }

  /** Lleva el reproductor al inicio del evento. */
  protected seekToEvent(startTime: number): void {
    this.playback.pause(false);
    this.playback.seekTime(startTime);
  }
}
