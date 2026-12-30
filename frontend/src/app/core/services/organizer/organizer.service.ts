import { Injectable, inject } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { BehaviorSubject, Observable, Subscription } from 'rxjs';
import { DatasPath, ImagesPath, ImageStaticExtensions, VideoExtensions, VideosPath, WorkspaceExtension, XmlsPath } from '../../constants/app.constants';
import { buildContainerImport, ContainerImportExtension } from './container-import.utils';
import { NotificationType } from '../../components/notifications-center/notification-center.model';
import { createMediaFromParams } from '../../factories/media.factory';
import { createTimeline, createTimelineForClip, createTimelineForImage, createTimelineForSlide, createTimelineForTacticalBoard } from '../../factories/timeline.factory';
import { joinPath } from '../../libs/path';
import { parsePath } from '../../libs/path-parser';
import { ClipboardAction } from '../../models/clipboard.model';
import { ComponentType } from '../../models/flexible-layout/component-type.model';
import { MediaType } from '../../models/database/media.model';
import { DatabaseType } from '../../models/database/database-type.model';
import { TimelineType } from '../../models/database/timeline.model';
import { HintCollectionType } from '../../models/hint.model';
import { NavigationDirection } from '../../models/navigation-direction.model';
import { GeneralShortcutAction, WorkspaceShortcutAction } from '../../models/shortcuts/shortcut-actions.model';
import { Scope } from '../../models/shortcuts/shortcut.model';
import { generateObjectId } from '../../utils/object-id.utils';
import { uniqBy } from '../../utils/object.utils';
import { findAdjacentTimelineElement, hasAdjacentTimelineElement } from '../../utils/organizer/organizer-derived-element.utils';
import { hasError, isContainerElement, isTimelineElement, OrganizerElement } from '../../utils/organizer/organizer-item.utils';
import { generateTransactionId, TransactionBehaviorSubject, TransactionValue } from '../../utils/rxjs/transaction-behavior-subject.class';
import { framesToMilliseconds, millisecondsToFrames } from '../../utils/time.utils';
import { getUndoRedoId, getUndoRedoIdByOrganizer } from '../../utils/undo-redo.utils';
import { getAbsolutePath, getWorkspaceFolderAvailability, WorkspaceFile, WorkspaceFolderAvailability, WorkspaceInfo, writeWorkspaceFile } from '../../utils/workspace.utils';
import type { ContainerDocument } from '../database/container-database';
import { DatabaseConsumerId } from '../database/database-service/database-consumer-id.model';
import { DatabaseService } from '../database/database-service/database.service';
import type { TimelineDocument } from '../database/timeline-database';
import type { WorkspaceDatabases } from '../database/workspace-databases';
import { FileDialogService } from '../file-dialog.service';
import { HintService } from '../hint.service';
import { LanguageService } from '../language.service';
import { NotificationsCenterService } from '../notifications-center.service';
import { ActionDescriptor, ShortcutService } from '../shortcut.service';
import { UndoRedoService } from '../undo-redo.service';
import {
  ORGANIZER_ANNOTATION_BRIDGE,
  ORGANIZER_CODING_BRIDGE,
  ORGANIZER_LAYOUT_BRIDGE,
  ORGANIZER_PLAYBACK_BRIDGE,
  PlaybackKind,
  TimelineAnnotationKind,
  WorkspaceTimeline,
} from './organizer-bridges';
import { OrganizerElementsService } from './organizer-elements.service';
import { copyMedias } from './organizer-service.utils';
import { DefaultFocusedContainer, FocusedContainer, OrganizerWorkspaceObservables } from './organizer-workspace-observables.class';
import { TimelineService } from './timeline.service';

/** Version del formato de workspace de tobby. */
export const WorkspaceFormatVersion = '1';

export const OrganizerServiceConstants = {
  separator: '|',
  videoPrefix: 'video',
  imagePrefix: 'image',
  slidePrefix: 'slide',
  tacticalBoardPrefix: 'tactical-board',
} as const;

/** Un recorte para guardar como timeline nuevo (desde la linea de tiempo o la codificacion). */
export interface Cutout {
  name: string;
  notes: string;
  tags: string[];
  color?: string;
  containerId?: string | null;
  startTime: number;
  endTime: number;
}

export interface CreatedWorkspace {
  workspacePath: string;
  workspaceId: string;
  workspaceName: string;
}

export interface OpenedWorkspaceResult {
  workspaceDatabases: WorkspaceDatabases | null;
  /** Ya estaba abierto en este organizer. */
  wasOpened: boolean;
  token: string | null;
}

export interface SetTimelineOptions {
  focusTimelineComponent?: boolean;
  newPlaybackInstance?: boolean;
  /** Fuerza el tipo de reproductor (si no, sale del timeline). */
  timelineType?: TimelineType | null;
  omitOpenClipHintCollection?: boolean;
  transactionId?: string;
}

const TxSuffix = { FocusedWorkspaceId: 'focused-workspace-id', WorkspaceIds: 'workspace-ids', Teardown: 'teardown' } as const;

/**
 * El organizer: workspaces abiertos y su arbol de carpetas y timelines.
 * Crear/abrir/cerrar/reparar workspaces, importar videos e imagenes, crear
 * slides y pizarras, copiar/cortar/pegar, guardar recortes como timelines
 * nuevos y abrir timelines en los reproductores.
 */
@Injectable({ providedIn: 'root' })
export class OrganizerService {
  lastCreateError: string | null = null;
  private readonly _databaseService = inject(DatabaseService);
  private readonly _organizerElementsService = inject(OrganizerElementsService);
  private readonly _timelineService = inject(TimelineService);
  private readonly _undoRedoService = inject(UndoRedoService);
  private readonly _languageService = inject(LanguageService);
  private readonly _notificationsCenterService = inject(NotificationsCenterService);
  private readonly _shortcutService = inject(ShortcutService);
  private readonly _hintService = inject(HintService);
  private readonly _fileDialogService = inject(FileDialogService);
  private readonly _annotations = inject(ORGANIZER_ANNOTATION_BRIDGE);
  private readonly _coding = inject(ORGANIZER_CODING_BRIDGE);
  private readonly _playback = inject(ORGANIZER_PLAYBACK_BRIDGE);
  private readonly _layout = inject(ORGANIZER_LAYOUT_BRIDGE);

  private readonly _workspaceIds$ = new TransactionBehaviorSubject<string[]>([]);
  private readonly _focusedWorkspaceId$ = new TransactionBehaviorSubject<string | null>(null);
  private readonly _workspaceObservables = new Map<string, OrganizerWorkspaceObservables>();
  private readonly _dbTokenByWorkspaceId = new Map<string, string>();
  private readonly _invalidationSubscriptionByWorkspaceId = new Map<string, Subscription>();
  private _clipboardWorkspaceId: string | null = null;
  private _clipboardElementIds: string[] = [];
  private _clipboardAction = ClipboardAction.None;
  private _openClipCollectionFirstHintId: string | null = null;
  private _isMainWindow = true;
  private _addedShortcuts: ReturnType<ShortcutService['addByScopes']>[] = [];

  get workspaceIds$(): Observable<string[]> {
    return this._workspaceIds$.asObservable();
  }
  get workspaceIdsTransaction$(): Observable<TransactionValue<string[]>> {
    return this._workspaceIds$.asTransactionObservable();
  }
  get workspaceIds(): string[] {
    return this._workspaceIds$.value;
  }
  get focusedWorkspaceId$(): Observable<string | null> {
    return this._focusedWorkspaceId$.asObservable();
  }
  get focusedWorkspaceId$Transaction(): Observable<TransactionValue<string | null>> {
    return this._focusedWorkspaceId$.asTransactionObservable();
  }
  get focusedWorkspaceId(): string | null {
    return this._focusedWorkspaceId$.value;
  }

