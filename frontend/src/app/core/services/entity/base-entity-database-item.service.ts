import { ClipboardAction } from '../../models/clipboard.model';
import { DatabaseDataAction } from '../../models/database-data.model';
import { DatabaseType } from '../../models/database/database-type.model';
import { UndoRedoActionType } from '../../models/undo-redo.model';
import { generateObjectId } from '../../utils/object-id.utils';
import { isEqual, pick, uniq, uniqBy } from '../../utils/object.utils';
import { generateTransactionId } from '../../utils/rxjs/transaction-behavior-subject.class';
import { getUndoRedoId, getUndoRedoIdByDataId } from '../../utils/undo-redo.utils';
import type { BaseDatabase, DatabaseDocument } from '../database/base-database';
import type { DatabaseService } from '../database/database-service/database.service';
import type { WorkspaceDatabases } from '../database/workspace-databases';
import type { UndoRedoService } from '../undo-redo.service';
import { BaseEntityItemService } from './base-entity-item.service';
import { EntityConsumerId } from './entity-consumer-id.model';
import { EntityTxSuffix } from './entity-item.observables.class';

export type UndoRedoCallback = ((action: UndoRedoActionType) => void) | null;

/** Un elemento a copiar y a cual de los grupos destino va (por indice). */
export interface GroupKeyItem<T> {
  item: T;
  iGroupKey: number;
}

/** Ids viejos -> ids nuevos al copiar, por tipo de base (para reconectar relaciones). */
export type MappingsByDatabaseType = Map<DatabaseType, Map<string, string>>;

type SelectionAction = 'add' | 'update' | 'remove';

/**
 * Base de los servicios de datos de un workspace (containers, timelines,
 * anotaciones, eventos...). Une la base de datos con los grupos observables:
 * agregar/actualizar/borrar guarda en la base, actualiza los grupos
 * afectados y la seleccion, y registra el deshacer/rehacer. Tambien copiar,
 * cortar y pegar entre grupos o workspaces.
 *
 * Cada servicio concreto define a que grupo(s) pertenece un elemento.
 */
export abstract class BaseEntityDatabaseItemService<T extends DatabaseDocument> extends BaseEntityItemService<T> {
  protected clipboardAction = ClipboardAction.None;
  protected clipboardItemIds: string[] = [];
  protected clipboardRelatedItemIds: string[] = [];
  protected clipboardGroupKey: string | null = null;
  protected clipboardWorkspaceId: string | null = null;
  private readonly _itemsLoadedFromDb = new Set<string>();

  protected constructor(
    protected readonly databaseService: DatabaseService,
    protected readonly undoRedoService: UndoRedoService,
    private readonly _databaseType: DatabaseType,
  ) {
    super();
  }

  /** Grupos a los que pertenece el elemento (ej. `[timelineId]`). */
  abstract getItemGroupKeys(item: T): string[];

  /** Mueve el elemento al grupo dado (al copiar/pegar). */
  abstract setGroupKey(item: T, groupKey: string): void;

  /** Objetos de cada grupo (ej. los timelines), por si la copia los necesita. */
  resolveGroupObjects(_databases: WorkspaceDatabases, _groupKeys: string[]): unknown[] {
    return [];
  }

  get databaseType(): DatabaseType {
    return this._databaseType;
  }

  isDbDataLoaded(groupKey: string): boolean {
    return this._itemsLoadedFromDb.has(groupKey);
  }

  getClipboardAction(): ClipboardAction {
    return this.clipboardAction;
  }
  getClipboardGroupKey(): string | null {
    return this.clipboardGroupKey;
  }
  getClipboardItemIds(): readonly string[] {
    return this.clipboardItemIds;
  }
  getClipboardRelatedItemIds(): readonly string[] {
    return this.clipboardRelatedItemIds;
  }

  override unsetItemsById(groupKey: string): void {
    this._itemsLoadedFromDb.delete(groupKey);
    super.unsetItemsById(groupKey);
  }

  getItemFromDb(workspaceId: string, id: string): T | null {
    return this._db(workspaceId).getById(id);
  }

