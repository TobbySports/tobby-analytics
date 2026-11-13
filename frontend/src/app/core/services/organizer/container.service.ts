import { Injectable, inject } from '@angular/core';
import { DatabaseType } from '../../models/database/database-type.model';
import { getUniqueContainerName } from '../../utils/organizer/container-name.utils';
import { generateTransactionId } from '../../utils/rxjs/transaction-behavior-subject.class';
import { getUndoRedoIdByContainer } from '../../utils/undo-redo.utils';
import type { ContainerDocument } from '../database/container-database';
import { DatabaseService } from '../database/database-service/database.service';
import type { WorkspaceDatabases } from '../database/workspace-databases';
import { BaseEntityDatabaseItemService, UndoRedoCallback } from '../entity/base-entity-database-item.service';
import { LanguageService } from '../language.service';
import { UndoRedoService } from '../undo-redo.service';

/** Carpetas del organizer, agrupadas por workspace. */
@Injectable({ providedIn: 'root' })
export class ContainerService extends BaseEntityDatabaseItemService<ContainerDocument> {
  private readonly _languageService = inject(LanguageService);

  constructor() {
    super(inject(DatabaseService), inject(UndoRedoService), DatabaseType.Container);
  }

  /**
   * Agrega carpetas. Sin nombre usan 'Nueva carpeta'. Con `uniqueName`, el
   * nombre no se repite entre hermanos ('Carpeta (2)').
   */
  override addItems(
    payloads: ContainerDocument[],
    undoRedoId: string | null = getUndoRedoIdByContainer('add-containers', payloads[0]),
    undoRedoCallback: UndoRedoCallback = null,
    selectItems = false,
    transactionId = generateTransactionId('container-add'),
    uniqueName = false,
  ): ContainerDocument[] {
    const items = payloads.map((payload) => ({ ...payload, name: payload.name || this._languageService.translate('organizer.newContainer') }));
    if (uniqueName) {
      const usedNamesByParent = new Map<string, Set<string>>();
      for (const item of items) {
        const parentId = item.parentId ?? null;
        const key = `${item.workspaceId}|${parentId}`;
        let usedNames = usedNamesByParent.get(key);
        if (!usedNames) {
          usedNames = new Set(
            Array.from(this.hasDatabaseData$ByGroupKey(item.workspaceId) ? this.getItemsById(item.workspaceId).values() : [])
              .filter((c) => (c.parentId ?? null) === parentId)
              .map((c) => c.name),
          );
          usedNamesByParent.set(key, usedNames);
        }
        item.name = getUniqueContainerName(item.name, usedNames);
        usedNames.add(item.name);
      }
    }
    return super.addItems(items, undoRedoId, undoRedoCallback, selectItems, transactionId);
  }

  override updateItems(
    previousContainers: readonly ContainerDocument[],
    payloads: readonly Partial<ContainerDocument>[],
    saveInDatabase = true,
    undoRedoId: string | null = getUndoRedoIdByContainer('update-containers', previousContainers[0]),
    undoRedoCallback: UndoRedoCallback = null,
    transactionId = generateTransactionId('container-update'),
  ): ContainerDocument[] {
    return super.updateItems(previousContainers, payloads, saveInDatabase, undoRedoId, undoRedoCallback, transactionId);
  }

  override resolveGroupObjects(workspaceDatabases: WorkspaceDatabases): unknown[] {
    return [workspaceDatabases.workspace];
  }

  getItemGroupKeys(item: ContainerDocument): string[] {
    return [item.workspaceId];
  }

  setGroupKey(item: ContainerDocument, groupKey: string): void {
    item.workspaceId = groupKey;
  }
}