  setup(isMainWindow = true): void {
    this._isMainWindow = isMainWindow;
    const workspaceShortcuts: ActionDescriptor[] = [
      { shortcut: WorkspaceShortcutAction.NewWorkspace, handler: () => void this.createAndOpenWorkspace() },
      { shortcut: WorkspaceShortcutAction.OpenWorkspace, handler: () => void this.openWorkspace(null) },
      { shortcut: WorkspaceShortcutAction.RevealWorkspaceInExplorer, handler: () => void this.revealWorkspace(this.focusedWorkspaceId) },
    ];
    this._addedShortcuts = [
      this._shortcutService.addByScopes(Object.values(ComponentType), workspaceShortcuts),
      this._shortcutService.addByScopes([Scope.Global], [{ shortcut: GeneralShortcutAction.SearchToolOnSelectedModule, handler: () => this._layout?.focusOrganizerSearch() }]),
    ];
  }

  async tearDown(): Promise<void> {
    this._addedShortcuts.forEach((added) => this._shortcutService.removeByScopes(added));
    this._addedShortcuts = [];
    if (!this._isMainWindow) {
      return;
    }
    for (const workspaceId of [...this._dbTokenByWorkspaceId.keys()]) {
      await this._closeWorkspace(workspaceId);
    }
    this._workspaceIds$.nextTransaction([], generateTransactionId(TxSuffix.Teardown));
  }

  // -- Consultas -------------------------------------------------------------

  getClipboardAction(): ClipboardAction {
    return this._clipboardAction;
  }
  getWorkspaceIds(): string[] {
    return this._workspaceIds$.value;
  }
  getFocusedWorkspaceId(): string | null {
    return this._focusedWorkspaceId$.value;
  }
  getWorkspaceObservablesByWorkspaceId(workspaceId: string): OrganizerWorkspaceObservables | null {
    return this._workspaceObservables.get(workspaceId) ?? null;
  }
  getWorkspaceTimeline$ByPlaybackId(workspaceId: string, playbackId: string): Observable<WorkspaceTimeline | null> {
    return this._workspaceObservables.get(workspaceId)?.getWorkspaceTimeline$ByPlaybackId(playbackId) ?? new BehaviorSubject(null);
  }
  getFocusedContainerByWorkspaceId(workspaceId: string): FocusedContainer {
    return this._workspaceObservables.get(workspaceId)?.getFocusedContainer() ?? { id: null, path: '', hasParent: false };
  }
  getFocusedContainer$ByWorkspaceId(workspaceId: string): Observable<FocusedContainer> {
    return this._workspaceObservables.get(workspaceId)?.focusedContainer$ ?? new BehaviorSubject({ id: null, path: '', hasParent: false });
  }
  getCanNavigateFocusedPath$ByWorkspaceId(workspaceId: string): Observable<boolean> {
    return this._workspaceObservables.get(workspaceId)?.canNavigateFocusedPath$ ?? new BehaviorSubject(false);
  }

  /**
   * Carpeta donde va algo nuevo: la seleccionada (si se pide y hay una sola
   * carpeta seleccionada), si no la enfocada, si no `fallbackContainerId`.
   */
  getDestinationContainerIdByWorkspaceId(workspaceId: string, fallbackContainerId: string | null, useSelectedContainer: boolean): string | null {
    const observables = this._workspaceObservables.get(workspaceId);
    if (!observables) {
      return null;
    }
    let containerId = observables.getFocusedContainer().id;
    const selected = this._organizerElementsService.getSelectedElementsByWorkspaceId(workspaceId);
    if (useSelectedContainer && selected.length === 1 && isContainerElement(selected[0])) {
      containerId = selected[0]._id;
    }
    return containerId ?? fallbackContainerId;
  }

  // -- Estado de pantalla ----------------------------------------------------

  /** Recalcula si hay un timeline siguiente al abierto entre los elementos visibles. */
  updateCanNavigateFocusedPath(workspaceId: string, timelineId: string | null): void {
    const observables = this._workspaceObservables.get(workspaceId);
    if (!observables) {
      return;
    }
    const rendered = observables.getRenderedElements();
    const index = timelineId ? rendered.findIndex((v) => v._id === timelineId) : -1;
    const excludeCodingTimelines = !this._layout?.isWindowOpen(ComponentType.ShowcaseCanvas);
    observables.nextCanNavigateFocusedPath(index > -1 ? hasAdjacentTimelineElement(index, rendered, excludeCodingTimelines) : rendered.length !== 0);
  }

  setWorkspaceFocusedContainer(workspaceId: string, containerId: string | null, focusedPath: string, hasParent: boolean): void {
    this._workspaceObservables.get(workspaceId)?.nextFocusedContainer({ id: containerId, path: focusedPath, hasParent });
  }

  setWorkspaceRenderedElements(workspaceId: string, renderedElementIds: Iterable<string>): void {
    this._workspaceObservables.get(workspaceId)?.nextRenderedElementIds(renderedElementIds);
  }

  /** Abre el timeline siguiente/anterior entre los visibles (o el primero si no hay ninguno abierto). */
  async setAdjacentTimelineElement(direction: NavigationDirection, workspaceId: string): Promise<void> {
    const observables = this._workspaceObservables.get(workspaceId);
    if (!observables) {
      return;
    }
    const isShowcase = this._playback?.isShowcaseWindow() ?? false;
    const kind = isShowcase ? PlaybackKind.Showcase : (this._playback?.getFocusedKind() ?? PlaybackKind.Annotation);
    const workspaceTimeline = this._playback?.getFocusedWorkspaceTimeline(kind) ?? observables.getWorkspaceTimelineByPlaybackId(this._playbackId(kind));
    const workspace = workspaceTimeline?.workspace ?? this._databaseService.get(workspaceId)?.workspace;
    if (!workspace) {
      return;
    }
    const rendered = observables.getRenderedElements();
    const index = workspaceTimeline ? rendered.findIndex((v) => v._id === workspaceTimeline.timeline._id) : -1;
    const excludeCodingTimelines = !isShowcase;
    // Se abre en el mismo reproductor que mostraba la secuencia actual (no en otro que no se ve).
    const sameKind = kind === PlaybackKind.Coding ? { timelineType: TimelineType.Coding } : {};
    if (index < 0) {
      const first = rendered.find((v) => isTimelineElement(v) && (!excludeCodingTimelines || v.timelineType !== TimelineType.Coding) && !hasError(v));
      if (first && isTimelineElement(first)) {
        await this.setTimeline(first, workspace, sameKind);
      }
      return;
    }
    const adjacent = findAdjacentTimelineElement(rendered, index, direction, excludeCodingTimelines);
    if (adjacent && isTimelineElement(adjacent)) {
      await this.setTimeline(adjacent, workspace, sameKind);
    }
  }

  nextElement(workspaceId: string): Promise<void> {
    return this.setAdjacentTimelineElement(NavigationDirection.Next, workspaceId);
  }

  previousElement(workspaceId: string): Promise<void> {
    return this.setAdjacentTimelineElement(NavigationDirection.Previous, workspaceId);
  }

  // -- Workspaces ------------------------------------------------------------

