import { Injectable, inject, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { DatabaseType } from '../../models/database/database-type.model';
import { DatabaseIndexName } from '../../models/database/database-index.model';
import { generateObjectId } from '../../utils/object-id.utils';
import { getUndoRedoId } from '../../utils/undo-redo.utils';
import { DatabaseService } from '../database/database-service/database.service';
import type { DocumentByType, DocumentChange, WorkspaceDatabases } from '../database/workspace-databases';
import { UndoRedoService } from '../undo-redo.service';
import type { OrganizerCodingBridge } from '../organizer/organizer-bridges';

const kinds = [DatabaseType.CodingImport, DatabaseType.CodingTagGroup, DatabaseType.CodingTag, DatabaseType.CodingCode,
  DatabaseType.CodingStatic, DatabaseType.CodingLink, DatabaseType.CodingEvent] as const;
export type CodingKind = (typeof kinds)[number];
export type CodingItem = DocumentByType[CodingKind];
export interface CodingSnapshot {
  workspaceId: string;
  items: CodingItem[];
}

function timelinesOf(item: CodingItem): string[] {
  return item.type === DatabaseType.CodingEvent ? [item.timelineId] : item.timelineIds;
}

@Injectable({ providedIn: 'root' })
export class CodingElementsService implements OrganizerCodingBridge {
  private readonly databases = inject(DatabaseService);
  private readonly history = inject(UndoRedoService);
  private readonly revision = signal(0);

  workspace(id: string): WorkspaceDatabases {
    const workspace = this.databases.get(id);
    if (!workspace) throw new Error(`Workspace cerrado: ${id}`);
    return workspace;
  }

  items<K extends CodingKind>(workspaceId: string, timelineId: string, kind: K): DocumentByType[K][] {
    this.revision();
    const db = this.workspace(workspaceId);
    if (kind === DatabaseType.CodingEvent) return db.getByIndex(kind, DatabaseIndexName.TimelineId, timelineId);
    return db.getAll(kind).filter(item => timelinesOf(item).includes(timelineId));
  }

  /**
   * Guarda y quita elementos. `origin` dice de dónde vino el cambio (`null`: de este equipo;
   * el id de un celular si llegó de la sala local, para no devolverle su propio eco). Deshacer y
   * rehacer siempre cuentan como cambios de este equipo.
   */
  save(workspaceId: string, items: readonly CodingItem[], removed: readonly CodingItem[] = [], undoId: string | null = getUndoRedoId('coding'), origin: string | null = null): void {
    const db = this.workspace(workspaceId);
    // Un cambio hecho en este equipo lleva la fecha de ahora: así «gana el más nuevo» frente a
    // lo que llega de un celular por la sala local. Lo que llega de afuera trae su propia fecha.
    const now = Date.now();
    const changes: DocumentChange[] = [
      ...items.map(document => ({ dbType: document.type, id: document._id, document: origin === null ? { ...document, dateUpdate: now } : document })),
      ...removed.map(item => ({ dbType: item.type, id: item._id, document: null })),
    ];
    if (!changes.length) return;
    const before = changes.map(change => ({ ...change, document: db.getById(change.dbType, change.id) }));
    const apply = (batch: DocumentChange[], from: string | null) => {
      // Deshacer y rehacer también son cambios de ahora: si volvieran a poner la fecha vieja, un
      // cambio que llega de un celular con una fecha intermedia ganaría y anularía lo deshecho.
      if (from === null) {
        const stamp = Date.now();
        batch = batch.map(change => (change.document ? { ...change, document: { ...change.document, dateUpdate: stamp } as typeof change.document } : change));
      }
      this.workspace(workspaceId).applyChanges(batch);
      this.revision.update(value => value + 1);
      this.changes$.next({ workspaceId, origin: from });
    };
    const after = structuredClone(changes);
    apply(after, origin);
    if (undoId) this.history.add({ groupId: undoId, undo: () => apply(before, null), redo: () => apply(after, null) });
  }

  /** Cada vez que cambian los datos de codificación de un proyecto (para la sala local). */
  readonly changes$ = new Subject<{ workspaceId: string; origin: string | null }>();

  private related(workspaceId: string, timelines: Set<string>): CodingItem[] {
    const db = this.workspace(workspaceId);
    return kinds.flatMap(kind => db.getAll(kind).filter(item => timelinesOf(item).some(id => timelines.has(id))));
  }

  removeGroupKeysData(workspaceId: string, timelineIds: string[], undoId: string | null): CodingSnapshot {
    const selected = new Set(timelineIds);
    const items = this.related(workspaceId, selected);
    const updated: CodingItem[] = [];
    const removed: CodingItem[] = [];
    for (const item of items) {
      const remaining = timelinesOf(item).filter(id => !selected.has(id));
      if (item.type === DatabaseType.CodingEvent || !remaining.length) {
        removed.push(item);
        continue;
      }
      const kept = structuredClone(item);
      kept.timelineIds = remaining;
      for (const options of [kept.options, kept.originalOptions]) {
        if (options && selected.has(options['timelineId'])) options['timelineId'] = remaining[0];
      }
      updated.push(kept);
    }
    this.save(workspaceId, updated, removed, undoId);
    return { workspaceId, items };
  }

  addGroupKeysData(snapshot: CodingSnapshot, undoId: string | null): void {
    this.save(snapshot.workspaceId, snapshot.items, [], undoId);
  }

  copyGroupKeysData(fromId: string, sources: string[], toId: string, targets: string[], undoId: string | null): void {
    if (sources.length !== targets.length || new Set(sources).size !== sources.length) throw new Error('Mapa de timelines invalido');
    const timelines = new Map(sources.map((id, i) => [id, targets[i]]));
    const items = this.related(fromId, new Set(sources));
    const ids = new Map(items.map(item => [item._id, `${item.type}|${generateObjectId()}`]));
    const copies = items.map(original => {
      const item = structuredClone(original);
      item._id = ids.get(original._id)!;
      item.workspaceId = toId;
      item.importId = ids.get(item.importId ?? '') ?? null;
      const timelineIds = timelinesOf(original).filter(id => timelines.has(id)).map(id => timelines.get(id)!);
      if (item.type === DatabaseType.CodingEvent) {
        item.timelineId = timelineIds[0];
        item.codeId = ids.get(item.codeId) ?? '';
        if (!item.codeId) throw new Error('El evento apunta a un codigo ausente');
        item.tagIds = item.tagIds.flatMap((id: string) => ids.get(id) ?? []);
      } else {
        item.timelineIds = timelineIds;
        if (item.type === DatabaseType.CodingCode) item.tagGroupIds = item.tagGroupIds.flatMap((id: string) => ids.get(id) ?? []);
        if (item.type === DatabaseType.CodingTag) item.groupId = ids.get(item.groupId) ?? '';
        for (const options of [item.options, item.originalOptions]) {
          if (!options) continue;
          options['dataId'] = item._id;
          options['workspaceId'] = toId;
          options['timelineId'] = timelines.get(options['timelineId']) ?? timelineIds[0];
          if (options['parentDataId']) options['parentDataId'] = ids.get(options['parentDataId']) ?? null;
          for (const endpoint of [options['sourceId'], options['destinationId']]) {
            if (endpoint?.selected) endpoint.selected = ids.get(endpoint.selected) ?? '';
          }
        }
      }
      return item;
    });
    this.save(toId, copies, [], undoId);
  }
}
