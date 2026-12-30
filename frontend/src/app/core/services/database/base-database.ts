import { invoke } from '@tauri-apps/api/core';
import { DatabaseType } from '../../models/database/database-type.model';
import { waitForPreviousPromise } from '../../utils/promise.utils';

// Base de cada tipo de documento de un workspace (containers, timelines,
// anotaciones, ...). Inspirada en `base-database.ts` de Metrica:
//   - los documentos viven en memoria (lecturas sincronas, como las usa la UI);
//   - cada escritura actualiza la memoria al instante y se encola hacia Rust
//     (`services/database/workspace_databases.rs`, SQLite), en orden;
//   - crear = merge sobre el documento por defecto del tipo;
//   - indices opcionales (ej. por `timelineId`) para buscar sin recorrer todo.

export interface DatabaseDocument {
  _id: string;
  workspaceId: string;
  [key: string]: any;
}

export interface IndexDefinition<T extends DatabaseDocument> {
  name: string;
  getValue: (document: T) => unknown;
}

export interface UpdateResult<T> {
  from: T | null;
  to: T;
}

export interface UpdateManyResult<T> {
  from: (T | null)[];
  to: T[];
}

export type DatabaseErrorCallback = (error: unknown) => void;

export abstract class BaseDatabase<T extends DatabaseDocument = DatabaseDocument> {
  private readonly _itemsById = new Map<string, T>();
  private readonly _indexes = new Map<string, Map<unknown, Set<string>>>();
  private readonly _indexDefinitions: IndexDefinition<T>[];
  private _dataCache: T[] | null = null;
  private _previousPromise: Promise<unknown> = Promise.resolve();
  private _isClosing = false;
  // Lo que falta escribir se recuerda por id (con un número de cambio), no como operación: al
  // reintentar tras un fallo se escribe la versión actual y nunca una vieja sobre otra más nueva.
  private readonly _dirtyIds = new Map<string, number>();
  private _changeCount = 0;
  private _mustClear = false;
  private _write: (command: string, args: Record<string, unknown>) => Promise<unknown> = invoke;

  setWriter(write: (command: string, args: Record<string, unknown>) => Promise<unknown>): void {
    this._write = write;
  }

  protected constructor(
    readonly workspaceId: string,
    readonly workspaceName: string,
    private readonly _dbType: DatabaseType,
    private readonly _onError?: DatabaseErrorCallback,
  ) {
    this._indexDefinitions = this.getIndexDefinitions();
    for (const definition of this._indexDefinitions) {
      this._indexes.set(definition.name, new Map());
    }
  }

  get type(): DatabaseType {
    return this._dbType;
  }

  /** Documento por defecto: lo que tiene un documento nuevo antes del merge. */
  abstract getDefaultDocument(id: string): T;

  getIndexDefinitions(): IndexDefinition<T>[] {
    return [];
  }

  /** Por defecto: tiene id, es de este workspace y (si se pide) el id empieza con el tipo. */
  validateDocument(document: T, validateId = false): boolean {
    const hasId = !!document._id;
    const validId = !validateId || (typeof document._id === 'string' && document._id.startsWith(`${this._dbType}|`));
    const sameWorkspaceId = document.workspaceId === this.workspaceId;
    return hasId && validId && sameWorkspaceId;
  }

  /** Un documento recién leído del disco: aquí cada tipo pone al día lo que guardó una versión anterior. */
  protected fromStorage(document: T): T {
    return document;
  }

  /** Carga todos los documentos del workspace (la base ya tiene que estar abierta en Rust). */
  async open(): Promise<void> {
    this._previousPromise = waitForPreviousPromise(this._previousPromise, async () => {
      const documents = await invoke<T[]>('workspace_db_get_all', { workspaceId: this.workspaceId, dbType: this._dbType });
      this._itemsById.clear();
      for (const document of documents) {
        this._itemsById.set(document._id, this.fromStorage(document));
      }
      this._rebuildIndexes();
      this._dataCache = null;
      this._isClosing = false;
    });
    await this._previousPromise;
  }

