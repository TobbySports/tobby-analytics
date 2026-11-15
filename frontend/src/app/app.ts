import { ClipRecorderService } from './core/services/recording/clip-recorder.service';
import { Component, inject, Injector, OnDestroy, OnInit, signal } from '@angular/core';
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
import { GeneralShortcutAction } from './core/models/shortcuts/shortcut-actions.model';
import { Scope } from './core/models/shortcuts/shortcut.model';
import { CodingPadComponent } from './features/coding-pad/coding-pad.component';
import { PlaybackPanelComponent } from './features/playback/playback-panel.component';
import { ElementSettingsComponent } from './features/playback/element-settings/element-settings.component';
import { AnnotationListComponent } from './features/playback/annotation-list.component';
import { CanvasOptionsComponent } from './features/playback/canvas-options.component';
import { VisualizationPanelComponent } from './features/visualizations/visualization-panel.component';
import { FlexibleLayoutComponent, LayoutPanelDirective } from './features/layout/flexible-layout.component';
import { ExportPanelComponent } from './features/export/export-panel.component';
import { MenuBarService } from './core/services/menu-bar/menu-bar.service';
import { NewFeaturesService } from './core/services/new-features/new-features.service';
import { CapturePanelComponent } from './features/capture/capture-panel.component';
import { CommunicationPanelComponent } from './features/communication/communication-panel.component';
import { CodingEventsTableComponent } from './features/coding-events/coding-events-table.component';
import { TimelinePanelComponent } from './features/timeline/timeline-panel.component';
import { OrganizerPanelComponent } from './features/organizer/organizer-panel.component';
import { formatSequenceTime } from './core/utils/time.utils';
import { BlockingPopupComponent, type BlockingProgressData } from './core/components/blocking-popup/blocking-popup.component';
import type { BlockingPopupService } from './core/services/blocking-popup.service';
import { ContextMenuComponent } from './core/components/context-menu/context-menu.component';
import { NotificationsCenterComponent } from './core/components/notifications-center/notifications-center.component';
import { StatusBarComponent } from './core/components/status-bar/status-bar.component';
import { filter, map, takeWhile } from 'rxjs';
import { VideoExtensions } from './core/constants/app.constants';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { invoke, isTauri } from '@tauri-apps/api/core';

