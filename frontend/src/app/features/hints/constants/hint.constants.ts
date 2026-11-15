// Portado de Metrica Nexus: features/hints/constants/hint.constants.ts
import { HintCollectionType, HintType } from '../../../core/models/hint.model';
export { DefaultHintSettings, HintCollections };
const DefaultHintSettings = {
  dontShowAgain: []
};
const HintCollections = {
  [HintCollectionType.OpenClip]: new Map([[HintType.TrimmingClips, {
    showHighlightCircle: true,
    focusModule: true
  }], [HintType.FieldTracking, {
    showHighlightCircle: true,
    focusModule: true
  }], [HintType.AddVisualizations, {
    focusModule: true
  }]])
};
