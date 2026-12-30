// Portado de Metrica Nexus: core/models/blocking-popup/action-popups.model.ts
import { ActionPopupType } from './blocking-popup.model';
// TODO: create factory to not repeat the same popup with just 1 different word.
export const ActionPopupContents = {
  [ActionPopupType.ConfirmAction]: {
    title: 'play.popups.confirmAction.title',
    descriptions: ['play.popups.confirmAction.description'],
    buttons: [{
      id: '',
      label: 'shared.common.cancel',
      color: 'var(--ocean-blue)'
    }, {
      id: 'ok',
      label: 'play.popups.confirmAction.action',
      color: 'var(--dangerms)',
      isDefault: true
    }]
  },
  [ActionPopupType.ConfirmDeleteElement]: {
    title: 'play.popups.confirmDelete.title',
    descriptions: ['play.popups.confirmDelete.description'],
    buttons: [{
      id: '',
      label: 'shared.common.cancel',
      color: 'var(--ocean-blue)'
    }, {
      id: 'ok',
      label: 'play.popups.confirmDelete.action',
      color: 'var(--dangerms)',
      isDefault: true
    }]
  },
  [ActionPopupType.StopCapture]: {
    title: 'play.popups.stopCapture.title',
    descriptions: ['play.popups.stopCapture.description'],
    buttons: [{
      id: '',
      label: 'shared.common.cancel',
      color: 'var(--ocean-blue)'
    }, {
      id: 'ok',
      label: 'play.popups.stopCapture.action',
      color: 'var(--dangerms)',
      isDefault: true
    }]
  },
  [ActionPopupType.RepairWorkspace]: {
    title: 'play.popups.repairWorkspace.title',
    descriptions: ['play.popups.repairWorkspace.description', 'play.popups.repairWorkspace.question'],
    buttons: [{
      id: '',
      label: 'shared.common.cancel',
      color: 'var(--ocean-blue)'
    }, {
      id: 'ok',
      label: 'play.popups.repairWorkspace.action',
      color: 'var(--dangerms)',
      isDefault: true
    }]
  },
  [ActionPopupType.RestoreWorkspaceBackup]: {
    title: 'play.popups.restoreWorkspaceBackup.title',
    descriptions: ['play.popups.restoreWorkspaceBackup.description', 'play.popups.restoreWorkspaceBackup.question'],
    buttons: [{
      id: '',
      label: 'shared.common.cancel',
      color: 'var(--ocean-blue)'
    }, {
      id: 'ok',
      label: 'play.popups.restoreWorkspaceBackup.action',
      color: 'var(--dangerms)',
      isDefault: true
    }]
  },
  [ActionPopupType.CloseWithoutSaving]: {
    title: 'play.popups.closeWithoutSaving.title',
    descriptions: ['play.popups.closeWithoutSaving.description', 'play.popups.closeWithoutSaving.question'],
    buttons: [{
      id: '',
      label: 'play.popups.closeWithoutSaving.back',
      color: 'var(--ocean-blue)',
      isDefault: true
    }, {
      id: 'ok',
      label: 'play.popups.closeWithoutSaving.action',
      color: 'var(--dangerms)'
    }]
  },
  [ActionPopupType.CloseWhileWorking]: {
    title: 'play.popups.closeWhileWorking.title',
    descriptions: ['play.popups.closeWhileWorking.question'],
    buttons: [{
      id: '',
      label: 'play.popups.closeWhileWorking.back',
      color: 'var(--ocean-blue)',
      isDefault: true
    }, {
      id: 'ok',
      label: 'play.popups.closeWhileWorking.action',
      color: 'var(--dangerms)'
    }]
  },
  [ActionPopupType.ResetTracking]: {
    title: 'play.popups.resetTracking.title',
    descriptions: ['play.popups.resetTracking.description'],
    buttons: [{
      id: '',
      label: 'shared.common.cancel',
      color: 'var(--ocean-blue)'
    }, {
      id: 'ok',
      label: 'play.popups.resetTracking.action',
      color: 'var(--dangerms)',
      isDefault: true
    }]
  },
  [ActionPopupType.ConfirmLongTask]: {
    title: 'play.popups.confirmLongTask.title',
    descriptions: ['play.popups.confirmLongTask.description'],
    buttons: [{
      id: '',
      label: 'shared.common.cancel',
      color: 'var(--ocean-blue)'
    }, {
      id: 'ok',
      label: 'play.popups.confirmLongTask.action',
      color: 'var(--dangerms)',
      isDefault: true
    }]
  },
  [ActionPopupType.ConfirmTrim]: {
    title: 'play.popups.confirmTrim.title',
    descriptions: ['play.popups.confirmTrim.description'],
    buttons: [{
      id: '',
      label: 'shared.common.cancel',
      color: 'var(--ocean-blue)'
    }, {
      id: 'ok',
      label: 'play.popups.confirmTrim.action',
      color: 'var(--dangerms)',
      isDefault: true
    }]
  },
  [ActionPopupType.ConversionRecommended]: {
    title: 'play.popups.conversionRecommended.title',
    descriptions: ['play.popups.conversionRecommended.description'],
    buttons: [{
      id: '',
      label: 'shared.common.cancel',
      color: 'var(--deepblue)'
    }, {
      id: 'skip',
      label: 'play.popups.conversionRecommended.skip',
      color: 'var(--deepblue)'
    }, {
      id: 'ok',
      label: 'play.popups.conversionRecommended.action',
      color: 'var(--aqua-green)',
      textColor: 'black',
      isDefault: true
    }]
  },
  [ActionPopupType.ConfirmConversionCodingPadElement]: {
    title: 'play.popups.confirmConversionCodingPadElement.title',
    descriptions: ['play.popups.confirmConversionCodingPadElement.description'],
    buttons: [{
      id: '',
      label: 'shared.common.cancel',
      color: 'var(--deepblue)'
    }, {
      id: 'ok',
      label: 'play.popups.confirmConversionCodingPadElement.action',
      color: 'var(--dangerms)',
      isDefault: true
    }]
  },
  [ActionPopupType.ConfirmDisconnectCommunication]: {
    title: 'play.popups.confirmDisconnectSharingCommunication.title',
    descriptions: ['play.popups.confirmDisconnectSharingCommunication.description'],
    buttons: [{
      id: '',
      label: 'shared.common.cancel',
      color: 'var(--ocean-blue)'
    }, {
      id: 'ok',
      label: 'play.popups.confirmDisconnectSharingCommunication.action',
      color: 'var(--dangerms)',
      isDefault: true
    }]
  },
  [ActionPopupType.ConfirmReloadTimeline]: {
    title: 'play.popups.confirmReloadTimeline.title',
    descriptions: ['play.popups.confirmReloadTimeline.description'],
    buttons: [{
      id: '',
      label: 'shared.common.cancel',
      color: 'var(--ocean-blue)'
    }, {
      id: 'ok',
      label: 'play.popups.confirmReloadTimeline.action',
      color: 'var(--dangerms)',
      isDefault: true
    }]
  },
  [ActionPopupType.ConfirmCapturePerformanceChange]: {
    title: 'play.popups.confirmCapturePerformanceChange.title',
    descriptions: ['play.popups.confirmCapturePerformanceChange.description'],
    buttons: [{
      id: '',
      label: 'shared.common.cancel',
      color: 'var(--ocean-blue)'
    }, {
      id: 'ok',
      label: 'play.popups.confirmCapturePerformanceChange.action',
      color: 'var(--dangerms)',
      isDefault: true
    }]
  },
  [ActionPopupType.ConfirmRestartForGpuPreference]: {
    title: 'play.popups.confirmRestartForGpuPreference.title',
    descriptions: ['play.popups.confirmRestartForGpuPreference.description'],
    buttons: [{
      id: '',
      label: 'shared.common.cancel',
      color: 'var(--ocean-blue)'
    }, {
      id: 'ok',
      label: 'play.popups.confirmRestartForGpuPreference.action',
      color: 'var(--dangerms)',
      isDefault: true
    }]
  }
};
