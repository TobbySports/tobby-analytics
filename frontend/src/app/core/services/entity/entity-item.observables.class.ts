import { BehaviorSubject, Observable, combineLatest, map } from 'rxjs';
import { DatabaseDataAction } from '../../models/database-data.model';
import { generateTransactionId, TransactionBehaviorSubject, TransactionValue } from '../../utils/rxjs/transaction-behavior-subject.class';

export const EntityTxSuffix = {
  Data: 'entity-data',
  Add: 'entity-add',
  Update: 'entity-update',
  Remove: 'entity-remove',
} as const;

/** Estado de un grupo: sus elementos y que paso en el ultimo cambio. */
export interface DatabaseData<T> {
  itemsById: ReadonlyMap<string, T>;
  action: DatabaseDataAction;
  affectedIds: string[];
  saveInDatabase: boolean;
}

/** Elementos y seleccion de UN grupo (ej. las anotaciones de un timeline). */
export class EntityItemObservables<T> {
  private readonly _itemsById: TransactionBehaviorSubject<DatabaseData<T>>;
  private readonly _selectedIds$ = new BehaviorSubject<ReadonlySet<string>>(new Set());
  private readonly _selectedItems$: Observable<Map<string, T>>;

  constructor(itemsById: ReadonlyMap<string, T>) {
    this._itemsById = new TransactionBehaviorSubject<DatabaseData<T>>({ itemsById, action: DatabaseDataAction.Initialized, affectedIds: [], saveInDatabase: true });
    this._selectedItems$ = combineLatest([this._selectedIds$, this._itemsById]).pipe(map(([selectedIds, data]) => pickSelected(selectedIds, data.itemsById)));
  }

  get databaseData(): DatabaseData<T> {
    return this._itemsById.value;
  }

  get databaseData$(): Observable<DatabaseData<T>> {
    return this._itemsById.asObservable();
  }

  get databaseDataTransaction$(): Observable<TransactionValue<DatabaseData<T>>> {
    return this._itemsById.asTransactionObservable();
  }

  get selectedItems$(): Observable<Map<string, T>> {
    return this._selectedItems$;
  }

  getItemsById(): ReadonlyMap<string, T> {
    return this._itemsById.value.itemsById;
  }

  getSelectedIds(): ReadonlySet<string> {
    return this._selectedIds$.value;
  }

  getSelectedItemsById(): Map<string, T> {
    return pickSelected(this._selectedIds$.value, this._itemsById.value.itemsById);
  }

  nextItemsById(itemsById: ReadonlyMap<string, T>, affectedIds: string[], action: DatabaseDataAction, saveInDatabase = true, transactionId = generateTransactionId(EntityTxSuffix.Data)): void {
    this._itemsById.nextTransaction({ itemsById, affectedIds, action, saveInDatabase }, transactionId);
  }

  nextSelectedIds(ids: ReadonlySet<string>): void {
    this._selectedIds$.next(ids);
  }

  complete(): void {
    this._selectedIds$.complete();
    this._itemsById.complete();
  }
}

function pickSelected<T>(selectedIds: ReadonlySet<string>, items: ReadonlyMap<string, T>): Map<string, T> {
  const result = new Map<string, T>();
  selectedIds.forEach((id) => {
    const item = items.get(id);
    if (item) {
      result.set(id, item);
    }
  });
  return result;
}