  getItemsFromDb(workspaceId: string, groupKey: string): T[] {
    return this._db(workspaceId).getAll().filter((v) => this.belongsToGroup(v, groupKey));
  }

  getItemsByIdFromDb(workspaceId: string, groupKey: string): Map<string, T> | null {
    const items = this.getItemsFromDb(workspaceId, groupKey);
    return items.length === 0 ? null : new Map(items.map((item) => [item._id, item]));
  }

  /**
   * Carga en el grupo lo que hay en la base. Si ya habia elementos en memoria
   * (ej. creados en vivo antes de que termine la carga), se conservan y la
   * base pisa los que coinciden.
   */
  loadItemsByIdFromDb(workspaceId: string, groupKey: string, _consumerId?: string): ReadonlyMap<string, T> {
    const observables = this.entityItemObservables.get(groupKey);
    if (!observables) {
      throw new Error(`Group key '${groupKey}' is not acquired`);
    }
    const newItemsById = new Map(observables.getItemsById());
    for (const [key, item] of this._getItemsFromDbByGroupKey(workspaceId, groupKey) ?? new Map()) {
      newItemsById.set(key, item);
    }
    this._itemsLoadedFromDb.add(groupKey);
    observables.nextItemsById(newItemsById, [], DatabaseDataAction.Load);
    return observables.getItemsById();
  }

  /** Copiar/cortar: guarda la seleccion del grupo (y elementos relacionados). `None` vacia el portapapeles. */
  setClipboard(workspaceId: string, groupKey: string, action: ClipboardAction, relatedItemIdsByDatabaseType: Map<DatabaseType, string[]> = new Map()): void {
    const observables = this.entityItemObservables.get(groupKey);
    if (!observables) {
      console.warn(`Group key '${groupKey}' in setClipboard not found`);
      return;
    }
    this.clipboardAction = action;
    this.clipboardGroupKey = groupKey;
    this.clipboardWorkspaceId = workspaceId;
    if (action === ClipboardAction.None) {
      this.clipboardItemIds = [];
      this.clipboardRelatedItemIds = [];
      return;
    }
    this.clipboardItemIds = uniq(Array.from(observables.getSelectedItemsById().keys()));
    this.clipboardRelatedItemIds = uniq([...this.clipboardRelatedItemIds, ...(relatedItemIdsByDatabaseType.get(this._databaseType) ?? [])]);
    this.getRelatedItems(workspaceId, groupKey, [...this.clipboardItemIds, ...this.clipboardRelatedItemIds], relatedItemIdsByDatabaseType);
  }

  /** Pega el portapapeles en el grupo (copiar = duplicar; cortar = mover). */
  async pasteClipboardItems(
    workspaceId: string,
    groupKey: string,
    undoRedoId: string | null = getUndoRedoId('paste-clipboard-items'),
    undoRedoCallback: UndoRedoCallback = null,
    mappingsByDatabaseType: MappingsByDatabaseType = new Map(),
    mutateItem: ((item: T) => void) | null = null,
  ): Promise<boolean> {
    if (this.clipboardGroupKey === null || this.clipboardWorkspaceId === null || this.clipboardAction === ClipboardAction.None) {
      return false;
    }
    const fromGroupKey = this.clipboardGroupKey;
    const fromWorkspaceId = this.clipboardWorkspaceId;
    // Si el grupo de origen no esta cargado se carga para leerlo. Solo se
    // descarta al final si no existia (si alguien lo usa, queda cargado).
    const groupKeyNeedsToBeUnloaded = !this.entityItemObservables.has(fromGroupKey);
    if (!this.isDbDataLoaded(fromGroupKey)) {
      if (groupKeyNeedsToBeUnloaded) {
        this.setItemsById(fromGroupKey, new Map());
      }
      this.loadItemsByIdFromDb(fromWorkspaceId, fromGroupKey, EntityConsumerId.BaseEntityDatabaseItemServiceClipboardPaste);
    }
    if (this.clipboardAction === ClipboardAction.Copy) {
      await this.copyGroupKeysData(fromWorkspaceId, [fromGroupKey], workspaceId, [groupKey], true, undoRedoId, undoRedoCallback, mappingsByDatabaseType, mutateItem);
    } else if (this.clipboardAction === ClipboardAction.Cut) {
      await this.moveGroupKeysItems(fromWorkspaceId, [fromGroupKey], workspaceId, [groupKey], true, undoRedoId, undoRedoCallback, mappingsByDatabaseType, mutateItem);
    }
    if (groupKeyNeedsToBeUnloaded) {
      this.unsetItemsById(fromGroupKey);
    }
    return true;
  }

