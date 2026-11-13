import { DEFAULT_TRACK_BOX_HEIGHT, DEFAULT_TRACK_BOX_WIDTH } from '../../constants/tracking-data.constants';
import { DataStorageType } from '../../models/rendering/component-types.model';
import { AnnotationMedia, createAnnotationBaseRendererOptions } from './annotation-base-options.factory';
import { createBaseRendererOptions } from './base-renderer-options.factory';
import { ColorField, SelectedField, ValueField, Vector3 } from './controlled-value.model';

type CreateArgs = [payload: object, media: AnnotationMedia | null, annotationId: string | null, annotationStorageType: DataStorageType | null, parentAnnotationId: string | null];
type HomeAway = 'home' | 'away';

export function createTrackBoxOptions(payload: object = {}, media: AnnotationMedia | null = null, annotationId: string | null = null, annotationStorageType: DataStorageType | null = null) {
  return {
    trackId: null as string | null,
    name: '',
    coords: { x: 0, y: 0, w: DEFAULT_TRACK_BOX_WIDTH, h: DEFAULT_TRACK_BOX_HEIGHT },
    color: 0x00000,
    disableInput: false,
    ...createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType),
    is3d: { checked: false },
  };
}

export function createTrackPositionRendererOptions(payload: object, dataId: string | null, dataStorageType: DataStorageType | null, parentDataId: string | null = null, workspaceId: string | null = null, timelineId: string | null = null) {
  return {
    trackId: null as string | null,
    name: '',
    coords: { x: 0, y: 0, w: DEFAULT_TRACK_BOX_WIDTH, h: DEFAULT_TRACK_BOX_HEIGHT },
    ...createBaseRendererOptions(payload, dataId, dataStorageType, parentDataId, workspaceId, timelineId),
    is3d: { checked: false },
  };
}

export function createTrackPositionAnnotationOptions(...[payload, media, annotationId, annotationStorageType, parentAnnotationId]: CreateArgs) {
  const baseOptions = createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId);
  const trackPositionOptions = createTrackPositionRendererOptions(baseOptions, annotationId, annotationStorageType, parentAnnotationId);
  return { ...baseOptions, ...trackPositionOptions };
}

export function createTeamSizeOptions(...[payload, media, annotationId, annotationStorageType, parentAnnotationId]: CreateArgs) {
  const baseOptions = createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId);
  return {
    team: { selected: 'home' as HomeAway } as SelectedField<HomeAway>,
    ...baseOptions,
    position: { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } },
    is3d: { checked: true },
    is3dLocked: { checked: true },
    isTracking: { checked: false },
    isTrackingLocked: { checked: true },
    detachTrackPosition: { checked: true },
  };
}

export function createOffsideOptions(...[payload, media, annotationId, annotationStorageType, parentAnnotationId]: CreateArgs) {
  const baseOptions = createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId);
  return {
    team: { selected: 'home' as HomeAway } as SelectedField<HomeAway>,
    automaticColor: { checked: false },
    ...baseOptions,
    position: { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } },
    is3d: { checked: true },
    is3dLocked: { checked: true },
    isTracking: { checked: false },
    isTrackingLocked: { checked: true },
    detachTrackPosition: { checked: true },
  };
}

export function createDraggerOptions(payload: { position?: Vector3; startPoint?: Vector3; endPoint?: Vector3 } = {}, media: AnnotationMedia | null = null, annotationId: string | null = null, annotationStorageType: DataStorageType | null = null, parentAnnotationId: string | null = null) {
  const baseOptions = createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId);
  const zeroPoint = { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } };
  return {
    threshold: { value: 0.2 } as ValueField,
    smoothing: { value: 0.05 } as ValueField,
    sourceOpacity: { value: 0.4 } as ValueField,
    fade: { value: 0.5 } as ValueField,
    sizeFactor: { value: 1 } as ValueField,
    scaleFactor: { value: 1 } as ValueField,
    ...baseOptions,
    position: structuredClone(payload.position ?? zeroPoint),
    startPoint: structuredClone(payload.startPoint ?? zeroPoint),
    endPoint: structuredClone(payload.endPoint ?? zeroPoint),
    // El uso en 3D y con tracking queda deshabilitado para un dragger.
    is3d: { checked: false },
    is3dLocked: { checked: true },
    isTracking: { checked: false },
    isTrackingLocked: { checked: true },
  };
}

export function createMagnifierOptions(...[payload, media, annotationId, annotationStorageType, parentAnnotationId]: CreateArgs) {
  return {
    color: { color: '#ffffff' } as ColorField,
    zoom: { value: 0.75 } as ValueField,
    radius: { value: 0.45 } as ValueField,
    strokeWidth: { value: 0.04 } as ValueField,
    shadowColor: { color: '#000000' } as ColorField,
    shadowWidth: { value: 0.008 } as ValueField,
    ...createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId),
    is3d: { checked: false },
    is3dLocked: { checked: true },
  };
}