  /** Olvida lo que no se pudo escribir (el proyecto se va a borrar). */
  discardPending(): void {
    this._dirtyIds.clear();
    this._mustClear = false;
  }

  /** Documento en memoria, también mientras se cierra (para escribir lo pendiente). */
  peek(id: string): T | null {
    return this._itemsById.get(id) ?? null;
  }

  /** Espera las escrituras pendientes y deja de aceptar operaciones. */
  async close(): Promise<void> {
    if (this._isClosing) {
      return;
    }
    this._isClosing = true;
    try {
      await this.flush();
    } catch (error) {
      this._isClosing = false;
      throw error;
    }
    this._itemsById.clear();
    this._rebuildIndexes();
    this._dataCache = null;
  }

  /** Resuelve cuando se escribieron todas las operaciones encoladas. */
  async flush(): Promise<void> {
    await this._previousPromise;
    const attempt = this._previousPromise.then(() => this._drainWrites());
    this._previousPromise = attempt.catch(() => {});
    await attempt;
  }

  getAll(): readonly T[] {
    if (this._isClosing) {
      return [];
    }
    if (this._dataCache === null) {
      this._dataCache = Array.from(this._itemsById.values());
    }
    return this._dataCache;
  }

  getById(id: string): T | null {
    if (this._isClosing) {
      return null;
    }
    return this._itemsById.get(id) ?? null;
  }

  getMany(ids: readonly string[]): (T | null)[] {
    if (this._isClosing) {
      return [];
    }
    return ids.map((id) => this._itemsById.get(id) ?? null);
  }

  getByIndex(indexName: string, value: unknown): T[] {
    if (this._isClosing) {
      return [];
    }
    const index = this._indexes.get(indexName);
    if (!index) {
      throw new Error(`Index '${indexName}' does not exist in database '${this._dbType}'`);
    }
    const ids = index.get(value);
    if (!ids) {
      return [];
    }
    const documents: T[] = [];
    for (const id of ids) {
      const document = this._itemsById.get(id);
      if (document) {
        documents.push(document);
      }
    }
    return documents;
  }

  /** Crea (merge sobre el default) o actualiza (merge sobre el existente) un documento. */
  updateById(id: string, data: Partial<T>): UpdateResult<T> {
    const { from, to } = this.updateMany([id], [data]);
    return { from: from[0] ?? null, to: to[0] };
  }

