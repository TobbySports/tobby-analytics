import { withTrackRoleColors } from '../../factories/rendering/field-options.factory';
import { DatabaseIndexName } from '../../models/database/database-index.model';
import { DatabaseType } from '../../models/database/database-type.model';
import { AnnotationType } from '../../models/rendering/annotation-type.model';
import { DataStorageType } from '../../models/rendering/base-renderer-options.model';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { BaseDatabase, DatabaseErrorCallback, DatabaseDocument, IndexDefinition } from './base-database';

/** Una anotacion (dibujo, texto, pausa, grupo, audio...) sobre un timeline. */
export interface AnnotationDocument extends DatabaseDocument {
  parentId: string | null;
  presetId: string | null;
  presetAnnotationId: string | null;
  label: string;
  name: string;
  timelineId: string;
  mediaId: string | null;
  startTime: number;
  endTime: number;
  startTimeOffset: number;
  endTimeOffset: number;
  order: number;
  dateCreation: number;
  dateUpdate: number;
  type: AnnotationType;
  innerType: VideoComponentType;
  storageType: DataStorageType;
  favoriteOptionIds: string[];
  options?: Record<string, any>;
  /** Como la referencia: las opciones con que se creó (para «Restablecer» un ajuste). */
  originalOptions?: Record<string, any>;
}

export class AnnotationDatabase extends BaseDatabase<AnnotationDocument> {
  static GetDefaultDocument(id: string, workspaceId: string): AnnotationDocument {
    const nowDate = Date.now();
    return {
      _id: id,
      parentId: null,
      presetId: null,
      presetAnnotationId: null,
      label: '',
      name: '',
      workspaceId,
      timelineId: '',
      mediaId: null,
      startTime: 0,
      endTime: 0,
      startTimeOffset: 0,
      endTimeOffset: 0,
      order: 0,
      dateCreation: nowDate,
      dateUpdate: nowDate,
      type: AnnotationType.Video,
      innerType: VideoComponentType.Video,
      storageType: DataStorageType.Database,
      favoriteOptionIds: [],
    };
  }

  constructor(workspaceId: string, workspaceName: string, onError?: DatabaseErrorCallback) {
    super(workspaceId, workspaceName, DatabaseType.Annotation, onError);
  }

  getDefaultDocument(id: string): AnnotationDocument {
    return AnnotationDatabase.GetDefaultDocument(id, this.workspaceId);
  }

  /** Los radares guardados con los colores de la referencia pasan a los de los recuadros (también al «Restablecer»). */
  protected override fromStorage(document: AnnotationDocument): AnnotationDocument {
    const { innerType, options, originalOptions, presetId } = document;
    if (innerType !== VideoComponentType.FieldRadar && presetId !== 'builtin|field-radar-2d-team-size') return document;
    return { ...document, ...(options && { options: withTrackRoleColors(innerType, options) }), ...(originalOptions && { originalOptions: withTrackRoleColors(innerType, originalOptions) }) };
  }

  /** Toda anotacion pertenece a un timeline y no puede ser su propio padre. */
  override validateDocument(document: AnnotationDocument): boolean {
    const isParentValid = !document.parentId || document.parentId !== document._id;
    return super.validateDocument(document) && !!document.timelineId && isParentValid;
  }

  override getIndexDefinitions(): IndexDefinition<AnnotationDocument>[] {
    return [{ name: DatabaseIndexName.TimelineId, getValue: (annotation) => annotation.timelineId }];
  }
}
