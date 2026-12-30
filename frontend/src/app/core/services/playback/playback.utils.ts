import { map, Observable } from 'rxjs';
import { ComponentType } from '../../models/flexible-layout/component-type.model';
import { PlaybackShortcutAction } from '../../models/shortcuts/shortcut-actions.model';
import { Scope } from '../../models/shortcuts/shortcut.model';
import { PlaybackKind } from '../organizer/organizer-bridges';
import type { ActionDescriptor } from '../shortcut.service';
import type { Playback, ReadonlyTimeCode } from './playback.class';

/**
 * Texto del tiempo actual: `mm:ss:ff`, o `hh:mm:ss:ff` si el timeline dura
 * una hora o mas (asi el ancho no salta mientras reproduce).
 */
export function formatTimeCodeText(timeCode: ReadonlyTimeCode, timeCodeEnd: ReadonlyTimeCode): string {
  const showHours = timeCodeEnd.hours > 0;
  return timeCode.toString(showHours, true, true, true);
}

/** «27:46:08» → minutos y segundos por un lado y fotograma por otro. */
export function splitFrame(text: string): { time: string; frame: string } {
  const at = text.lastIndexOf(':');
  return { time: text.slice(0, at), frame: text.slice(at + 1) };
}

export function createTimeCodeText$(playback: Playback): Observable<string> {
  return playback.timeCodeState$.pipe(map((state) => formatTimeCodeText(state.timeCode, state.timeCodeEndFocus)));
}

/** Atajos de teclado del reproductor enfocado. */
export function generateShortcutDescriptors(playback: Playback): ActionDescriptor[] {
  return [
    { shortcut: PlaybackShortcutAction.PlayPause, handler: () => playback.togglePlay() },
    { shortcut: PlaybackShortcutAction.Pause, handler: () => playback.pause() },
    { shortcut: PlaybackShortcutAction.FastRewindDecreaseFastForward, handler: playback.increaseOrResetSpeedBackward },
    { shortcut: PlaybackShortcutAction.FastForwardDecreaseFastRewind, handler: playback.increaseOrResetSpeedForward },
    { shortcut: PlaybackShortcutAction.PreviousElement, handler: playback.previousElement },
    { shortcut: PlaybackShortcutAction.NextElement, handler: playback.nextElement },
    { shortcut: PlaybackShortcutAction.DecreaseSpeed, handler: () => playback.increaseDecreaseSpeed(false) },
    { shortcut: PlaybackShortcutAction.IncreaseSpeed, handler: () => playback.increaseDecreaseSpeed(true) },
    { shortcut: PlaybackShortcutAction.PlayReverseAtQuarterSpeed, handler: () => playback.playAtQuarterSpeed(true) },
    { shortcut: PlaybackShortcutAction.PlayForwardAtQuarterSpeed, handler: () => playback.playAtQuarterSpeed(false) },
    { shortcut: PlaybackShortcutAction.MuteUnmuteAudio, handler: playback.toggleMute },
    { shortcut: PlaybackShortcutAction.Backward1Frame, handler: playback.seekBackward1Frame },
    { shortcut: PlaybackShortcutAction.Backward1Second, handler: playback.seekBackward1Second },
    { shortcut: PlaybackShortcutAction.Backward5Seconds, handler: playback.seekBackward5Seconds },
    { shortcut: PlaybackShortcutAction.Backward15Seconds, handler: playback.seekBackward15Seconds },
    { shortcut: PlaybackShortcutAction.Forward1Frame, handler: playback.seekForward1Frame },
    { shortcut: PlaybackShortcutAction.Forward1Second, handler: playback.seekForward1Second },
    { shortcut: PlaybackShortcutAction.Forward5Seconds, handler: playback.seekForward5Seconds },
    { shortcut: PlaybackShortcutAction.Forward15Seconds, handler: playback.seekForward15Seconds },
  ];
}

/** Paneles de los otros tipos de reproductor: ahi no aplican sus atajos. */
const ForeignComponentsByType: Readonly<Record<PlaybackKind, ComponentType[]>> = {
  [PlaybackKind.Annotation]: [ComponentType.CodingCanvas, ComponentType.CodingTimeline, ComponentType.ShowcaseCanvas, ComponentType.CaptureCanvas, ComponentType.CaptureTimeline],
  [PlaybackKind.Showcase]: [ComponentType.Canvas, ComponentType.AnnotationTimeline, ComponentType.CodingCanvas, ComponentType.CodingTimeline, ComponentType.CaptureCanvas, ComponentType.CaptureTimeline],
  [PlaybackKind.Coding]: [ComponentType.Canvas, ComponentType.AnnotationTimeline, ComponentType.ShowcaseCanvas, ComponentType.CaptureCanvas, ComponentType.CaptureTimeline],
  [PlaybackKind.Capture]: [ComponentType.Canvas, ComponentType.AnnotationTimeline, ComponentType.ShowcaseCanvas, ComponentType.CodingCanvas, ComponentType.CodingTimeline],
};

/**
 * En que paneles valen los atajos de un reproductor: todos menos el
 * organizer, el historial de exportaciones y los de otros reproductores.
 */
export function getPlaybackShortcutScopes(type: PlaybackKind): Scope[] {
  const blacklist = new Set<ComponentType>([ComponentType.Organizer, ComponentType.ExportHistory, ...ForeignComponentsByType[type]]);
  return Object.values(ComponentType).filter((v) => !blacklist.has(v));
}
