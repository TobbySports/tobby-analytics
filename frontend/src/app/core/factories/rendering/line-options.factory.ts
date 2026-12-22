import { DataStorageType } from '../../models/rendering/component-types.model';
import { AnnotationMedia, createAnnotationBaseRendererOptions } from './annotation-base-options.factory';
import { ColorField, SelectedField, ValueField, Vector2 } from './controlled-value.model';

type CreateArgs = [payload: object, media: AnnotationMedia | null, annotationId: string | null, annotationStorageType: DataStorageType | null, parentAnnotationId: string | null];

export function createLineOptions(...[payload, media, annotationId, annotationStorageType, parentAnnotationId]: CreateArgs) {
  const baseOptions = createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId);
  return {
    color: { color: '#ffffff' } as ColorField,
    edgeOpacity: { value: 0.1 } as ValueField,
    arrowMultiplier: { value: 2 } as ValueField,
    thicknessMultiplier: { value: 1 } as ValueField,
    widthMultiplier: { value: 1 } as ValueField,
    arrowType: { selected: 'static' } as SelectedField,
    dashSize: { value: 3 } as ValueField,
    height: { value: 0 } as ValueField,
    heightCenter: { value: 0 } as ValueField,
    curvature: { value: 0 } as ValueField,
    fillColor: { color: 'rgba(1.0, 1.0, 1.0, 0.5)' } as ColorField,
    fillType: { selected: 'solid' } as SelectedField,
    fillSize: { value: 2 } as ValueField,
    fillRotation: { value: 0 } as ValueField,
    closed: { checked: false },
    finished: { checked: false },
    fixedArrow: { checked: true },
    isPlanar: { checked: false },
    tMax: { value: 1 } as ValueField,
    nSegments: { value: 0 } as ValueField,
    offset: { x: { value: 0 }, y: { value: 0 } } as Vector2,
    points: [
      { x: { value: 0 }, y: { value: 0 } },
      { x: { value: 0 }, y: { value: 0 } },
    ] as Vector2[],
    ...baseOptions,
  };
}

export function createFreehandOptions(...[payload, media, annotationId, annotationStorageType, parentAnnotationId]: CreateArgs) {
  const baseOptions = createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId);
  return {
    color: { color: '#ffffff' } as ColorField,
    arrowMultiplier: { value: 2 } as ValueField,
    thicknessMultiplier: { value: 1 } as ValueField,
    widthMultiplier: { value: 1 } as ValueField,
    hasArrow: { checked: true },
    dashSize: { value: 3 } as ValueField,
    isDashed: { checked: false },
    fixedArrow: { checked: false },
    isPlanar: { checked: false },
    nSegments: { value: 0 } as ValueField,
    edgeOpacity: { value: 0.3 } as ValueField,
    tOpacity: { value: 0 } as ValueField,
    points: [] as Vector2[],
    ...baseOptions,
  };
}

export interface BaseTrailOptions {
  showFuture: boolean;
}

export function createBaseTrailOptions(payload: object = {}, media: AnnotationMedia | null = null, annotationId: string | null = null, annotationStorageType: DataStorageType | null = null, parentAnnotationId: string | null = null) {
  return {
    color: { color: '#ff0000' } as ColorField,
    arrowMultiplier: { value: 2 } as ValueField,
    // Empieza plana sobre el césped; la referencia empieza en 1 (unos 40 cm de alto).
    thicknessMultiplier: { value: 0 } as ValueField,
    widthMultiplier: { value: 1 } as ValueField,
    dashSize: { value: 3 } as ValueField,
    isDashed: { checked: false },
    tMax: { value: 1 } as ValueField,
    fixedArrow: { checked: false },
    nSegments: { value: 0 } as ValueField,
    edgeOpacity: { value: 0.3 } as ValueField,
    tOpacity: { value: 0 } as ValueField,
    showFuture: false,
    ...createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId),
    // El uso en 3D y con tracking es obligatorio para un trail.
    is3d: { checked: true },
    is3dLocked: { checked: true },
    isTracking: { checked: true },
    isTrackingLocked: { checked: true },
    isPlanar: { checked: false },
  };
}

export function createFutureTrailOptions(payload: object = {}, media: AnnotationMedia | null = null, annotationId: string | null = null, annotationStorageType: DataStorageType | null = null, parentAnnotationId: string | null = null) {
  const futureTrailPayload = { ...payload, color: { color: '#ff9e2d' } };
  return {
    ...createBaseTrailOptions(futureTrailPayload, media, annotationId, annotationStorageType, parentAnnotationId),
    showFuture: true,
  };
}

export function createTraceOptions(payload: object = {}, media: AnnotationMedia | null = null, annotationId: string | null = null, annotationStorageType: DataStorageType | null = null, parentAnnotationId: string | null = null) {
  const tracePayload = { color: { color: '#0062ad' }, arrowMultiplier: { value: 0 }, ...payload };
  return {
    ...createBaseTrailOptions(tracePayload, media, annotationId, annotationStorageType, parentAnnotationId),
    showFuture: false,
  };
}
