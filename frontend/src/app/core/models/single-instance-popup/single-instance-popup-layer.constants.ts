// Portado de Metrica Nexus: core/models/single-instance-popup/single-instance-popup-layer.constants.ts
import { SingleInstancePopupType } from './single-instance-popup.model';
export { SingleInstancePopupLayerTree };
const SingleInstancePopupLayerTree = {
  [SingleInstancePopupType.UpgradeLicense]: {},
  [SingleInstancePopupType.SwitchDevice]: {},
  [SingleInstancePopupType.SaveEventSettings]: {},
  [SingleInstancePopupType.LatestNews]: {},
  [SingleInstancePopupType.CaptureSettings]: {},
  [SingleInstancePopupType.CaptureStreaming]: {},
  [SingleInstancePopupType.CaptureServer]: {},
  [SingleInstancePopupType.CodingPad]: {},
  [SingleInstancePopupType.FieldRadar]: {},
  [SingleInstancePopupType.SharingSettings]: {
    [SingleInstancePopupType.ClipDescriptionSettings]: {}
  },
  [SingleInstancePopupType.MobileWelcome]: {},
  [SingleInstancePopupType.UpdateApp]: {},
  [SingleInstancePopupType.StartupWindow]: {
    [SingleInstancePopupType.LatestNews]: {}
  },
  [SingleInstancePopupType.Explorer]: {
    [SingleInstancePopupType.ExportVideoSettings]: {
      [SingleInstancePopupType.ExportInvalidItems]: {},
      [SingleInstancePopupType.ClipDescriptionSettings]: {}
    },
    [SingleInstancePopupType.ExportContainerSettings]: {
      [SingleInstancePopupType.ExportInvalidItems]: {}
    },
    [SingleInstancePopupType.ExplorerConfirmClose]: {},
    [SingleInstancePopupType.ExplorerSaveSession]: {},
    [SingleInstancePopupType.ExplorerCreateSession]: {},
    [SingleInstancePopupType.Rename]: {}
  },
  [SingleInstancePopupType.ExportVideoSettings]: {
    [SingleInstancePopupType.ExportInvalidItems]: {},
    [SingleInstancePopupType.ClipDescriptionSettings]: {}
  },
  [SingleInstancePopupType.ExportContainerSettings]: {
    [SingleInstancePopupType.ExportInvalidItems]: {}
  },
  [SingleInstancePopupType.ExportInvalidItems]: {},
  [SingleInstancePopupType.ClipDescriptionSettings]: {},
  [SingleInstancePopupType.ExplorerConfirmClose]: {},
  [SingleInstancePopupType.ExplorerSaveSession]: {},
  [SingleInstancePopupType.ExplorerCreateSession]: {},
  [SingleInstancePopupType.Rename]: {}
};
