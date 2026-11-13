import { DefaultTablePageSize } from '../../components/table/constants/table.constants';
import { LocalStorageType } from '../../models/local-storage/local-storage.model';
import { generateObjectId } from '../../utils/object-id.utils';
import type { LocalStorageBackend } from './base/local-storage-backend';
import { LocalStorageWindowChannel, ReactiveLocalStorage } from './base/reactive-local-storage';

/** Una sesion guardada del explorador (busqueda + filtros + resultados). */
export interface ExplorerSession {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  lastOpened: number;
  state: unknown;
}

export interface ExplorerSettings {
  sessions: ExplorerSession[];
  resultsPageSize: number;
  resultsTableScale: number;
  hideCloseWarning: boolean;
}

export class ExplorerLocalStorage extends ReactiveLocalStorage<ExplorerSettings> {
  static GetDefaultData(): ExplorerSettings {
    return { sessions: [], resultsPageSize: DefaultTablePageSize, resultsTableScale: 1.0, hideCloseWarning: false };
  }

  constructor(storage: LocalStorageBackend, channel: LocalStorageWindowChannel | null = null) {
    super(storage, LocalStorageType.Explorer, true, channel);
  }

  getDefaultData(): ExplorerSettings {
    return ExplorerLocalStorage.GetDefaultData();
  }

  get sessions(): readonly ExplorerSession[] {
    return this.data.sessions;
  }

  get hideCloseWarning(): boolean {
    return this.data.hideCloseWarning;
  }

  setResultsPageSize(size: number): void {
    this.update({ resultsPageSize: size });
  }

  setResultsTableScale(scale: number): void {
    this.update({ resultsTableScale: scale });
  }

  setHideCloseWarning(value: boolean): void {
    this.update({ hideCloseWarning: value });
  }

  removeSession(sessionId: string): void {
    this.update({ sessions: this.data.sessions.filter((item) => item.id !== sessionId) });
  }

  /** Para deshacer un borrado: vuelve a ponerla en su posicion original. */
  insertSession(session: ExplorerSession, index: number): void {
    const sessions = this.data.sessions.filter((item) => item.id !== session.id);
    const safeIndex = Math.max(0, Math.min(index, sessions.length));
    sessions.splice(safeIndex, 0, session);
    this.update({ sessions });
  }

  getSession(sessionId: string): ExplorerSession | null {
    return this.sessions.find((session) => session.id === sessionId) ?? null;
  }

  /** La sesion con actividad mas reciente (modificada o abierta). */
  getLatestSession(): ExplorerSession | null {
    if (this.sessions.length === 0) {
      return null;
    }
    return this.sessions.reduce((latest, session) => (this._sessionActivity(session) > this._sessionActivity(latest) ? session : latest));
  }

  createSession(name: string, state: unknown): ExplorerSession {
    const now = Date.now();
    const session: ExplorerSession = { id: generateObjectId(), name, createdAt: now, updatedAt: now, lastOpened: now, state };
    this._upsertSession(session);
    return session;
  }

  updateSession(sessionId: string, changes: { name?: string; state?: unknown }): ExplorerSession {
    const existing = this.getSession(sessionId);
    if (!existing) {
      throw new Error(`Explorer session '${sessionId}' not found`);
    }
    const session: ExplorerSession = {
      id: existing.id,
      name: changes.name ?? existing.name,
      createdAt: existing.createdAt,
      updatedAt: Date.now(),
      lastOpened: existing.lastOpened ?? existing.updatedAt,
      state: changes.state ?? existing.state,
    };
    this._upsertSession(session);
    return session;
  }

  markSessionOpened(sessionId: string): void {
    const existing = this.getSession(sessionId);
    if (existing) {
      this._upsertSession({ ...existing, lastOpened: Date.now() });
    }
  }

  private _sessionActivity(session: ExplorerSession): number {
    return Math.max(session.updatedAt, session.lastOpened ?? session.updatedAt);
  }

  /** Reemplaza (o agrega) la sesion, dejandola al final. */
  private _upsertSession(session: ExplorerSession): void {
    this.update({ sessions: [...this.data.sessions.filter((item) => item.id !== session.id), session] });
  }
}
