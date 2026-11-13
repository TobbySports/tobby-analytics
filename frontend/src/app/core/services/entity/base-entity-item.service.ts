import { BehaviorSubject, Observable, Subject } from 'rxjs';
import { DatabaseDataAction } from '../../models/database-data.model';
import { AcquiredResource, ResourceConsumerTracker } from '../../utils/resource-consumer-tracker.class';
import { generateTransactionId, TransactionValue } from '../../utils/rxjs/transaction-behavior-subject.class';
import { DatabaseData, EntityItemObservables, EntityTxSuffix } from './entity-item.observables.class';

function emptyDatabaseData<T>(): DatabaseData<T> {
  return { itemsById: new Map(), affectedIds: [], saveInDatabase: true, action: DatabaseDataAction.Initialized };
}

/**
 * Base de los servicios que exponen elementos agrupados por "group key" (ej.
 * anotaciones por timeline). Cada grupo existe mientras alguien lo use
 * (`acquire`/`release`) y tiene sus elementos y su seleccion observables.
 */
export class BaseEntityItemService<T> {
  isMainWindow = false;
  protected readonly entityItemObservables = new Map<string, EntityItemObservables<T>>();
  private _tokenManager = new ResourceConsumerTracker();
  private readonly _observablesUpdated$ = new Subject<string>();

  /** Avisa cuando se crea o se borra un grupo. */
  get observablesUpdated$(): Observable<string> {
    return this._observablesUpdated$.asObservable();
  }

  setup(isMainWindow: boolean): void {
    this.isMainWindow = isMainWindow;
    this._tokenManager = new ResourceConsumerTracker();
  }

  tearDown(): void {
    this._tokenManager.destroy();
    this._tokenManager = new ResourceConsumerTracker();
  }

  getGroupKeys(): string[] {
    return Array.from(this.entityItemObservables.keys());
  }

  getSelectedItems$ByGroupKey(groupKey: string): Observable<Map<string, T>> {
    return this.entityItemObservables.get(groupKey)?.selectedItems$ ?? new BehaviorSubject(new Map<string, T>());
  }

  hasDatabaseData$ByGroupKey(groupKey: string): boolean {
    return this.entityItemObservables.has(groupKey);
  }

  getDatabaseDataByGroupKey(groupKey: string): DatabaseData<T> {
    return this.entityItemObservables.get(groupKey)?.databaseData ?? emptyDatabaseData<T>();
  }

  getDatabaseData$ByGroupKey(groupKey: string): Observable<DatabaseData<T>> {
    return this.entityItemObservables.get(groupKey)?.databaseData$ ?? new BehaviorSubject(emptyDatabaseData<T>());
  }

  getDatabaseDataTransaction$ByGroupKey(groupKey: string): Observable<TransactionValue<DatabaseData<T>>> | null {
    return this.entityItemObservables.get(groupKey)?.databaseDataTransaction$ ?? null;
  }

  getItemsByIdByGroupKey(groupKey: string): ReadonlyMap<string, T> {
    return this.getItemsById(groupKey);
  }

  getSelectedItemsByGroupKey(groupKey: string): Map<string, T> {
    const observables = this.entityItemObservables.get(groupKey);
    if (!observables) {
      console.warn(`Entity data for group key '${groupKey}' is not loaded. Cannot get selected items.`);
      return new Map();
    }
    return observables.getSelectedItemsById();
  }

  getItem(groupKey: string, id: string): T | null {
    return this.getItemsById(groupKey).get(id) ?? null;
  }

  getItemsById(groupKey: string): ReadonlyMap<string, T> {
    const observables = this.entityItemObservables.get(groupKey);
    if (!observables) {
      console.warn(`Entity data for group key '${groupKey}' is not loaded. Cannot get items by ID.`);
      return new Map();
    }
    return observables.getItemsById();
  }

  /** Reemplaza los elementos de un grupo (lo crea si no existe). */
  setItemsById(groupKey: string, itemsById: ReadonlyMap<string, T>, transactionId = generateTransactionId(EntityTxSuffix.Data)): void {
    const observables = this.entityItemObservables.get(groupKey);
    if (observables) {
      observables.nextItemsById(itemsById, [], DatabaseDataAction.Load, true, transactionId);
    } else {
      this.entityItemObservables.set(groupKey, new EntityItemObservables(itemsById));
      this._observablesUpdated$.next(groupKey);
    }
  }

  unsetItemsById(groupKey: string): void {
    const observables = this.entityItemObservables.get(groupKey);
    if (!observables) {
      return;
    }
    observables.complete();
    this.entityItemObservables.delete(groupKey);
    this._observablesUpdated$.next(groupKey);
  }

  /** Empieza a usar un grupo (lo crea vacio si es el primero en pedirlo). */
  acquire(groupKey: string, consumerId: string): AcquiredResource {
    const result = this._tokenManager.acquire(groupKey, consumerId);
    if (!this.hasDatabaseData$ByGroupKey(groupKey)) {
      this.setItemsById(groupKey, new Map());
    }
    return result;
  }

  /** Deja de usar un grupo; si era el ultimo, se descarta. */
  release(token: string): void {
    const { groupKey, isLastConsumer } = this._tokenManager.release(token);
    if (isLastConsumer) {
      this.unsetItemsById(groupKey);
    }
  }

  /** Selecciona esos elementos (los que existan en el grupo). */
  selectItems(groupKey: string, ids: Iterable<string>): void {
    const observables = this.entityItemObservables.get(groupKey);
    if (!observables) {
      return;
    }
    const itemsById = observables.getItemsById();
    observables.nextSelectedIds(new Set(Array.from(ids).filter((id) => itemsById.has(id))));
  }

  markObservableAsUpdated(groupKey: string): void {
    this._observablesUpdated$.next(groupKey);
  }
}
