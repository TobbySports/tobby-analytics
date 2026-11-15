import { ComponentType } from '../../../core/models/flexible-layout/component-type.model';
import { HintType } from '../../../core/models/hint.model';

// Donde aparece cada pista: en que modulo y junto a que elemento (por id del
// HTML). Los componentes visuales de cada pista se agregan con la UI.

export enum HintAnchorId {
  ImportMedia = 'importMediaHintAnchor',
  FieldTracking = 'fieldTrackingHintAnchor',
  TrimmingClips = 'resize-left-handle',
  AddVisualizations = 'addVisualizationsHintAnchor',
  ElementSettingsPanel = 'elementSettingsPanelHintAnchor',
}

export interface HintAnchor {
  module: ComponentType;
  id: HintAnchorId;
}

export const HintAnchors: Record<HintType, HintAnchor> = {
  [HintType.ImportMedia]: { module: ComponentType.Organizer, id: HintAnchorId.ImportMedia },
  [HintType.FieldTracking]: { module: ComponentType.AnnotationTimeline, id: HintAnchorId.FieldTracking },
  [HintType.TrimmingClips]: { module: ComponentType.AnnotationTimeline, id: HintAnchorId.TrimmingClips },
  [HintType.AddVisualizations]: { module: ComponentType.Visualizations, id: HintAnchorId.AddVisualizations },
  [HintType.ElementsSettingsPanel]: { module: ComponentType.Options, id: HintAnchorId.ElementSettingsPanel },
  [HintType.PlayerTracking]: { module: ComponentType.Options, id: HintAnchorId.ElementSettingsPanel },
};
