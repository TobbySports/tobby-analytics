import type { AppLocalStorage } from '../local-storage/app-local-storage';
import { PlaybackKind } from '../organizer/organizer-bridges';

/** Preferencias que el reproductor principal lee al arrancar y guarda al cambiar. */
export interface PlaybackSettingsStore {
  readonly useTimelineTimeCode: boolean;
  readonly delayTime: number;
  isMuted(type: PlaybackKind): boolean;
  getResolution(type: PlaybackKind): number;
  setUseTimelineTimeCode(value: boolean): void;
  setDelayTime(delay: number): void;
  setMuted(type: PlaybackKind, mute: boolean): void;
  setResolution(type: PlaybackKind, resolution: number): void;
}

/** La presentacion comparte las preferencias del reproductor de anotacion. */
function storageKind(type: PlaybackKind): 'Annotation' | 'Coding' | 'Capture' {
  switch (type) {
    case PlaybackKind.Annotation:
    case PlaybackKind.Showcase:
      return 'Annotation';
    case PlaybackKind.Coding:
      return 'Coding';
    case PlaybackKind.Capture:
      return 'Capture';
  }
}

/**
 * Adaptador sobre las preferencias de la app. Se lee el store en cada uso
 * porque el reproductor puede crearse antes de que el local-storage arranque;
 * mientras no esta, se usan los valores por defecto y no se guarda nada.
 */
export function createAppPlaybackSettings(getApp: () => AppLocalStorage | null | undefined): PlaybackSettingsStore {
  const active = () => {
    const app = getApp();
    return app?.isActive ? app : null;
  };
  return {
    get useTimelineTimeCode() {
      return active()?.data.useTimelineTimeCode ?? true;
    },
    get delayTime() {
      return active()?.delayTime ?? 0;
    },
    isMuted: (type) => active()?.isPlaybackAudioMuted(storageKind(type)) ?? false,
    getResolution: (type) => active()?.getPlaybackResolution(storageKind(type)) ?? 1,
    setUseTimelineTimeCode: (value) => active()?.setUseTimelineTimeCode(value),
    setDelayTime: (delay) => active()?.setDelayTime(delay),
    setMuted: (type, mute) => active()?.setPlaybackAudioMuted(storageKind(type), mute),
    setResolution: (type, resolution) => active()?.setPlaybackResolution(storageKind(type), resolution),
  };
}
