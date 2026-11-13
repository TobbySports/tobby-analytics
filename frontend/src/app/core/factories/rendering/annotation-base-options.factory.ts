import { DataStorageType } from '../../models/rendering/component-types.model';
import { BaseRendererOptions, createBaseRendererOptions } from './base-renderer-options.factory';

// Lo minimo que una factory de anotacion necesita leer de un Media. El tipo
// completo (generado desde shared-types) tiene mas campos; acepta cualquiera
// que cumpla con esta forma.
export interface AnnotationMedia {
  id: string;
  timelineId: string;
  workspaceId: string;
  width: number;
  height: number;
}

export interface AnnotationBaseRendererOptions extends BaseRendererOptions {
  startTime: number | null;
  endTime: number | null;
  mediaId: string | null;
  parentAnnotationId: string | null;
}

// No puede ir en media porque todavia no existe -- se crea al anotar sobre
// un video/slide que recien se esta importando.
export function createAnnotationBaseRendererOptions(
  payload: Partial<AnnotationBaseRendererOptions> = {},
  media: AnnotationMedia | null = null,
  annotationId: string | null = null,
  annotationStorageType: DataStorageType | null = null,
  parentAnnotationId: string | null = null,
): AnnotationBaseRendererOptions {
  const mediaId = media?.id ?? null;
  const timelineId = media?.timelineId ?? null;
  const workspaceId = media?.workspaceId ?? null;
  const aspectRatio = media ? media.width / media.height : 1;
  const isLiveAnnotation = annotationStorageType === 'live';

  let xPosition = 0.5 * aspectRatio;
  let yPosition = 0.5;
  if (parentAnnotationId) {
    xPosition = 0;
    yPosition = 0;
  }

  const base = createBaseRendererOptions(payload, annotationId, annotationStorageType, parentAnnotationId, workspaceId, timelineId);

  return {
    ...base,
    startTime: isLiveAnnotation ? null : 0,
    endTime: isLiveAnnotation ? null : 0,
    mediaId,
    parentAnnotationId,
    position: { x: { value: xPosition }, y: { value: yPosition }, z: { value: 0 } },
    ...payload,
  };
}
