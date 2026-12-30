import { invoke } from '@tauri-apps/api/core';
import { Injectable, computed, inject, signal } from '@angular/core';
import { DatabaseType } from '../../../core/models/database/database-type.model';
import { TimelineType } from '../../../core/models/database/timeline.model';
import type { CodingEventDocument } from '../../../core/services/database/coding-databases';
import { DatabaseConsumerId } from '../../../core/services/database/database-service/database-consumer-id.model';
import { DatabaseService } from '../../../core/services/database/database-service/database.service';
import type { TimelineDocument } from '../../../core/services/database/timeline-database';
import type { WorkspaceDatabases } from '../../../core/services/database/workspace-databases';
import { LocalStorageService } from '../../../core/services/local-storage/local-storage.service';
import type { ExplorerSession } from '../../../core/services/local-storage/explorer-local-storage';
import type { SearchExpression } from '../../coding-search/utils/event-matcher.utils';
import { buildAggregateData, executeExplorerSearch, type ExplorerSource } from './explorer-data';
import { ExplorerResults } from './explorer-results';
import { ExplorerSearchQuery } from './search-query';
import { trimEndChars } from '../../../core/utils/trim-chars.utils';

/** Las dos pantallas del Explorador, como la referencia. */
export enum ExplorerView {
  WorkspaceSelection = 'workspace-selection',
  Search = 'search',
}

export interface LoadedExplorerWorkspace {
  id: string;
  name: string;
  path: string;
  db: WorkspaceDatabases;
  token: string;
}

/** Lo que guarda una sesión (como `_serializeState` de la referencia). */
export interface ExplorerSessionState {
  workspacesState: { path: string; selectedTimelineIds: string[] }[];
  query: { expression: SearchExpression | null };
  selectedEventIds: string[];
}

const EmptyState: ExplorerSessionState = { workspacesState: [], query: { expression: null }, selectedEventIds: [] };

