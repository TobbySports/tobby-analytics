import { DataStorageType } from '../../models/rendering/component-types.model';
import { ShapePlanarType } from '../../models/rendering/shape.model';
import { AnnotationMedia, createAnnotationBaseRendererOptions } from './annotation-base-options.factory';
import { createBaseRendererOptions } from './base-renderer-options.factory';
import { ColorField, SelectedField, ValueField, Vector2 } from './controlled-value.model';

type CreateArgs = [payload: object, media: AnnotationMedia | null, annotationId: string | null, annotationStorageType: DataStorageType | null, parentAnnotationId: string | null];

export function createCircleOptions(payload: object = {}, media: AnnotationMedia | null = null, annotationId: string | null = null, annotationStorageType: DataStorageType | null = null, parentAnnotationId: string | null = null) {
  const baseOptions = createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId);
  return {
    fillColor: { color: '#ffc400' } as ColorField,
    radius: { x: { value: 0 }, y: { value: 0 } } as Vector2,
    fillType: { selected: 'solid' } as SelectedField,
    fillSize: { value: 1 } as ValueField,
    fillRotation: { value: 0 } as ValueField,
    borderWidth: { value: 2 } as ValueField,
    borderColor: { color: '#9b9b9b' } as ColorField,
    ...baseOptions,
  };
}

export function createHaloOptions(...[payload, media, annotationId, annotationStorageType, parentAnnotationId]: CreateArgs) {
  const baseOptions = createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId);
  return {
    haloColor: { color: '#ffffff' } as ColorField,
    ringColor: { color: '#ffffff' } as ColorField,
    heightOpacity: { value: 0.2 } as ValueField,
    height: { value: 0.25 } as ValueField,
    fade: { value: 0.8 } as ValueField,
    radius: { value: 0.04 } as ValueField,
    ...baseOptions,
  };
}

export function createRadarOptions(...[payload, media, annotationId, annotationStorageType, parentAnnotationId]: CreateArgs) {
  const baseOptions = createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId);
  return {
    color: { color: '#ffffff' } as ColorField,
    radius: { value: 0.05 } as ValueField,
    ...baseOptions,
  };
}

export function createRingRendererOptions(payload: object, dataId: string | null, dataStorageType: DataStorageType | null, parentDataId: string | null = null, workspaceId: string | null = null, timelineId: string | null = null) {
  return {
    segments: { value: 3 } as ValueField,
    gap: { value: 1 } as ValueField,
    radius: { value: 0.05 } as ValueField,
    width: { value: 2 } as ValueField,
    height: { value: 0 } as ValueField,
    color: { color: '#ffffff' } as ColorField,
    ...createBaseRendererOptions(payload, dataId, dataStorageType, parentDataId, workspaceId, timelineId),
  };
}

export function createRingAnnotationOptions(...[payload, media, annotationId, annotationStorageType, parentAnnotationId]: CreateArgs) {
  const baseOptions = createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId);
  const ringOptions = createRingRendererOptions(baseOptions, annotationId, annotationStorageType, parentAnnotationId, baseOptions.workspaceId, baseOptions.timelineId);
  return { ...baseOptions, ...ringOptions };
}

export function createShapePlanarRendererOptions(payload: object, dataId: string | null, dataStorageType: DataStorageType | null, parentDataId: string | null = null, workspaceId: string | null = null, timelineId: string | null = null) {
  return {
    color: { color: '#000000' } as ColorField,
    strokeColor: { color: '#ffffff' } as ColorField,
    strokeWidth: { value: 0.25 } as ValueField,
    size: { x: { value: 0 }, y: { value: 0 } } as Vector2,
    offsetWidth: { value: 1 } as ValueField,
    borderRadius: { value: 0.05 } as ValueField,
    shapeType: { selected: 'rectangle' as ShapePlanarType } as SelectedField<ShapePlanarType>,
    isGradient: { checked: false },
    fade: { value: 0 } as ValueField,
    offset: { x: { value: 0 }, y: { value: 0 } } as Vector2,
    repeat: { x: { value: 0 }, y: { value: 0 } } as Vector2,
    // Imagen que rellena la forma (teñida con el color), como en la referencia.
    image: { path: '', filterType: 'image' },
    imageSize: { x: { value: 1 }, y: { value: 1 } } as Vector2,
    ...createBaseRendererOptions(payload, dataId, dataStorageType, parentDataId, workspaceId, timelineId),
  };
}

