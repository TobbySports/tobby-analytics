import { emit, listen } from '@tauri-apps/api/event';
import { LocalStorageType } from '../../../models/local-storage/local-storage.model';
import type { LocalStorageWindowChannel } from './reactive-local-storage';

const EVENT_NAME = 'local-storage-changed';

interface LocalStorageEvent {
  id: LocalStorageType;
  data: unknown;
}

/** Sincroniza los stores entre ventanas con eventos de Tauri. */
export class TauriLocalStorageWindowChannel implements LocalStorageWindowChannel {
  publish(id: LocalStorageType, data: unknown): void {
    void emit(EVENT_NAME, { id, data } satisfies LocalStorageEvent).catch(() => {
      // Sin runtime de Tauri (tests, navegador) no hay otras ventanas.
    });
  }

  subscribe(callback: (id: LocalStorageType, data: unknown) => void): () => void {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void listen<LocalStorageEvent>(EVENT_NAME, (event) => callback(event.payload.id, event.payload.data))
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }
}
