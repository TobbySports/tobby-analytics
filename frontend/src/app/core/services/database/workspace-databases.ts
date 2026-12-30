import { invoke } from '@tauri-apps/api/core';
import { parsePath } from '../../libs/path-parser';
import { DatabaseType } from '../../models/database/database-type.model';
import type { WorkspaceInfo } from '../../utils/workspace.utils';
import { AnnotationDatabase, AnnotationDocument } from './annotation-database';
import { BaseDatabase, DatabaseDocument, DatabaseErrorCallback, UpdateManyResult } from './base-database';
import {
  CodingCodeDatabase,
  CodingCodeDocument,
  CodingEventDatabase,
  CodingEventDocument,
  CodingImportDatabase,
  CodingImportDocument,
  CodingLinkDatabase,
  CodingLinkDocument,
  CodingStaticDatabase,
  CodingStaticDocument,
  CodingTagDatabase,
  CodingTagDocument,
  CodingTagGroupDatabase,
  CodingTagGroupDocument,
} from './coding-databases';
import { ContainerDatabase, ContainerDocument } from './container-database';
import { TimelineDatabase, TimelineDocument } from './timeline-database';
import { RecoveryWriter } from './recovery-writer';

/** Tipo de documento de cada base. */
export interface DocumentByType {
  [DatabaseType.Container]: ContainerDocument;
  [DatabaseType.Timeline]: TimelineDocument;
  [DatabaseType.Annotation]: AnnotationDocument;
  [DatabaseType.CodingCode]: CodingCodeDocument;
  [DatabaseType.CodingEvent]: CodingEventDocument;
  [DatabaseType.CodingTag]: CodingTagDocument;
  [DatabaseType.CodingTagGroup]: CodingTagGroupDocument;
  [DatabaseType.CodingImport]: CodingImportDocument;
  [DatabaseType.CodingStatic]: CodingStaticDocument;
  [DatabaseType.CodingLink]: CodingLinkDocument;
}

export interface DocumentChange {
  dbType: DatabaseType;
  id: string;
  document: DocumentByType[DatabaseType] | null;
}

/** Espera entre reintentos automáticos de lo que no se pudo escribir. */
export const SaveRetryMs = 5000;

/**
 * Todas las bases de un workspace abierto. Se accede por tipo
 * (`getAll(DatabaseType.Timeline)`), como en Metrica.
 */
export class WorkspaceDatabases {
  /** Documentos de un lote que falta escribir; se escribe su versión en memoria. */
  private readonly _pendingChanges = new Map<string, { dbType: DatabaseType; id: string }>();
  private _retryTimer: ReturnType<typeof setTimeout> | null = null;
  private _writing: Promise<void> = Promise.resolve();
  private _closing = false;
  /** Copia de la segunda pantalla: los cambios quedan en memoria (los guarda la ventana principal). */
  private _readOnly = false;
  private readonly _folderPath: string;
  private readonly _recovery: RecoveryWriter;
  private readonly _lastOpened = Date.now();
  private readonly _databases: { [K in DatabaseType]: BaseDatabase<DocumentByType[K]> };

  constructor(
    private readonly _id: string,
    private readonly _name: string,
    private readonly _filePath: string,
    private readonly onError?: DatabaseErrorCallback,
    private readonly _createdAt: number | null = null,
  ) {
    this._folderPath = parsePath(_filePath).dir;
    this._recovery = new RecoveryWriter(_id, _filePath);
    const onWriteError = (error: unknown): void => this._onWriteError(error);
    this._databases = {
      [DatabaseType.Container]: new ContainerDatabase(_id, _name, onWriteError),
      [DatabaseType.Timeline]: new TimelineDatabase(_id, _name, onWriteError),
      [DatabaseType.Annotation]: new AnnotationDatabase(_id, _name, onWriteError),
      [DatabaseType.CodingCode]: new CodingCodeDatabase(_id, _name, onWriteError),
      [DatabaseType.CodingEvent]: new CodingEventDatabase(_id, _name, onWriteError),
      [DatabaseType.CodingTag]: new CodingTagDatabase(_id, _name, onWriteError),
      [DatabaseType.CodingTagGroup]: new CodingTagGroupDatabase(_id, _name, onWriteError),
      [DatabaseType.CodingImport]: new CodingImportDatabase(_id, _name, onWriteError),
      [DatabaseType.CodingStatic]: new CodingStaticDatabase(_id, _name, onWriteError),
      [DatabaseType.CodingLink]: new CodingLinkDatabase(_id, _name, onWriteError),
    };
    this._all().forEach(db => db.setWriter((command, args) => this._recovery.write(command, args)));
  }

  get id(): string {
    return this._id;
  }
  get name(): string {
    return this._name;
  }
  get path(): string {
    return this._filePath;
  }
  get folderPath(): string {
    return this._folderPath;
  }
  get lastOpened(): number {
    return this._lastOpened;
  }
  get createdAt(): number | null {
    return this._createdAt;
  }
  get workspace(): WorkspaceInfo {
    return { id: this._id, name: this._name, path: this._filePath, folderPath: this._folderPath, lastOpened: this._lastOpened, createdAt: this._createdAt };
  }

