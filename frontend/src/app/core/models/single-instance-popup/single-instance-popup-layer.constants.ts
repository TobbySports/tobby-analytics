import { SingleInstancePopupType as Popup } from './single-instance-popup.model';

interface Layer { [popup: string]: Layer }

const exporting: Layer = {
  [Popup.ExportVideoSettings]: { [Popup.ExportInvalidItems]: {}, [Popup.ClipDescriptionSettings]: {} },
  [Popup.ExportContainerSettings]: { [Popup.ExportInvalidItems]: {} },
};
const session: Layer = { [Popup.ExplorerConfirmClose]: {}, [Popup.ExplorerSaveSession]: {}, [Popup.ExplorerCreateSession]: {}, [Popup.Rename]: {} };

/** Qué ventana puede abrirse encima de cuál. Abrir una que no cuelga de la actual cierra la actual. */
export const SingleInstancePopupLayerTree: Layer = {
  // Todas pueden abrirse solas…
  ...Object.fromEntries(Object.values(Popup).map((popup) => [popup, {}])),
  // …y estas, además, tienen otras encima.
  ...exporting,
  [Popup.Explorer]: { ...exporting, ...session },
  [Popup.SharingSettings]: { [Popup.ClipDescriptionSettings]: {} },
  [Popup.StartupWindow]: { [Popup.LatestNews]: {} },
};