  updateMany(ids: readonly string[], datas: readonly Partial<T>[]): UpdateManyResult<T> {
    if (this._isClosing) {
      return { from: [], to: [] };
    }
    if (ids.length !== datas.length) {
      throw new Error(`updateMany: ${ids.length} ids but ${datas.length} payloads`);
    }
    // NOTE: se clona para que cambios de afuera no toquen la memoria ni lo encolado.
    const clonedDatas = structuredClone(datas) as Partial<T>[];
    const fromDocuments: (T | null)[] = [];
    const toDocuments: T[] = [];

    const staged = new Map<string, T>();
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i];
      const existingDocument = staged.get(id) ?? this._itemsById.get(id);
      const newDocument = { ...(existingDocument ? structuredClone(existingDocument) : this.getDefaultDocument(id)), ...clonedDatas[i] } as T;
      if (newDocument._id !== id || !this.validateDocument(newDocument)) {
        throw new Error(`Invalid document '${id}' for database '${this._dbType}'`);
      }
      staged.set(id, newDocument);
      fromDocuments.push(existingDocument ?? null);
      toDocuments.push(newDocument);
    }
    for (const [id, document] of staged) {
      const existingDocument = this._itemsById.get(id);
      if (existingDocument) {
        this._removeFromIndexes(existingDocument);
      }
      this._itemsById.set(id, document);
      this._addToIndexes(document);
    }
    this._dataCache = null;

    this._markDirty(staged.keys());
    this._enqueue(`update documents in '${this._dbType}'`);
    return { from: fromDocuments, to: toDocuments };
  }

  removeById(id: string): T | null {
    return this.removeMany([id])[0] ?? null;
  }

  /** Actualiza el cache de un cambio que WorkspaceDatabases persiste en un lote. */
  applyLocal(id: string, document: T | null): void {
    const existing = this._itemsById.get(id);
    if (existing) this._removeFromIndexes(existing);
    if (document) {
      this._itemsById.set(id, document);
      this._addToIndexes(document);
    } else {
      this._itemsById.delete(id);
    }
    this._dataCache = null;
  }

  removeMany(ids: readonly string[]): T[] {
    if (this._isClosing) {
      return [];
    }
    const deletedDocuments: T[] = [];
    for (const id of ids) {
      const existingDocument = this._itemsById.get(id);
      if (!existingDocument) {
        console.warn(`Document '${id}' not found in database '${this._dbType}'`);
        continue;
      }
      deletedDocuments.push(existingDocument);
      this._itemsById.delete(id);
      this._removeFromIndexes(existingDocument);
    }
    this._dataCache = null;

    const deletedIds = deletedDocuments.map((v) => v._id);
    if (deletedIds.length > 0) {
      this._markDirty(deletedIds);
      this._enqueue(`remove documents in '${this._dbType}'`);
    }
    return deletedDocuments;
  }

  removeAll(): T[] {
    if (this._isClosing) {
      return [];
    }
    const deletedDocuments = Array.from(this._itemsById.values());
    this._itemsById.clear();
    this._rebuildIndexes();
    this._dataCache = null;
    this._dirtyIds.clear();
    this._mustClear = true;
    this._enqueue(`remove all documents in '${this._dbType}'`);
    return deletedDocuments;
  }

  private _markDirty(ids: Iterable<string>): void {
    for (const id of ids) this._dirtyIds.set(id, ++this._changeCount);
  }

  private _enqueue(description: string): void {
    this._previousPromise = waitForPreviousPromise(this._previousPromise, async () => {
      try {
        await this._drainWrites();
      } catch (error) {
        this._onError?.(error);
        console.error(`It couldn't ${description}`, error);
      }
    });
  }

  private async _drainWrites(): Promise<void> {
    const target = { workspaceId: this.workspaceId, dbType: this._dbType };
    while (this._mustClear || this._dirtyIds.size) {
      if (this._mustClear) {
        this._mustClear = false;
        try {
          await this._write('workspace_db_remove_all', target);
        } catch (error) {
          this._mustClear = true;
          throw error;
        }
        // Lo creado después de vaciar pudo escribirse en un lote antes que el vaciado.
        this._markDirty(this._itemsById.keys());
        continue;
      }
      const dirty = [...this._dirtyIds];
      const updated = dirty.filter(([id]) => this._itemsById.has(id));
      const written = updated.length ? updated : dirty;
      const ids = written.map(([id]) => id);
      if (updated.length) await this._write('workspace_db_put', { ...target, documents: ids.map((id) => this._itemsById.get(id)!) });
      else await this._write('workspace_db_remove', { ...target, ids });
      // Lo que cambió mientras se escribía sigue pendiente.
      for (const [id, change] of written) {
        if (this._dirtyIds.get(id) === change) this._dirtyIds.delete(id);
      }
    }
  }

  private _rebuildIndexes(): void {
    for (const index of this._indexes.values()) {
      index.clear();
    }
    for (const document of this._itemsById.values()) {
      this._addToIndexes(document);
    }
  }

  private _addToIndexes(document: T): void {
    for (const definition of this._indexDefinitions) {
      const value = definition.getValue(document);
      if (value === null || value === undefined) {
        continue;
      }
      const index = this._indexes.get(definition.name)!;
      let bucket = index.get(value);
      if (!bucket) {
        bucket = new Set();
        index.set(value, bucket);
      }
      bucket.add(document._id);
    }
  }

  private _removeFromIndexes(document: T): void {
    for (const definition of this._indexDefinitions) {
      const value = definition.getValue(document);
      if (value === null || value === undefined) {
        continue;
      }
      const index = this._indexes.get(definition.name)!;
      const bucket = index.get(value);
      if (bucket) {
        bucket.delete(document._id);
        if (bucket.size === 0) {
          index.delete(value);
        }
      }
    }
  }
}
