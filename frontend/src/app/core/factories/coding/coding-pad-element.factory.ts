import { DEFAULT_FONT_ID, DEFAULT_FONT_TYPEFACE_ID } from '../../constants/font.constants';
import { DataStorageType } from '../../models/rendering/component-types.model';
import { ShapePlanarType } from '../../models/rendering/shape.model';
import { createBaseRendererOptions } from '../rendering/base-renderer-options.factory';
import { ColorField, SelectedField, TextField, ValueField } from '../rendering/controlled-value.model';

type AlignmentType = 'top-left' | 'top-right' | 'bottom-center';

// Como se ve un elemento (code/tag/static) en el panel de codificacion.
// Rust guarda este objeto tal cual (ver Code/Tag/CodingStatic.style en
// shared-types) y nunca lo interpreta -- solo Angular lo lee para dibujarlo.
export function createCodingPadElementOptions(payload: object = {}, dataId: string | null = null, dataStorageType: DataStorageType | null = null, parentRendererId: string | null = null, workspaceId: string | null = null, timelineId: string | null = null) {
  return {
    name: { text: '' } as TextField,
    color: { color: '#000000' } as ColorField,
    size: { x: { value: 0.25 }, y: { value: 0.08 } },
    borderRadius: { value: 0 } as ValueField,
    shapeType: { selected: 'rectangle' as ShapePlanarType } as SelectedField<ShapePlanarType>,
    image: { path: '' },
    imageSize: { x: { value: 0 }, y: { value: 0 } },
    strokeColor: { color: '#ffffff' } as ColorField,
    strokeWidth: { value: 0.25 } as ValueField,
    fontFamily: { selected: DEFAULT_FONT_ID } as SelectedField,
    fontTypeface: { selected: DEFAULT_FONT_TYPEFACE_ID } as SelectedField,
    showTitle: { checked: true },
    titleColor: { color: '#ffffff' } as ColorField,
    titleSize: { value: 0.12 } as ValueField,
    showCounter: { checked: false },
    counterColor: { color: '#ffffff' } as ColorField,
    counterSize: { value: 0.1 } as ValueField,
    counterPosition: { selected: 'top-right' as AlignmentType } as SelectedField<AlignmentType>,
    showShortcut: { checked: false },
    shortcutColor: { color: '#ffffff' } as ColorField,
    shortcutSize: { value: 0.075 } as ValueField,
    shortcutPosition: { selected: 'bottom-center' as AlignmentType } as SelectedField<AlignmentType>,
    ...createBaseRendererOptions(payload, dataId, dataStorageType, parentRendererId, workspaceId, timelineId),
  };
}
