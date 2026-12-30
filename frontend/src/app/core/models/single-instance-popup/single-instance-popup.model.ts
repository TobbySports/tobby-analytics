/** Ventanas de las que solo puede haber una abierta. */
export enum SingleInstancePopupType {
  StartupWindow = 'startup-window', LatestNews = 'latest-news', UpdateApp = 'update', UpgradeLicense = 'upgrade-license',
  SwitchDevice = 'switch-device', MobileWelcome = 'mobile-welcome', Explorer = 'explorer', ExplorerCreateSession = 'explorer-create-session',
  ExplorerSaveSession = 'explorer-save-session', ExplorerConfirmClose = 'explorer-confirm-close', CaptureSettings = 'capture-settings',
  CaptureStreaming = 'capture-streaming', CaptureServer = 'capture-server', CodingPad = 'coding-pad', FieldRadar = 'field-radar',
  SharingSettings = 'sharing-settings', SaveEventSettings = 'save-clip-settings', ClipDescriptionSettings = 'clip-description-settings',
  ExportVideoSettings = 'export-video-settings', ExportContainerSettings = 'export-container-settings', ExportInvalidItems = 'export-invalid-items',
  Rename = 'rename',
}
