import { Injectable, signal } from '@angular/core';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { MediaType } from '../../models/database/media.model';
import { getAbsolutePath, type WorkspaceInfo } from '../../utils/workspace.utils';
import type { TimelineDocument } from '../database/timeline-database';
import { timelineRange } from './export-video.utils';

/** Ancho de las miniaturas de los timelines (el alto sigue al video). */
export const TimelineThumbnailWidth = 240;

/**
 * Miniaturas de los timelines: el primer cuadro visible del video, sacado
 * con FFmpeg y guardado en la caché de la app. Se piden a medida que se
 * muestran; la misma miniatura no se vuelve a sacar.
 */
@Injectable({ providedIn: 'root' })
export class TimelineThumbnailService {
  private readonly _urls = signal<ReadonlyMap<string, string>>(new Map());
  private readonly _pending = new Set<string>();

  /** Miniaturas listas, por clave (ver `key`). */
  readonly urls = this._urls.asReadonly();

  /** Clave de la miniatura: cambia si cambia el video o el recorte. */
  key(timeline: TimelineDocument): string | null {
    const media = timeline.medias.find((m) => m.type === MediaType.Video && m.video.filePath);
    if (!media) return null;
    return `${media.video.filePath}|${timelineRange(timeline).start + (media.video.fromTime ?? 0)}`;
  }

  /** URL de la miniatura (si ya está) y la pide si falta. */
  get(workspace: Pick<WorkspaceInfo, 'folderPath'>, timeline: TimelineDocument): string | null {
    const key = this.key(timeline);
    if (!key) return null;
    const url = this._urls().get(key);
    if (url) return url;
    if (!this._pending.has(key)) {
      this._pending.add(key);
      const media = timeline.medias.find((m) => m.type === MediaType.Video && m.video.filePath)!;
      const time = timelineRange(timeline).start + (media.video.fromTime ?? 0);
      invoke<string>('media_thumbnail', { path: getAbsolutePath(workspace, media.video), timeMs: time, width: TimelineThumbnailWidth })
        .then((path) => this._urls.update((map) => new Map(map).set(key, convertFileSrc(path))))
        // Si falla queda como pedida: no se reintenta en cada dibujo de la lista.
        .catch((error) => console.warn(`No se pudo sacar la miniatura de '${timeline.name}'`, error));
    }
    return null;
  }
}