/** Mismo contenido sin importar el orden en que se cargaron los proyectos. */
function normalizeState(state: ExplorerSessionState): string {
  const workspaces = [...state.workspacesState].map((w) => ({ path: w.path, selectedTimelineIds: [...w.selectedTimelineIds].sort((a, b) => a.localeCompare(b)) })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return JSON.stringify({ workspaces, query: state.query, selected: [...state.selectedEventIds].sort((a, b) => a.localeCompare(b)) });
}

/**
 * Nexus Explorer de Tobby (como `Explorer` + `ExplorerSessionManager` de la
 * referencia): proyectos cargados aparte del organizador, qué secuencias de
 * codificación entran, la consulta, los resultados y las sesiones guardadas.
 */
/** Ruta de proyecto comparable: barras iguales y sin distinguir mayúsculas (Windows). */
export function normalizeWorkspacePath(path: string): string {
  return trimEndChars(path.replace(/\\/g, '/'), '/').toLowerCase();
}

@Injectable({ providedIn: 'root' })
export class ExplorerService {
  private readonly _databases = inject(DatabaseService);
  private readonly _storage = inject(LocalStorageService);

  readonly isOpen = signal(false);
  /** Abierto pero oculto (ej. mientras se ajusta la exportación en el panel Exportar). */
  readonly minimized = signal(false);
  readonly view = signal<ExplorerView>(ExplorerView.WorkspaceSelection);
  private readonly _loaded = signal<ReadonlyMap<string, LoadedExplorerWorkspace>>(new Map());
  /** Proyectos que se están abriendo (por nombre, para mostrarlos mientras cargan). */
  readonly opening = signal<ReadonlySet<string>>(new Set());
  private readonly _selected = signal<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  private readonly _expanded = signal<ReadonlySet<string>>(new Set());
  /** Sube cuando cambian los datos de un proyecto cargado (para volver a buscar). */
  private readonly _dataVersion = signal(0);

  readonly query = new ExplorerSearchQuery();
  /** El proyecto propio del Explorador (donde van los vídeos + XML y contenedores importados). */
  readonly explorerWorkspaceId = signal<string | null>(null);
  readonly loadedWorkspaces = computed(() => [...this._loaded().values()]);
  readonly selectedTimelineIds = computed(() => new Set([...this._selected().values()].flatMap((ids) => [...ids])));
  readonly canSearch = computed(() => this._loaded().size > 0 && this.selectedTimelineIds().size > 0);
  readonly workspaceNames = computed(() => new Map(this.loadedWorkspaces().map((w) => [w.id, w.name])));
  readonly data = computed(() => {
    this._dataVersion();
    const sources: ExplorerSource[] = this.loadedWorkspaces().map((w) => ({ db: w.db, timelineIds: this._selected().get(w.id) ?? new Set() }));
    return buildAggregateData(sources);
  });
  readonly matched = computed(() => executeExplorerSearch(this.query.expression(), this.data()));
  readonly results = new ExplorerResults(this.matched, this.data, this.workspaceNames, this.query.filterText);

  // -- Sesiones ----------------------------------------------------------------
  readonly currentSessionId = signal<string | null>(null);
  private readonly _baseline = signal<string | null>(null);
  /** La sesión actual vale la pena guardarla (creada a mano, guardada o cargada); si no, se descarta al salir. */
  private _currentSessionPersisted = false;
  private _applying = false;
  readonly sessions = computed(() => [...(this._sessionsVersion(), this._storage.explorer?.sessions ?? [])].sort((a, b) => Math.max(b.updatedAt, b.lastOpened) - Math.max(a.updatedAt, a.lastOpened)));
  private readonly _sessionsVersion = signal(0);
  readonly isDirty = computed(() => {
    const state = normalizeState(this.serializeState());
    const baseline = this._baseline();
    return baseline === null ? this.loadedWorkspaces().length > 0 || this.query.expression() !== null : state !== baseline;
  });

  // -- Abrir y cerrar ---------------------------------------------------------

  /** Carpeta del proyecto propio del Explorador (en los datos de la app, como la referencia). */
  async explorerWorkspaceFolder(): Promise<string> {
    const { appDataDir } = await import('@tauri-apps/api/path');
    return `${(await appDataDir()).replace(/\\/g, '/').replace(/\/$/, '')}/workspaces/explorer`;
  }

  /** Su archivo, si ya existe. */
  async explorerWorkspaceFile(): Promise<string | null> {
    try {
      const file = `${await this.explorerWorkspaceFolder()}/explorer.tobbyworkspace`;
      return (await invoke<boolean>('path_exists', { path: file })) ? file : null;
    } catch {
      return null;
    }
  }

  markExplorerWorkspace(id: string): void {
    this.explorerWorkspaceId.set(id);
  }

  /** Abre el Explorador con una sesión nueva (como la referencia, con el proyecto del organizador ya cargado). */
  async open(focusedWorkspacePath: string | null = null): Promise<void> {
    if (this.isOpen()) return;
    this.isOpen.set(true);
    this.minimized.set(false);
    this.results.setPageSize(this._storage.explorer?.data?.resultsPageSize ?? 25);
    this.view.set(ExplorerView.WorkspaceSelection);
    // Como la referencia: el proyecto del Explorador (sin elegir nada) y el del organizador.
    const explorerFile = await this.explorerWorkspaceFile();
    const workspacesState = [
      ...(explorerFile ? [{ path: explorerFile, selectedTimelineIds: [] as string[] }] : []),
      ...(focusedWorkspacePath ? [{ path: focusedWorkspacePath, selectedTimelineIds: [] as string[] }] : []),
    ];
    const state: ExplorerSessionState = { ...EmptyState, workspacesState };
    this._createSession(new Date().toLocaleString(), false, state);
    await this.applyState(state, true);
  }

  async close(): Promise<void> {
    this._visit += 1;
    this._openingByPath.clear();
    this._discardCurrentSessionIfTransient();
    this.currentSessionId.set(null);
    this._baseline.set(null);
    for (const workspace of this.loadedWorkspaces()) await this.closeWorkspace(workspace.id);
    this.query.clear();
    this.results.clearSelection();
    this.isOpen.set(false);
  }

  setView(view: ExplorerView): void {
    this.view.set(view);
  }

  // -- Proyectos cargados ----------------------------------------------------

  /** Carga un proyecto (aparte del organizador). Con `selectAll`, entran todas sus secuencias. */
  async openWorkspace(path: string, selectAll = true): Promise<LoadedExplorerWorkspace | null> {
    // Rutas con `\` y `/`, o con otras mayúsculas (Windows), son el mismo proyecto.
    const key = normalizeWorkspacePath(path);
    const existing = this.loadedWorkspaces().find((w) => normalizeWorkspacePath(w.path) === key);
    if (existing) return existing;
    // Un doble clic no abre el proyecto dos veces: la segunda llamada espera a la primera (si no,
    // una de las dos fichas de la base nunca se soltaba y el proyecto quedaba bloqueado).
    const pending = this._openingByPath.get(key);
    if (pending) return pending;
    const opening = this._openWorkspace(path, selectAll);
    this._openingByPath.set(key, opening);
    try {
      return await opening;
    } finally {
      if (this._openingByPath.get(key) === opening) this._openingByPath.delete(key);
    }
  }

  private readonly _openingByPath = new Map<string, Promise<LoadedExplorerWorkspace | null>>();

  /** Cuántas veces se cerró el Explorador: lo pedido antes de cerrar ya no cuenta. */
  private _visit = 0;

  private async _openWorkspace(path: string, selectAll: boolean): Promise<LoadedExplorerWorkspace | null> {
    const visit = this._visit;
    const name = path.replace(/\\/g, '/').split('/').pop()?.replace(/\.tobbyworkspace$/i, '') ?? path;
    this.opening.update((set) => new Set([...set, name]));
    try {
      const opened = await this._databases.open(path, DatabaseConsumerId.Explorer);
      if (!opened) return null;
      // Se cerró el Explorador mientras abría (aunque ya se haya vuelto a abrir): se suelta para no
      // dejar el proyecto ocupado ni meterlo en otra sesión.
      if (this._visit !== visit) {
        await this._databases.release(opened.token);
        return null;
      }
      const workspace: LoadedExplorerWorkspace = { id: opened.dbs.id, name: opened.dbs.name, path, db: opened.dbs, token: opened.token };
      this._loaded.update((map) => new Map(map).set(workspace.id, workspace));
      this._expanded.update((set) => new Set([...set, workspace.id]));
      if (selectAll) this.selectAllWorkspaceTimelines(workspace.id);
      return workspace;
    } finally {
      this.opening.update((set) => new Set([...set].filter((v) => v !== name)));
    }
  }

  /**
   * Lo que se suelta o se elige en «Seleccionar proyectos»: archivos
   * .tobbyworkspace o carpetas de proyecto. Devuelve cuántos se cargaron.
   */
  async openPaths(paths: readonly string[]): Promise<number> {
    let loaded = 0;
    for (const raw of paths) {
      const path = raw.replace(/\\/g, '/');
      const candidates = /\.tobbyworkspace$/i.test(path) ? [path] : [`${path}/${path.split('/').pop()}.tobbyworkspace`];
      for (const candidate of candidates) {
        if (!(await invoke<boolean>('path_exists', { path: candidate }).catch(() => false))) continue;
        if (await this.openWorkspace(candidate)) loaded++;
      }
    }
    return loaded;
  }

  async closeWorkspace(workspaceId: string): Promise<void> {
    const workspace = this._loaded().get(workspaceId);
    if (!workspace) return;
    this._loaded.update((map) => {
      const next = new Map(map);
      next.delete(workspaceId);
      return next;
    });
    this._selected.update((map) => {
      const next = new Map(map);
      next.delete(workspaceId);
      return next;
    });
    await this._databases.release(workspace.token);
  }

  /** Secuencias que el Explorador ofrece de un proyecto: las de codificación y las que tienen eventos. */
  codingTimelines(workspaceId: string): TimelineDocument[] {
    this._dataVersion();
    const db = this._loaded().get(workspaceId)?.db;
    if (!db) return [];
    const withEvents = new Set((db.getAll(DatabaseType.CodingEvent) as CodingEventDocument[]).map((event) => event.timelineId));
    return (db.getAll(DatabaseType.Timeline) as TimelineDocument[])
      .filter((timeline) => timeline.timelineType === TimelineType.Coding || withEvents.has(timeline._id))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  /** Duración total de las secuencias de un proyecto (ms). */
  totalDuration(timelines: readonly TimelineDocument[]): number {
    return timelines.reduce((sum, t) => sum + Math.max(0, (t.end - t.endOffset) - (t.start + t.startOffset)), 0);
  }

  selectedIn(workspaceId: string): ReadonlySet<string> {
    return this._selected().get(workspaceId) ?? new Set();
  }

  isExpanded(workspaceId: string): boolean {
    return this._expanded().has(workspaceId);
  }

  toggleExpanded(workspaceId: string): void {
    this._expanded.update((set) => {
      const next = new Set(set);
      if (!next.delete(workspaceId)) next.add(workspaceId);
      return next;
    });
  }

  selectTimeline(workspaceId: string, timelineId: string): void {
    this._setSelected(workspaceId, new Set([...this.selectedIn(workspaceId), timelineId]));
  }

  deselectTimeline(workspaceId: string, timelineId: string): void {
    this._setSelected(workspaceId, new Set([...this.selectedIn(workspaceId)].filter((id) => id !== timelineId)));
  }

  toggleTimeline(workspaceId: string, timelineId: string): void {
    if (this.selectedIn(workspaceId).has(timelineId)) this.deselectTimeline(workspaceId, timelineId);
    else this.selectTimeline(workspaceId, timelineId);
  }

  selectAllWorkspaceTimelines(workspaceId: string): void {
    this._setSelected(workspaceId, new Set(this.codingTimelines(workspaceId).map((t) => t._id)));
  }

  deselectAllWorkspaceTimelines(workspaceId: string): void {
    this._setSelected(workspaceId, new Set());
  }

  selectAllTimelines(): void {
    for (const workspace of this.loadedWorkspaces()) this.selectAllWorkspaceTimelines(workspace.id);
  }

  deselectAllTimelines(): void {
    for (const workspace of this.loadedWorkspaces()) this.deselectAllWorkspaceTimelines(workspace.id);
  }

  /** Avisa que cambiaron los datos de los proyectos cargados (vuelve a buscar). */
  refresh(): void {
    this._dataVersion.update((v) => v + 1);
  }

  private _setSelected(workspaceId: string, ids: ReadonlySet<string>): void {
    if (!this._loaded().has(workspaceId)) return;
    this._selected.update((map) => new Map(map).set(workspaceId, ids));
  }

  // -- Sesiones (como ExplorerSessionManager) -----------------------------------

  serializeState(): ExplorerSessionState {
    return {
      workspacesState: this.loadedWorkspaces().map((w) => ({ path: w.path, selectedTimelineIds: [...this.selectedIn(w.id)].sort((a, b) => a.localeCompare(b)) })),
      query: { expression: this.query.expression() },
      selectedEventIds: [...this.results.selection()].sort((a, b) => a.localeCompare(b)),
    };
  }

  /** Deja el Explorador como dice la sesión: proyectos, secuencias, consulta y eventos elegidos. */
  async applyState(state: ExplorerSessionState, selectAllWhenEmpty = false): Promise<void> {
    this._applying = true;
    try {
      const wanted = new Set(state.workspacesState.map((w) => w.path));
      for (const workspace of this.loadedWorkspaces()) if (!wanted.has(workspace.path)) await this.closeWorkspace(workspace.id);
      for (const entry of state.workspacesState) {
        const workspace = await this.openWorkspace(entry.path, false);
        if (!workspace) continue;
        if (/\/workspaces\/explorer\/explorer\.tobbyworkspace$/i.test(entry.path.replace(/\\/g, '/'))) this.explorerWorkspaceId.set(workspace.id);
        if (selectAllWhenEmpty && entry.selectedTimelineIds.length === 0 && workspace.id !== this.explorerWorkspaceId()) this.selectAllWorkspaceTimelines(workspace.id);
        else this._setSelected(workspace.id, new Set(entry.selectedTimelineIds));
      }
      this.query.replaceExpression(state.query.expression);
      this.results.clearSelection();
      this.results.selectMany(state.selectedEventIds);
    } finally {
      this._applying = false;
    }
    this._baseline.set(normalizeState(this.serializeState()));
  }

  /** «Restaurar sesión». */
  async loadSession(sessionId: string): Promise<void> {
    if (sessionId === this.currentSessionId()) return;
    const session = this._storage.explorer.getSession(sessionId);
    if (!session) return;
    this._discardCurrentSessionIfTransient();
    this._setCurrent(sessionId, true);
    this._storage.explorer.markSessionOpened(sessionId);
    this._sessionsVersion.update((v) => v + 1);
    await this.applyState(session.state as ExplorerSessionState);
  }

  /** Guarda el estado actual en la sesión actual. */
  saveSession(): void {
    const id = this.currentSessionId();
    if (!id) return;
    const state = this.serializeState();
    this._storage.explorer.updateSession(id, { state });
    this._baseline.set(normalizeState(state));
    this._currentSessionPersisted = true;
    this._sessionsVersion.update((v) => v + 1);
  }

  /** «Sesión nueva»: en blanco (vuelve a elegir proyectos) o copiando la actual. */
  async startNewSession(name: string, copySettings: boolean): Promise<void> {
    this._discardCurrentSessionIfTransient();
    const state = copySettings ? this.serializeState() : EmptyState;
    this._createSession(name, true, state);
    if (!copySettings) {
      await this.applyState(EmptyState);
      this.view.set(ExplorerView.WorkspaceSelection);
    } else {
      this._baseline.set(normalizeState(state));
    }
  }

  renameSession(sessionId: string, name: string): void {
    if (!name.trim()) return;
    this._storage.explorer.updateSession(sessionId, { name: name.trim() });
    this._sessionsVersion.update((v) => v + 1);
  }

  /** Borra una sesión; si era la actual, pasa a la más reciente (o a una nueva). Devuelve la borrada para deshacer. */
  removeSession(sessionId: string): { session: ExplorerSession; index: number } | null {
    const sessions = this._storage.explorer.sessions;
    const index = sessions.findIndex((s) => s.id === sessionId);
    if (index < 0) return null;
    const session = sessions[index];
    const wasCurrent = this.currentSessionId() === sessionId;
    this._storage.explorer.removeSession(sessionId);
    this._sessionsVersion.update((v) => v + 1);
    if (wasCurrent) {
      const latest = this._storage.explorer.getLatestSession();
      if (latest) void this.loadSessionForce(latest.id);
      else this._createSession(new Date().toLocaleString(), false, this.serializeState());
    }
    return { session, index };
  }

  restoreSession(session: ExplorerSession, index: number): void {
    this._storage.explorer.insertSession(session, index);
    this._sessionsVersion.update((v) => v + 1);
  }

  private async loadSessionForce(sessionId: string): Promise<void> {
    this.currentSessionId.set(null);
    await this.loadSession(sessionId);
  }

  private _createSession(name: string, persisted: boolean, state: ExplorerSessionState): void {
    const session = this._storage.explorer.createSession(name, state);
    this._setCurrent(session.id, persisted);
    this._baseline.set(persisted ? normalizeState(state) : null);
    this._sessionsVersion.update((v) => v + 1);
  }

  private _setCurrent(sessionId: string | null, persisted: boolean): void {
    this._currentSessionPersisted = persisted;
    this.currentSessionId.set(sessionId);
  }

  /** La sesión que se creó sola al abrir y nunca se guardó no queda en la lista. */
  private _discardCurrentSessionIfTransient(): void {
    const id = this.currentSessionId();
    if (id === null || this._currentSessionPersisted) return;
    this._storage.explorer.removeSession(id);
    this._sessionsVersion.update((v) => v + 1);
  }

  get applying(): boolean {
    return this._applying;
  }
}
