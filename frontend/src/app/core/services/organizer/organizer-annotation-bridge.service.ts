import { Injectable, inject } from '@angular/core';
import { createSlideOptions, createTacticalBoardOptions } from '../../factories/rendering/slide-options.factory';
import { DatabaseIndexName } from '../../models/database/database-index.model';
import { DatabaseType } from '../../models/database/database-type.model';
import type { TimelineMedia } from '../../models/database/media.model';
import { AnnotationType } from '../../models/rendering/annotation-type.model';
import { DataStorageType } from '../../models/rendering/base-renderer-options.model';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { generateObjectId } from '../../utils/object-id.utils';
import { AnnotationDatabase, type AnnotationDocument } from '../database/annotation-database';
import { DatabaseService } from '../database/database-service/database.service';
import type { TimelineDocument } from '../database/timeline-database';
import { AnnotationEditorService } from '../rendering/annotation-editor.service';
import type { OrganizerAnnotationBridge, TimelineAnnotationKind } from './organizer-bridges';

/** Elementos de fondo de una secuencia (no se dibujan encima: son la secuencia). */
const MediaComponents: readonly VideoComponentType[] = [VideoComponentType.Video, VideoComponentType.Slide, VideoComponentType.TacticalBoard];

/**
 * Lo que el organizador necesita de los dibujos, como la referencia
 * (annotation.service): el elemento de fondo de una secuencia nueva
 * (diapositiva, imagen o tablero táctico), copiar los dibujos al duplicar una
 * secuencia y quitarlos al borrarla. Todo va en el mismo paso de deshacer que
 * el cambio del organizador.
 *
 * El vídeo no lleva elemento propio: Tobby lo dibuja directo desde el medio.
 */
@Injectable({ providedIn: 'root' })
export class OrganizerAnnotationBridgeService implements OrganizerAnnotationBridge {
  private readonly _databases = inject(DatabaseService);
  private readonly _editor = inject(AnnotationEditorService);

  createTimelineAnnotation(timeline: TimelineDocument, media: TimelineMedia, kind: TimelineAnnotationKind): AnnotationDocument | null {
    const annotationMedia = { id: media.id, timelineId: timeline._id, workspaceId: timeline.workspaceId, width: media.video.width, height: media.video.height };
    // Guardado como cualquier dibujo: así el motor lo dibuja debajo de los demás (es el fondo).
    const ids = new Map<VideoComponentType, string>();
    const idOf = (innerType: VideoComponentType) => ids.get(innerType) ?? ids.set(innerType, `${innerType}|${generateObjectId()}`).get(innerType)!;
    const db = DataStorageType.Database;
    const base = (innerType: VideoComponentType, name: string, options: Record<string, any>): AnnotationDocument => {
      const id = idOf(innerType);
      options['dataId'] = id;
      options['startTime'] = 0;
      options['endTime'] = timeline.end;
      return {
        ...AnnotationDatabase.GetDefaultDocument(id, timeline.workspaceId),
        name,
        timelineId: timeline._id,
        mediaId: media.id,
        type: AnnotationType.Video,
        innerType,
        startTime: 0,
        endTime: timeline.end,
        options,
        originalOptions: structuredClone(options),
      };
    };
    switch (kind) {
      case 'slide':
        return base(VideoComponentType.Slide, media.name || 'Diapositiva', createSlideOptions({}, annotationMedia, idOf(VideoComponentType.Slide), db));
      case 'image':
        // Como la referencia (getImageVisualization): fondo blanco y la imagen con su tamaño.
        return base(VideoComponentType.Slide, media.name || 'Imagen', createSlideOptions({
          color: { color: '#FFFFFF' },
          image: { path: media.video.filePath },
          imageSize: { x: { value: media.video.width }, y: { value: media.video.height } },
        }, annotationMedia, idOf(VideoComponentType.Slide), db));
      case 'tactical-board':
        return base(VideoComponentType.TacticalBoard, 'Tablero Táctico', createTacticalBoardOptions({}, annotationMedia, idOf(VideoComponentType.TacticalBoard), db));
      default:
        return null;
    }
  }

  addItems(annotations: unknown[], undoRedoId: string | null): void {
    const documents = annotations.filter((v): v is AnnotationDocument => !!v && typeof v === 'object' && '_id' in v);
    for (const [workspaceId, items] of this._byWorkspace(documents)) {
      this._editor.saveInWorkspace(workspaceId, items, [], undoRedoId, undoRedoId !== null);
    }
  }