  /**
   * Crea la carpeta y el archivo de un workspace nuevo. Sin ruta, se pide al
   * usuario. `null` si no se pudo (avisa con una notificacion).
   */
  async createWorkspace(workspacePath: string | null = null, workspaceName: string | null = null, workspaceId = `workspace-${generateObjectId()}`, createdAt: number | null = null): Promise<CreatedWorkspace | null> {
    this.lastCreateError = null;
    const isPathSelectedByUser = !workspacePath;
    if (!workspacePath) {
      workspacePath = await this._fileDialogService.showSaveDialog('organizer.newWorkspace', [], 'organizer.newWorkspace');
      if (!workspacePath) {
        return null;
      }
    }
    const availabilityError = getWorkspaceFolderAvailabilityError(await getWorkspaceFolderAvailability(workspacePath), isPathSelectedByUser);
    if (availabilityError) {
      this.lastCreateError = `La ruta seleccionada no sirve para crear un proyecto: ${workspacePath}`;
      this._notificationsCenterService.addNotification({ title: availabilityError.title, description: [availabilityError.description], params: { path: workspacePath }, type: NotificationType.Error });
      return null;
    }
    const folderName = parsePath(workspacePath).base;
    const name = workspaceName || folderName;
    const workspaceFile: WorkspaceFile = { version: WorkspaceFormatVersion, name, id: workspaceId };
    if (createdAt !== null) {
      workspaceFile.createdAt = createdAt;
    }
    const workspaceFilePath = joinPath(workspacePath, `${folderName}.${WorkspaceExtension}`);
    const existedFolder = await invoke<boolean>('path_exists', { path: workspacePath });
    try {
      await invoke('ensure_dir', { path: workspacePath });
      await writeWorkspaceFile(workspaceFilePath, workspaceFile);
    } catch (error) {
      this.lastCreateError = `No se pudo crear el proyecto en '${workspacePath}': ${String(error)}`;
      console.error(`Could not create the workspace in '${workspacePath}'`, error);
      this._notificationsCenterService.addNotification({
        title: 'notifications.createWorkspaceError.title',
        description: ['notifications.createWorkspaceError.description'],
        type: NotificationType.Error,
      });
      // Se deshace lo que se alcanzo a crear.
      await invoke('remove_path', { path: existedFolder ? workspaceFilePath : workspacePath }).catch((e) => console.error(e));
      return null;
    }
    return { workspacePath: workspaceFilePath, workspaceId, workspaceName: name };
  }

  /** Crea un workspace (pidiendo la carpeta) y lo abre. */
  async createAndOpenWorkspace(workspacePath: string | null = null): Promise<WorkspaceDatabases | null> {
    const created = await this.createWorkspace(workspacePath);
    return created ? (await this.openWorkspace(created.workspacePath)).workspaceDatabases : null;
  }

  /** Abre un workspace (sin ruta, se pide al usuario) y lo agrega al organizer. */
  async openWorkspace(workspacePath: string | null, focus = true): Promise<OpenedWorkspaceResult> {
    this._databaseService.clearLastOpenError();
    const result: OpenedWorkspaceResult = { workspaceDatabases: null, wasOpened: false, token: null };
    if (!workspacePath) {
      workspacePath = await this._fileDialogService.showOpenDialog('organizer.openWorkspace', [{ name: 'organizer.workspaces', extensions: [WorkspaceExtension] }]);
      if (!workspacePath) {
        return result;
      }
    }
    try {
      const workspaceId = await this._databaseService.getId(workspacePath);
      if (workspaceId && this._dbTokenByWorkspaceId.has(workspaceId)) {
        result.wasOpened = true;
        result.workspaceDatabases = this._databaseService.get(workspaceId);
      } else {
        const opened = await this._databaseService.open(workspacePath, DatabaseConsumerId.Organizer);
        if (opened) {
          const openedId = opened.dbs.id;
          result.workspaceDatabases = opened.dbs;
          result.token = opened.token;
          this._dbTokenByWorkspaceId.set(openedId, opened.token);
          this._invalidationSubscriptionByWorkspaceId.set(openedId, opened.invalidation$.subscribe(() => void this._onWorkspaceForceClose(openedId)));
          this._initWorkspace(openedId, null, true);
          this._workspaceIds$.nextTransaction([...this._workspaceIds$.value, openedId], generateTransactionId(TxSuffix.WorkspaceIds));
        }
      }
      if (!this._focusedWorkspaceId$.value && focus) {
        this.setFocusedWorkspace(result.workspaceDatabases?.id ?? null);
      }
    } catch (error) {
      console.warn(error);
    }
    return result;
  }

  get lastOpenError(): { path: string; message: string } | null {
    return this._databaseService.lastOpenError;
  }

  setFocusedWorkspace(workspaceId: string | null, transactionId = generateTransactionId(TxSuffix.FocusedWorkspaceId)): void {
    this._focusedWorkspaceId$.nextTransaction(workspaceId, transactionId);
  }

  /** Borra el workspace del disco (el cierre en el organizer llega por la invalidacion). */
  removeWorkspace(workspacePath: string, doRemoveMediaFiles = false): Promise<void> {
    return this._databaseService.removeWorkspace(workspacePath, doRemoveMediaFiles);
  }

  closeWorkspace(workspaceId: string): Promise<void> {
    return this._closeWorkspace(workspaceId);
  }

  /** Cierra, repara la base y vuelve a abrir el workspace. */
  async repairWorkspace(workspaceId: string): Promise<boolean> {
    return this._reopenAfter(workspaceId, (path) => this._databaseService.repair(path));
  }

  /** Cierra, vuelve al backup que dejo una reparacion y reabre el workspace. */
  async restoreWorkspaceBackup(workspaceId: string, backupSuffix: string): Promise<boolean> {
    return this._reopenAfter(workspaceId, (path) => this._databaseService.restoreBackup(path, backupSuffix));
  }

  /** Abre la carpeta del workspace en el explorador del sistema. */
  async revealWorkspace(workspaceId: string | null): Promise<void> {
    const workspace = workspaceId ? this._databaseService.get(workspaceId) : null;
    if (workspace) {
      await invoke('open_folder', { path: workspace.folderPath });
    }
  }

  /** Muestra un workspace con datos de otra ventana (sin abrir la base). */
  setWorkspace(id: string, data: { elements: OrganizerElement[]; selectedElements: OrganizerElement[]; focusedContainer: FocusedContainer; canNavigateFocusedPath: boolean; workspaceTimelineByPlaybackId: Map<string, WorkspaceTimeline | null> } | null, transactionId = generateTransactionId(TxSuffix.WorkspaceIds)): void {
    const observables = this._workspaceObservables.get(id);
    if (observables) {
      if (data) {
        this._organizerElementsService.setElementsData(id, data.elements);
        observables.nextAllObservables(data);
      }
    } else {
      this._initWorkspace(id, data?.elements ?? null, false);
      if (data) {
        this._workspaceObservables.get(id)!.nextAllObservables(data);
      }
    }
    if (data) {
      this._organizerElementsService.selectElements(id, data.selectedElements.map((e) => e._id));
    }
    this._workspaceIds$.nextTransaction(Array.from(new Set([...this._workspaceIds$.value, id])), transactionId);
  }

  unsetWorkspace(workspaceId: string, transactionId = generateTransactionId(TxSuffix.WorkspaceIds)): void {
    const observables = this._workspaceObservables.get(workspaceId);
    if (!observables) {
      return;
    }
    observables.complete();
    this._workspaceObservables.delete(workspaceId);
    this._organizerElementsService.destroyWorkspaceElements(workspaceId);
    if (this._workspaceIds$.value.includes(workspaceId)) {
      this._workspaceIds$.nextTransaction(this._workspaceIds$.value.filter((v) => v !== workspaceId), transactionId);
    }
  }

  // -- Abrir timelines -------------------------------------------------------

  /** Cuántas veces se pidió abrir algo en cada reproductor. */
  private readonly _openRequests = new Map<string, number>();

