import { Injectable, inject } from '@angular/core';
import { Observable, ReplaySubject, Subject } from 'rxjs';
import { parsePath } from '../../../libs/path-parser';
import { DatabaseType } from '../../../models/database/database-type.model';
import { removeMediaFiles } from '../../../utils/media.utils';
import { ResourceConsumerTracker } from '../../../utils/resource-consumer-tracker.class';
import * as WorkspaceUtils from '../../../utils/workspace.utils';
import { LocalStorageService } from '../../local-storage/local-storage.service';
import { WorkspaceDatabases } from '../workspace-databases';
import { DatabaseConsumerId } from './database-consumer-id.model';

export interface OpenedWorkspace {
  dbs: WorkspaceDatabases;
  /** Hay que devolverlo con `release(token)` cuando ya no se usa el workspace. */
  token: string;
  /** Emite si el workspace se cierra a la fuerza (ej. al borrarlo). */
  invalidation$: Observable<void>;
}

/** Progreso de una operacion larga sobre un workspace (reparar, restaurar backup). */
export interface WorkspaceTaskProgress {
  task: 'repair' | 'restore-backup';
  workspaceName: string;
  progress: number;
  done: boolean;
}

/**
 * Workspaces abiertos (inspirado en el `DatabaseService` de Metrica). Un
 * workspace se abre una vez y lo comparten todos los que lo piden; se cierra
 * cuando lo suelta el ultimo. Si la app se cerro mientras se abria, la
 * proxima vez se repara antes de abrirlo.
 */
@Injectable({ providedIn: 'root' })
export class DatabaseService {
  lastOpenError: { path: string; message: string } | null = null;
  private readonly _localStorageService = inject(LocalStorageService);
  private readonly _workspaces = new Map<string, WorkspaceDatabases>();
  private readonly _databaseWorkspacesState$ = new ReplaySubject<Map<string, WorkspaceUtils.WorkspaceInfo>>(1);
  private readonly _taskProgress$ = new Subject<WorkspaceTaskProgress>();
  private readonly _errors$ = new Subject<unknown>();
  private readonly _repaired$ = new Subject<{ workspaceName: string } & WorkspaceUtils.RepairReport>();
  /** Una reparación perdió documentos: también avisa de las que arrancan solas al abrir. */
  readonly repaired$ = this._repaired$.asObservable();
  private _workspacesState = new Map<string, WorkspaceUtils.WorkspaceInfo>();
  private _tokenManager = new ResourceConsumerTracker();

  /** Workspaces abiertos en esta ventana. */
  get databaseWorkspacesState$(): Observable<Map<string, WorkspaceUtils.WorkspaceInfo>> {
    return this._databaseWorkspacesState$.asObservable();
  }

  /** Para mostrar una barra de progreso bloqueante mientras se repara/restaura. */
  get taskProgress$(): Observable<WorkspaceTaskProgress> {
    return this._taskProgress$.asObservable();
  }

  /** Errores al escribir en la base (para el centro de notificaciones). */
  get errors$(): Observable<unknown> {
    return this._errors$.asObservable();
  }

  async setup(): Promise<void> {
    this._tokenManager = new ResourceConsumerTracker();
  }

  async tearDown(): Promise<void> {
    for (const workspaceId of [...this._workspaces.keys()]) {
      await this._forceClose(workspaceId);
    }
    this._tokenManager.destroy();
  }

  /** Confirma las escrituras de todos los proyectos antes de salir. */
  async flush(): Promise<void> {
    // Se intentan todos: el fallo de un proyecto no deja sin guardar a los demás.
    const results = await Promise.allSettled([...this._workspaces.values()].map((workspace) => workspace.flush()));
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
  }

  /** Abre (o reusa) el workspace del archivo `path`. `null` si no se pudo. */
  /** Aperturas en curso por id de proyecto. */
  private readonly _opening = new Map<string, Promise<WorkspaceDatabases>>();

