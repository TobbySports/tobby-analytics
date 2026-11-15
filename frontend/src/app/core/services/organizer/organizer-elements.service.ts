import { Injectable, inject } from '@angular/core';
import { BehaviorSubject, Observable, combineLatest, map } from 'rxjs';
import { createContainer } from '../../factories/container.factory';
import { DatabaseType } from '../../models/database/database-type.model';
import { UndoRedoActionType } from '../../models/undo-redo.model';
import { WorkspaceElementsObservables } from '../../models/workspace-elements-observables.class';
import { generateObjectId } from '../../utils/object-id.utils';
import { isEqual, pick } from '../../utils/object.utils';
import { isContainerElement, isTimelineElement, OrganizerElement } from '../../utils/organizer/organizer-item.utils';
import { renumberNestedOrder } from '../../utils/tree.utils';
import { getUndoRedoId, getUndoRedoIdByOrganizer } from '../../utils/undo-redo.utils';
import type { ContainerDocument } from '../database/container-database';
import { DatabaseService } from '../database/database-service/database.service';
import type { TimelineDocument } from '../database/timeline-database';
import type { UndoRedoCallback } from '../entity/base-entity-database-item.service';
import { EntityConsumerId } from '../entity/entity-consumer-id.model';
import { UndoRedoService } from '../undo-redo.service';
import { ContainerService } from './container.service';
import { organizerOrderAccessors } from './organizer-element.utils';
import { processPayloadOrder, splitElementsByIdMaps, splitElementsByType } from './organizer-service.utils';
import { TimelineService } from './timeline.service';

/**
 * El arbol de un workspace (carpetas + timelines) como una sola lista.
 * Reparte cada operacion entre ContainerService y TimelineService, mantiene
 * el orden entre hermanos y registra deshacer/rehacer de la operacion entera.
 */
@Injectable({ providedIn: 'root' })
export class OrganizerElementsService {
  private readonly _timelineService = inject(TimelineService);
  private readonly _containerService = inject(ContainerService);
  private readonly _databaseService = inject(DatabaseService);
  private readonly _undoRedoService = inject(UndoRedoService);
  private readonly _workspaceElementsObservables = new Map<string, WorkspaceElementsObservables>();
  private readonly _entityTokensByWorkspaceId = new Map<string, { timelineToken: string; containerToken: string }>();

  /**
   * Empieza a seguir un workspace: carga desde la base (`loadFromDb`) o usa
   * los elementos dados (ej. recibidos de otra ventana).
   */
  initWorkspaceElements(workspaceId: string, elements: readonly OrganizerElement[] | null, loadFromDb: boolean): void {
    const timeline = this._timelineService.acquire(workspaceId, EntityConsumerId.OrganizerElementsServiceTimelines);
    const container = this._containerService.acquire(workspaceId, EntityConsumerId.OrganizerElementsServiceContainers);
    this._entityTokensByWorkspaceId.set(workspaceId, { timelineToken: timeline.token, containerToken: container.token });
    [timeline.invalidation$, container.invalidation$].forEach((invalidation$) => invalidation$.subscribe(() => this._onEntityInvalidated(workspaceId)));

    if (loadFromDb) {
      if (!this._timelineService.isDbDataLoaded(workspaceId)) {
        this._timelineService.loadItemsByIdFromDb(workspaceId, workspaceId);
      }
      if (!this._containerService.isDbDataLoaded(workspaceId)) {
        this._containerService.loadItemsByIdFromDb(workspaceId, workspaceId);
      }
    } else if (elements !== null) {
      this.setElementsData(workspaceId, elements);
    }
    const elements$ = combineLatest([this._timelineService.getDatabaseData$ByGroupKey(workspaceId), this._containerService.getDatabaseData$ByGroupKey(workspaceId)]).pipe(
      map(([timelines, containers]) => [...containers.itemsById.values(), ...timelines.itemsById.values()] as OrganizerElement[]),
    );
    const selected$ = combineLatest([this._containerService.getSelectedItems$ByGroupKey(workspaceId), this._timelineService.getSelectedItems$ByGroupKey(workspaceId)]).pipe(
      map(([containers, timelines]) => [...containers.values(), ...timelines.values()] as OrganizerElement[]),
    );
    this._workspaceElementsObservables.set(workspaceId, new WorkspaceElementsObservables(workspaceId, elements$, selected$));
  }

