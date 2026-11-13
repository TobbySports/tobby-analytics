import { LocalStorageType } from '../../../models/local-storage/local-storage.model';
import { waitForPreviousPromise } from '../../../utils/promise.utils';
import type { LocalStorageBackend } from './local-storage-backend';

/**
 * Un store de preferencias (inspirado en `base-local-storage.ts` de Metrica):
 *   - los datos viven en memoria (lectura sincrona) y arrancan con los defaults;
 *   - `update` hace merge superficial al instante y encola la escritura;
 *   - si es "por usuario", el documento es `<id>|<userId>` y sin usuario el
 *     store queda inactivo (no lee ni escribe).
 */
export abstract class BaseLocalStorage<T extends object> {
  protected _data: T;
  private _userId: string | null = null;
  private _hasDocument = false;
  private _isMainWindow = true;
  private _isClosing = false;
  private _previousPromise: Promise<unknown> = Promise.resolve();
  private _isLoaded: Promise<void> = Promise.resolve();

  protected constructor(
    protected readonly _storage: LocalStorageBackend,
    private readonly _localStorageId: LocalStorageType,
    private readonly _isUserScoped = true,
  ) {
    this._data = this.getDefaultData();
  }

  abstract getDefaultData(): T;

  get id(): LocalStorageType {
    return this._localStorageId;
  }
  get localStorageId(): LocalStorageType {
    return this._localStorageId;
  }
  get isLoaded(): Promise<void> {
    return this._isLoaded;
  }
  get data(): T {
    return this._data;
  }
  get isMainWindow(): boolean {
    return this._isMainWindow;
  }
  get isClosing(): boolean {
    return this._isClosing;
  }
  get isUserScoped(): boolean {
    return this._isUserScoped;
  }
  get userId(): string | null {
    return this._userId;
  }

  /** Se puede leer y escribir (no depende de un usuario o ya hay uno). */
  get isActive(): boolean {
    return this._isActive;
  }

  protected get _isActive(): boolean {
    return !this._isUserScoped || this._userId !== null;
  }

  protected get _documentId(): string {
    return this._userId ? `${this._localStorageId}|${this._userId}` : this._localStorageId;
  }

  async setup(isMainWindow: boolean): Promise<void> {
    this._isMainWindow = isMainWindow;
    if (!this._isActive) {
      this._isLoaded = Promise.resolve();
      return;
    }
    this._isLoaded = this._loadFromStorage();
  }

  async tearDown(): Promise<void> {
    if (this._isClosing) {
      return;
    }
    await this._previousPromise;
    this._isClosing = true;
  }

  flush(): Promise<unknown> {
    return this._previousPromise;
  }

  setUserScope(userId: string): void {
    this._userId = userId;
  }

  /** Sin usuario: vuelve a los defaults y el store queda inactivo. */
  async clearUserScope(): Promise<void> {
    await this._previousPromise;
    this._userId = null;
    this._data = this.getDefaultData();
    this._hasDocument = false;
    this.onData();
  }

  async load(): Promise<void> {
    if (!this._isActive || this._isClosing) {
      return;
    }
    this._isLoaded = this._loadFromStorage();
    await this._isLoaded;
  }

  reset(): void {
    if (!this._isActive) {
      console.warn(`Attempted to reset inactive user-scoped storage '${this._localStorageId}'.`);
      return;
    }
    this.update(this.getDefaultData());
  }

  /** Merge superficial en memoria (inmediato) + escritura encolada. */
  update(data: Partial<T>): boolean {
    if (!this._isActive) {
      console.warn(`Attempted to update inactive user-scoped storage '${this._localStorageId}'.`);
      return false;
    }
    if (this._isClosing) {
      return false;
    }
    const newData = { ...this._data, ...data } as T;
    // Se clona para que lo encolado no cambie si alguien muta el objeto despues.
    const clonedNewData = structuredClone(newData);
    this._data = newData;
    this.onData();

    const documentId = this._documentId;
    this._previousPromise = waitForPreviousPromise(this._previousPromise, async () => {
      try {
        await this._storage.put(documentId, clonedNewData);
        this._hasDocument = true;
      } catch (error) {
        console.warn(`It couldn't update document '${this._localStorageId}' in local-storage`, error, data);
      }
    });
    return true;
  }

  /** Vuelve a los defaults y borra el documento guardado. */
  remove(): void {
    if (!this._isActive) {
      console.warn(`Attempted to remove inactive user-scoped storage '${this._localStorageId}'.`);
      return;
    }
    if (this._isClosing) {
      return;
    }
    this._data = this.getDefaultData();
    this.onData();

    const documentId = this._documentId;
    this._previousPromise = waitForPreviousPromise(this._previousPromise, async () => {
      const hadDocument = this._hasDocument;
      this._hasDocument = false;
      if (!hadDocument) {
        return;
      }
      try {
        await this._storage.remove(documentId);
      } catch (error) {
        console.warn(`It couldn't remove document '${this._localStorageId}' in local-storage`, error);
      }
    });
  }

  /** Despues de cargar: puede devolver un parche a aplicar (ej. completar defaults nuevos). */
  async onLoad(_data: T): Promise<Partial<T> | null> {
    return null;
  }

  /** Se llama cada vez que cambian los datos. */
  onData(): void {}

  private async _loadFromStorage(): Promise<void> {
    if (this._isClosing) {
      return;
    }
    const baseData = this.getDefaultData();
    const documentId = this._documentId;
    this._previousPromise = waitForPreviousPromise(this._previousPromise, async () => {
      try {
        const stored = await this._storage.get(documentId);
        if (stored !== null && typeof stored === 'object') {
          this._hasDocument = true;
          this._data = { ...baseData, ...(stored as Partial<T>) };
        } else {
          this._hasDocument = false;
          this._data = baseData;
        }
      } catch (error) {
        console.warn(`It couldn't load document '${this._localStorageId}' from local-storage`, error);
      }
    });
    await this._previousPromise;
    const updatePayload = await this.onLoad(this._data);
    if (!updatePayload || !this.update(updatePayload)) {
      this.onData();
    }
  }
}
