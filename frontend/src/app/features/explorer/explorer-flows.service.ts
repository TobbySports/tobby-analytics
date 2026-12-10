import { Injectable, inject } from '@angular/core';
import { LocalStorageService } from '../../core/services/local-storage/local-storage.service';
import { UndoRedoService } from '../../core/services/undo-redo.service';
import { getUndoRedoId } from '../../core/utils/undo-redo.utils';
import { ExplorerService } from './core/explorer.service';
import { ExplorerDialogsService } from './explorer-dialogs.service';
import { ExplorerPreviewService } from './explorer-preview.service';

/**
 * Lo que pasa al tocar las sesiones o cerrar el Explorador (como
 * ExplorerSessionManager de la referencia): si hay cambios sin guardar se
 * pregunta antes; borrar una sesión se puede deshacer.
 */
@Injectable({ providedIn: 'root' })
export class ExplorerFlowsService {
  private readonly _explorer = inject(ExplorerService);
  private readonly _dialogs = inject(ExplorerDialogsService);
  private readonly _undo = inject(UndoRedoService);
  private readonly _storage = inject(LocalStorageService);
  private readonly _preview = inject(ExplorerPreviewService);

  /** Si hay cambios sin guardar: guardar, descartar o no seguir. Devuelve si se sigue. */
  private async _resolveUnsaved(): Promise<boolean> {
    if (!this._explorer.isDirty()) return true;
    const role = await this._dialogs.saveSession();
    if (role === 'cancel') return false;
    if (role === 'save') this._explorer.saveSession();
    return true;
  }

  /** Antes de cerrar la app: si la sesión tiene cambios sin guardar, pregunta (guardar,
   * descartar o no cerrar). Devuelve si se puede cerrar. */
  confirmExit(): Promise<boolean> {
    return this._resolveUnsaved();
  }

  async loadSession(sessionId: string): Promise<void> {
    if (sessionId === this._explorer.currentSessionId()) return;
    if (!(await this._resolveUnsaved())) return;
    await this._explorer.loadSession(sessionId);
  }

  async newSession(): Promise<void> {
    if (!(await this._resolveUnsaved())) return;
    const result = await this._dialogs.createSession(new Date().toLocaleString());
    if (!result) return;
    await this._explorer.startNewSession(result.name, result.copySettings);
  }

  async renameSession(sessionId: string): Promise<void> {
    const session = this._storage.explorer.getSession(sessionId);
    if (!session) return;
    const name = await this._dialogs.renameSession(session.name);
    if (name) this._explorer.renameSession(sessionId, name);
  }

  /** Borrar una sesión (Ctrl+Z la vuelve a poner donde estaba). */
  removeSession(sessionId: string): void {
    const wasCurrent = this._explorer.currentSessionId() === sessionId;
    const removed = this._explorer.removeSession(sessionId);
    if (!removed) return;
    this._undo.add({
      groupId: getUndoRedoId('explorer-session-delete'),
      undo: async () => {
        this._explorer.restoreSession(removed.session, removed.index);
        if (wasCurrent) await this._explorer.loadSession(removed.session.id);
      },
      redo: () => void this._explorer.removeSession(removed.session.id),
    });
  }

  /** Cerrar: cambios sin guardar y, si no se pidió no volver a preguntar, confirmación. */
  async requestClose(): Promise<boolean> {
    if (!(await this._resolveUnsaved())) return false;
    if (!this._storage.explorer.hideCloseWarning) {
      const { close, dontShowAgain } = await this._dialogs.confirmClose();
      if (!close) return false;
      if (dontShowAgain) this._storage.explorer.setHideCloseWarning(true);
    }
    this._preview.dispose();
    await this._explorer.close();
    return true;
  }
}