  /** Agrega elementos (los sin `_id` reciben uno). Registra deshacer y los selecciona. */
  addItems(
    payloads: T[],
    undoRedoId: string | null = getUndoRedoIdByDataId('add-data-item', payloads[0]?._id ?? ''),
    undoRedoCallback: UndoRedoCallback = null,
    selectItems = true,
    transactionId = generateTransactionId(EntityTxSuffix.Add),
  ): T[] {
    if (payloads.length === 0) {
      return [];
    }
    const items = payloads.map((v) => {
      if (v._id) {
        return v;
      }
      const id = generateObjectId();
      return { ...v, _id: v['name'] ? `${v['name']}|${id}` : id };
    });
    const workspaceId = items[0].workspaceId;
    this._db(workspaceId).updateMany(items.map((v) => v._id), items);

    if (undoRedoId) {
      const undoRedoItems = structuredClone(items);
      this.undoRedoService.add({
        groupId: undoRedoId,
        undo: () => {
          this.removeItems(undoRedoItems, null);
          undoRedoCallback?.(UndoRedoActionType.Undo);
        },
        redo: () => {
          this.addItems(undoRedoItems, null, null, selectItems);
          undoRedoCallback?.(UndoRedoActionType.Redo);
        },
      });
    }
    this.nextItemsById(new Map(items.map((v) => [v._id, v])), DatabaseDataAction.Add, true, undefined, transactionId);
    if (selectItems) {
      this.nextSelectedIds(new Set(items.map((v) => v._id)), 'add');
    }
    return items;
  }

  /**
   * Actualiza elementos (por id) con su payload. Si nada cambia no hace nada.
   * Con `saveInDatabase = false` solo cambia la memoria (ej. mientras se arrastra).
   */
  updateItemsById(
    previousItems: ReadonlyMap<string, T>,
    payloads: ReadonlyMap<string, Partial<T>>,
    saveInDatabase = true,
    undoRedoId: string | null = getUndoRedoId(`update-data-items-${payloads.size}`),
    undoRedoCallback: UndoRedoCallback = null,
  ): ReadonlyMap<string, T> {
    const firstItem = previousItems.values().next().value;
    if (!firstItem) {
      return new Map();
    }
    const workspaceId = firstItem.workspaceId;
    if (saveInDatabase) {
      // La base es la fuente de verdad del "antes".
      previousItems = new Map(
        this._db(workspaceId)
          .getMany(Array.from(previousItems.keys()))
          .filter((v): v is T => !!v)
          .map((v) => [v._id, v]),
      );
    }
    const previousPayloads = new Map<string, Partial<T>>();
    for (const [key, item] of previousItems) {
      previousPayloads.set(key, structuredClone(pick(item, Object.keys(payloads.get(key) ?? {}))));
    }
    const noChanges = Array.from(payloads).every(([key, payload]) => isEqual(payload, previousPayloads.get(key)));
    if (noChanges) {
      if (saveInDatabase) {
        console.warn('No changes to update when trying to save data items in database.');
      }
      return previousItems;
    }
    if (saveInDatabase) {
      this._db(workspaceId).updateMany(Array.from(payloads.keys()), Array.from(payloads.values()));
    }
    const updatedItems = new Map<string, T>();
    for (const [key, item] of previousItems) {
      updatedItems.set(key, { ...item, ...(payloads.get(key) ?? {}) });
    }
    if (updatedItems.size === 0) {
      return new Map();
    }
    if (undoRedoId) {
      const undoItems = structuredClone(updatedItems);
      const undoPayloads = structuredClone(previousPayloads);
      const redoItems = structuredClone(new Map(previousItems));
      const redoPayloads = structuredClone(new Map(payloads));
      this.undoRedoService.add({
        groupId: undoRedoId,
        undo: () => {
          this.updateItemsById(undoItems, undoPayloads, saveInDatabase, null);
          undoRedoCallback?.(UndoRedoActionType.Undo);
        },
        redo: () => {
          this.updateItemsById(redoItems, redoPayloads, saveInDatabase, null);
          undoRedoCallback?.(UndoRedoActionType.Redo);
        },
      });
    }
    this.nextItemsById(updatedItems, DatabaseDataAction.Update, saveInDatabase, new Map(previousItems));
    this.nextSelectedIds(new Set(updatedItems.keys()), 'update', saveInDatabase, new Set(previousItems.keys()));
    return updatedItems;
  }