  /**
   * Abre un timeline en el reproductor que corresponde (codificacion o
   * anotacion; showcase en esa ventana). Marca si los videos existen y
   * actualiza la navegacion. `null` cierra el timeline del reproductor.
   */
  async setTimeline(timeline: TimelineDocument | null, workspace: WorkspaceInfo, options: SetTimelineOptions = {}): Promise<boolean> {
    const { focusTimelineComponent = true, newPlaybackInstance = false, timelineType = null, omitOpenClipHintCollection = false, transactionId } = options;
    const observables = this._workspaceObservables.get(workspace.id);
    if (!observables) {
      return false;
    }
    let kind: PlaybackKind;
    if (timelineType) {
      kind = timelineType === TimelineType.Coding ? PlaybackKind.Coding : PlaybackKind.Annotation;
    } else if (timeline) {
      kind = timeline.timelineType === TimelineType.Coding ? PlaybackKind.Coding : PlaybackKind.Annotation;
    } else {
      // Sin timeline: se cierra el del reproductor enfocado (no otro).
      kind = this._playback?.getFocusedKind() === PlaybackKind.Coding ? PlaybackKind.Coding : PlaybackKind.Annotation;
    }
    if (this._playback?.isShowcaseWindow()) {
      kind = PlaybackKind.Showcase;
    }
    const playbackId = this._playbackId(kind);
    const current = observables.getWorkspaceTimelineByPlaybackId(playbackId);
    const isSameTimeline = current?.timeline._id === timeline?._id;
    // Vale lo último que se pidió abrir, aunque lo anterior (en un disco lento) termine después.
    const request = (this._openRequests.get(playbackId) ?? 0) + 1;
    if (!newPlaybackInstance) this._openRequests.set(playbackId, request);

    if (!isSameTimeline || newPlaybackInstance) {
      const next: WorkspaceTimeline | null = timeline ? structuredClone({ timeline, workspace }) : null;
      if (next) {
        await this._updateVideosExistence(next);
      }
      if (!newPlaybackInstance && this._openRequests.get(playbackId) !== request) {
        return false;
      }
      if (!newPlaybackInstance) {
        observables.nextWorkspaceTimelineByPlaybackId(playbackId, next, transactionId);
      }
      this.updateCanNavigateFocusedPath(workspace.id, next?.timeline._id ?? null);
      if (newPlaybackInstance) {
        await this._playback?.createPlayback(kind, new BehaviorSubject(next).asObservable());
      } else {
        await this._playback?.setWorkspaceTimeline(playbackId, observables.getWorkspaceTimeline$ByPlaybackId(playbackId));
      }
    } else if (transactionId && current) {
      observables.nextWorkspaceTimelineByPlaybackId(playbackId, current, transactionId);
    }

    if (!newPlaybackInstance && this._isMainWindow) {
      if (timeline && timeline.timelineType !== TimelineType.Coding && !omitOpenClipHintCollection) {
        void this._presentOpenClipHintCollection();
      }
      if (focusTimelineComponent) {
        this._layout?.focusTimelineComponent(timeline?.timelineType === TimelineType.Coding ? ComponentType.CodingTimeline : ComponentType.AnnotationTimeline);
      }
    }
    return true;
  }

  /** True si todos esos timelines estan abiertos en algun reproductor. */
  areOrganizerTimelinesOpen(timelines: readonly TimelineDocument[]): boolean {
    if (timelines.length === 0) {
      return false;
    }
    return this._workspaceObservables.get(timelines[0].workspaceId)?.areTimelinesOpen(timelines.map((t) => t._id)) ?? false;
  }

  // -- Agregar elementos -----------------------------------------------------

  /** Un timeline por video (sin rutas, se piden). Abre el primero. */
  async addTimelinesFromVideoPaths(workspaceId: string, payload: Partial<TimelineDocument> = {}, videoPaths: string[] = [], undoRedoId: string | null = getUndoRedoId('add-timelines-from-video-paths'), openTimeline = true): Promise<TimelineDocument[]> {
    const databases = this._dbs(workspaceId);
    if (videoPaths.length === 0) {
      videoPaths = await this._fileDialogService.showOpenDialogMultiple('dialogs.openVideos', [{ name: 'dialogs.nameVideos', extensions: VideoExtensions }]);
    }
    const prepared: { timeline: TimelineDocument; kind: TimelineAnnotationKind }[] = [];
    for (const videoPath of videoPaths) {
      const timelineId = this._timelineId(OrganizerServiceConstants.videoPrefix);
      let timeline = await createTimelineForClip(timelineId, payload.parentId ?? null, databases.workspace, videoPath);
      // Una secuencia de codificacion puede no tener video.
      if (!timeline && !videoPath && payload.timelineType === TimelineType.Coding) {
        const media = createMediaFromParams('coding', 1000, 25.0, 1920, 1080, 0, MediaType.Video, timelineId, workspaceId);
        timeline = createTimeline(this._languageService.translate('organizer.newCodingSequence'), TimelineType.Video, timelineId, payload.parentId ?? null, workspaceId, media);
      }
      if (timeline) {
        prepared.push({ timeline: withoutOrder({ ...timeline, ...payload }), kind: 'video' });
      }
    }
    return this._addPreparedTimelines(workspaceId, prepared, undoRedoId, openTimeline);
  }

  /** Una secuencia de codificacion vacia (sin video). */
  addCodingSequence(workspaceId: string, parentId: string | null = null): Promise<TimelineDocument[]> {
    return this.addTimelinesFromVideoPaths(workspaceId, { parentId, timelineType: TimelineType.Coding }, ['']);
  }

  /** Un timeline (slide) por imagen. */
  async addTimelinesFromImagePaths(workspaceId: string, payload: Partial<TimelineDocument> = {}, imagePaths: string[] = [], undoRedoId: string | null = getUndoRedoId('add-timelines-from-image-paths'), openTimeline = true): Promise<TimelineDocument[]> {
    const databases = this._dbs(workspaceId);
    if (imagePaths.length === 0) {
      imagePaths = await this._fileDialogService.showOpenDialogMultiple('dialogs.openImages', [{ name: 'dialogs.nameImages', extensions: ImageStaticExtensions }]);
    }
    const prepared: { timeline: TimelineDocument; kind: TimelineAnnotationKind }[] = [];
    for (const imagePath of imagePaths) {
      const timeline = await createTimelineForImage(this._timelineId(OrganizerServiceConstants.imagePrefix), payload.parentId ?? null, databases.workspace, imagePath);
      if (timeline) {
        prepared.push({ timeline: withoutOrder({ ...timeline, ...payload }), kind: 'image' });
      }
    }
    return this._addPreparedTimelines(workspaceId, prepared, undoRedoId, openTimeline);
  }

  /** Slide o pizarra tactica vacios. */
  async addTimelineWithType(workspaceId: string, type: TimelineType.Slide | TimelineType.TacticalBoard, parentId: string | null = null, undoRedoId: string | null = getUndoRedoId('add-timeline-type'), openTimeline = true): Promise<TimelineDocument | null> {
    const isSlide = type === TimelineType.Slide;
    const timelineId = this._timelineId(isSlide ? OrganizerServiceConstants.slidePrefix : OrganizerServiceConstants.tacticalBoardPrefix);
    const timeline = isSlide
      ? createTimelineForSlide(this._languageService.translate('organizer.newSlide'), timelineId, parentId, workspaceId)
      : createTimelineForTacticalBoard(this._languageService.translate('organizer.newTacticalBoard'), timelineId, parentId, workspaceId);
    const added = await this._addPreparedTimelines(workspaceId, [{ timeline: withoutOrder(timeline), kind: isSlide ? 'slide' : 'tactical-board' }], undoRedoId, openTimeline);
    return added[0] ?? null;
  }

