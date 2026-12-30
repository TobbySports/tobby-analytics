import type { Shortcut } from '../../services/shortcut-service.utils';
import {
  AnnotationTimelineShortcutAction, CodingPadShortcutAction,
  CodingShortcutAction, CodingTimelineShortcutAction, GeneralShortcutAction, PlaybackShortcutAction,
  TableShortcutAction, TimelineShortcutAction, VideoShortcutAction, VisualizationShortcutAction, WorkspaceShortcutAction,
} from './shortcut-actions.model';

/** Teclas de fábrica de cada acción. Un espacio separa las que hacen lo mismo. */
const Keys = {
  // Dibujos y análisis del clip.
  [AnnotationTimelineShortcutAction.BringFront]: 'Up',
  [AnnotationTimelineShortcutAction.SendBack]: 'Down',
  [AnnotationTimelineShortcutAction.AddPause]: 'P',
  [AnnotationTimelineShortcutAction.StandardGroup]: 'Ctrl+G',
  [AnnotationTimelineShortcutAction.Ungroup]: 'Ctrl+Shift+G',
  [AnnotationTimelineShortcutAction.ParentalGroup]: 'Ctrl+L',
  [AnnotationTimelineShortcutAction.Unlink]: 'Ctrl+Shift+L',
  [AnnotationTimelineShortcutAction.Expand]: 'Shift+Up',
  [AnnotationTimelineShortcutAction.Collapse]: 'Shift+Down',
  [AnnotationTimelineShortcutAction.SaveAsPreset]: 'Ctrl+Shift+S',
  [AnnotationTimelineShortcutAction.GoToChromaKeySettings]: 'Ctrl+K',
  [AnnotationTimelineShortcutAction.ManualFieldTracking]: 'Alt+F',
  [AnnotationTimelineShortcutAction.ImproveFieldTracking]: 'Ctrl+Shift+F',
  [AnnotationTimelineShortcutAction.AutomaticFieldTracking]: 'Shift+F',
  [AnnotationTimelineShortcutAction.StartStopPlayerTracking]: 'Shift+P',

  // Panel de botones.
  [CodingPadShortcutAction.AddTag]: 'T',
  [CodingPadShortcutAction.AddImage]: 'I',
  [CodingPadShortcutAction.ShowHideAllLinks]: 'Alt+C',

  // Codificación.
  [CodingShortcutAction.AddCode]: 'C',

  // Línea de tiempo de los eventos.
  [CodingTimelineShortcutAction.ToggleViewEmptyCodes]: 'Ctrl+Alt+T',
  [CodingTimelineShortcutAction.SaveAsClipToCurrentContainer]: 'Shift+C',
  [CodingTimelineShortcutAction.SaveAsClipToLastContainer]: 'Alt+Shift+C',
  [CodingTimelineShortcutAction.SaveAsClipToNewContainer]: 'Ctrl+Shift+C',

  // En toda la app.
  [GeneralShortcutAction.CloseSelectedModule]: 'Ctrl+W',
  [GeneralShortcutAction.SearchToolOnSelectedModule]: 'Ctrl+F',
  [GeneralShortcutAction.Back]: 'Backspace',
  [GeneralShortcutAction.Submit]: 'Enter',
  [GeneralShortcutAction.DeleteSelected]: 'Ctrl+Delete Ctrl+Backspace',
  [GeneralShortcutAction.Cut]: 'Ctrl+X',
  [GeneralShortcutAction.Copy]: 'Ctrl+C',
  [GeneralShortcutAction.Paste]: 'Ctrl+V',
  [GeneralShortcutAction.Duplicate]: 'Ctrl+D',
  [GeneralShortcutAction.Undo]: 'Ctrl+Z',
  [GeneralShortcutAction.Redo]: 'Ctrl+Shift+Z',
  [GeneralShortcutAction.Close]: 'Escape',
  [GeneralShortcutAction.SelectAll]: 'Ctrl+A',
  [GeneralShortcutAction.DeselectAll]: 'Ctrl+Shift+A',
  [GeneralShortcutAction.ZoomIn]: '+ NumpadAdd ] =',
  [GeneralShortcutAction.ZoomOut]: '- NumpadSubtract / [',
  [GeneralShortcutAction.ZoomReset]: 'Shift+0',
  [GeneralShortcutAction.ZoomToFit]: 'Shift+1',
  [GeneralShortcutAction.ZoomToSelection]: 'Shift+2',
  [GeneralShortcutAction.PlayInFullScreen]: 'F',
  [GeneralShortcutAction.PlayInShowcase]: 'Ctrl+P',
  [GeneralShortcutAction.ToggleExplorer]: 'Ctrl+Alt+E',
  [GeneralShortcutAction.Layout1]: 'Ctrl+Alt+1',
  [GeneralShortcutAction.Layout2]: 'Ctrl+Alt+2',
  [GeneralShortcutAction.Layout3]: 'Ctrl+Alt+3',
  [GeneralShortcutAction.Layout4]: 'Ctrl+Alt+4',
  [GeneralShortcutAction.Layout5]: 'Ctrl+Alt+5',
  [GeneralShortcutAction.Layout6]: 'Ctrl+Alt+6',
  [GeneralShortcutAction.Layout7]: 'Ctrl+Alt+7',
  [GeneralShortcutAction.Layout8]: 'Ctrl+Alt+8',
  [GeneralShortcutAction.Layout9]: 'Ctrl+Alt+9',

  // Reproductor.
  [PlaybackShortcutAction.PlayPause]: 'Space K',
  [PlaybackShortcutAction.Backward1Frame]: 'Ctrl+Alt+Left',
  [PlaybackShortcutAction.Backward1Second]: 'Ctrl+Left',
  [PlaybackShortcutAction.Backward5Seconds]: 'Left',
  [PlaybackShortcutAction.Backward15Seconds]: 'Alt+Left',
  [PlaybackShortcutAction.Forward1Frame]: 'Ctrl+Alt+Right',
  [PlaybackShortcutAction.Forward1Second]: 'Ctrl+Right',
  [PlaybackShortcutAction.Forward5Seconds]: 'Right',
  [PlaybackShortcutAction.Forward15Seconds]: 'Alt+Right',
  [PlaybackShortcutAction.ToggleFullScreenMode]: 'F',
  [PlaybackShortcutAction.ExitFullScreenMode]: 'Escape',
  [PlaybackShortcutAction.FastRewindDecreaseFastForward]: 'J',
  [PlaybackShortcutAction.Pause]: 'K',
  [PlaybackShortcutAction.FastForwardDecreaseFastRewind]: 'L',
  [PlaybackShortcutAction.DecreaseSpeed]: 'Ctrl+J',
  [PlaybackShortcutAction.IncreaseSpeed]: 'Ctrl+L',
  [PlaybackShortcutAction.PlayReverseAtQuarterSpeed]: 'Shift+J',
  [PlaybackShortcutAction.PlayForwardAtQuarterSpeed]: 'Shift+L',
  [PlaybackShortcutAction.MuteUnmuteAudio]: 'M',
  [PlaybackShortcutAction.NextElement]: 'Ctrl+Down Ctrl+Shift+Down',
  [PlaybackShortcutAction.PreviousElement]: 'Ctrl+Up Ctrl+Shift+Up',
  [PlaybackShortcutAction.ReplayClip]: 'Space',
  [PlaybackShortcutAction.NextClipIfFinished]: 'Enter',
  [PlaybackShortcutAction.ContinueVideoAfterClip]: 'Shift+Enter',

  // Listas y tablas.
  [TableShortcutAction.NavigateUp]: 'Up',
  [TableShortcutAction.NavigateDown]: 'Down',
  [TableShortcutAction.ToHoveredUp]: 'Ctrl+Up',
  [TableShortcutAction.ToHoveredDown]: 'Ctrl+Down',
  [TableShortcutAction.ExtendSelectionUp]: 'Shift+Up',
  [TableShortcutAction.ExtendSelectionDown]: 'Shift+Down',
  [TableShortcutAction.CloseContainer]: 'Left',
  [TableShortcutAction.OpenContainer]: 'Right',
  [TableShortcutAction.ToggleSelection]: 'Ctrl+Enter',
  [TableShortcutAction.OpenElement]: 'Enter',

  // Cualquier línea de tiempo.
  [TimelineShortcutAction.Rename]: 'Ctrl+R',
  [TimelineShortcutAction.SnapInTime]: 'Shift+I',
  [TimelineShortcutAction.SnapOutTime]: 'Shift+O',
  [TimelineShortcutAction.AlignInTime]: 'Ctrl+Shift+I',
  [TimelineShortcutAction.AlignOutTime]: 'Ctrl+Shift+O',
  [TimelineShortcutAction.RecordClip]: 'R',
  [TimelineShortcutAction.SaveClip]: 'S',
  [TimelineShortcutAction.RecordClipToSelectedContainer]: 'Ctrl+Shift+R',
  [TimelineShortcutAction.SaveClipToSelectedContainer]: 'Ctrl+Shift+S',
  [TimelineShortcutAction.SaveClipSettings]: 'Ctrl+Alt+Shift+S',
  [TimelineShortcutAction.MoveBackward1Frame]: 'Ctrl+Alt+Shift+Left',
  [TimelineShortcutAction.MoveBackward1Second]: 'Ctrl+Shift+Left',
  [TimelineShortcutAction.MoveBackward5Seconds]: 'Shift+Left',
  [TimelineShortcutAction.MoveBackward15Seconds]: 'Alt+Shift+Left',
  [TimelineShortcutAction.MoveForward1Frame]: 'Ctrl+Alt+Shift+Right',
  [TimelineShortcutAction.MoveForward1Second]: 'Ctrl+Shift+Right',
  [TimelineShortcutAction.MoveForward5Seconds]: 'Shift+Right',
  [TimelineShortcutAction.MoveForward15Seconds]: 'Alt+Shift+Right',

  // Consejos sobre el video.
  [VideoShortcutAction.PlayerTrackingHint]: 'U',
  [VideoShortcutAction.FieldTrackingHint]: 'I',

  // Catálogo.
  [VisualizationShortcutAction.AddVisualizationToTimeline]: 'V',
  [VisualizationShortcutAction.NewPresetFolder]: 'Ctrl+Shift+N',
  [VisualizationShortcutAction.ImportPresetFolder]: 'Ctrl+Shift+I',
  [VisualizationShortcutAction.ExportPresetFolder]: 'Ctrl+Shift+E',
  [VisualizationShortcutAction.AddRemoveFromFavorites]: 'F',

  // Proyecto y organizador.
  [WorkspaceShortcutAction.NewWorkspace]: 'Ctrl+N',
  [WorkspaceShortcutAction.NewWorkspaceInNewTab]: 'Ctrl+Alt+N',
  [WorkspaceShortcutAction.OpenWorkspace]: 'Ctrl+O',
  [WorkspaceShortcutAction.OpenWorkspaceInNewTab]: 'Ctrl+Alt+O',
  [WorkspaceShortcutAction.RevealWorkspaceInExplorer]: 'Ctrl+Shift+W',
  [WorkspaceShortcutAction.ImportVideoFileAsClip]: 'Ctrl+I',
  [WorkspaceShortcutAction.NewSlide]: 'Ctrl+S',
  [WorkspaceShortcutAction.NewContainer]: 'Ctrl+/ Ctrl+7',
  [WorkspaceShortcutAction.NewCodingSequence]: 'Ctrl+Shift+C',
  [WorkspaceShortcutAction.ExportAsVideo]: 'Ctrl+M',
  [WorkspaceShortcutAction.ExportAsContainer]: 'Ctrl+Alt+M',
  [WorkspaceShortcutAction.ConvertVideo]: 'Ctrl+Alt+C',
  [WorkspaceShortcutAction.LinkVideo]: 'Ctrl+Alt+L',
  [WorkspaceShortcutAction.ShowInFolder]: 'Ctrl+Alt+S',
  [WorkspaceShortcutAction.ImportContainerPlaylist]: 'Ctrl+Alt+I',
  [WorkspaceShortcutAction.DuplicateIntoNewContainer]: 'Ctrl+Alt+D',
  [WorkspaceShortcutAction.ViewShowHidden]: 'Ctrl+Alt+T',
};

