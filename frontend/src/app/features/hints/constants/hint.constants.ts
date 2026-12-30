import { HintCollectionType, HintType } from '../../../core/models/hint.model';

export const DefaultHintSettings = { dontShowAgain: [] };

/** Consejos que salen seguidos, en este orden. */
export const HintCollections = {
  [HintCollectionType.OpenClip]: new Map([
    [HintType.TrimmingClips, { focusModule: true, showHighlightCircle: true }],
    [HintType.FieldTracking, { focusModule: true, showHighlightCircle: true }],
    [HintType.AddVisualizations, { focusModule: true }],
  ]),
};