  /**
   * «Importar contenedor» de la referencia: trae un `.tobbycontainer` como una carpeta nueva con
   * sus secuencias y dibujos, y copia los vídeos al proyecto. Devuelve cuántas secuencias entraron.
   * La codificación viaja con ids nuevos. Tracking/calibración siguen aplazados.
   */
  async importContainer(workspaceId: string, parentId: string | null = null, containerPath = '', notify = true): Promise<number> {
    const databases = this._dbs(workspaceId);
    if (!containerPath) {
      containerPath = (await this._fileDialogService.showOpenDialog('Importar contenedor', [{ name: 'Contenedores de Tobby', extensions: [ContainerImportExtension] }])) ?? '';
    }
    if (!containerPath) {
      return 0;
    }
    try {
      const imported = await invoke<{ json: string; renamedDatas: Record<string, string> }>('import_container_file', {
        input: containerPath,
        workspaceFolder: databases.workspace.folderPath,
        dirs: { videos: VideosPath, datas: DatasPath, images: ImagesPath, xmls: XmlsPath },
      });
      const undoRedoId = getUndoRedoId('import-container');
      const parentContainerId = `imported-container${OrganizerServiceConstants.separator}${generateObjectId()}`;
      const [parent] = this.addContainers(workspaceId, [{ _id: parentContainerId, parentId, name: parsePath(containerPath).name, expanded: true, color: '#395292' }], undoRedoId);
      if (!parent) {
        return 0;
      }
      const data = buildContainerImport(JSON.parse(imported.json), { workspaceId, parentContainerId, renamedDatas: imported.renamedDatas ?? {}, newId: generateObjectId });
      if (data.containers.length > 0) {
        this.addContainers(workspaceId, data.containers, undoRedoId);
      }
      const timelines = data.timelines.length > 0 ? this._organizerElementsService.addTimelines(workspaceId, data.timelines, undoRedoId) : [];
      if (this._annotations) {
        // Una secuencia sin dibujos en el contenedor recibe el dibujo base de su medio.
        const missing = new Set(data.timelinesWithoutAnnotations);
        const base = timelines
          .filter((timeline) => missing.has(timeline._id) && timeline.medias[0])
          .map((timeline) => {
            const type = timeline.medias[0].type;
            const kind: TimelineAnnotationKind = type === MediaType.Slide ? 'slide' : type === MediaType.TacticalBoard ? 'tactical-board' : 'video';
            return this._annotations!.createTimelineAnnotation(timeline, timeline.medias[0], kind);
          });
        const annotations = [...data.annotations, ...base];
        if (annotations.length > 0) {
          this._annotations.addItems(annotations, undoRedoId);
        }
      }
      const codingChanges = Object.entries(data.codingItemsByType).flatMap(([type, documents]) => (documents ?? []).map((document) => ({ dbType: type as DatabaseType, id: document['_id'], document: document as any })));
      if (codingChanges.length) {
        databases.applyChanges(codingChanges);
        // Deshacer la importación también quita sus códigos y eventos.
        this._undoRedoService.add({
          groupId: undoRedoId,
          undo: () => databases.applyChanges(codingChanges.map(({ dbType, id }) => ({ dbType, id, document: null }))),
          redo: () => databases.applyChanges(codingChanges),
        });
      }
      if (notify) this._notificationsCenterService.addNotification({ type: NotificationType.Info, title: 'Contenedor importado', description: [`${timelines.length} secuencia(s) en «${parent.name}»`] });
      return timelines.length;
    } catch (error) {
      this._notificationsCenterService.addNotification({ type: NotificationType.Error, title: 'No se pudo importar el contenedor', description: [error instanceof Error ? error.message : String(error)] });
      return 0;
    }
  }

  updateElements(previousElements: readonly OrganizerElement[], payloads: readonly Partial<OrganizerElement>[], saveInDatabase = true, undoRedoId: string | null = getUndoRedoIdByOrganizer('update-elements', previousElements[0])): OrganizerElement[] {
    return this._organizerElementsService.updateElements(previousElements, payloads, saveInDatabase, undoRedoId);
  }

  addTimelines(workspaceId: string, payloads: TimelineDocument[], undoRedoId: string | null = getUndoRedoIdByOrganizer('add-timelines', payloads[0])): TimelineDocument[] {
    return this._organizerElementsService.addTimelines(workspaceId, payloads, undoRedoId);
  }

  addContainers(workspaceId: string, payloads: Partial<ContainerDocument>[], undoRedoId: string | null = getUndoRedoIdByOrganizer('add-containers', payloads[0] as ContainerDocument), uniqueName = false): ContainerDocument[] {
    return this._organizerElementsService.addContainers(workspaceId, payloads, undoRedoId, uniqueName);
  }

  // -- Borrar ----------------------------------------------------------------

  /**
   * Borra elementos y todo lo que tengan adentro, con sus anotaciones y datos
   * de codificacion. Deshacer restaura todo junto.
   */
  removeElements(elements: readonly OrganizerElement[], undoRedoId: string | null = getUndoRedoIdByOrganizer('remove-organizer', elements[0]), removeRelatedData = true, doRemoveMediaFiles = false): OrganizerElement[] {
    if (elements.length === 0) {
      return [];
    }
    const workspaceId = elements[0].workspaceId;
    const workspaceElements = this._organizerElementsService.getElementsByWorkspaceId(workspaceId);
    const extraIds = elements.filter(isContainerElement).flatMap((container) =>
      workspaceElements.filter((v) => !elements.some((e) => e._id === v._id) && this._organizerElementsService.isAncestor(v, container._id)).map((v) => v._id),
    );
    const toRemove = Array.from(new Set([...elements.map((v) => v._id), ...extraIds]))
      .map((id) => this._organizerElementsService.getElementFromMemory(workspaceId, id))
      .filter((v): v is OrganizerElement => !!v);
    const timelines = toRemove.filter(isTimelineElement);
    const containers = toRemove.filter(isContainerElement);
    const timelineIds = timelines.map((v) => v._id);
    const codingTimelineIds = timelines.filter((v) => v.timelineType === TimelineType.Coding).map((v) => v._id);

    let removedAnnotations: unknown[] = [];
    let removedCodingItems: unknown = null;
    if (removeRelatedData) {
      removedAnnotations = this._annotations?.removeGroupKeysData(workspaceId, timelineIds, null) ?? [];
      if (codingTimelineIds.length > 0) {
        removedCodingItems = this._coding?.removeGroupKeysData(workspaceId, codingTimelineIds, null) ?? null;
      }
    }
    this._organizerElementsService.removeElements(toRemove, null, doRemoveMediaFiles);

    if (undoRedoId) {
      const undoContainers = structuredClone(containers);
      const undoTimelines = structuredClone(timelines);
      const undoAnnotations = structuredClone(removedAnnotations);
      const undoCodingItems = structuredClone(removedCodingItems);
      const redoElements = structuredClone(toRemove);
      this._undoRedoService.add({
        groupId: undoRedoId,
        undo: () => {
          this._organizerElementsService.addElements(undoContainers, undoTimelines);
          if (removeRelatedData) {
            if (undoAnnotations.length > 0) {
              this._annotations?.addItems(undoAnnotations, null);
            }
            if (undoCodingItems) {
              this._coding?.addGroupKeysData(undoCodingItems, null);
            }
          }
        },
        redo: () => {
          if (removeRelatedData) {
            if (codingTimelineIds.length > 0) {
              this._coding?.removeGroupKeysData(workspaceId, codingTimelineIds, null);
            }
            this._annotations?.removeGroupKeysData(workspaceId, timelineIds, null);
          }
          this.removeElements(redoElements, null, false);
        },
      });
    }
    this._organizerElementsService.updateOrder(workspaceId, undoRedoId);
    return toRemove;
  }

