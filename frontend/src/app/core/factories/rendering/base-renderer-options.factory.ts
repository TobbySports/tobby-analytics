import { DataStorageType } from '../../models/rendering/component-types.model';
import { CheckedField, ValueField, ValuesField, Vector3 } from './controlled-value.model';

export interface BaseRendererOptions {
  isVisible: CheckedField;
  isSelectable: CheckedField;
  isLocked: CheckedField;
  position: Vector3;
  rotation2d: Vector3;
  rotation3d: Vector3;
  scale: Vector3;
  scaleAll: ValueField;
  order: number;
  anchorPointVisualization: Vector3;
  anchorPointTracking: Vector3;
  fitParentBounds: CheckedField;
  isTracking: CheckedField;
  isTrackingLocked: CheckedField;
  trackIds: ValuesField<string>;
  is3d: CheckedField;
  is3dLocked: CheckedField;
  detachTrackPosition: CheckedField;
  isChromaKey: CheckedField;
  hasTransitionIn: CheckedField;
  transitionsIn: ValuesField<unknown>;
  hasTransitionOut: CheckedField;
  transitionsOut: ValuesField<unknown>;
  hasTransitionLoop: CheckedField;
  transitionsLoop: ValuesField<unknown>;
  dataId: string | null;
  parentDataId: string | null;
  date: number;
  timelineId: string | null;
  workspaceId: string | null;
  dataStorageType: DataStorageType | null;
}

function zeroVector(): Vector3 {
  return { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } };
}

export function createBaseRendererOptions(
  payload: Partial<BaseRendererOptions> = {},
  dataId: string | null = null,
  dataStorageType: DataStorageType | null = null,
  parentDataId: string | null = null,
  workspaceId: string | null = null,
  timelineId: string | null = null,
): BaseRendererOptions {
  return {
    isVisible: { checked: true },
    isSelectable: { checked: true },
    isLocked: { checked: false },
    position: zeroVector(),
    rotation2d: zeroVector(),
    rotation3d: zeroVector(),
    scale: { x: { value: 1 }, y: { value: 1 }, z: { value: 1 } },
    scaleAll: { value: 1 },
    order: 0,
    anchorPointVisualization: zeroVector(),
    anchorPointTracking: zeroVector(),
    fitParentBounds: { checked: false },
    isTracking: { checked: false },
    isTrackingLocked: { checked: false },
    trackIds: { values: [] },
    is3d: { checked: false },
    is3dLocked: { checked: false },
    detachTrackPosition: { checked: false },
    isChromaKey: { checked: false },
    hasTransitionIn: { checked: true },
    transitionsIn: { values: [] },
    hasTransitionOut: { checked: true },
    transitionsOut: { values: [] },
    hasTransitionLoop: { checked: true },
    transitionsLoop: { values: [] },
    ...payload,
    dataId,
    parentDataId,
    date: Date.now(),
    timelineId,
    workspaceId,
    dataStorageType,
  };
}

// Hoy un canvas no agrega nada propio sobre las opciones base.
export const createCanvasRendererOptions = createBaseRendererOptions;