  destroyWorkspaceElements(workspaceId: string): void {
    this._workspaceElementsObservables.get(workspaceId)?.complete();
    this._workspaceElementsObservables.delete(workspaceId);
    const tokens = this._entityTokensByWorkspaceId.get(workspaceId);
    if (tokens) {
      this._timelineService.release(tokens.timelineToken);
      this._containerService.release(tokens.containerToken);
      this._entityTokensByWorkspaceId.delete(workspaceId);
    }
  }

  /** Reemplaza los elementos en memoria (sin guardar). */
  setElementsData(workspaceId: string, elements: readonly OrganizerElement[]): void {
    const { timelinesById, containersById } = splitElementsByIdMaps(elements);
    this._timelineService.setItemsById(workspaceId, timelinesById);
    this._containerService.setItemsById(workspaceId, containersById);
  }

  /** Vuelve a agregar elementos tal cual (ej. al deshacer un borrado). */
  addElements(containers: ContainerDocument[], timelines: TimelineDocument[]): void {
    if (containers.length > 0) {
      this._containerService.addItems(containers, null, null, false);
    }
    if (timelines.length > 0) {
      this._timelineService.addItems(timelines, null, null, false);
    }
  }

  getWorkspaceElementsObservablesByWorkspaceId(workspaceId: string): WorkspaceElementsObservables | null {
    return this._workspaceElementsObservables.get(workspaceId) ?? null;
  }

  getElements$ByWorkspaceId(workspaceId: string): Observable<OrganizerElement[]> {
    return this._workspaceElementsObservables.get(workspaceId)?.elements$ ?? new BehaviorSubject<OrganizerElement[]>([]);
  }

  getSelectedElements$ByWorkspaceId(workspaceId: string): Observable<OrganizerElement[]> {
    return this._workspaceElementsObservables.get(workspaceId)?.selectedElements$ ?? new BehaviorSubject<OrganizerElement[]>([]);
  }

  getSelectedElementsByWorkspaceId(workspaceId: string): OrganizerElement[] {
    return this._workspaceElementsObservables.get(workspaceId)?.getSelectedElements() ?? [];
  }

  selectElements(workspaceId: string, elementIds: readonly string[]): void {
    const timelines = this._timelineService.getItemsByIdByGroupKey(workspaceId);
    const containers = this._containerService.getItemsByIdByGroupKey(workspaceId);
    this._timelineService.selectItems(workspaceId, elementIds.filter((id) => timelines.has(id)));
    this._containerService.selectItems(workspaceId, elementIds.filter((id) => !timelines.has(id) && containers.has(id)));
  }

  /** Carpetas primero, despues timelines. */
  getElementsByWorkspaceId(workspaceId: string): OrganizerElement[] {
    const timelines = this._timelineService.hasDatabaseData$ByGroupKey(workspaceId) ? this._timelineService.getItemsById(workspaceId).values() : [];
    const containers = this._containerService.hasDatabaseData$ByGroupKey(workspaceId) ? this._containerService.getItemsById(workspaceId).values() : [];
    return [...containers, ...timelines];
  }

