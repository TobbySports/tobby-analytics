import { DatabaseType } from '../../models/database/database-type.model';
import type { TimelineMedia } from '../../models/database/media.model';
import { TimelineType } from '../../models/database/timeline.model';
import { framesToMilliseconds, millisecondsToFrames } from '../../utils/time.utils';
import { BaseDatabase, DatabaseErrorCallback, DatabaseDocument } from './base-database';

export { TimelineType };

/**
 * Un timeline del organizador: el video/slide/tablero que se analiza, con su
 * duracion, recorte visible, medias y camara del visor.
 */
export interface TimelineDocument extends DatabaseDocument {
  type: DatabaseType.Timeline;
  timelineType: TimelineType;
  parentId: string | null;
  sourceId: string | null;
  name: string;
  color: string;
  notes: string;
  dateCreation: number;
  dateUpdate: number;
  visible: boolean;
  lock: boolean;
  order: number;
  tags: string[];
  /** Duracion total en ms (no cambia al recortar). */
  length: number;
  start: number;
  end: number;
  /** Cuanto se recorto desde los bordes del media, en ms. */
  startOffset: number;
  endOffset: number;
  fps: number;
  width: number;
  height: number;
  game: unknown | null;
  medias: TimelineMedia[];
  backgroundColor: string;
  codingPadBackgroundColor: string;
  /** Zoom propio del tablero de codificación (1 = 100 %). */
  codingPadZoom?: number;
  /** Profundidad visual de los vínculos del panel. */
  codingPadLinksVisibility?: 'front' | 'back' | 'hidden';
  cameraCenter: { x: number; y: number };
  cameraZoom: number;
  cameraLockScale: boolean;
  mute: boolean;
  thumbnail?: string;
}

export class TimelineDatabase extends BaseDatabase<TimelineDocument> {
  static GetDefaultDocument(id: string, workspaceId: string): TimelineDocument {
    const nowDate = Date.now();
    const length = 1000;
    const fps = 25.0;
    const frames = millisecondsToFrames(length, fps);
    return {
      _id: id,
      workspaceId,
      type: DatabaseType.Timeline,
      timelineType: TimelineType.Slide,
      parentId: null,
      sourceId: null,
      name: 'New Timeline',
      color: '#ffffff',
      notes: '',
      dateCreation: nowDate,
      dateUpdate: nowDate,
      visible: true,
      lock: false,
      order: 0,
      tags: [],
      length,
      start: 0.0,
      // El ultimo frame empieza un frame antes del final.
      end: framesToMilliseconds(frames - 1, fps),
      startOffset: 0.0,
      endOffset: 0.0,
      fps,
      width: 1280,
      height: 720,
      game: null,
      medias: [],
      backgroundColor: '#000000',
      codingPadBackgroundColor: '#000000',
      codingPadZoom: 1,
      codingPadLinksVisibility: 'back',
      cameraCenter: { x: 0.5, y: 0.5 },
      cameraZoom: 1.0,
      cameraLockScale: false,
      mute: false,
    };
  }

  constructor(workspaceId: string, workspaceName: string, onError?: DatabaseErrorCallback) {
    super(workspaceId, workspaceName, DatabaseType.Timeline, onError);
  }

  getDefaultDocument(id: string): TimelineDocument {
    return TimelineDatabase.GetDefaultDocument(id, this.workspaceId);
  }

  override validateDocument(document: TimelineDocument): boolean {
    return super.validateDocument(document) && document.parentId !== document._id;
  }
}