  /** Igual que `updateItemsById` pero con listas paralelas (elemento i <- payload i). */
  updateItems(
    previousItems: readonly T[],
    payloads: readonly Partial<T>[],
    saveInDatabase = true,
    undoRedoId: string | null = getUndoRedoId(`update-data-items-${payloads.length}`),
    undoRedoCallback: UndoRedoCallback = null,
    transactionId = generateTransactionId(EntityTxSuffix.Update),
  ): T[] {
    if (previousItems.length === 0) {
      return [];
    }
    const workspaceId = previousItems[0].workspaceId;
    let previous = [...previousItems];
    if (saveInDatabase) {
      previous = this._db(workspaceId).getMany(previousItems.map((v) => v._id)).filter((v): v is T => !!v);
    }
    const previousPayloads = structuredClone(previous.map((v, i) => pick(v, Object.keys(payloads[i]))));
    if (saveInDatabase) {
      this._db(workspaceId).updateMany(previous.map((v) => v._id), payloads);
    }
    const items = previous.map((v, i) => ({ ...v, ...payloads[i] }) as T);
    if (undoRedoId) {
      const undoItems = structuredClone(items);
      const redoItems = structuredClone(previous);
      const redoPayloads = structuredClone([...payloads]);
      this.undoRedoService.add({
        groupId: undoRedoId,
        undo: () => {
          this.updateItems(undoItems, previousPayloads, saveInDatabase, null);
          undoRedoCallback?.(UndoRedoActionType.Undo);
        },
        redo: () => {
          this.updateItems(redoItems, redoPayloads, saveInDatabase, null);
          undoRedoCallback?.(UndoRedoActionType.Redo);
        },
      });
    }
    this.nextItemsById(new Map(items.map((v) => [v._id, v])), DatabaseDataAction.Update, saveInDatabase, new Map(previous.map((v) => [v._id, v])), transactionId);
    this.nextSelectedIds(new Set(items.map((v) => v._id)), 'update', saveInDatabase, new Set(previous.map((v) => v._id)));
    return items;
  }

  removeItems(
    items: readonly T[],
    undoRedoId: string | null = getUndoRedoIdByDataId('remove-data-items', items[0]?._id ?? ''),
    undoRedoCallback: UndoRedoCallback = null,
    transactionId = generateTransactionId(EntityTxSuffix.Remove),
  ): T[] {
    if (items.length === 0) {
      return [];
    }
    this._db(items[0].workspaceId).removeMany(items.map((v) => v._id));
    if (undoRedoId) {
      const undoRedoItems = structuredClone([...items]);
      this.undoRedoService.add({
        groupId: undoRedoId,
        undo: () => {
          this.addItems(undoRedoItems, null, null, false);
          undoRedoCallback?.(UndoRedoActionType.Undo);
        },
        redo: () => {
          this.removeItems(undoRedoItems, null);
          undoRedoCallback?.(UndoRedoActionType.Redo);
        },
      });
    }
    this.nextItemsById(new Map(items.map((v) => [v._id, v])), DatabaseDataAction.Remove, undefined, undefined, transactionId);
    this.nextSelectedIds(new Set(items.map((v) => v._id)), 'remove');
    return [...items];
  }

