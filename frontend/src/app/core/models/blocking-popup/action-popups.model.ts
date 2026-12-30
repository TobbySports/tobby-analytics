import { ActionPopupType } from './blocking-popup.model';

const Blue = 'var(--ocean-blue)';
const DeepBlue = 'var(--deepblue)';
const Red = 'var(--dangerms)';

interface QuestionOptions {
  /** Textos, además de `description`. */
  lines?: string[];
  backColor?: string;
  /** El botón de volver tiene su propio texto y es el que se elige con Intro: lo otro pierde trabajo. */
  safeBack?: boolean;
}

/** Pregunta con dos botones: volver o seguir. Sus textos están juntos, bajo `play.popups.<key>`. */
function question(key: string, { lines = ['description'], backColor = Blue, safeBack = false }: QuestionOptions = {}) {
  const text = (name: string) => `play.popups.${key}.${name}`;
  const back = { id: '', label: safeBack ? text('back') : 'shared.common.cancel', color: backColor };
  const go = { id: 'ok', label: text('action'), color: Red };
  return {
    title: text('title'),
    descriptions: lines.map(text),
    buttons: safeBack ? [{ ...back, isDefault: true }, go] : [back, { ...go, isDefault: true }],
  };
}

const conversion = 'play.popups.conversionRecommended';
const explained = ['description', 'question'];

export const ActionPopupContents = {
  [ActionPopupType.ConfirmAction]: question('confirmAction'),
  [ActionPopupType.ConfirmDeleteElement]: question('confirmDelete'),
  [ActionPopupType.ConfirmTrim]: question('confirmTrim'),
  [ActionPopupType.ConfirmLongTask]: question('confirmLongTask'),
  [ActionPopupType.ConfirmReloadTimeline]: question('confirmReloadTimeline'),
  [ActionPopupType.ConfirmConversionCodingPadElement]: question('confirmConversionCodingPadElement', { backColor: DeepBlue }),
  [ActionPopupType.ConfirmDisconnectCommunication]: question('confirmDisconnectSharingCommunication'),
  [ActionPopupType.ConfirmCapturePerformanceChange]: question('confirmCapturePerformanceChange'),
  [ActionPopupType.ConfirmRestartForGpuPreference]: question('confirmRestartForGpuPreference'),
  [ActionPopupType.StopCapture]: question('stopCapture'),
  [ActionPopupType.ResetTracking]: question('resetTracking'),
  [ActionPopupType.RepairWorkspace]: question('repairWorkspace', { lines: explained }),
  [ActionPopupType.RestoreWorkspaceBackup]: question('restoreWorkspaceBackup', { lines: explained }),
  [ActionPopupType.CloseWithoutSaving]: question('closeWithoutSaving', { lines: explained, safeBack: true }),
  [ActionPopupType.CloseWhileWorking]: question('closeWhileWorking', { lines: ['question'], safeBack: true }),
  // La única con tres salidas: convertir, seguir sin convertir o cancelar.
  [ActionPopupType.ConversionRecommended]: {
    title: `${conversion}.title`,
    descriptions: [`${conversion}.description`],
    buttons: [
      { id: '', label: 'shared.common.cancel', color: DeepBlue },
      { id: 'skip', label: `${conversion}.skip`, color: DeepBlue },
      { id: 'ok', label: `${conversion}.action`, color: 'var(--aqua-green)', textColor: 'black', isDefault: true },
    ],
  },
};
