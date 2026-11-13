import { PlaybackKind } from '../organizer/organizer-bridges';

// Un reproductor ("playback") lleva el reloj de un timeline: tiempo actual,
// zona enfocada (inicio/fin recortados), velocidad, reproduccion hacia
// adelante o atras. Los videos, el canvas y la linea de tiempo lo siguen.

/** Tipo de reproductor; es el mismo que usa el organizer. */
export { PlaybackKind as PlaybackType };

/** Reproductores principales (uno por tipo); los demas son previsualizaciones. */
export const PlaybackIds = {
  mainAnnotation: 'main-playback-annotation',
  mainCoding: 'main-playback-coding',
  mainCapture: 'main-playback-capture',
  mainShowcase: 'main-playback-showcase',
} as const;

export const MainPlaybackIdByType: Readonly<Record<PlaybackKind, string>> = {
  [PlaybackKind.Annotation]: PlaybackIds.mainAnnotation,
  [PlaybackKind.Coding]: PlaybackIds.mainCoding,
  [PlaybackKind.Capture]: PlaybackIds.mainCapture,
  [PlaybackKind.Showcase]: PlaybackIds.mainShowcase,
};

export function isMainPlaybackId(id: string): boolean {
  return Object.values(PlaybackIds).includes(id as (typeof PlaybackIds)[keyof typeof PlaybackIds]);
}

export interface SpeedFactorOption {
  label: string;
  value: number;
}

const speed = (value: number): SpeedFactorOption => ({ label: `${value}x`, value });

/** Velocidades del selector y de "avance rapido" (cada pulsacion sube un paso). */
export const SpeedFactorOptions: readonly SpeedFactorOption[] = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 10, 12, 16, 24, 32].map(speed);
/** Version corta para menus chicos. */
export const SpeedFactorOptionsReduced: readonly SpeedFactorOption[] = SpeedFactorOptions.filter((v) => v.value <= 2);

export const MinSpeedFactor = 0.25;
/** Fps que se usan cuando no hay timeline. */
export const DefaultPlaybackFps = 25.0;
/** Cada cuanto se actualiza el reproductor (60 veces por segundo). */
export const PlaybackRefreshRate = 1000 / 60.0;
/**
 * Margen para el intervalo real de `requestAnimationFrame`, que en pantallas de
 * 60 Hz llega a 16,6 ms (apenas menos que 1000/60). Sin margen se saltaba un
 * tick de cada dos: el lienzo dibujaba a ~30 Hz y se perdían cuadros del video.
 */
export const PlaybackRefreshTolerance = 2;
/** Si un "play con seek" no recibe la confirmacion del video, arranca igual. */
export const PlayAfterSeekTimeout = 1000;

/** Tiempos del timeline tal como llegan (ms). */
export interface PlaybackTimes {
  start: number;
  startOffset: number;
  end: number;
  endOffset: number;
  fps: number;
  length: number;
}

export interface PlaybackTimeCodeState<TC> {
  timeCode: TC;
  timeCodeEnd: TC;
  timeCodeStartFocus: TC;
  timeCodeEndFocus: TC;
}

export interface PlaybackSeekEvent<TC> {
  timeCode: TC;
  previousTimeCode: TC;
  timeCodeEnd: TC;
  isSeeking: boolean;
  wasSeeking: boolean;
  force: boolean;
}

export interface PlaybackUpdateEvent<TC> {
  timeCode: TC;
  timeCodeEnd: TC;
  /** Tiempo acumulado del reloj (ms), siga o no reproduciendo. */
  at: number;
}