  /** Actualiza carpetas y timelines juntos, con un solo paso de deshacer. Sin cambios no hace nada. */
  updateElements(
    previousElements: readonly OrganizerElement[],
    payloads: readonly Partial<OrganizerElement>[],
    saveInDatabase = true,
    undoRedoId: string | null = getUndoRedoIdByOrganizer('update-elements', previousElements[0]),
    undoRedoCallback: UndoRedoCallback = null,
  ): OrganizerElement[] {
    if (previousElements.length === 0) {
      return [];
    }
    const previousPayloads = previousElements.map((v, i) => structuredClone(pick(v, Object.keys(payloads[i]))));
    if (payloads.every((v, i) => isEqual(v, previousPayloads[i]))) {
      if (saveInDatabase) {
        console.warn('No changes to update when trying to save organizer elements in database.');
      }
      return [...previousElements];
    }
    const prevContainers: ContainerDocument[] = [];
    const containerPayloads: Partial<ContainerDocument>[] = [];
    const prevTimelines: TimelineDocument[] = [];
    const timelinePayloads: Partial<TimelineDocument>[] = [];
    previousElements.forEach((element, i) => {
      if (isContainerElement(element)) {
        prevContainers.push(element);
        containerPayloads.push(payloads[i] as Partial<ContainerDocument>);
      } else {
        prevTimelines.push(element);
        timelinePayloads.push(payloads[i] as Partial<TimelineDocument>);
      }
    });
    const containers = prevContainers.length > 0 ? this._containerService.updateItems(prevContainers, containerPayloads, saveInDatabase, null, null) : [];
    const timelines = prevTimelines.length > 0 ? this._timelineService.updateItems(prevTimelines, timelinePayloads, saveInDatabase, null, null) : [];
    const elements: OrganizerElement[] = [...containers, ...timelines];

    if (undoRedoId) {
      const undoElements = structuredClone(elements);
      const undoPayloads = structuredClone(previousPayloads);
      const redoElements = structuredClone([...previousElements]);
      const redoPayloads = structuredClone([...payloads]);
      this._undoRedoService.add({
        groupId: undoRedoId,
        undo: () => {
          this.updateElements(this._inPayloadOrder(undoElements, prevContainers, prevTimelines, previousElements), undoPayloads, saveInDatabase, null);
          undoRedoCallback?.(UndoRedoActionType.Undo);
        },
        redo: () => {
          this.updateElements(redoElements, redoPayloads, saveInDatabase, null);
          undoRedoCallback?.(UndoRedoActionType.Redo);
        },
      });
    }
    return elements;
  }

  /** Agrega timelines al workspace, ubicandolos al final de su carpeta (o en el orden pedido). */
  addTimelines(workspaceId: string, payloads: TimelineDocument[], undoRedoId: string | null = getUndoRedoIdByOrganizer('add-timelines', payloads[0])): TimelineDocument[] {
    const workspaceElements = this.getElementsByWorkspaceId(workspaceId);
    const timelines = payloads.map((payload, i) => ({
      ...payload,
      workspaceId,
      order: processPayloadOrder(workspaceElements, payload.parentId ?? null, payload.order) + i,
    }));
    return this._timelineService.addItems(timelines, undoRedoId, null, false);
  }

  /** Agrega carpetas completando lo que falte con los valores por defecto. */
  addContainers(workspaceId: string, payloads: Partial<ContainerDocument>[], undoRedoId: string | null = getUndoRedoIdByOrganizer('add-containers', payloads[0] as ContainerDocument), uniqueName = false): ContainerDocument[] {
    const workspaceElements = this.getElementsByWorkspaceId(workspaceId);
    const containers = payloads.map((payload, i) => {
      const order = processPayloadOrder(workspaceElements, payload.parentId ?? null, payload.order) + i;
      return {
        ...createContainer(payload._id || `container|${generateObjectId()}`, payload.parentId ?? null, workspaceId, payload.name ?? '', order),
        ...payload,
        workspaceId,
        order,
      } as ContainerDocument;
    });
    return this._containerService.addItems(containers, undoRedoId, null, false, undefined, uniqueName);
  }

  getContainersByWorkspaceId(workspaceId: string): ReadonlyMap<string, ContainerDocument> {
    return this._containerService.getItemsByIdByGroupKey(workspaceId);
  }

  /** Borra elementos (los timelines con sus medias si se pide). No incluye descendientes: eso lo resuelve el organizer. */
  removeElements(elements: readonly OrganizerElement[], undoRedoId: string | null = getUndoRedoIdByOrganizer('remove-elements', elements[0]), doRemoveMediaFiles = false): OrganizerElement[] {
    if (elements.length === 0) {
      return [];
    }
    const { timelines, containers } = splitElementsByType(elements);
    if (timelines.length > 0) {
      this._timelineService.removeTimelines(timelines, undoRedoId, doRemoveMediaFiles);
    }
    if (containers.length > 0) {
      this._containerService.removeItems(containers, undoRedoId);
    }
    return [...elements];
  }