@Component({ imports: [FormsModule, PlaybackPanelComponent, CodingPadComponent, FlexibleLayoutComponent, LayoutPanelDirective, AnnotationListComponent, ElementSettingsComponent, VisualizationPanelComponent, CanvasOptionsComponent, ExportPanelComponent, CapturePanelComponent, CommunicationPanelComponent, BlockingPopupComponent, ContextMenuComponent, NotificationsCenterComponent, StatusBarComponent, CodingEventsTableComponent, TimelinePanelComponent, OrganizerPanelComponent], selector: 'app-root', styleUrl: './app.css', templateUrl: './app.html' })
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
  protected readonly news = inject(NewFeaturesService);
  /** Reproductor de codificacion: el tiempo de los eventos sale de aca. */
  protected readonly playback = this.playbacks.getOrCreateFocusedPlaybackByType(PlaybackKind.Coding);
  protected readonly workspace = signal<WorkspaceDatabases | null>(null);
  protected readonly busy = signal(false);
  protected readonly status = signal('');
  protected readonly repairCandidate = signal<string | null>(null);
  protected readonly repairBackup = signal<{ path: string; suffix: string } | null>(null);
  protected readonly pendingImportPath = signal<string | null>(null);
  protected name = '';
  protected selectedCode = '';
  protected linkCode = '';
  protected linkTag = '';
  protected includeTag = true;
  private initialized = false;
  private unlistenFileDrop: (() => void) | null = null;

  ngOnInit(): void {
    if (isTauri()) {
      void getCurrentWindow().onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type === 'drop') void this.run(() => this.importDroppedFiles(payload.paths, this.dropFolderAt(payload.position)));
      }).then((unlisten) => { this.unlistenFileDrop = unlisten; }).catch(() => undefined);
    }
    void this.menuBar.setup({
      newWorkspace: () => void this.run(() => this.open(true)),
      openWorkspace: () => void this.run(() => this.open(false)),
      addVideo: () => { if (this.workspace()) void this.run(() => this.newTimeline(true)); },
      undo: () => { if (this.workspace()) void this.run(() => this.history.undo()); },
      redo: () => { if (this.workspace()) void this.run(() => this.history.redo()); },
      showNews: () => this.news.show(),
    }).catch((error) => this.status.set(`No se pudo abrir el menú: ${String(error)}`));
  }

  ngOnDestroy(): void {
    this.unlistenFileDrop?.();
    void this.menuBar.tearDown();
  }

  protected async run(action: () => unknown): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.status.set('');
    try {
      await action();
      await this.workspace()?.flush();
    } catch (error) {
      this.status.set(String(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected async open(create: boolean, path: string | null = null): Promise<void> {
    if (!this.initialized) {
      await this.storage.setup(true);
      await this.language.setup(true);
      this.shortcuts.setup();
      // Atajos de clips (R, S...), como la referencia.
      this.injector.get(ClipRecorderService).setup();
      this.playbacks.setup(true);
      this.playbacks.focusPlaybackById(this.playback.id);
      this.shortcuts.enableScopes([ComponentType.CodingCanvas, ComponentType.CodingTimeline, ComponentType.CodingPad], true);
      // Ctrl+Z / Ctrl+Shift+Z: fuera de los campos de texto (ahí sigue el deshacer del navegador).
      this.shortcuts.addByScopes([Scope.Global], [
        { shortcut: GeneralShortcutAction.Undo, handler: () => void this.run(() => this.history.undo()) },
        { shortcut: GeneralShortcutAction.Redo, handler: () => void this.run(() => this.history.redo()) },
      ]);
      this.initialized = true;
    }
    const db = create ? await this.organizer.createAndOpenWorkspace() : (await this.organizer.openWorkspace(path)).workspaceDatabases;
    if (create && !db && this.organizer.lastCreateError) throw new Error(this.organizer.lastCreateError);
    if (!db && this.organizer.lastOpenError) {
      // Reparar solo sirve si el archivo existe y no se pudo leer; no ante una ruta inválida o borrada.
      const failed = this.organizer.lastOpenError;
      this.repairCandidate.set((await invoke<boolean>('path_exists', { path: failed.path }).catch(() => false)) ? failed.path : null);
      throw new Error(`No se pudo abrir el proyecto: ${this.organizer.lastOpenError.message}`);
    }
    if (!db || this.workspace() === db) return;
    this.repairCandidate.set(null);
    const previous = this.workspace();
    if (previous) await this.organizer.closeWorkspace(previous.id);
    this.history.clear();
    this.workspace.set(db);
    await this.select(this.timelines()[0]?._id ?? '');
  }

  protected async repairFailedWorkspace(): Promise<void> {
    const path = this.repairCandidate();
    if (!path) return;
    if (!(await this._confirm('repair'))) return;
    await this._showTaskProgress('repair', 'Reparando el proyecto');
    const suffix = await this.databases.repair(path);
    if (suffix !== null) this.repairBackup.set({ path, suffix });
    await this.open(false, path);
    this.status.set('Proyecto reparado y abierto. Se guardó una copia de la base anterior.');
  }

  protected async restoreRepairedWorkspace(): Promise<void> {
    const backup = this.repairBackup();
    if (!backup) return;
    if (!(await this._confirm('restore-backup'))) return;
    const current = this.workspace();
    if (current) {
      await this.organizer.closeWorkspace(current.id);
      this.workspace.set(null);
    }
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

  private async _confirm(task: 'repair' | 'restore-backup'): Promise<boolean> {
    const { service, model } = await this._popups();
    const type = task === 'repair' ? model.ActionPopupType.RepairWorkspace : model.ActionPopupType.RestoreWorkspaceBackup;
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
    this.selectedCode = '';
    this.linkCode = '';
    this.linkTag = '';
    if (db) await this.organizer.setTimeline(timeline, db.workspace, { timelineType: TimelineType.Coding });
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
  protected async importCapturedVideo(path: string): Promise<void> {
    const db = this.workspace();
    if (!db) throw new Error('Abre un proyecto para incorporar la grabación');
    const timelines = await this.organizer.addTimelinesFromVideoPaths(db.id, { timelineType: TimelineType.Coding }, [path]);
    if (timelines.length) await this.select(timelines[0]._id);
  }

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

  protected add(tag: boolean): void {
    if (tag) this.coding.addTag(this.name);
    else this.coding.addCode(this.name);
    this.name = '';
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

  protected async merge(): Promise<void> {
    const used = new Set(this.coding.events().map(event => event.codeId));
    const codes = this.coding.codes().filter(code => used.has(code._id)).map(code => code._id);
    if (codes.length < 2) {
      this.status.set('Se necesitan eventos de al menos dos códigos para unir secuencias.');
      return;
    }
    const count = await this.coding.mergeSequences(codes, { ordered: true, strict: true }, { maxGap: null, interruptOnForeignEvent: false });
    this.status.set(`${count} secuencias creadas.`);
  }

  protected async clips(): Promise<void> {
    const ids = this.coding.visibleEvents().filter(event => !this.selectedCode || event.codeId === this.selectedCode).map(event => event._id);
    this.status.set(`${await this.coding.exportEventTimelines(ids)} recortes creados.`);
  }

  /** Recortes de los eventos elegidos en la tabla. */
  /** Lleva el reproductor al inicio del evento. */
  protected seekToEvent(startTime: number): void {
    this.playback.pause(false);
    this.playback.seekTime(startTime);
  }
}