  // -- Portapapeles ----------------------------------------------------------

  setClipboard(action: ClipboardAction, workspaceId: string | null, elementIds: string[]): void {
    this._clipboardAction = action;
    this._clipboardWorkspaceId = workspaceId;
    this._clipboardElementIds = elementIds;
  }

  /**
   * Pega lo copiado/cortado. Los elementos elegidos van a `toParentId` (o
   * quedan con su padre si no se indica); lo que estaba dentro de carpetas
   * copiadas mantiene su estructura. Copiar duplica (con medias y
   * anotaciones); cortar mueve.
   */
  async pasteElementsFromClipboard(toWorkspaceId: string, toParentId?: string | null): Promise<void> {
    if (this._clipboardElementIds.length === 0 || !this._clipboardWorkspaceId) {
      return;
    }
    const fromWorkspaceId = this._clipboardWorkspaceId;
    if (!this._databaseService.get(fromWorkspaceId)) {
      return;
    }
    const undoRedoId = getUndoRedoId('paste-elements');
    const service = this._organizerElementsService;
    const clipboardElements = service.getElementsFromMemoryByIds(fromWorkspaceId, this._clipboardElementIds);
    const containerElements = clipboardElements.filter(isContainerElement);
    // Dentro del mismo proyecto lo cortado se mueve: cada carpeta sigue siendo la misma.
    const isMove = this._clipboardAction === ClipboardAction.Cut && toWorkspaceId === fromWorkspaceId;
    const destination = isMove && toParentId ? service.getElementFromMemory(toWorkspaceId, toParentId) : null;
    if (destination && containerElements.some((v) => v._id === destination._id || service.isAncestor(destination, v._id))) {
      this._notificationsCenterService.addNotification({ type: NotificationType.Warning, title: 'No se puede pegar ahí', description: ['Una carpeta no puede ir dentro de sí misma. Elige otra carpeta: lo cortado sigue listo para pegar.'] });
      return;
    }
    const individualElements = clipboardElements.filter((v) => containerElements.every((c) => !service.isAncestor(v, c._id)));
    const hierarchicalElements = service.getElementsByWorkspaceId(fromWorkspaceId).filter((v) => containerElements.some((c) => service.isAncestor(v, c._id)));
    const elementsToPaste = uniqBy([...individualElements, ...hierarchicalElements], (v) => v._id);
    const elements = structuredClone(elementsToPaste);
    const newContainerIds = new Map((isMove ? [] : elements.filter(isContainerElement)).map((v) => [v._id, `container|${generateObjectId()}`]));

    const toWorkspaceElements = service.getElementsByWorkspaceId(toWorkspaceId);
    const countChildren = (parentId: string | null | undefined) => toWorkspaceElements.filter((v) => v.parentId === parentId).length;
    let baseOrder = countChildren(toParentId);
    let iBaseOrder = 0;
    const individualIds = new Set(individualElements.map((v) => v._id));
    const containers: ContainerDocument[] = [];
    const timelines: TimelineDocument[] = [];
    const timelineParentIds: (string | null)[] = [];

    for (const element of elements) {
      let parentId = element.parentId;
      let order = element.order;
      if (individualIds.has(element._id) && element._id !== toParentId) {
        if (toParentId === undefined) {
          parentId = element.parentId ? (newContainerIds.get(element.parentId) ?? element.parentId) : element.parentId;
          baseOrder = countChildren(element.parentId);
        } else {
          parentId = toParentId;
        }
        order = baseOrder + iBaseOrder;
        iBaseOrder += 1;
      } else if (element.parentId) {
        parentId = newContainerIds.get(element.parentId) ?? element.parentId;
      }
      element.parentId = parentId;
      element.order = order;
      if (isContainerElement(element)) {
        containers.push({ ...element, _id: newContainerIds.get(element._id) ?? element._id });
      } else {
        timelines.push(element);
        timelineParentIds.push(parentId);
      }
    }

    if (this._clipboardAction === ClipboardAction.Copy) {
      if (containers.length > 0) {
        service.addContainers(toWorkspaceId, containers, undoRedoId);
      }
      if (timelines.length > 0) {
        // Las secuencias de codificacion en el mismo workspace comparten el video.
        const copyMediaFiles = timelines.map((v) => fromWorkspaceId !== toWorkspaceId || v.timelineType !== TimelineType.Coding);
        await this._copyTimelines(toWorkspaceId, timelines, copyMediaFiles, (timeline, i) => (timeline.parentId = timelineParentIds[i]), undoRedoId);
      }
    } else if (this._clipboardAction === ClipboardAction.Cut) {
      if (isMove) {
        // Mismo workspace: solo cambian padre y orden.
        const original = new Map(elementsToPaste.map((v) => [v._id, v]));
        service.updateElements(
          elements.map((v) => original.get(v._id)!),
          elements.map((v) => ({ parentId: v.parentId, order: v.order })),
          true,
          undoRedoId,
        );
      } else {
        if (containers.length > 0) {
          service.addContainers(toWorkspaceId, containers, undoRedoId);
        }
        if (timelines.length > 0) {
          await this._copyTimelines(toWorkspaceId, timelines, timelines.map(() => true), (timeline, i) => (timeline.parentId = timelineParentIds[i]), undoRedoId);
        }
        this.removeElements(elementsToPaste, undoRedoId, false);
      }
      // Lo cortado se pega una sola vez.
      this._clipboardAction = ClipboardAction.None;
      this._clipboardElementIds = [];
    }
  }

  // -- Recortes --------------------------------------------------------------

  /** Guarda recortes de un timeline como timelines nuevos (en la carpeta destino que corresponda). */
  saveCutouts(timeline: TimelineDocument, cutouts: Cutout[], toSelectedContainer = false, toWorkspaceId: string | null = null, undoRedoId: string | null = getUndoRedoId('save-cutout')): Promise<TimelineDocument[]> {
    const containerId =
      toWorkspaceId && timeline.workspaceId !== toWorkspaceId
        ? this.getDestinationContainerIdByWorkspaceId(toWorkspaceId, null, toSelectedContainer)
        : this.getDestinationContainerIdByWorkspaceId(timeline.workspaceId, timeline.parentId, toSelectedContainer);
    return this.saveCutoutsIntoContainerId(timeline, cutouts, containerId, toWorkspaceId, undoRedoId);
  }

  async saveCutoutsIntoContainerId(timeline: TimelineDocument, cutouts: Cutout[], containerId: string | null | undefined, toWorkspaceId: string | null = null, undoRedoId: string | null = getUndoRedoId('save-cutout-from-timeline')): Promise<TimelineDocument[]> {
    const reference = structuredClone(timeline);
    // Un recorte de codificacion es un clip de video comun.
    if (timeline.timelineType === TimelineType.Coding) {
      reference.timelineType = TimelineType.Video;
    }
    // Live: el archivo todavía se escribe; el recorte apunta a él sin copiarlo y sigue «capturando».
    const capturing = !!timeline.medias[0]?.video?.isCapturing;
    if (reference.medias[0] && !capturing) {
      reference.medias[0].video.isCapturing = false;
    }
    if (!timeline.sourceId) {
      reference.sourceId = timeline._id;
    }
    if (capturing) {
      return this._createCutoutTimelines(reference, cutouts, false, containerId, toWorkspaceId, undoRedoId);
    }
    const isCapture = !!timeline.medias[0]?.capture;
    return isCapture
      ? this._createCutoutTimelinesFromCapture(reference, cutouts, true, timeline.fps, containerId, toWorkspaceId, undoRedoId)
      : this._createCutoutTimelines(reference, cutouts, true, containerId, toWorkspaceId, undoRedoId);
  }