  /** Deja cada grupo de hermanos con orden 0..n-1 (guarda solo lo que cambio). */
  updateOrder(workspaceId: string, undoRedoId: string | null = getUndoRedoId('update-order')): void {
    const update = renumberNestedOrder(this.getElementsByWorkspaceId(workspaceId), organizerOrderAccessors);
    if (update.nodes.length > 0) {
      this.updateElements(update.nodes, update.payloads, true, undoRedoId);
    }
  }

  getElementFromMemory(workspaceId: string, id: string): OrganizerElement | null {
    const timelines = this._timelineService.hasDatabaseData$ByGroupKey(workspaceId) ? this._timelineService.getItemsById(workspaceId) : new Map();
    const containers = this._containerService.hasDatabaseData$ByGroupKey(workspaceId) ? this._containerService.getItemsById(workspaceId) : new Map();
    return timelines.get(id) ?? containers.get(id) ?? null;
  }

  /** True si `ancestorId` esta por encima del elemento en el arbol. */
  isAncestor(element: OrganizerElement, ancestorId: string): boolean {
    if (element._id === ancestorId) {
      return false;
    }
    const seen = new Set<string>();
    let parentId = element.parentId;
    while (parentId && !seen.has(parentId)) {
      if (parentId === ancestorId) {
        return true;
      }
      seen.add(parentId);
      parentId = this.getElementFromMemory(element.workspaceId, parentId)?.parentId ?? null;
    }
    return false;
  }

  getElement(workspaceId: string, elementId: string): OrganizerElement | null {
    return this.getElementFromMemory(workspaceId, elementId) ?? this.getElementFromDb(workspaceId, elementId);
  }

  /** La version guardada (la de memoria puede tener cambios sin guardar, ej. al arrastrar). */
  getElementFromDb(workspaceId: string, elementId: string): OrganizerElement | null {
    const databases = this._databaseService.get(workspaceId);
    if (!databases) {
      return null;
    }
    return (databases.getById(DatabaseType.Timeline, elementId) ?? databases.getById(DatabaseType.Container, elementId)) as OrganizerElement | null;
  }

  getElementsFromMemoryByIds(workspaceId: string, elementIds: readonly string[]): OrganizerElement[] {
    return elementIds.map((id) => this.getElementFromMemory(workspaceId, id)).filter((v): v is OrganizerElement => !!v);
  }

  /** Todos (o solo los timelines) dentro de una carpeta, a cualquier profundidad; sin carpeta, todo el workspace. */
  getElementsFromMemory(workspaceId: string, containerId: string | null = null, onlyTimelines = false): OrganizerElement[] {
    return this.getElementsByWorkspaceId(workspaceId).filter((v) => !(onlyTimelines && isContainerElement(v)) && (!containerId || this.isAncestor(v, containerId)));
  }

  getElementsFromDb(workspaceId: string, containerId: string | null = null, onlyTimelines = false): OrganizerElement[] {
    const databases = this._databaseService.get(workspaceId);
    if (!databases) {
      return [];
    }
    const { timelines, containers } = splitElementsByType(this.getElementsFromMemory(workspaceId, containerId, onlyTimelines));
    return [
      ...databases.getMany(DatabaseType.Timeline, timelines.map((v) => v._id)),
      ...databases.getMany(DatabaseType.Container, containers.map((v) => v._id)),
    ].filter((v): v is OrganizerElement => !!v);
  }

  getAllContainerDescendants(container: ContainerDocument): OrganizerElement[] {
    return this.getElementsByWorkspaceId(container.workspaceId).filter((element) => this.isAncestor(element, container._id));
  }

  /** `updateElements` devuelve carpetas y despues timelines: se reordena como los payloads originales. */
  private _inPayloadOrder(elements: OrganizerElement[], prevContainers: ContainerDocument[], prevTimelines: TimelineDocument[], previousElements: readonly OrganizerElement[]): OrganizerElement[] {
    const byId = new Map(elements.map((v) => [v._id, v]));
    return previousElements.map((v) => byId.get(v._id) ?? v).filter((v) => (isTimelineElement(v) ? prevTimelines : prevContainers).some((p) => p._id === v._id));
  }

  private _onEntityInvalidated(workspaceId: string): void {
    this._entityTokensByWorkspaceId.delete(workspaceId);
    this._workspaceElementsObservables.get(workspaceId)?.complete();
    this._workspaceElementsObservables.delete(workspaceId);
  }
}