  removeGroupKeysData(workspaceId: string, timelineIds: string[], undoRedoId: string | null): AnnotationDocument[] {
    const removed = timelineIds.flatMap((id) => this._items(workspaceId, id));
    if (removed.length) this._editor.saveInWorkspace(workspaceId, [], removed, undoRedoId, undoRedoId !== null);
    return removed;
  }

  /** Como la referencia: los dibujos de cada secuencia pasan a su copia, con ids nuevos y los mismos padres. */
  async copyGroupKeysData(fromWorkspaceId: string, fromTimelineIds: string[], toWorkspaceId: string, toTimelineIds: string[], undoRedoId: string | null): Promise<void> {
    const to = this._databases.get(toWorkspaceId);
    const copies: AnnotationDocument[] = [];
    fromTimelineIds.forEach((fromId, i) => {
      const toId = toTimelineIds[i];
      if (!toId) return;
      const timeline = to?.getById(DatabaseType.Timeline, toId) as TimelineDocument | null | undefined;
      const mediaId = timeline?.medias[0]?.id ?? null;
      const items = this._items(fromWorkspaceId, fromId);
      const ids = new Map(items.map((item) => [item._id, `${item.innerType}|${generateObjectId()}`]));
      for (const item of items) {
        const next = structuredClone(item);
        const id = ids.get(item._id)!;
        const parentId = item.parentId ? (ids.get(item.parentId) ?? null) : null;
        Object.assign(next, { _id: id, parentId, timelineId: toId, workspaceId: toWorkspaceId, mediaId: item.mediaId ? mediaId : null, dateCreation: Date.now(), dateUpdate: Date.now() });
        if (next.options) Object.assign(next.options, { dataId: id, parentDataId: parentId, parentAnnotationId: parentId, timelineId: toId, workspaceId: toWorkspaceId, mediaId: next.mediaId });
        copies.push(next);
      }
    });
    if (copies.length) this._editor.saveInWorkspace(toWorkspaceId, copies, [], undoRedoId, undoRedoId !== null);
  }

  changeMedia(workspaceId: string, timelineId: string, mediaId: string, undoRedoId: string | null): void {
    const items = this._items(workspaceId, timelineId).filter((item) => item.mediaId && item.mediaId !== mediaId).map((item) => {
      const next = structuredClone(item);
      next.mediaId = mediaId;
      if (next.options && 'mediaId' in next.options) next.options['mediaId'] = mediaId;
      return next;
    });
    if (items.length) this._editor.saveInWorkspace(workspaceId, items, [], undoRedoId, undoRedoId !== null);
  }

  getItemsByTimelineId(timelineId: string): readonly AnnotationDocument[] {
    for (const workspaceId of this._databases.getWorkspaceIds()) {
      const items = this._items(workspaceId, timelineId);
      if (items.length) return items;
    }
    return [];
  }

  /** El elemento de fondo dura lo que su medio (la diapositiva o el tablero cuando cambia su largo). */
  updateVideoAnnotationsLength(workspaceId: string, mediaId: string, length: number, saveInDatabase: boolean, undoRedoId: string | null): void {
    const db = this._databases.get(workspaceId);
    if (!db) return;
    const items = (db.getAll(DatabaseType.Annotation) as AnnotationDocument[]).filter((v) => v.mediaId === mediaId && MediaComponents.includes(v.innerType) && v.endTime !== length);
    if (!items.length || !saveInDatabase) return;
    const next = items.map((item) => {
      const copy = structuredClone(item);
      copy.endTime = length;
      if (copy.options) copy.options['endTime'] = length;
      return copy;
    });
    this._editor.saveInWorkspace(workspaceId, next, [], undoRedoId, undoRedoId !== null);
  }

  private _items(workspaceId: string, timelineId: string): AnnotationDocument[] {
    return (this._databases.get(workspaceId)?.getByIndex(DatabaseType.Annotation, DatabaseIndexName.TimelineId, timelineId) ?? []) as AnnotationDocument[];
  }

  private _byWorkspace(documents: AnnotationDocument[]): Map<string, AnnotationDocument[]> {
    const map = new Map<string, AnnotationDocument[]>();
    for (const doc of documents) map.set(doc.workspaceId, [...(map.get(doc.workspaceId) ?? []), doc]);
    return map;
  }
}