export function createShapePlanarAnnotationOptions(...[payload, media, annotationId, annotationStorageType, parentAnnotationId]: CreateArgs) {
  const baseOptions = createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId);
  const shapePlanarOptions = createShapePlanarRendererOptions(baseOptions, annotationId, annotationStorageType, parentAnnotationId);
  return { ...baseOptions, ...shapePlanarOptions };
}

export function createPolygonOptions(...[payload, media, annotationId, annotationStorageType, parentAnnotationId]: CreateArgs) {
  return {
    color: { color: '#ffffff' } as ColorField,
    fillType: { selected: 'solid' } as SelectedField,
    fillSize: { value: 2 } as ValueField,
    fillRotation: { value: 0 } as ValueField,
    edgeOpacity: { value: 0.1 } as ValueField,
    arrowMultiplier: { value: 0.5 } as ValueField,
    thicknessMultiplier: { value: 1 } as ValueField,
    widthMultiplier: { value: 0.5 } as ValueField,
    arrowType: { selected: 'dashed' } as SelectedField,
    dashSize: { value: 3 } as ValueField,
    closed: { checked: false },
    finished: { checked: false },
    fixedArrow: { checked: true },
    isPlanar: { checked: false },
    tMax: { value: 1 } as ValueField,
    nSegments: { value: 0 } as ValueField,
    offset: { x: { value: 0 }, y: { value: 0 } } as Vector2,
    points: [] as Vector2[],
    ...createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId),
  };
}

export function createSurfaceOptions(...[payload, media, annotationId, annotationStorageType, parentAnnotationId]: CreateArgs) {
  return {
    startColor: { color: '#ff0000' } as ColorField,
    middleColor: { color: '#ffffff' } as ColorField,
    endColor: { color: '#0000ff' } as ColorField,
    startOpacity: { value: 1 } as ValueField,
    middleOpacity: { value: 1 } as ValueField,
    endOpacity: { value: 1 } as ValueField,
    threeColors: { checked: true },
    center: { value: 0.5 } as ValueField,
    gradient: { value: 0.5 } as ValueField,
    neutralZoneWidth: { value: 0.5 } as ValueField,
    surfaceOpacity: { value: 0.5 } as ValueField,
    limitLow: { value: 0 } as ValueField,
    limitHigh: { value: 1 } as ValueField,
    surfaceId: '',
    // 3D es obligatorio para surfaces: no tiene sentido una en 2D.
    ...createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId),
    is3d: { checked: true },
    is3dLocked: { checked: true },
    isTracking: { checked: false },
    isTrackingLocked: { checked: true },
  };
}

export function createShape3dOptions(payload: object = {}, media: AnnotationMedia | null = null, annotationId: string | null = null, annotationStorageType: DataStorageType | null = null) {
  return {
    color: { color: '#ffffff' } as ColorField,
    type: { selected: 'cube' } as SelectedField,
    // Unidades normalizadas por el largo de cancha: 0,02 son 2,1 m en 105 m.
    size: { x: { value: 0.02 }, y: { value: 0.02 }, z: { value: 0.02 } },
    /** Posición estable sobre la cancha, normalizada por su largo. */
    fieldPosition: null as { x: number; y: number } | null,
    ...createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType),
    // Una forma con volumen siempre pertenece a la escena y cámara 3D. Antes
    // sólo tenía geometría 3D, pero podía ordenarse y proyectarse como 2D.
    is3d: { checked: true },
    is3dLocked: { checked: true },
  };
}
