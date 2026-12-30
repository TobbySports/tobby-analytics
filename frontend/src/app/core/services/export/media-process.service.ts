import { Injectable } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

/** Estado de un proceso de FFmpeg (exportar o convertir). */
export type MediaProcessStatus = 'running' | 'finished' | 'canceled' | 'error';

/** Aviso que manda Rust (`media-process`). */
export interface MediaProcessEvent {
  id: string;
  status: MediaProcessStatus;
  /** 0..1 */
  progress: number;
  outputPath: string;
  message: string | null;
}

export const MediaProcessEventName = 'media-process';

/**
 * Procesos largos de FFmpeg que corren en Rust: los arranca quien los usa y
 * aca se reciben sus avisos de progreso y fin, y se cancelan.
 */
@Injectable({ providedIn: 'root' })
export class MediaProcessService {
  private readonly _watchers = new Map<string, (event: MediaProcessEvent) => void>();
  /** Los que arrancan: Rust todavía no tiene proceso que cancelar. `true` si ya se pidió. */
  private readonly _starting = new Map<string, boolean>();
  private _listening: Promise<UnlistenFn> | null = null;

  /**
   * Arranca un proceso (`start`) y espera a que termine. `onProgress` recibe
   * cada aviso mientras corre. Resuelve con el aviso final (terminado,
   * cancelado o con error); si no se pudo arrancar, rechaza.
   */
  async run(id: string, start: () => Promise<unknown>, onProgress: (event: MediaProcessEvent) => void = () => {}): Promise<MediaProcessEvent> {
    await this._listen();
    const done = new Promise<MediaProcessEvent>((resolve) => {
      this._watchers.set(id, (event) => {
        if (event.status === 'running') {
          onProgress(event);
          return;
        }
        this._watchers.delete(id);
        resolve(event);
      });
    });
    this._starting.set(id, false);
    try {
      await start();
    } catch (error) {
      this._watchers.delete(id);
      this._starting.delete(id);
      throw error;
    }
    const canceled = this._starting.get(id);
    this._starting.delete(id);
    if (canceled) await this.cancel(id);
    return done;
  }

  /** Si todavía está arrancando, se cancela en cuanto exista. */
  cancel(id: string): Promise<boolean> {
    if (this._starting.has(id)) this._starting.set(id, true);
    return invoke<boolean>('media_process_cancel', { id });
  }

  private _listen(): Promise<UnlistenFn> {
    this._listening ??= listen<MediaProcessEvent>(MediaProcessEventName, ({ payload }) => this._watchers.get(payload.id)?.(payload));
    return this._listening;
  }
}
