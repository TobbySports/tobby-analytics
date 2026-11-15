// Portado de Metrica Nexus: core/models/blocking-popup/custom-popup.model.ts
import { CustomPopupType } from './blocking-popup.model';
export const CustomPopupContents = {
  [CustomPopupType.ConvertVideo]: {
    title: 'play.popups.convertVideo.title',
    descriptions: ['play.popups.convertVideo.description1', 'play.popups.convertVideo.description2', 'play.popups.convertVideo.description3'],
    buttons: [{
      id: '',
      label: 'shared.common.cancel',
      color: 'var(--night-blue)',
      width: '136px'
    }, {
      id: 'overwrite',
      label: 'shared.common.overwrite',
      color: 'var(--night-blue)',
      width: '136px'
    }, {
      id: 'new-file',
      label: 'play.popups.convertVideo.action',
      color: '#395292',
      width: '136px',
      isDefault: true
    }]
  },
  [CustomPopupType.LinkVideoNotMatch]: {
    title: 'play.popups.linkVideo.title',
    underlineTitle: true,
    descriptions: ['play.popups.linkVideo.description'],
    buttons: [{
      id: '',
      label: 'shared.common.ok',
      color: 'var(--lightblue)',
      width: '136px',
      isDefault: true
    }]
  },
  [CustomPopupType.Trial]: {
    title: 'play.popups.trialEnded.title',
    icon: '/assets/icons/popup/expired.png',
    descriptions: ['play.popups.trialEnded.description1', 'play.popups.trialEnded.description2', 'play.popups.trialEnded.description3'],
    buttons: [{
      id: 'upgrade',
      label: 'shared.common.upgrade',
      color: 'var(--primary-cyan)',
      width: '90px',
      isDefault: true
    }]
  }
};
