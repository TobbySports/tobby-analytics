// Portado de Metrica Nexus: core/models/shortcuts/shortcut-layout.model.ts
import { AnnotationTimelineShortcutAction, CodingPadShortcutAction, CodingShortcutAction, CodingTimelineShortcutAction, GeneralShortcutAction, PlaybackShortcutAction, TableShortcutAction, TimelineShortcutAction, VideoShortcutAction, VisualizationShortcutAction, WorkspaceShortcutAction } from './shortcut-actions.model';
export { DefaultShortcuts, NonThrottledShortcuts };
const DefaultShortcuts = {
  // General shortcuts. -------------------------------------------------------
  [GeneralShortcutAction.CloseSelectedModule]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['W']
  }],
  [GeneralShortcutAction.SearchToolOnSelectedModule]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['F']
  }],
  [GeneralShortcutAction.Back]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Backspace']
  }],
  [GeneralShortcutAction.Submit]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Enter']
  }],
  [GeneralShortcutAction.DeleteSelected]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['Delete']
  }, {
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['Backspace']
  }],
  [GeneralShortcutAction.Cut]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['X']
  }],
  [GeneralShortcutAction.Copy]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['C']
  }],
  [GeneralShortcutAction.Paste]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['V']
  }],
  [GeneralShortcutAction.Duplicate]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['D']
  }],
  [GeneralShortcutAction.Undo]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['Z']
  }],
  [GeneralShortcutAction.Redo]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['Z']
  }],
  [GeneralShortcutAction.Close]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Escape']
  }],
  [GeneralShortcutAction.SelectAll]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['A']
  }],
  [GeneralShortcutAction.DeselectAll]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['A']
  }],
  [GeneralShortcutAction.ZoomIn]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['+']
  }, {
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['NumpadAdd']
  }, {
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: [']']
  }, {
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['=']
  }],
  [GeneralShortcutAction.ZoomOut]: [
  // NOTE: The shosho library omits shortcuts with '-'.
  {
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: [' -']
  }, {
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['NumpadSubtract']
  }, {
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['/']
  }, {
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['[']
  }],
  [GeneralShortcutAction.ZoomReset]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['0']
  }],
  [GeneralShortcutAction.ZoomToFit]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['1']
  }],
  [GeneralShortcutAction.ZoomToSelection]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['2']
  }],
  [GeneralShortcutAction.PlayInFullScreen]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['F']
  }],
  [GeneralShortcutAction.PlayInShowcase]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['P']
  }],
  [GeneralShortcutAction.ToggleExplorer]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['E']
  }],
  [GeneralShortcutAction.Layout1]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['1']
  }],
  [GeneralShortcutAction.Layout2]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['2']
  }],
  [GeneralShortcutAction.Layout3]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['3']
  }],
  [GeneralShortcutAction.Layout4]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['4']
  }],
  [GeneralShortcutAction.Layout5]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['5']
  }],
  [GeneralShortcutAction.Layout6]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['6']
  }],
  [GeneralShortcutAction.Layout7]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['7']
  }],
  [GeneralShortcutAction.Layout8]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['8']
  }],
  [GeneralShortcutAction.Layout9]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['9']
  }],
  // Workspace shortcuts. -----------------------------------------------------
  [WorkspaceShortcutAction.NewWorkspace]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['N']
  }],
  [WorkspaceShortcutAction.NewWorkspaceInNewTab]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['N']
  }],
  [WorkspaceShortcutAction.OpenWorkspace]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['O']
  }],
  [WorkspaceShortcutAction.OpenWorkspaceInNewTab]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['O']
  }],
  [WorkspaceShortcutAction.RevealWorkspaceInExplorer]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['W']
  }],
  [WorkspaceShortcutAction.ImportVideoFileAsClip]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['I']
  }],
  [WorkspaceShortcutAction.NewSlide]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['S']
  }],
  [WorkspaceShortcutAction.NewContainer]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['/']
  }, {
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['7']
  }],
  [WorkspaceShortcutAction.NewCodingSequence]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['C']
  }],
  [WorkspaceShortcutAction.ViewShowHidden]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['T']
  }],
  [WorkspaceShortcutAction.DuplicateIntoNewContainer]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['D']
  }],
  [WorkspaceShortcutAction.ExportAsVideo]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['M']
  }],
  [WorkspaceShortcutAction.ExportAsContainer]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['M']
  }],
  [WorkspaceShortcutAction.ConvertVideo]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['C']
  }],
  [WorkspaceShortcutAction.LinkVideo]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['L']
  }],
  [WorkspaceShortcutAction.ShowInFolder]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['S']
  }],
  [WorkspaceShortcutAction.ImportContainerPlaylist]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['I']
  }],
  // Video shortcuts. ---------------------------------------------------------
  [VideoShortcutAction.PlayerTrackingHint]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['U']
  }],
  [VideoShortcutAction.FieldTrackingHint]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['I']
  }],
  // Playback shortcuts. ------------------------------------------------------
  [PlaybackShortcutAction.PlayPause]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Space']
  }, {
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['K']
  }],
  [PlaybackShortcutAction.Backward1Frame]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['Left']
  }],
  [PlaybackShortcutAction.Backward1Second]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['Left']
  }],
  [PlaybackShortcutAction.Backward5Seconds]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Left']
  }],
  [PlaybackShortcutAction.Backward15Seconds]: [{
    modifiers: {
      control: false,
      alt: true,
      shift: false
    },
    keys: ['Left']
  }],
  [PlaybackShortcutAction.Forward1Frame]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['Right']
  }],
  [PlaybackShortcutAction.Forward1Second]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['Right']
  }],
  [PlaybackShortcutAction.Forward5Seconds]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Right']
  }],
  [PlaybackShortcutAction.Forward15Seconds]: [{
    modifiers: {
      control: false,
      alt: true,
      shift: false
    },
    keys: ['Right']
  }],
  [PlaybackShortcutAction.ToggleFullScreenMode]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['F']
  }],
  [PlaybackShortcutAction.ExitFullScreenMode]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Escape']
  }],
  [PlaybackShortcutAction.FastRewindDecreaseFastForward]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['J']
  }],
  [PlaybackShortcutAction.Pause]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['K']
  }],
  [PlaybackShortcutAction.FastForwardDecreaseFastRewind]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['L']
  }],
  [PlaybackShortcutAction.DecreaseSpeed]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['J']
  }],
  [PlaybackShortcutAction.IncreaseSpeed]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['L']
  }],
  [PlaybackShortcutAction.PlayReverseAtQuarterSpeed]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['J']
  }],
  [PlaybackShortcutAction.PlayForwardAtQuarterSpeed]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['L']
  }],
  [PlaybackShortcutAction.MuteUnmuteAudio]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['M']
  }],
  [PlaybackShortcutAction.NextElement]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['Down']
  },
  // NOTE: add shortcut with shift modifier as well to not have to release it
  // and combine other shortcuts that use it.
  {
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['Down']
  }],
  [PlaybackShortcutAction.PreviousElement]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['Up']
  },
  // NOTE: add shortcut with shift modifier as well to not have to release it
  // and combine other shortcuts that use it.
  {
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['Up']
  }],
  [PlaybackShortcutAction.ReplayClip]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Space']
  }],
  [PlaybackShortcutAction.NextClipIfFinished]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Enter']
  }],
  [PlaybackShortcutAction.ContinueVideoAfterClip]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['Enter']
  }],
  // Timeline shortcuts. ------------------------------------------------------
  [TimelineShortcutAction.Rename]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['R']
  }],
  [TimelineShortcutAction.SnapInTime]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['I']
  }],
  [TimelineShortcutAction.SnapOutTime]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['O']
  }],
  [TimelineShortcutAction.AlignInTime]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['I']
  }],
  [TimelineShortcutAction.AlignOutTime]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['O']
  }],
  [TimelineShortcutAction.RecordClip]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['R']
  }],
  [TimelineShortcutAction.SaveClip]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['S']
  }],
  [TimelineShortcutAction.RecordClipToSelectedContainer]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['R']
  }],
  [TimelineShortcutAction.SaveClipToSelectedContainer]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['S']
  }],
  [TimelineShortcutAction.SaveClipSettings]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: true
    },
    keys: ['S']
  }],
  [TimelineShortcutAction.MoveBackward1Frame]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: true
    },
    keys: ['Left']
  }],
  [TimelineShortcutAction.MoveBackward1Second]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['Left']
  }],
  [TimelineShortcutAction.MoveBackward5Seconds]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['Left']
  }],
  [TimelineShortcutAction.MoveBackward15Seconds]: [{
    modifiers: {
      control: false,
      alt: true,
      shift: true
    },
    keys: ['Left']
  }],
  [TimelineShortcutAction.MoveForward1Frame]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: true
    },
    keys: ['Right']
  }],
  [TimelineShortcutAction.MoveForward1Second]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['Right']
  }],
  [TimelineShortcutAction.MoveForward5Seconds]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['Right']
  }],
  [TimelineShortcutAction.MoveForward15Seconds]: [{
    modifiers: {
      control: false,
      alt: true,
      shift: true
    },
    keys: ['Right']
  }],
  // Annotation timeline shortcuts. -------------------------------------------
  [AnnotationTimelineShortcutAction.BringFront]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Up']
  }],
  [AnnotationTimelineShortcutAction.SendBack]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Down']
  }],
  [AnnotationTimelineShortcutAction.AddPause]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['P']
  }],
  [AnnotationTimelineShortcutAction.StandardGroup]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['G']
  }],
  [AnnotationTimelineShortcutAction.Ungroup]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['G']
  }],
  [AnnotationTimelineShortcutAction.ParentalGroup]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['L']
  }],
  [AnnotationTimelineShortcutAction.Unlink]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['L']
  }],
  [AnnotationTimelineShortcutAction.Expand]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['Up']
  }],
  [AnnotationTimelineShortcutAction.Collapse]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['Down']
  }],
  [AnnotationTimelineShortcutAction.SaveAsPreset]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['S']
  }],
  [AnnotationTimelineShortcutAction.GoToChromaKeySettings]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['K']
  }],
  [AnnotationTimelineShortcutAction.ManualFieldTracking]: [{
    modifiers: {
      control: false,
      alt: true,
      shift: false
    },
    keys: ['F']
  }],
  [AnnotationTimelineShortcutAction.ImproveFieldTracking]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['F']
  }],
  [AnnotationTimelineShortcutAction.AutomaticFieldTracking]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['F']
  }],
  [AnnotationTimelineShortcutAction.StartStopPlayerTracking]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['P']
  }],
  // Coding shortcuts. -----------------------------------------------
  [CodingShortcutAction.AddCode]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['C']
  }],
  // Coding timeline shortcuts. -----------------------------------------------
  [CodingTimelineShortcutAction.ToggleViewEmptyCodes]: [{
    modifiers: {
      control: true,
      alt: true,
      shift: false
    },
    keys: ['T']
  }],
  [CodingTimelineShortcutAction.SaveAsClipToCurrentContainer]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['C']
  }],
  [CodingTimelineShortcutAction.SaveAsClipToLastContainer]: [{
    modifiers: {
      control: false,
      alt: true,
      shift: true
    },
    keys: ['C']
  }],
  [CodingTimelineShortcutAction.SaveAsClipToNewContainer]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['C']
  }],
  // Coding pad shortcuts. ----------------------------------------------------
  [CodingPadShortcutAction.AddTag]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['T']
  }],
  [CodingPadShortcutAction.AddImage]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['I']
  }],
  [CodingPadShortcutAction.ShowHideAllLinks]: [{
    modifiers: {
      control: false,
      alt: true,
      shift: false
    },
    keys: ['C']
  }],
  // Visualization shortcuts. -------------------------------------------------
  [VisualizationShortcutAction.AddVisualizationToTimeline]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['V']
  }],
  [VisualizationShortcutAction.NewPresetFolder]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['N']
  }],
  [VisualizationShortcutAction.ImportPresetFolder]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['I']
  }],
  [VisualizationShortcutAction.ExportPresetFolder]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: true
    },
    keys: ['E']
  }],
  [VisualizationShortcutAction.AddRemoveFromFavorites]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['F']
  }],
  // Table shortcuts. ---------------------------------------------------------
  [TableShortcutAction.NavigateUp]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Up']
  }],
  [TableShortcutAction.NavigateDown]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Down']
  }],
  [TableShortcutAction.ToHoveredUp]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['Up']
  }],
  [TableShortcutAction.ToHoveredDown]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['Down']
  }],
  [TableShortcutAction.ExtendSelectionUp]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['Up']
  }],
  [TableShortcutAction.ExtendSelectionDown]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: true
    },
    keys: ['Down']
  }],
  [TableShortcutAction.CloseContainer]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Left']
  }],
  [TableShortcutAction.OpenContainer]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Right']
  }],
  [TableShortcutAction.ToggleSelection]: [{
    modifiers: {
      control: true,
      alt: false,
      shift: false
    },
    keys: ['Enter']
  }],
  [TableShortcutAction.OpenElement]: [{
    modifiers: {
      control: false,
      alt: false,
      shift: false
    },
    keys: ['Enter']
  }]
};
// Following actions won't be throttled because they need a quick response.
const NonThrottledShortcuts = [GeneralShortcutAction.ZoomIn, GeneralShortcutAction.ZoomOut, PlaybackShortcutAction.Backward1Frame, PlaybackShortcutAction.Backward1Second, PlaybackShortcutAction.Backward5Seconds, PlaybackShortcutAction.Backward15Seconds, PlaybackShortcutAction.Forward1Frame, PlaybackShortcutAction.Forward1Second, PlaybackShortcutAction.Forward5Seconds, PlaybackShortcutAction.Forward15Seconds, TimelineShortcutAction.MoveBackward1Frame, TimelineShortcutAction.MoveBackward1Second, TimelineShortcutAction.MoveBackward5Seconds, TimelineShortcutAction.MoveBackward15Seconds, TimelineShortcutAction.MoveForward1Frame, TimelineShortcutAction.MoveForward1Second, TimelineShortcutAction.MoveForward5Seconds, TimelineShortcutAction.MoveForward15Seconds, TableShortcutAction.NavigateUp, TableShortcutAction.NavigateDown, TableShortcutAction.ToHoveredUp, TableShortcutAction.ToHoveredDown, TableShortcutAction.ExtendSelectionUp, TableShortcutAction.ExtendSelectionDown];
