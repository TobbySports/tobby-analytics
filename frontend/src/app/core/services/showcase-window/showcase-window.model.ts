import type { SecondScreenState } from '../second-screen/second-screen.model';

// Ventana del Showcase (como el «Panel de Showcase» de la referencia, que abre su
// propia ventana): la misma app en modo presentación, con el reproductor
// sincronizado con la principal. Por aquí viajan la secuencia, sus dibujos y la
// lista de clips; desde la ventana vuelven los pedidos de abrir un clip o una carpeta.

/** Etiqueta de la ventana de Tauri (la nombra la capacidad que le da permisos). */
export const ShowcaseWindowLabel = 'showcase';

/** Parámetro de la URL con el que arranca la ventana. */
export const ShowcaseViewParam = 'showcase';

export const ShowcaseWindowEvents = {
  /** De la ventana a la principal: ya escucha, mandame todo. */
  ready: 'tobby://showcase/ready',
  /** De la principal a la ventana: secuencia, dibujos y lista de clips. */
  state: 'tobby://showcase/state',
  /** De la ventana a la principal: abrir un clip o moverse por las carpetas. */
  command: 'tobby://showcase/command',
} as const;

/** Un elemento de la lista de clips del Showcase. */
export interface ShowcaseListItem {
  id: string;
  name: string;
  kind: 'folder' | 'timeline';
  /** Secuencia de codificación (se marca en morado). */
  coding: boolean;
  /** Miniatura lista (URL), o `null` mientras se saca. */
  thumbnail: string | null;
}

/** La carpeta abierta en la lista. */
export interface ShowcaseListState {
  items: ShowcaseListItem[];
  /** Se puede subir a la carpeta anterior. */
  hasParent: boolean;
}

export const EmptyShowcaseList: ShowcaseListState = { items: [], hasParent: false };

/** Lo que se le manda a la ventana. */
export interface ShowcaseWindowState extends SecondScreenState {
  list: ShowcaseListState;
}

/** Pedidos de la ventana a la principal. */
export type ShowcaseWindowCommand = { type: 'open'; id: string } | { type: 'enter'; id: string } | { type: 'up' };

/** La URL de la ventana: la misma app en modo Showcase. */
export function showcaseWindowUrl(playbackId: string): string {
  return `index.html?view=${ShowcaseViewParam}&playback=${encodeURIComponent(playbackId)}`;
}

/** Si esta ventana es la del Showcase, el reproductor que sigue. */
export function showcaseWindowPlaybackId(search: string): string | null {
  const params = new URLSearchParams(search);
  return params.get('view') === ShowcaseViewParam ? params.get('playback') : null;
}