  // -- Delegacion al arbol ---------------------------------------------------

  getElements$ByWorkspaceId(workspaceId: string): Observable<OrganizerElement[]> {
    return this._organizerElementsService.getElements$ByWorkspaceId(workspaceId);
  }
  getSelectedElementsByWorkspaceId(workspaceId: string): OrganizerElement[] {
    return this._organizerElementsService.getSelectedElementsByWorkspaceId(workspaceId);
  }
  getSelectedElements$ByWorkspaceId(workspaceId: string): Observable<OrganizerElement[]> {
    return this._organizerElementsService.getSelectedElements$ByWorkspaceId(workspaceId);
  }
  selectElements(workspaceId: string, elementIds: string[]): void {
    this._organizerElementsService.selectElements(workspaceId, elementIds);
  }
  getElementsByWorkspaceId(workspaceId: string): OrganizerElement[] {
    return this._organizerElementsService.getElementsByWorkspaceId(workspaceId);
  }
  getContainersByWorkspaceId(workspaceId: string): ReadonlyMap<string, ContainerDocument> {
    return this._organizerElementsService.getContainersByWorkspaceId(workspaceId);
  }
  updateOrder(workspaceId: string, undoRedoId: string | null = getUndoRedoId('update-order')): void {
    this._organizerElementsService.updateOrder(workspaceId, undoRedoId);
  }
  getElementFromMemory(workspaceId: string, id: string): OrganizerElement | null {
    return this._organizerElementsService.getElementFromMemory(workspaceId, id);
  }
  getElement(workspaceId: string, elementId: string): OrganizerElement | null {
    return this._organizerElementsService.getElement(workspaceId, elementId);
  }
  getContainerName(workspaceId: string, containerId: string): string | null {
    return this.getElement(workspaceId, containerId)?.name ?? null;
  }
  getElementFromDb(workspaceId: string, elementId: string): OrganizerElement | null {
    return this._organizerElementsService.getElementFromDb(workspaceId, elementId);
  }
  getElementsFromMemory(workspaceId: string, containerId: string | null = null, onlyTimelines = false): OrganizerElement[] {
    return this._organizerElementsService.getElementsFromMemory(workspaceId, containerId, onlyTimelines);
  }
  getElementsFromDb(workspaceId: string, containerId: string | null = null, onlyTimelines = false): OrganizerElement[] {
    return this._organizerElementsService.getElementsFromDb(workspaceId, containerId, onlyTimelines);
  }

  // -- Privados --------------------------------------------------------------

  private _dbs(workspaceId: string): WorkspaceDatabases {
    const databases = this._databaseService.get(workspaceId);
    if (!databases) {
      throw new Error(`Workspace '${workspaceId}' is not opened`);
    }
    return databases;
  }

  private _timelineId(prefix: string): string {
    return `${prefix}${OrganizerServiceConstants.separator}${generateObjectId()}`;
  }

  private _playbackId(kind: PlaybackKind): string {
    return this._playback?.getPlaybackId(kind) ?? kind;
  }

  private _initWorkspace(workspaceId: string, elements: OrganizerElement[] | null, loadFromDb: boolean): void {
    this._organizerElementsService.initWorkspaceElements(workspaceId, elements, loadFromDb);
    this._workspaceObservables.set(
      workspaceId,
      new OrganizerWorkspaceObservables(workspaceId, this._organizerElementsService.getElements$ByWorkspaceId(workspaceId), () => this._organizerElementsService.getElementsByWorkspaceId(workspaceId)),
    );
  }

  /** Agrega timelines ya armados con su anotacion base y abre el primero. */
  private async _addPreparedTimelines(workspaceId: string, prepared: { timeline: TimelineDocument; kind: TimelineAnnotationKind }[], undoRedoId: string | null, openTimeline: boolean): Promise<TimelineDocument[]> {
    if (prepared.length === 0) {
      return [];
    }
    const timelines = this._organizerElementsService.addTimelines(workspaceId, prepared.map((v) => v.timeline), undoRedoId);
    if (timelines.length > 0 && this._annotations) {
      const annotations = prepared.map(({ timeline, kind }) => this._annotations!.createTimelineAnnotation(timeline, timeline.medias[0], kind));
      this._annotations.addItems(annotations, undoRedoId);
    }
    // Al deshacer/rehacer (undoRedoId null) no se abre nada.
    if (timelines.length > 0 && openTimeline && undoRedoId) {
      await this.setTimeline(timelines[0], this._dbs(workspaceId).workspace);
    }
    return timelines;
  }

  private async _copyTimelines(toWorkspaceId: string, fromTimelines: TimelineDocument[], copyMediaFiles: boolean[], mutate: ((timeline: TimelineDocument, i: number) => void) | null = null, undoRedoId: string | null = getUndoRedoId('copy-timelines')): Promise<TimelineDocument[]> {
    if (fromTimelines.length === 0) {
      return [];
    }
    const from = this._dbs(fromTimelines[0].workspaceId);
    const to = this._dbs(toWorkspaceId);
    const toTimelines: TimelineDocument[] = [];
    const copiedVideos = new Map<string, string>();
    for (let i = 0; i < fromTimelines.length; i += 1) {
      const toTimeline = structuredClone(fromTimelines[i]);
      mutate?.(toTimeline, i);
      const prefix = fromTimelines[i]._id.split(OrganizerServiceConstants.separator)[0] || OrganizerServiceConstants.videoPrefix;
      toTimeline._id = this._timelineId(prefix);
      toTimeline.workspaceId = toWorkspaceId;
      toTimeline.medias = await copyMedias(toTimeline, { id: from.id, folderPath: from.folderPath }, { id: to.id, folderPath: to.folderPath }, copyMediaFiles[i], copiedVideos);
      toTimelines.push(withoutOrder(toTimeline));
    }
    const result = this._organizerElementsService.addTimelines(toWorkspaceId, toTimelines, undoRedoId);
    await this._annotations?.copyGroupKeysData(from.id, fromTimelines.map((v) => v._id), to.id, toTimelines.map((v) => v._id), undoRedoId);
    const codingIndexes = fromTimelines.map((v, i) => (v.timelineType === TimelineType.Coding ? i : -1)).filter((i) => i >= 0);
    if (codingIndexes.length > 0) {
      await this._coding?.copyGroupKeysData(from.id, codingIndexes.map((i) => fromTimelines[i]._id), to.id, codingIndexes.map((i) => toTimelines[i]._id), undoRedoId);
    }
    return result;
  }

  private _createCutoutTimelines(timeline: TimelineDocument, cutouts: Cutout[], copyMediaFiles: boolean, parentId: string | null | undefined, toWorkspaceId: string | null, undoRedoId: string | null): Promise<TimelineDocument[]> {
    const workspaceId = toWorkspaceId ?? timeline.workspaceId;
    const mutate = (v: TimelineDocument, index: number) => {
      const cutout = cutouts[index];
      v.name = cutout.name;
      v.notes = cutout.notes;
      v.tags = cutout.tags;
      if (cutout.color) {
        v.color = cutout.color;
      }
      v.parentId = parentId !== undefined ? parentId : (cutout.containerId ?? null);
      v.startOffset = Math.max(cutout.startTime, v.startOffset);
      v.endOffset = Math.max(v.end - cutout.endTime, v.endOffset);
      // La miniatura se recalcula con el nuevo rango.
      delete v.thumbnail;
    };
    return this._copyTimelines(workspaceId, cutouts.map(() => timeline), cutouts.map(() => copyMediaFiles), mutate, undoRedoId);
  }