  async open(path: string, consumerId: DatabaseConsumerId, addToRecents = true): Promise<OpenedWorkspace | null> {
    let workspace: WorkspaceDatabases | null = null;
    let openingWorkspaceId: string | null = null;
    this.lastOpenError = null;
    try {
      const workspaceFile = await WorkspaceUtils.readWorkspaceFile(path);
      if (!workspaceFile.version) {
        throw new Error('Invalid workspace file');
      }
      const workspaceId = workspaceFile.id;
      openingWorkspaceId = workspaceId;
      workspace = this._workspaces.get(workspaceId) ?? null;
      // Si ya se está abriendo (un doble clic en un reciente), se espera esa misma apertura. Antes
      // la segunda lo veía «a medio abrir», lanzaba una reparación sobre la base que la primera
      // estaba abriendo y quedaban dos copias del proyecto con la base bloqueada.
      const pending = workspace ? null : this._opening.get(workspaceId);
      if (pending) workspace = await pending;
      if (!workspace) {
        const opening = (async () => {
          const workspacesStorage = this._localStorageService.workspaces;
          if (workspacesStorage.isWorkspaceOpening(workspaceId)) {
            // La app se cerro a mitad de abrirlo: puede haber quedado corrupto.
            await this.repair(path);
          } else {
            await workspacesStorage.markAsOpening(workspaceId);
          }
          const created = new WorkspaceDatabases(workspaceId, workspaceFile.name, path, (error) => this._errors$.next(error), workspaceFile.createdAt ?? null);
          await created.open();
          await workspacesStorage.markAsOpened(workspaceId);
          this._workspaces.set(workspaceId, created);
          return created;
        })();
        this._opening.set(workspaceId, opening);
        try {
          workspace = await opening;
        } finally {
          this._opening.delete(workspaceId);
        }
      }
      if (addToRecents) {
        this._localStorageService.workspaces.addToRecentWorkspaces({ ...workspace.workspace, path, folderPath: parsePath(path).dir, lastOpened: Date.now() });
      }
    } catch (error) {
      console.warn(error);
      this.lastOpenError = { path, message: String(error) };
      if (openingWorkspaceId) {
        await this._localStorageService.workspaces.markAsOpened(openingWorkspaceId).catch(() => undefined);
      }
      workspace = null;
    }

    this.updateWorkspacesState();
    if (!workspace) {
      return null;
    }
    const { token, invalidation$ } = this._tokenManager.acquire(workspace.id, consumerId);
    return { dbs: workspace, token, invalidation$ };
  }

  clearLastOpenError(): void { this.lastOpenError = null; }

  /** Suelta un workspace; si era el ultimo consumidor, se cierra. */
  async release(token: string): Promise<void> {
    const { groupKey: workspaceId, isLastConsumer } = this._tokenManager.release(token);
    if (isLastConsumer) {
      await this._workspaces.get(workspaceId)?.close();
      this._workspaces.delete(workspaceId);
      this.updateWorkspacesState();
    }
  }

  /** Cierra un workspace aunque lo esten usando (avisa por `invalidation$`). */
  forceClose(workspaceId: string): Promise<void> {
    return this._forceClose(workspaceId);
  }

  get(id: string): WorkspaceDatabases | null {
    return this._workspaces.get(id) ?? null;
  }

  /**
   * Segunda pantalla: una copia en memoria del workspace que tiene abierto la
   * ventana principal. No se abre ni se escribe (lo hace la principal); se
   * llena con lo que ella manda.
   */
  mirror(info: { id: string; name: string; path: string }): WorkspaceDatabases {
    let workspace = this._workspaces.get(info.id);
    if (!workspace) {
      workspace = new WorkspaceDatabases(info.id, info.name, info.path);
      workspace.setReadOnly();
      this._workspaces.set(info.id, workspace);
      this.updateWorkspacesState();
    }
    return workspace;
  }

  getWorkspace(id: string): WorkspaceUtils.WorkspaceInfo | null {
    return this._workspaces.get(id)?.workspace ?? this._workspacesState.get(id) ?? null;
  }

