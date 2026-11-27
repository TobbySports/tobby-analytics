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

/**
 * Todas las bases de un workspace abierto. Se accede por tipo
 * (`getAll(DatabaseType.Timeline)`), como en Metrica.
 */
export class WorkspaceDatabases {
  private readonly _pendingChanges = new Map<string, DocumentChange>();
  private _writing: Promise<void> = Promise.resolve();
  private _closing = false;
  /** Copia de la segunda pantalla: los cambios quedan en memoria (los guarda la ventana principal). */
  private _readOnly = false;
  private readonly _folderPath: string;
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
    this._databases = {
      [DatabaseType.Container]: new ContainerDatabase(_id, _name, onError),
      [DatabaseType.Timeline]: new TimelineDatabase(_id, _name, onError),
      [DatabaseType.Annotation]: new AnnotationDatabase(_id, _name, onError),
      [DatabaseType.CodingCode]: new CodingCodeDatabase(_id, _name, onError),
      [DatabaseType.CodingEvent]: new CodingEventDatabase(_id, _name, onError),
      [DatabaseType.CodingTag]: new CodingTagDatabase(_id, _name, onError),
      [DatabaseType.CodingTagGroup]: new CodingTagGroupDatabase(_id, _name, onError),
      [DatabaseType.CodingImport]: new CodingImportDatabase(_id, _name, onError),
      [DatabaseType.CodingStatic]: new CodingStaticDatabase(_id, _name, onError),
      [DatabaseType.CodingLink]: new CodingLinkDatabase(_id, _name, onError),
    };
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
      await Promise.all(this._all().map((db) => db.open()));
    } catch (error) {
      await invoke('close_workspace_databases', { workspaceId: this._id });
      throw error;
    }
  }

  /** Espera las escrituras pendientes y cierra la base. */
  async close(): Promise<void> {
    this._closing = true;
    try {
      await this.flush();
    } catch (error) {
      this._closing = false;
      throw error;
    }
    await Promise.all(this._all().map((db) => db.close()));
    await invoke('close_workspace_databases', { workspaceId: this._id });
  }

  async flush(): Promise<void> {
    await Promise.all(this._all().map((db) => db.flush()));
    await this._writing;
    if (this._pendingChanges.size) await this._scheduleWrite();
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
      this._pendingChanges.set(JSON.stringify([change.dbType, change.id]), change);
    }
    if (batch.length) void this._scheduleWrite().catch(() => {});
  }

  private _scheduleWrite(): Promise<void> {
    const write = this._writing.then(async () => {
      const entries = [...this._pendingChanges];
      if (!entries.length) return;
      await invoke('workspace_db_apply', { workspaceId: this.id, changes: entries.map(([, change]) => change) });
      for (const [key, saved] of entries) {
        if (this._pendingChanges.get(key) === saved) this._pendingChanges.delete(key);
      }
    });
    this._writing = write.catch(error => this.onError?.(error));
    return write;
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