  /** Recortes de una captura: el video sigue creciendo, asi que se ajusta la duracion de cada uno. */
  private async _createCutoutTimelinesFromCapture(timeline: TimelineDocument, cutouts: Cutout[], copyMediaFiles: boolean, fps: number, parentId: string | null | undefined, toWorkspaceId: string | null, undoRedoId: string | null): Promise<TimelineDocument[]> {
    const workspaceId = toWorkspaceId ?? timeline.workspaceId;
    const databases = this._dbs(workspaceId);
    const firstAnnotation = this._annotations?.getItemsByTimelineId(timeline._id)[0] ?? null;
    const timelines: TimelineDocument[] = [];
    const annotations: any[] = [];
    for (const cutout of cutouts) {
      const v = structuredClone(timeline);
      const prefix = timeline._id.split(OrganizerServiceConstants.separator)[0] || OrganizerServiceConstants.videoPrefix;
      v._id = this._timelineId(prefix);
      v.workspaceId = workspaceId;
      v.name = cutout.name;
      v.notes = cutout.notes;
      v.tags = cutout.tags;
      if (cutout.color) {
        v.color = cutout.color;
      }
      v.parentId = parentId !== undefined ? parentId : (cutout.containerId ?? null);
      v.startOffset = Math.max(cutout.startTime, v.startOffset);
      v.length = Math.max(v.length, cutout.endTime);
      delete v.thumbnail;
      const frames = millisecondsToFrames(v.length, fps);
      if (cutout.endTime === v.length) {
        v.end = framesToMilliseconds(frames - 1, fps);
        v.endOffset = 0;
      } else {
        v.endOffset = Math.max(timeline.end - cutout.endTime, timeline.endOffset);
      }
      v.medias = await copyMedias(v, databases, databases, copyMediaFiles);
      const media = v.medias[0];
      media.video.isCapturing = false;
      media.video.length = v.length;
      media.video.frames = frames;
      timelines.push(withoutOrder(v));
      if (firstAnnotation) {
        const annotation = structuredClone(firstAnnotation);
        annotation._id = `${annotation.innerType}|${generateObjectId()}`;
        annotation.timelineId = v._id;
        annotation.workspaceId = workspaceId;
        annotation.mediaId = media.id;
        annotation.endTime = v.end;
        annotation.options = { ...annotation.options, dataId: annotation._id, timelineId: v._id, mediaId: media.id };
        annotations.push(annotation);
      }
    }
    if (timelines.length === 0) {
      return [];
    }
    const added = this._organizerElementsService.addTimelines(workspaceId, timelines, undoRedoId);
    if (added.length > 0 && annotations.length > 0) {
      this._annotations?.addItems(annotations, undoRedoId);
    }
    return added;
  }

  /** Marca si los videos del timeline existen en disco (y actualiza los timelines del workspace que los usan). */
  private async _updateVideosExistence(workspaceTimeline: WorkspaceTimeline): Promise<void> {
    const { workspace, timeline } = workspaceTimeline;
    const videoMedias = timeline.medias.filter((m) => m.type === MediaType.Video && m.video.filePath);
    for (const media of videoMedias) {
      const exists = await invoke<boolean>('path_exists', { path: getAbsolutePath(workspace, media.video) });
      if (media.video.exists === exists) {
        continue;
      }
      media.video.exists = exists;
      const stored = this._timelineService.getItemFromDb(workspace.id, timeline._id);
      if (stored) {
        const medias = stored.medias.map((m) => (m.id === media.id ? { ...m, video: { ...m.video, exists } } : m));
        this._timelineService.updateItems([stored], [{ medias }], true, null);
      }
    }
  }

  private async _presentOpenClipHintCollection(): Promise<void> {
    if (this._openClipCollectionFirstHintId && this._hintService.isVisible(this._openClipCollectionFirstHintId)) {
      return;
    }
    const hint = await this._hintService.presentCollection(HintCollectionType.OpenClip);
    if (hint) {
      this._openClipCollectionFirstHintId = hint.id;
    }
  }

  private async _reopenAfter(workspaceId: string, task: (path: string) => Promise<unknown>): Promise<boolean> {
    const databases = this._databaseService.get(workspaceId);
    if (!databases) {
      return false;
    }
    const path = databases.path;
    await this._closeWorkspace(workspaceId);
    if (await this._databaseService.isOpened(path)) {
      await this._databaseService.forceClose(workspaceId);
    }
    await task(path);
    return !!(await this.openWorkspace(path)).workspaceDatabases;
  }

  private async _closeWorkspace(workspaceId: string): Promise<void> {
    // Sin esto, cerrar dispararia tambien el cierre forzado.
    this._invalidationSubscriptionByWorkspaceId.get(workspaceId)?.unsubscribe();
    this._invalidationSubscriptionByWorkspaceId.delete(workspaceId);
    this._forgetWorkspace(workspaceId);
    const token = this._dbTokenByWorkspaceId.get(workspaceId);
    this._dbTokenByWorkspaceId.delete(workspaceId);
    if (token) {
      await this._databaseService.release(token);
    }
    this._refocusIfNeeded(workspaceId);
  }

  private async _onWorkspaceForceClose(workspaceId: string): Promise<void> {
    this._invalidationSubscriptionByWorkspaceId.delete(workspaceId);
    this._forgetWorkspace(workspaceId);
    this._dbTokenByWorkspaceId.delete(workspaceId);
    this._refocusIfNeeded(workspaceId);
  }

  private _forgetWorkspace(workspaceId: string): void {
    this._workspaceObservables.get(workspaceId)?.complete();
    this._workspaceObservables.delete(workspaceId);
    this._organizerElementsService.destroyWorkspaceElements(workspaceId);
    this._workspaceIds$.nextTransaction(this._workspaceIds$.value.filter((v) => v !== workspaceId), generateTransactionId(TxSuffix.WorkspaceIds));
  }

  private _refocusIfNeeded(workspaceId: string): void {
    if (this._focusedWorkspaceId$.value === workspaceId) {
      this.setFocusedWorkspace(this._workspaceIds$.value[0] ?? null);
    }
  }
}

/** El orden lo calcula el organizer al agregar. */
function withoutOrder(timeline: TimelineDocument): TimelineDocument {
  const copy = { ...timeline } as Partial<TimelineDocument>;
  delete copy.order;
  return copy as TimelineDocument;
}

/** Por que una carpeta no sirve para un workspace nuevo (claves de traduccion), o null si sirve. */
export function getWorkspaceFolderAvailabilityError(availability: WorkspaceFolderAvailability, isPathSelectedByUser: boolean): { title: string; description: string } | null {
  switch (availability) {
    case WorkspaceFolderAvailability.Available:
      return null;
    case WorkspaceFolderAvailability.ContainsWorkspace:
      return { title: 'notifications.workspaceFolderInUse.title', description: 'notifications.workspaceFolderInUse.description' };
    case WorkspaceFolderAvailability.NotAFolder:
      return isPathSelectedByUser
        ? { title: 'notifications.workspacePathInUse.title', description: 'notifications.workspacePathInUse.description' }
        : { title: 'notifications.workspacePathUnavailable.title', description: 'notifications.workspacePathUnavailable.description' };
    case WorkspaceFolderAvailability.NotInspectable:
      return { title: 'notifications.workspacePathNotInspectable.title', description: 'notifications.workspacePathNotInspectable.description' };
  }
}

export { DefaultFocusedContainer };
