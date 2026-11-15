import { DataStorageType } from '../../models/rendering/component-types.model';
import { AnnotationMedia, createAnnotationBaseRendererOptions } from './annotation-base-options.factory';
import { ValueField, ValuesField } from './controlled-value.model';

export function createGroupOptions(payload: object = {}, media: AnnotationMedia | null = null, annotationId: string | null = null, annotationStorageType: DataStorageType | null = null, parentAnnotationId: string | null = null) {
  const mediaId = media?.id ?? null;
  const timelineId = media?.timelineId ?? null;
  const workspaceId = media?.workspaceId ?? null;
  return {
    isTracking: { checked: false },
    isTrackingLocked: { checked: false },
    trackIds: { values: [] } as ValuesField<string>,
    ...payload,
    mediaId,
    timelineId,
    workspaceId,
    annotationId,
    dataStorageType: annotationStorageType,
    parentAnnotationId,
  };
}

export function createGroupVideoRendererOptions(payload: object) {
  return {
    opacity: { value: 1 } as ValueField,
    ...payload,
  };
}

export function createGroupVideoAnnotationOptions(payload: object = {}, media: AnnotationMedia | null = null, annotationId: string | null = null, annotationStorageType: DataStorageType | null = null, parentAnnotationId: string | null = null) {
  const baseOptions = createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId);
  const groupVideoOptions = createGroupVideoRendererOptions(baseOptions);
  return { ...baseOptions, ...groupVideoOptions };
}