  removeSelectedItems(groupKey: string, undoRedoId: string | null = getUndoRedoId('remove-selected-items')): T[] {
    const selectedItems = this.entityItemObservables.get(groupKey)?.getSelectedItemsById();
    if (!selectedItems || selectedItems.size === 0) {
      return [];
    }
    return this.removeItems(Array.from(selectedItems.values()), undoRedoId);
  }

  /** Borra todo lo de esos grupos (leyendo de la base). */
  removeGroupKeysData(workspaceId: string, groupKeys: string[], undoRedoId: string | null = getUndoRedoId('remove-group-keys-data')): T[] {
    const items = groupKeys.flatMap((groupKey) => Array.from(this.getItemsByIdFromDb(workspaceId, groupKey)?.values() ?? []));
    return items.length === 0 ? [] : this.removeItems(items, undoRedoId);
  }

  /**
   * Copia los elementos de unos grupos a otros (el i-esimo origen al i-esimo
   * destino), con ids nuevos. Con portapapeles solo se copia lo copiado (y lo
   * relacionado si cambia el grupo, para no dejar huerfanos).
   */
  async copyGroupKeysData(
    fromWorkspaceId: string,
    fromGroupKeys: string[],
    toWorkspaceId: string,
    toGroupKeys: string[],
    useClipboard = false,
    undoRedoId: string | null = getUndoRedoId('copy-group-keys-data'),
    undoRedoCallback: UndoRedoCallback = null,
    mappingsByDatabaseType: MappingsByDatabaseType = new Map(),
    mutateItem: ((item: T) => void) | null = null,
  ): Promise<T[]> {
    const fromDatabases = this._dbs(fromWorkspaceId);
    const toDatabases = this._dbs(toWorkspaceId);
    let fromGroupKeyItems: GroupKeyItem<T>[] = fromGroupKeys.flatMap((groupKey, iGroupKey) =>
      this._groupItems(fromDatabases, groupKey).map((item) => ({ item, iGroupKey })),
    );
    if (useClipboard) {
      fromGroupKeyItems = this.getItemsFromClipboard(fromGroupKeyItems, !isEqual(fromGroupKeys, toGroupKeys));
    }
    if (fromGroupKeyItems.length === 0) {
      return [];
    }
    const fromGroupObjects = this.resolveGroupObjects(fromDatabases, fromGroupKeys);
    const toGroupObjects = this.resolveGroupObjects(toDatabases, toGroupKeys);
    // Se clona cada uno: el mismo grupo puede copiarse varias veces.
    const toGroupKeyItems = fromGroupKeyItems.map((v) => ({ ...v, item: structuredClone(v.item) }));
    this.updateGroupKeysDataToCopy(fromDatabases, fromGroupKeys, fromGroupObjects, fromGroupKeyItems, toDatabases, toGroupKeys, toGroupObjects, toGroupKeyItems, useClipboard, mappingsByDatabaseType);
    const payloads = toGroupKeyItems.map((v) => v.item);
    if (mutateItem) {
      payloads.forEach(mutateItem);
    }
    return this.addCopiedItems(payloads, useClipboard, undoRedoId, undoRedoCallback);
  }

  /** Copia y despues borra los originales que estaban en el portapapeles. */
  async moveGroupKeysItems(
    fromWorkspaceId: string,
    fromGroupKeys: string[],
    toWorkspaceId: string,
    toGroupKeys: string[],
    useClipboard = false,
    undoRedoId: string | null = getUndoRedoId('move-group-keys-data'),
    undoRedoCallback: UndoRedoCallback = null,
    mappingsByDatabaseType: MappingsByDatabaseType = new Map(),
    mutateItem: ((item: T) => void) | null = null,
  ): Promise<T[]> {
    const newItems = await this.copyGroupKeysData(fromWorkspaceId, fromGroupKeys, toWorkspaceId, toGroupKeys, useClipboard, undoRedoId, undoRedoCallback, mappingsByDatabaseType, mutateItem);
    const fromDatabases = this._dbs(fromWorkspaceId);
    const clipboardIds = new Set([...this.clipboardItemIds, ...this.clipboardRelatedItemIds]);
    const itemsToRemove = uniqBy(
      fromGroupKeys.flatMap((groupKey) => this._groupItems(fromDatabases, groupKey)).filter((v) => clipboardIds.has(v._id)),
      (v) => v._id,
    );
    this.removeItems(itemsToRemove, undoRedoId);
    return newItems;
  }

