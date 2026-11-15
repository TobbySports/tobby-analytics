import { DEFAULT_FONT_ID, DEFAULT_FONT_TYPEFACE_ID } from '../../constants/font.constants';
import { DataStorageType } from '../../models/rendering/component-types.model';
import { AnnotationMedia, createAnnotationBaseRendererOptions } from './annotation-base-options.factory';
import { createBaseRendererOptions } from './base-renderer-options.factory';
import { ColorField, SelectedField, TextField, ValueField } from './controlled-value.model';

type CreateArgs = [payload: object, media: AnnotationMedia | null, annotationId: string | null, annotationStorageType: DataStorageType | null, parentAnnotationId: string | null];

export function createTextRendererOptions(payload: object, dataId: string | null, dataStorageType: DataStorageType | null, parentDataId: string | null = null, workspaceId: string | null = null, timelineId: string | null = null) {
  return {
    text: { text: 'Insert Text' } as TextField,
    fontSize: { value: 0.18 } as ValueField,
    color: { color: '#ffffff' } as ColorField,
    fontFamily: { selected: DEFAULT_FONT_ID } as SelectedField,
    fontTypeface: { selected: DEFAULT_FONT_TYPEFACE_ID } as SelectedField,
    letterSpacing: { value: 0 } as ValueField,
    lineHeight: { value: 1 } as ValueField,
    textAlign: { selected: 'left' } as SelectedField,
    outlineColor: { color: 'rgba(0.0, 0.0, 0.0, 0.0)' } as ColorField,
    outlineBlur: { value: 0 } as ValueField,
    outlineWidth: { value: 0 } as ValueField,
    outlineOffsetX: { value: 0 } as ValueField,
    outlineOffsetY: { value: 0 } as ValueField,
    maxWidth: { value: Infinity } as ValueField,
    ...createBaseRendererOptions(payload, dataId, dataStorageType, parentDataId, workspaceId, timelineId),
  };
}

export function createTextAnnotationOptions(...[payload, media, annotationId, annotationStorageType, parentAnnotationId]: CreateArgs) {
  const baseOptions = createAnnotationBaseRendererOptions(payload, media, annotationId, annotationStorageType, parentAnnotationId);
  const textOptions = createTextRendererOptions(baseOptions, annotationId, annotationStorageType, parentAnnotationId);
  return { ...baseOptions, ...textOptions };
}
