// Lo que se puede hacer con el teclado. Los valores están en los atajos que guarda cada usuario: no cambiarlos.

/** Dibujos y análisis del clip. */
export enum AnnotationTimelineShortcutAction {
  BringFront = 'bring-front', SendBack = 'send-back', AddPause = 'add-pause', StandardGroup = 'standard-group', Ungroup = 'ungroup',
  ParentalGroup = 'parental-group', Unlink = 'unlink', Expand = 'expand', Collapse = 'collapse', SaveAsPreset = 'save-as-preset',
  GoToChromaKeySettings = 'go-to-chroma-key-settings', ManualFieldTracking = 'manual-field-tracking',
  ImproveFieldTracking = 'improve-field-tracking', AutomaticFieldTracking = 'automatic-field-tracking',
  StartStopPlayerTracking = 'start-stop-player-tracking',
}

/** Panel de botones. */
export enum CodingPadShortcutAction {
  AddTag = 'add-tag', AddImage = 'add-image', ShowHideAllLinks = 'show-hide-all-links',
}

/** Codificación. */
export enum CodingShortcutAction {
  AddCode = 'add-code',
}

/** Línea de tiempo de los eventos. */
export enum CodingTimelineShortcutAction {
  ToggleViewEmptyCodes = 'toggle-view-empty-codes', SaveAsClipToCurrentContainer = 'save-as-clip-to-current-container',
  SaveAsClipToLastContainer = 'save-as-clip-to-last-container', SaveAsClipToNewContainer = 'save-as-clip-to-new-container',
}

/** En toda la app. */
export enum GeneralShortcutAction {
  CloseSelectedModule = 'close-selected-module', SearchToolOnSelectedModule = 'search-tool-on-selected-module', Back = 'back', Submit = 'submit',
  DeleteSelected = 'delete-selected', Cut = 'cut', Copy = 'copy', Paste = 'paste', Duplicate = 'duplicate', Undo = 'undo', Redo = 'redo',
  Close = 'close', SelectAll = 'select-all', DeselectAll = 'deselect-all', ZoomIn = 'zoom-in', ZoomOut = 'zoom-out', ZoomReset = 'zoom-reset',
  ZoomToFit = 'zoom-to-fit', ZoomToSelection = 'zoom-to-selection', PlayInFullScreen = 'play-in-full-screen', PlayInShowcase = 'play-in-showcase',
  ToggleExplorer = 'toggle-explorer', Layout1 = 'layout-1', Layout2 = 'layout-2', Layout3 = 'layout-3', Layout4 = 'layout-4', Layout5 = 'layout-5',
  Layout6 = 'layout-6', Layout7 = 'layout-7', Layout8 = 'layout-8', Layout9 = 'layout-9',
}

/** Reproductor. */
export enum PlaybackShortcutAction {
  PlayPause = 'play-pause', Backward1Frame = 'backward-1-frame', Backward1Second = 'backward-1-second', Backward5Seconds = 'backward-5-seconds',
  Backward15Seconds = 'backward-15-seconds', Forward1Frame = 'forward-1-frame', Forward1Second = 'forward-1-second',
  Forward5Seconds = 'forward-5-seconds', Forward15Seconds = 'forward-15-seconds', ToggleFullScreenMode = 'toggle-full-screen-mode',
  ExitFullScreenMode = 'exit-full-screen-mode', FastRewindDecreaseFastForward = 'fast-rewind-decrease-fast-forward', Pause = 'pause',
  FastForwardDecreaseFastRewind = 'fast-forward-decrease-fast-rewind', DecreaseSpeed = 'decrease-speed', IncreaseSpeed = 'increase-speed',
  PlayReverseAtQuarterSpeed = 'play-reverse-at-quarter-speed', PlayForwardAtQuarterSpeed = 'play-forward-at-quarter-speed',
  MuteUnmuteAudio = 'mute-unmute-audio', NextElement = 'next-clip', PreviousElement = 'previous-clip', ReplayClip = 'replay-clip',
  NextClipIfFinished = 'next-clip-if-finished', ContinueVideoAfterClip = 'continue-video-after-clip',
}

/** Listas y tablas. */
export enum TableShortcutAction {
  NavigateUp = 'navigate-up', NavigateDown = 'navigate-down', ToHoveredUp = 'move-to-hovered-up', ToHoveredDown = 'move-to-hovered-down',
  ExtendSelectionUp = 'extend-selection-up', ExtendSelectionDown = 'extend-selection-down', CloseContainer = 'close-container',
  OpenContainer = 'open-container', ToggleSelection = 'toggle-selection', OpenElement = 'open-element',
}

/** Cualquier línea de tiempo. */
export enum TimelineShortcutAction {
  Rename = 'rename', SnapInTime = 'snap-in-time', SnapOutTime = 'snap-out-time', AlignInTime = 'align-in-time', AlignOutTime = 'align-out-time',
  RecordClip = 'record-clip', SaveClip = 'save-clip', RecordClipToSelectedContainer = 'record-clip-to-selected-container',
  SaveClipToSelectedContainer = 'save-clip-to-selected-container', SaveClipSettings = 'save-clip-settings',
  MoveBackward1Frame = 'move-backward-1-frame', MoveBackward1Second = 'move-backward-1-second', MoveBackward5Seconds = 'move-backward-5-seconds',
  MoveBackward15Seconds = 'move-backward-15-seconds', MoveForward1Frame = 'move-forward-1-frame', MoveForward1Second = 'move-forward-1-second',
  MoveForward5Seconds = 'move-forward-5-seconds', MoveForward15Seconds = 'move-forward-15-seconds',
}

/** Consejos sobre el video. */
export enum VideoShortcutAction {
  PlayerTrackingHint = 'player-tracking-hint', FieldTrackingHint = 'field-tracking-hint',
}

/** Catálogo. */
export enum VisualizationShortcutAction {
  AddVisualizationToTimeline = 'add-visualization-to-timeline', NewPresetFolder = 'new-preset-folder', ImportPresetFolder = 'import-preset-folder',
  ExportPresetFolder = 'export-preset-folder', AddRemoveFromFavorites = 'add-remove-from-favorites',
}

/** Proyecto y organizador. */
export enum WorkspaceShortcutAction {
  NewWorkspace = 'new-workspace', NewWorkspaceInNewTab = 'new-workspace-in-new-tab', OpenWorkspace = 'open-workspace',
  OpenWorkspaceInNewTab = 'open-workspace-in-new-tab', RevealWorkspaceInExplorer = 'reveal-workspace-in-explorer',
  ImportVideoFileAsClip = 'import-video-file-as-clip', NewSlide = 'new-slide', NewContainer = 'new-container',
  NewCodingSequence = 'new-coding-sequence', ExportAsVideo = 'export-as-video', ExportAsContainer = 'export-as-container',
  ConvertVideo = 'convert-video', LinkVideo = 'link-video', ShowInFolder = 'show-in-folder', ImportContainerPlaylist = 'import-container-playlist',
  DuplicateIntoNewContainer = 'duplicate-into-new-container', ViewShowHidden = 'view-show-hidden',
}
