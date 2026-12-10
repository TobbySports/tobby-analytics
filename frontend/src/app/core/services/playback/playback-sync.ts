import { emit, listen } from '@tauri-apps/api/event';
import type { TimeCodeOptions } from '../../classes/time-code.class';
import { TimelineType } from '../../models/database/timeline.model';
import { generateObjectId } from '../../utils/object-id.utils';
import { PlaybackKind } from '../organizer/organizer-bridges';
import type { PlaybackTimes } from './playback.model';

// Con varias ventanas abiertas (ej. la de presentacion), cada una tiene su
// propio reproductor; estos mensajes los mantienen sincronizados. Llevan el
// tipo de timeline para que, por ejemplo, el reproductor de codificacion no
// reaccione a lo que pasa en uno de anotacion.

/** Cada mensaje dice de qué reproductor sale: el mismo en otra ventana (ej. la segunda pantalla) siempre lo atiende. */
export type PlaybackSyncMessage = { playbackId?: string } & (
  | { type: 'play'; timelineType: TimelineType | null; reverse: boolean }
  | { type: 'pause'; timelineType: TimelineType | null; sync: boolean; timeCode: TimeCodeOptions; timeCodeEnd: TimeCodeOptions }
  | { type: 'seek'; timelineType: TimelineType | null; timeCode: TimeCodeOptions; timeCodeEnd: TimeCodeOptions; isSeeking: boolean; force: boolean }
  | { type: 'times'; timelineType: TimelineType | null; timelineId: string | null; times: PlaybackTimes }
  | { type: 'speed'; timelineType: TimelineType | null; speed: number }
  | { type: 'delay'; timelineType: TimelineType | null; delay: number }
  | { type: 'use-timeline-time-code'; timelineType: TimelineType | null; value: boolean }
  | { type: 'mute'; timelineType: TimelineType | null; mute: boolean }
  | { type: 'can-navigate'; timelineType: TimelineType | null; canNavigate: boolean }
  | { type: 'element'; timelineType: TimelineType | null; direction: 'next' | 'previous' }
);

export interface PlaybackSyncChannel {
  publish(message: PlaybackSyncMessage): void;
  subscribe(callback: (message: PlaybackSyncMessage) => void): () => void;
}

/**
 * Si un reproductor de ese tipo atiende un mensaje de ese tipo de timeline:
 *   - sin tipo: todos;
 *   - presentacion: todos; captura: ninguno (tiene su propio reloj);
 *   - anotacion: todo menos codificacion; codificacion: solo codificacion.
 */
export function shouldProcessSyncMessage(playbackType: PlaybackKind, timelineType: TimelineType | null): boolean {
  if (!timelineType) {
    return true;
  }
  switch (playbackType) {
    case PlaybackKind.Showcase:
      return true;
    case PlaybackKind.Capture:
      return false;
    case PlaybackKind.Annotation:
      return timelineType !== TimelineType.Coding;
    case PlaybackKind.Coding:
      return timelineType === TimelineType.Coding;
  }
}

const PlaybackSyncEvent = 'tobby://playback-sync';

interface Envelope {
  origin: string;
  message: PlaybackSyncMessage;
}

/** Canal real: eventos de Tauri entre ventanas (se ignoran los propios). */
export class TauriPlaybackSyncChannel implements PlaybackSyncChannel {
  private readonly _origin = generateObjectId();

  publish(message: PlaybackSyncMessage): void {
    void emit(PlaybackSyncEvent, { origin: this._origin, message } satisfies Envelope).catch((error) => console.warn('No se pudo sincronizar el reproductor', error));
  }

  subscribe(callback: (message: PlaybackSyncMessage) => void): () => void {
    let unlisten: (() => void) | null = null;
    let closed = false;
    void listen<Envelope>(PlaybackSyncEvent, (event) => {
      if (event.payload.origin !== this._origin) {
        callback(event.payload.message);
      }
    }).then((fn) => {
      if (closed) {
        fn();
      } else {
        unlisten = fn;
      }
    });
    return () => {
      closed = true;
      unlisten?.();
    };
  }
}
