import type { AnnotationDocument } from '../database/annotation-database';
import type { TimelineDocument } from '../database/timeline-database';

// Segunda pantalla (como la referencia, «Abrir Segunda Pantalla»): otra ventana
// que sólo dibuja el lienzo de la secuencia abierta, sincronizada con la
// principal. El reproductor se sincroniza por el canal de siempre
// (playback-sync); por aquí viaja lo que se dibuja: la secuencia y sus dibujos.

/** Etiqueta de la ventana de Tauri (la nombra la capacidad que le da permisos). */
export const SecondScreenWindowLabel = 'second-screen';

/** Parámetro de la URL con el que arranca la ventana. */
export const SecondScreenViewParam = 'second-screen';

export const SecondScreenEvents = {
  /** De la segunda pantalla a la principal: ya escucha, mandame todo. */
  ready: 'tobby://second-screen/ready',
  /** De la principal a la segunda: lo que hay que dibujar. */
  state: 'tobby://second-screen/state',
  /** De la segunda a la principal: dibujos editados allí (los guarda la principal). */
  save: 'tobby://second-screen/save',
  /** De la segunda a la principal: deshacer / rehacer. */
  history: 'tobby://second-screen/history',
} as const;

export type SecondScreenHistoryAction = 'undo' | 'redo';

/** Lo que dibuja la segunda pantalla. */
export interface SecondScreenState {
  /** Reproductor que sigue (el mismo id en las dos ventanas). */
  playbackId: string;
  workspace: { id: string; name: string; path: string } | null;
  timeline: TimelineDocument | null;
  /** Dibujos y pausas de la secuencia. */
  annotations: AnnotationDocument[];
}

/** La URL de la ventana: la misma app en modo «solo lienzo». */
export function secondScreenUrl(playbackId: string): string {
  return `index.html?view=${SecondScreenViewParam}&playback=${encodeURIComponent(playbackId)}`;
}

/** Si esta ventana es la segunda pantalla, el reproductor que sigue. */
export function secondScreenPlaybackId(search: string): string | null {
  const params = new URLSearchParams(search);
  return params.get('view') === SecondScreenViewParam ? params.get('playback') : null;
}
