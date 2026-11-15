import { DataStorageType } from '../../models/rendering/component-types.model';
import { AnnotationMedia } from './annotation-base-options.factory';
import { Vector3 } from './controlled-value.model';

// Igual que createGroupOptions: una pausa no dibuja nada, solo marca un
// rango de tiempo, asi que no necesita las opciones de renderizado base.
export function createPauseOptions(payload: object = {}, media: AnnotationMedia | null = null, annotationStorageType: DataStorageType | null = null) {
  const mediaId = media?.id ?? null;
  const timelineId = media?.timelineId ?? null;
  const workspaceId = media?.workspaceId ?? null;
  return {
    ...payload,
    mediaId,
    timelineId,
    workspaceId,
    dataStorageType: annotationStorageType,
    parentAnnotationId: null as string | null,
  };
}

// El catalogo real de sprites (que .apng hay disponibles) se arma cuando
// tengamos esos assets -- por ahora el sprite nace centrado y sin tipo fijo.
export function createSpriteOptions(payload: object = {}) {
  const zero3: Vector3 = { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } };
  return {
    position: zero3,
    ...payload,
  };
}
