import { Injectable, inject } from '@angular/core';
import { DatabaseType } from '../../models/database/database-type.model';
import { removeMediaFiles } from '../../utils/media.utils';
import { generateTransactionId } from '../../utils/rxjs/transaction-behavior-subject.class';
import { framesToMilliseconds, millisecondsToFrames } from '../../utils/time.utils';
import { getUndoRedoId, getUndoRedoIdByTimeline } from '../../utils/undo-redo.utils';
import { DatabaseService } from '../database/database-service/database.service';
import type { TimelineDocument } from '../database/timeline-database';
import type { WorkspaceDatabases } from '../database/workspace-databases';
import { BaseEntityDatabaseItemService, UndoRedoCallback } from '../entity/base-entity-database-item.service';
import { UndoRedoService } from '../undo-redo.service';
import { ORGANIZER_ANNOTATION_BRIDGE } from './organizer-bridges';
import { TimelineAction, TimelineActionHooks, updateTimelinePayloadByAction } from './organizer-service.utils';

/** Timelines del organizer, agrupados por workspace. */
@Injectable({ providedIn: 'root' })
export class TimelineService extends BaseEntityDatabaseItemService<TimelineDocument> {
  private readonly _annotations = inject(ORGANIZER_ANNOTATION_BRIDGE);
  /** Reacciones a cambios especiales (calibracion, chroma key) que agregan otras partes. */
  actionHooks: TimelineActionHooks = {};

  constructor() {
    super(inject(DatabaseService), inject(UndoRedoService), DatabaseType.Timeline);
  }

  override addItems(
    payloads: TimelineDocument[],
    undoRedoId: string | null = getUndoRedoIdByTimeline('add-timelines', payloads[0]),
    undoRedoCallback: UndoRedoCallback = null,
    selectItems = false,
    transactionId = generateTransactionId('timeline-add'),
  ): TimelineDocument[] {
    return super.addItems(payloads, undoRedoId, undoRedoCallback, selectItems, transactionId);
  }

  override updateItems(
    previousTimelines: readonly TimelineDocument[],
    payloads: readonly Partial<TimelineDocument>[],
    saveInDatabase = true,
    undoRedoId: string | null = getUndoRedoIdByTimeline('update-timelines', previousTimelines[0]),
    undoRedoCallback: UndoRedoCallback = null,
    transactionId = generateTransactionId('timeline-update'),
  ): TimelineDocument[] {
    return super.updateItems(previousTimelines, payloads, saveInDatabase, undoRedoId, undoRedoCallback, transactionId);
  }

  /** Borra timelines y (opcional) sus archivos de media. Deshacer los vuelve a agregar. */
  removeTimelines(timelines: TimelineDocument[], undoRedoId: string | null = getUndoRedoIdByTimeline('remove-timelines', timelines[0]), doRemoveMediaFiles = false): TimelineDocument[] {
    if (timelines.length === 0) {
      return [];
    }
    const workspaceId = timelines[0].workspaceId;
    this.removeItems(timelines, null);
    if (doRemoveMediaFiles) {
      void removeMediaFiles(this._dbs(workspaceId).workspace, timelines.flatMap((v) => v.medias));
    }
    if (undoRedoId) {
      const undoTimelines = structuredClone(timelines);
      const redoTimelines = structuredClone(timelines);
      this.undoRedoService.add({
        groupId: undoRedoId,
        undo: () => {
          this.addItems(undoTimelines, null, null, false);
        },
        redo: () => {
          this.removeTimelines(redoTimelines, null);
        },
      });
    }
    return timelines;
  }

  /** Aplica una accion de opciones (ver `updateTimelinePayloadByAction`). */
  updateTimelineByAction(workspaceId: string, timelineId: string, action: TimelineAction, saveInDatabase = true, undoRedoId: string | null = getUndoRedoId('update-timeline-by-action')): TimelineDocument | null {
    const timeline = saveInDatabase ? this.getItemFromDb(workspaceId, timelineId) : this.getItem(workspaceId, timelineId);
    if (!timeline) {
      return null;
    }
    const before = structuredClone(timeline);
    const payload = structuredClone(timeline);
    updateTimelinePayloadByAction(before, payload, action, this.actionHooks);
    return this.updateItems([timeline], [payload], saveInDatabase, saveInDatabase ? undoRedoId : null)[0] ?? null;
  }

  /** Recorte del timeline (desde el inicio y desde el fin). */
  updateTimelineTimeOffsets(
    workspaceId: string,
    timelineId: string,
    startOffset: number,
    endOffset: number,
    saveInDatabase = true,
    undoRedoId: string | null = getUndoRedoId('update-timeline-time-offsets'),
    undoRedoCallback: UndoRedoCallback = null,
  ): void {
    const timeline = saveInDatabase ? this.getItemFromDb(workspaceId, timelineId) : this.getItem(workspaceId, timelineId);
    if (timeline) {
      this.updateItems([timeline], [{ startOffset, endOffset }], saveInDatabase, undoRedoId, undoRedoCallback);
    }
  }

  /**
   * La duracion real del video resulto distinta (ej. al terminar una
   * captura): actualiza media, duracion y fin del timeline, y las anotaciones
   * de video de ese media.
   */
  updateTimelineMediaLength(workspaceId: string, timelineId: string, mediaId: string, length: number, saveInDatabase = true, undoRedoId: string | null = getUndoRedoId('update-timeline-media-length')): void {
    const timeline = saveInDatabase ? this.getItemFromDb(workspaceId, timelineId) : this.getItem(workspaceId, timelineId);
    if (!timeline) {
      return;
    }
    const medias = structuredClone(timeline.medias);
    const media = medias.find((v) => v.id === mediaId);
    if (!media) {
      return;
    }
    media.video.length = length;
    media.video.frames = millisecondsToFrames(length, media.video.fps);
    this.updateItems([timeline], [{ medias, length, end: framesToMilliseconds(media.video.frames - 1, media.video.fps), endOffset: 0 }], saveInDatabase, undoRedoId);
    this._annotations?.updateVideoAnnotationsLength(workspaceId, mediaId, length, saveInDatabase, undoRedoId);
  }

  override resolveGroupObjects(workspaceDatabases: WorkspaceDatabases): unknown[] {
    return [workspaceDatabases.workspace];
  }

  getItemGroupKeys(item: TimelineDocument): string[] {
    return [item.workspaceId];
  }

  setGroupKey(item: TimelineDocument, groupKey: string): void {
    item.workspaceId = groupKey;
  }
}