  getId(path: string): Promise<string | null> {
    return WorkspaceUtils.getWorkspaceId(path);
  }

  getWorkspaceIds(): string[] {
    return [...this._workspaces.keys()];
  }

  async isOpened(path: string): Promise<boolean> {
    const workspaceId = await this.getId(path);
    return !!workspaceId && !!this.get(workspaceId);
  }

  /** Borra un workspace: (opcional) sus archivos de media, su base y su carpeta si queda vacia. */
  async removeWorkspace(workspacePath: string, doRemoveMediaFiles = false): Promise<void> {
    const openingResult = await this.open(workspacePath, DatabaseConsumerId.RemoveWorkspace, false);
    if (!openingResult) {
      throw new Error(`Workspace '${workspacePath}' could not be opened`);
    }
    const workspaceDatabases = openingResult.dbs;
    const workspace = workspaceDatabases.workspace;
    if (doRemoveMediaFiles) {
      const timelines = workspaceDatabases.getAll(DatabaseType.Timeline);
      await removeMediaFiles(workspace, timelines.flatMap((v) => v.medias));
    }
    try {
      await workspaceDatabases.purge();
    } catch (error) {
      console.error(`Failed to purge workspace databases: ${error}`);
    }
    // Se está borrando: lo que no se pudo escribir ya no importa.
    await this._forceClose(workspace.id, true);
    try {
      await WorkspaceUtils.removeWorkspaceFolder(workspace.folderPath);
    } catch (error) {
      console.error(`Failed to remove workspace folder: ${error}`);
    }
    this._localStorageService.workspaces.removeRecentWorkspace(workspace.id);
  }

  /** Rearma la base del workspace descartando documentos corruptos o invalidos. */
  async repair(path: string): Promise<WorkspaceUtils.RepairReport | null> {
    const parsedPath = parsePath(path);
    const report = await this._runTask('repair', parsedPath.name, (onProgress) => WorkspaceUtils.repairWorkspace(parsedPath.dir, onProgress));
    if (report?.discarded) this._repaired$.next({ workspaceName: parsedPath.name, ...report });
    return report;
  }

  /** Vuelve al backup que dejo una reparacion. */
  async restoreBackup(path: string, backupSuffix: string): Promise<boolean> {
    const parsedPath = parsePath(path);
    return this._runTask('restore-backup', parsedPath.name, (onProgress) => WorkspaceUtils.restoreWorkspaceBackup(parsedPath.dir, backupSuffix, onProgress));
  }

  updateWorkspacesState(): void {
    const workspaceStates = new Map<string, WorkspaceUtils.WorkspaceInfo>();
    this._workspaces.forEach((workspace, id) => workspaceStates.set(id, workspace.workspace));
    this._databaseWorkspacesState$.next(workspaceStates);
  }

  /** Estado de workspaces abiertos en otra ventana. */
  setExternalDatabaseWorkspacesState(workspacesState: Map<string, WorkspaceUtils.WorkspaceInfo>): void {
    this._workspacesState = workspacesState;
  }

  private async _runTask<T>(task: WorkspaceTaskProgress['task'], workspaceName: string, run: (onProgress: (p: number) => void) => Promise<T>): Promise<T> {
    let lastProgress = 0;
    this._taskProgress$.next({ task, workspaceName, progress: 0, done: false });
    try {
      return await run((progress) => {
        // No hace falta avisar por cada documento: de a 1%.
        if (progress - lastProgress >= 0.01) {
          lastProgress = progress;
          this._taskProgress$.next({ task, workspaceName, progress, done: false });
        }
      });
    } finally {
      this._taskProgress$.next({ task, workspaceName, progress: 1, done: true });
    }
  }

  private async _forceClose(workspaceId: string, discardPending = false): Promise<void> {
    this._tokenManager.forceInvalidateByGroupKey(workspaceId);
    const workspace = this._workspaces.get(workspaceId);
    if (workspace) {
      await workspace.close(discardPending);
      this._workspaces.delete(workspaceId);
      this.updateWorkspacesState();
    }
  }
}