type Action = keyof typeof Keys;

/** `Ctrl+Alt+E` → modificadores y tecla. La tecla es lo que queda, que también puede ser «+». */
function readShortcut(text: string): Shortcut {
  let key = text;
  const take = (modifier: string) => {
    const pressed = key.startsWith(`${modifier}+`);
    if (pressed) key = key.slice(modifier.length + 1);
    return pressed;
  };
  const modifiers = { control: take('Ctrl'), alt: take('Alt'), shift: take('Shift') };
  return { modifiers, keys: [key] };
}

export const DefaultShortcuts = Object.fromEntries(
  Object.entries(Keys).map(([action, keys]) => [action, keys.split(' ').map(readShortcut)]),
) as Record<Action, Shortcut[]>;

/** Se repiten sin freno al dejar la tecla pulsada: avanzar, moverse por una lista y el zoom. */
export const NonThrottledShortcuts = [
  GeneralShortcutAction.ZoomIn, GeneralShortcutAction.ZoomOut,
  ...Object.keys(Keys).filter((action) => /ward-\d+-(?:frame|seconds?)$/.test(action)),
  TableShortcutAction.NavigateUp, TableShortcutAction.NavigateDown,
  TableShortcutAction.ToHoveredUp, TableShortcutAction.ToHoveredDown,
  TableShortcutAction.ExtendSelectionUp, TableShortcutAction.ExtendSelectionDown,
];