  /** Por defecto usa `getItemGroupKeys`; los servicios de un solo grupo pueden comparar directo. */
  belongsToGroup(item: T, groupKey: string): boolean {
    return this.getItemGroupKeys(item).includes(groupKey);
  }

  /** Si el grupo coincide con un indice de la base (ej. `timelineId`), devolver su nombre: se busca sin recorrer todo. */
  getGroupKeyIndexName(): string | null {
    return null;
  }

  addCopiedItems(items: T[], useClipboard: boolean, undoRedoId: string | null, undoRedoCallback: UndoRedoCallback): T[] {
    return this.addItems(items, undoRedoId, undoRedoCallback, useClipboard);
  }

  getItemsFromClipboard(fromGroupKeyItems: GroupKeyItem<T>[], includeRelatedItems = false): GroupKeyItem<T>[] {
    const ids = new Set(includeRelatedItems ? [...this.clipboardItemIds, ...this.clipboardRelatedItemIds] : this.clipboardItemIds);
    return uniqBy(
      fromGroupKeyItems.filter((v) => ids.has(v.item._id)),
      (v) => v.item._id,
    );
  }

  /** Para que cada servicio sume al portapapeles lo que depende de lo copiado. */
  getRelatedItems(_workspaceId: string, _groupKey: string, _itemIds: string[], _itemIdsByDatabaseType: Map<DatabaseType, string[]>): void {}

  /** Ids nuevos, grupo destino y workspace destino para cada copia (y guarda el mapeo viejo -> nuevo). */
  updateGroupKeysDataToCopy(
    _fromDatabases: WorkspaceDatabases,
    _fromGroupKeys: string[],
    _fromGroupObjects: unknown[],
    _fromGroupKeyItems: GroupKeyItem<T>[],
    toDatabases: WorkspaceDatabases,
    toGroupKeys: string[],
    _toGroupObjects: unknown[],
    toGroupKeyItems: GroupKeyItem<T>[],
    _useClipboard: boolean,
    mappingsByDatabaseType: MappingsByDatabaseType,
  ): void {
    const mappingItemId = new Map<string, string>();
    for (const v of toGroupKeyItems) {
      const newId = `${this._databaseType}|${generateObjectId()}`;
      mappingItemId.set(v.item._id, newId);
      v.item._id = newId;
      this.setGroupKey(v.item, toGroupKeys[v.iGroupKey]);
      v.item.workspaceId = toDatabases.workspace.id;
    }
    mappingsByDatabaseType.set(this._databaseType, mappingItemId);
  }

  /**
   * Aplica un cambio a todos los grupos afectados. En una actualizacion
   * guardada, un elemento puede haber cambiado de grupo: sale del viejo y
   * entra al nuevo.
   */
  nextItemsById(items: ReadonlyMap<string, T>, action: DatabaseDataAction, saveInDatabase = true, previousItems: ReadonlyMap<string, T> = new Map(), transactionId = generateTransactionId(EntityTxSuffix.Data)): void {
    const itemIds: string[] = [];
    const itemsByGroupKey = new Map<string, T[]>();
    const addToGroup = (groupKey: string, item: T) => {
      if (!itemsByGroupKey.has(groupKey)) {
        itemsByGroupKey.set(groupKey, []);
      }
      itemsByGroupKey.get(groupKey)!.push(item);
    };
    for (const item of items.values()) {
      for (const groupKey of this.getItemGroupKeys(item)) {
        itemIds.push(item._id);
        addToGroup(groupKey, item);
      }
    }
    if (action === DatabaseDataAction.Update && saveInDatabase) {
      for (const previousItem of previousItems.values()) {
        for (const groupKey of this.getItemGroupKeys(previousItem)) {
          if (!itemsByGroupKey.get(groupKey)?.some((p) => p._id === previousItem._id)) {
            addToGroup(groupKey, previousItem);
          }
        }
      }
    }
    for (const [groupKey, observables] of this.entityItemObservables) {
      const groupKeyItems = itemsByGroupKey.get(groupKey);
      if (!groupKeyItems) {
        continue;
      }
      const itemsById = new Map(observables.getItemsById());
      for (const item of groupKeyItems) {
        if (action === DatabaseDataAction.Add) {
          itemsById.set(item._id, item);
        } else if (action === DatabaseDataAction.Remove) {
          itemsById.delete(item._id);
        } else if (saveInDatabase) {
          const previousItem = previousItems.get(item._id);
          const wasInGroup = previousItem ? this.getItemGroupKeys(previousItem).includes(groupKey) : false;
          const currentItem = items.get(item._id);
          const isInGroup = currentItem ? this.getItemGroupKeys(currentItem).includes(groupKey) : false;
          if (wasInGroup && !isInGroup) {
            itemsById.delete(item._id);
          } else {
            itemsById.set(item._id, currentItem ?? item);
          }
        } else {
          itemsById.set(item._id, item);
        }
      }
      observables.nextItemsById(itemsById, itemIds, action, saveInDatabase, transactionId);
    }
  }

