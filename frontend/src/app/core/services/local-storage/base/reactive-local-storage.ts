import { BehaviorSubject, Observable, distinctUntilChanged, map, pairwise } from 'rxjs';
import { LocalStorageType } from '../../../models/local-storage/local-storage.model';
import { BaseLocalStorage } from './base-local-storage';
import type { LocalStorageBackend } from './local-storage-backend';

/** Canal entre ventanas: la principal publica los cambios, las otras escuchan. */
export interface LocalStorageWindowChannel {
  publish(id: LocalStorageType, data: unknown): void;
  subscribe(callback: (id: LocalStorageType, data: unknown) => void): () => void;
}

/** Que claves cambiaron entre dos versiones de los datos. */
export interface DataChange<T> {
  previous: T;
  current: T;
  changedKeys: (keyof T)[];
}

/**
 * Store con observables (`data$`, `dataChange$`) para la UI. La ventana
 * principal manda cada cambio por `channel`; las demas ventanas solo escuchan.
 */
export abstract class ReactiveLocalStorage<T extends object> extends BaseLocalStorage<T> {
  private readonly _data$: BehaviorSubject<T>;
  private readonly _dataChange$: Observable<DataChange<T>>;
  private _unsubscribeChannel: (() => void) | null = null;

  protected constructor(
    storage: LocalStorageBackend,
    localStorageId: LocalStorageType,
    isUserScoped = true,
    private readonly _channel: LocalStorageWindowChannel | null = null,
  ) {
    super(storage, localStorageId, isUserScoped);
    this._data$ = new BehaviorSubject<T>(super.data);
    // Al suscribirse, el BehaviorSubject emite el valor actual: cada cambio
    // posterior se compara con el anterior.
    this._dataChange$ = this._data$.pipe(
      distinctUntilChanged(),
      pairwise(),
      map(([previous, current]) => ({
        previous,
        current,
        changedKeys: (Object.keys({ ...previous, ...current }) as (keyof T)[]).filter((key) => previous[key] !== current[key]),
      })),
    );
  }

  get data$(): Observable<T> {
    return this._data$.asObservable();
  }

  get dataChange$(): Observable<DataChange<T>> {
    return this._dataChange$;
  }

  override get data(): T {
    return this._data$.value;
  }

  override async setup(isMainWindow: boolean): Promise<void> {
    await super.setup(isMainWindow);
    if (!this.isMainWindow && this._channel) {
      this._unsubscribeChannel = this._channel.subscribe((id, data) => {
        if (id === this.localStorageId && data !== null) {
          this._data$.next(data as T);
        }
      });
    }
  }

  override async tearDown(): Promise<void> {
    await super.tearDown();
    this._unsubscribeChannel?.();
    this._unsubscribeChannel = null;
  }

  override onData(): void {
    this._data$.next(super.data);
    if (this.isMainWindow) {
      this._channel?.publish(this.localStorageId, super.data);
    }
  }
}
