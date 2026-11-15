import { DataStorageType } from '../../models/rendering/component-types.model';
import { AnnotationMedia, createAnnotationBaseRendererOptions } from './annotation-base-options.factory';
import { ColorField } from './controlled-value.model';

export function createSlideOptions(payload: object = {}, media: AnnotationMedia, annotationId: string | null = null, annotationStorageType: DataStorageType | null = null) {
  return {
    color: { color: '#242939' } as ColorField,
    image: { path: '' },
    imageSize: { x: { value: 0 }, y: { value: 0 } },
    ...createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType),
    mediaId: media.id,
  };
}

// Simplificado respecto a Metrica: la camara 3D usa siempre la proporcion de
// una cancha de futbol 105x68 -- cuando media tenga su propio campo
// calibrado, se puede calcular con ese dato real.
const FOOTBALL_FIELD_ASPECT_RATIO = 105 / 68;

export function createTacticalBoardOptions(payload: object = {}, media: AnnotationMedia, annotationId: string | null = null, annotationStorageType: DataStorageType | null = null) {
  return {
    backgroundColor: { color: '#242939' } as ColorField,
    backgroundImage: { path: '' },
    backgroundImageSize: { x: { value: 0 }, y: { value: 0 } },
    fieldColor: { color: '#008000' } as ColorField,
    fieldPadding: { value: 0.02 },
    fieldLineColor: { color: '#ffffff' } as ColorField,
    camera3d: {
      position: { x: { value: 0.5 }, y: { value: 1 }, z: { value: 0.5 } },
      lookAt: { x: { value: 0.5 }, y: { value: 0.5 / FOOTBALL_FIELD_ASPECT_RATIO }, z: { value: 0 } },
      fov: { value: 54 },
      near: { value: 0.01 },
      far: { value: 100 },
    },
    ...createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType),
    mediaId: media.id,
  };
}

export function createVideoOptions(payload: object = {}, media: AnnotationMedia, annotationId: string | null = null, annotationStorageType: DataStorageType | null = null) {
  const videoPayload = {
    is3d: { checked: false },
    hasTransitionIn: { checked: false },
    hasTransitionOut: { checked: false },
    ...payload,
  };
  return {
    ...createAnnotationBaseRendererOptions(videoPayload, media, annotationId, annotationStorageType),
    mediaId: media.id,
  };
}
