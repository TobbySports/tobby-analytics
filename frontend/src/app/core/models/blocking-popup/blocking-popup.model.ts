export enum BlockingPopupType {
  Action = 'action', Custom = 'custom', Component = 'component',
}

/** Preguntas con botones. */
export enum ActionPopupType {
  ConfirmAction = 'confirm-action', ConfirmDeleteElement = 'confirm-delete', StopCapture = 'stop-capture', RepairWorkspace = 'repair-workspace',
  RestoreWorkspaceBackup = 'restore-workspace-backup', CloseWithoutSaving = 'close-without-saving', CloseWhileWorking = 'close-while-working',
  ResetTracking = 'reset-tracking', ConfirmLongTask = 'confirm-long-task', ConfirmTrim = 'confirm-trim',
  ConversionRecommended = 'conversion-recommended', ConfirmConversionCodingPadElement = 'confirm-conversion-coding-pad-element',
  ConfirmDisconnectCommunication = 'confirm-disconnect-communication', ConfirmReloadTimeline = 'confirm-reload-timeline',
  ConfirmCapturePerformanceChange = 'confirm-capture-performance-change', ConfirmRestartForGpuPreference = 'confirm-restart-for-gpu-preference',
}

export enum CustomPopupType {
  ConvertVideo = 'convertVideo', LinkVideoNotMatch = 'linkVideoNotMatch', Trial = 'trial',
}

/** Ventanas con contenido propio. */
export enum ComponentPopupType {
  BlockingProgress = 'blocking-progress', Rename = 'rename', SaveClipSettings = 'save-clip-settings', SharingSettings = 'sharing-settings',
  PitchSize = 'pitch-size',
}

/** Si se cierran con Escape o con la X. */
export const ComponentPopupIsClosable: Record<ComponentPopupType, boolean> = {
  [ComponentPopupType.BlockingProgress]: false,
  [ComponentPopupType.Rename]: true,
  [ComponentPopupType.SaveClipSettings]: true,
  [ComponentPopupType.SharingSettings]: true,
  [ComponentPopupType.PitchSize]: true,
};
