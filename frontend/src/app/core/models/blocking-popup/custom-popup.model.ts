import { CustomPopupType } from './blocking-popup.model';

const paragraphs = (key: string, count: number) => Array.from({ length: count }, (_, i) => `play.popups.${key}.description${i + 1}`);
const NightBlue = 'var(--night-blue)';
const width = '136px';

export const CustomPopupContents = {
  [CustomPopupType.ConvertVideo]: {
    title: 'play.popups.convertVideo.title',
    descriptions: paragraphs('convertVideo', 3),
    buttons: [
      { id: '', label: 'shared.common.cancel', color: NightBlue, width },
      { id: 'overwrite', label: 'shared.common.overwrite', color: NightBlue, width },
      { id: 'new-file', label: 'play.popups.convertVideo.action', color: '#395292', width, isDefault: true },
    ],
  },
  [CustomPopupType.LinkVideoNotMatch]: {
    title: 'play.popups.linkVideo.title',
    underlineTitle: true,
    descriptions: ['play.popups.linkVideo.description'],
    buttons: [{ id: '', label: 'shared.common.ok', color: 'var(--lightblue)', width, isDefault: true }],
  },
  [CustomPopupType.Trial]: {
    title: 'play.popups.trialEnded.title',
    icon: '/assets/icons/popup/expired.png',
    descriptions: paragraphs('trialEnded', 3),
    buttons: [{ id: 'upgrade', label: 'shared.common.upgrade', color: 'var(--primary-cyan)', width: '90px', isDefault: true }],
  },
};