  getDatabase<K extends DatabaseType>(type: K): BaseDatabase<DocumentByType[K]> {
    return this._databases[type] as BaseDatabase<DocumentByType[K]>;
  }

  getAll<K extends DatabaseType>(type: K): readonly DocumentByType[K][] {
    return this.getDatabase(type).getAll();
  }

  getById<K extends DatabaseType>(type: K, id: string): DocumentByType[K] | null {
    return this.getDatabase(type).getById(id);
  }

  getMany<K extends DatabaseType>(type: K, ids: readonly string[]): (DocumentByType[K] | null)[] {
    return this.getDatabase(type).getMany(ids);
  }

  getByIndex<K extends DatabaseType>(type: K, indexName: string, value: unknown): DocumentByType[K][] {
    return this.getDatabase(type).getByIndex(indexName, value);
  }

  updateMany<K extends DatabaseType>(type: K, ids: readonly string[], datas: readonly Partial<DocumentByType[K]>[]): UpdateManyResult<DocumentByType[K]> {
    return this.getDatabase(type).updateMany(ids, datas);
  }

  removeMany<K extends DatabaseType>(type: K, ids: readonly string[]): DocumentByType[K][] {
    return this.getDatabase(type).removeMany(ids);
  }

  removeAll<K extends DatabaseType>(type: K): DocumentByType[K][] {
    return this.getDatabase(type).removeAll();
  }

  /** Abre la base del workspace en Rust y carga todos los documentos en memoria. */
  async open(): Promise<void> {
    await invoke('open_workspace_databases', { workspaceId: this._id, folderPath: this._folderPath });
    try {
      const useless = await this._recovery.recover();
      if (useless) this.onError?.(new Error('Algunos cambios de una sesión anterior no se pudieron recuperar. El proyecto se abrió con lo demás y se guardó una copia de ellos.'));
      await Promise.all(this._all().map((db) => db.open()));
    } catch (error) {
      await invoke('close_workspace_databases', { workspaceId: this._id });
      throw error;
    }
  }

  /** Espera las escrituras pendientes y cierra la base. */
  async close(discardPending = false): Promise<void> {
    this._closing = true;
    if (discardPending) {
      await this._recovery.discard();
      this._pendingChanges.clear();
      this._all().forEach((db) => db.discardPending());
    }
    try {
      await this.flush();
    } catch (error) {
      this._closing = false;
      throw error;
    }
    await Promise.all(this._all().map((db) => db.close()));
    this._stopRetry();
    await invoke('close_workspace_databases', { workspaceId: this._id });
  }

  async flush(): Promise<void> {
    // Se intentan todas: el fallo de un tipo no deja sin guardar a los demás.
    const results = await Promise.allSettled(this._all().map((db) => db.flush()));
    await this._writing;
    if (this._pendingChanges.size) await this._scheduleWrite();
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
  }

  setReadOnly(): void {
    this._readOnly = true;
  }

  /** Cambios relacionados de varios tipos, visibles juntos y atomicos en SQLite. */
  applyChanges(changes: readonly DocumentChange[]): void {
    if (this._closing) throw new Error('El workspace se esta cerrando');
    const batch = structuredClone(changes);
    for (const { dbType, id, document } of batch) {
      if (document && (id !== document._id || !this.getDatabase(dbType).validateDocument(document))) {
        throw new Error(`Documento invalido: ${id}`);
      }
    }
    for (const change of batch) {
      this.getDatabase(change.dbType).applyLocal(change.id, change.document);
      if (this._readOnly) continue;
      this._pendingChanges.set(JSON.stringify([change.dbType, change.id]), { dbType: change.dbType, id: change.id });
    }
    if (batch.length) void this._scheduleWrite().catch((error) => this._onWriteError(error));
  }

  private _scheduleWrite(): Promise<void> {
    const write = this._writing.then(async () => {
      const entries = [...this._pendingChanges];
      if (!entries.length) return;
      const changes = entries.map(([, { dbType, id }]) => ({ dbType, id, document: this.getDatabase(dbType).peek(id) }));
      await this._recovery.write('workspace_db_apply', { workspaceId: this.id, changes });
      for (const [key, saved] of entries) {
        if (this._pendingChanges.get(key) === saved) this._pendingChanges.delete(key);
      }
    });
    this._writing = write.catch(() => {});
    return write;
  }

  private _onWriteError(error: unknown): void {
    this.onError?.(error);
    this._retryLater();
  }

  /** Reintenta sin repetir el aviso, hasta que lo pendiente quede en disco o se cierre. */
  private _retryLater(): void {
    if (this._retryTimer !== null || this._readOnly) return;
    this._retryTimer = setTimeout(() => {
      this._retryTimer = null;
      void this.flush().catch(() => this._retryLater());
    }, SaveRetryMs);
  }

  private _stopRetry(): void {
    if (this._retryTimer !== null) clearTimeout(this._retryTimer);
    this._retryTimer = null;
  }

  /** Borra todos los documentos de todas las bases. */
  async purge(): Promise<void> {
    await this.flush();
    this._all().forEach((db) => db.removeAll());
    await this.flush();
  }

  private _all(): BaseDatabase<DatabaseDocument>[] {
    return Object.values(this._databases) as unknown as BaseDatabase<DatabaseDocument>[];
  }
}
