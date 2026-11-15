import { invoke } from '@tauri-apps/api/core';
import { LocalStorageType } from '../../models/local-storage/local-storage.model';
import type { WorkspaceInfo } from '../../utils/workspace.utils';
import type { LocalStorageBackend } from './base/local-storage-backend';
import { LocalStorageWindowChannel, ReactiveLocalStorage } from './base/reactive-local-storage';

export interface WorkspacesSettings {
  /** Workspaces recientes, el ultimo abierto primero. */
  recents: WorkspaceInfo[];
  /** Workspaces que se estaban abriendo: si la app se cierra a mitad, al volver hay que repararlos. */
  opening: string[];
}

export class WorkspacesLocalStorage extends ReactiveLocalStorage<WorkspacesSettings> {
  static GetDefaultData(): WorkspacesSettings {
    return { recents: [], opening: [] };
  }

  constructor(
    storage: LocalStorageBackend,
    channel: LocalStorageWindowChannel | null = null,
    private readonly _pathExists: (path: string) => Promise<boolean> = (path) => invoke<boolean>('path_exists', { path }),
  ) {
    super(storage, LocalStorageType.Workspaces, true, channel);
  }

  getDefaultData(): WorkspacesSettings {
    return WorkspacesLocalStorage.GetDefaultData();
  }

  removeRecentWorkspace(workspaceId: string): void {
    this.update({ recents: this.data.recents.filter((v) => v.id !== workspaceId) });
  }

  /** Lo pone primero en recientes (sin duplicarlo). */
  addToRecentWorkspaces(workspace: WorkspaceInfo): void {
    const recents = this.data.recents.filter((v) => v.id !== workspace.id);
    recents.unshift(structuredClone(workspace));
    this.update({ recents });
  }

  getRecentWorkspaces(): readonly WorkspaceInfo[] {
    return this.data.recents;
  }

  isWorkspaceOpening(workspaceId: string): boolean {
    return this.data.opening.includes(workspaceId);
  }

  async markAsOpening(workspaceId: string): Promise<void> {
    if (!this.isWorkspaceOpening(workspaceId)) {
      this.update({ opening: [...this.data.opening, workspaceId] });
    }
    await this.flush();
  }

  async markAsOpened(workspaceId: string): Promise<void> {
    this.update({ opening: this.data.opening.filter((v) => v !== workspaceId) });
    await this.flush();
  }

  /** Al cargar, saca de recientes los workspaces cuyo archivo ya no existe. */
  override async onLoad(data: WorkspacesSettings): Promise<Partial<WorkspacesSettings> | null> {
    const availableWorkspaces: WorkspaceInfo[] = [];
    for (const workspace of data.recents) {
      if (await this._pathExists(workspace.path)) {
        availableWorkspaces.push(workspace);
      } else {
        console.warn(`Workspace not found: ${workspace.path}`);
      }
    }
    return availableWorkspaces.length !== data.recents.length ? { recents: availableWorkspaces } : null;
  }
}