  /**
   * Actualiza la seleccion de los grupos afectados: al agregar se seleccionan
   * los nuevos; al borrar (o mover fuera del grupo) se deseleccionan.
   */
  nextSelectedIds(ids: ReadonlySet<string>, action: SelectionAction, saveInDatabase = true, previousIds: ReadonlySet<string> = new Set()): void {
    for (const observables of this.entityItemObservables.values()) {
      const itemsById = observables.getItemsById();
      const selectedIds = observables.getSelectedIds();
      let isAffected = Array.from(ids).some((id) => itemsById.has(id));
      if (!isAffected && action === 'remove') {
        isAffected = Array.from(ids).some((id) => selectedIds.has(id));
      }
      if (!isAffected && action === 'update' && saveInDatabase) {
        isAffected = Array.from(previousIds).some((id) => itemsById.has(id) || selectedIds.has(id));
      }
      if (!isAffected) {
        continue;
      }
      let newSelectedIds: Set<string>;
      if (action === 'add') {
        newSelectedIds = new Set(Array.from(ids).filter((id) => itemsById.has(id)));
      } else if (action === 'remove' || saveInDatabase) {
        newSelectedIds = new Set(Array.from(selectedIds).filter((id) => itemsById.has(id)));
      } else {
        newSelectedIds = new Set(selectedIds);
      }
      observables.nextSelectedIds(newSelectedIds);
    }
  }

  protected _dbs(workspaceId: string): WorkspaceDatabases {
    const databases = this.databaseService.get(workspaceId);
    if (!databases) {
      throw new Error(`Workspace '${workspaceId}' is not opened`);
    }
    return databases;
  }

  /** La base de este tipo de elemento en el workspace. */
  protected _db(workspaceId: string): BaseDatabase<T> {
    return this._typed(this._dbs(workspaceId));
  }

  private _typed(databases: WorkspaceDatabases): BaseDatabase<T> {
    return databases.getDatabase(this._databaseType) as unknown as BaseDatabase<T>;
  }

  /** Elementos de un grupo: de memoria si esta cargado, si no de la base. */
  private _groupItems(databases: WorkspaceDatabases, groupKey: string): T[] {
    const observables = this.entityItemObservables.get(groupKey);
    if (observables) {
      return Array.from(observables.getItemsById().values());
    }
    return this._typed(databases).getAll().filter((v) => this.belongsToGroup(v, groupKey));
  }

  private _getItemsFromDbByGroupKey(workspaceId: string, groupKey: string): Map<string, T> | null {
    const database = this._db(workspaceId);
    const indexName = this.getGroupKeyIndexName();
    const items = new Map<string, T>();
    if (indexName !== null) {
      for (const item of database.getByIndex(indexName, groupKey)) {
        items.set(item._id, item);
      }
    } else {
      for (const item of database.getAll()) {
        if (this.belongsToGroup(item, groupKey)) {
          items.set(item._id, item);
        }
      }
    }
    return items.size > 0 ? items : null;
  }
}
