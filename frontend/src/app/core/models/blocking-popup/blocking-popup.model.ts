// Portado de Metrica Nexus: core/models/blocking-popup/blocking-popup.model.ts
export enum BlockingPopupType {
  Action = 'action',
  Custom = 'custom',
  Component = 'component',
}
export enum ActionPopupType {
  ConfirmAction = 'confirm-action',
  ConfirmDeleteElement = 'confirm-delete',
  StopCapture = 'stop-capture',
  RepairWorkspace = 'repair-workspace',
  RestoreWorkspaceBackup = 'restore-workspace-backup',
  CloseWithoutSaving = 'close-without-saving',
  CloseWhileWorking = 'close-while-working',
  ResetTracking = 'reset-tracking',
  ConfirmLongTask = 'confirm-long-task',
  ConfirmTrim = 'confirm-trim',
  ConversionRecommended = 'conversion-recommended',
  ConfirmConversionCodingPadElement = 'confirm-conversion-coding-pad-element',
  ConfirmDisconnectCommunication = 'confirm-disconnect-communication',
  ConfirmReloadTimeline = 'confirm-reload-timeline',
  ConfirmCapturePerformanceChange = 'confirm-capture-performance-change',
  ConfirmRestartForGpuPreference = 'confirm-restart-for-gpu-preference',
}
export enum CustomPopupType {
  ConvertVideo = 'convertVideo',
  LinkVideoNotMatch = 'linkVideoNotMatch',
  Trial = 'trial',
}
export enum ComponentPopupType {
  BlockingProgress = 'blocking-progress',
  Login = 'login',
  Rename = 'rename',
  SaveClipSettings = 'save-clip-settings',
  SharingSettings = 'sharing-settings',
  PitchSize = 'pitch-size',
}
// Whether Escape / the close button dismisses each component popup. Unlike Action/Custom popups,
// component popups have no content definition to carry this, so closability lives here per type.
export const ComponentPopupIsClosable = {
  [ComponentPopupType.BlockingProgress]: false,
  [ComponentPopupType.Login]: false,
  [ComponentPopupType.Rename]: true,
  [ComponentPopupType.SaveClipSettings]: true,
  [ComponentPopupType.SharingSettings]: true,
  [ComponentPopupType.PitchSize]: true,
};
