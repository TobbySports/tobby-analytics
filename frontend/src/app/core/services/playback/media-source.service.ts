import { Injectable, signal } from '@angular/core';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import type { TimelineMedia } from '../../models/database/media.model';
import { MediaType } from '../../models/database/media.model';
import { getAbsolutePath, WorkspaceInfo } from '../../utils/workspace.utils';

const ImageFile = /\.(png|jpe?g|gif|webp|apng|bmp|svg)$/i;

/**
 * URL para que un `<video>` lea el archivo de un media. Rust habilita solo
 * ese archivo (`allow_media_file`) y la vista lo pide por el protocolo de
 * assets de Tauri. Se cachea por ruta: habilitar dos veces no hace falta.
 *
 * Las imágenes llevan además su fecha: con la misma dirección, el navegador ni
 * vuelve a pedirlas, y un logo reemplazado con el mismo nombre seguía saliendo
 * viejo. Al volver a la ventana se revisa si alguna cambió (`changedImages`).
 */
@Injectable({ providedIn: 'root' })
export class MediaSourceService {
  private readonly _urls = new Map<string, Promise<string>>();
  /** Fecha (ms) con que se entregó cada imagen. */
  private readonly _images = new Map<string, number | null>();
  private readonly _changedImages = signal<ReadonlySet<string>>(new Set());
  /** Rutas de las imágenes que cambiaron en el disco desde que se entregaron (las de la última revisión). */
  readonly changedImages = this._changedImages.asReadonly();

  constructor() {
    globalThis.addEventListener?.('focus', () => void this.checkImages());
  }

  /** `null` si el media no tiene archivo (slides, pizarras) o ya no existe. */
  async getMediaUrl(workspace: Pick<WorkspaceInfo, 'folderPath'>, media: TimelineMedia): Promise<string | null> {
    if (media.type !== MediaType.Video || !media.video.filePath || media.video.exists === false) {
      return null;
    }
    return this.getFileUrl(getAbsolutePath(workspace, media.video));
  }

  /** Vuelve a mirar la fecha de las imágenes entregadas y avisa de las que cambiaron. */
  async checkImages(): Promise<void> {
    const changed = new Set<string>();
    for (const [path, before] of [...this._images]) {
      // Si la están guardando o ya no está, se queda la que hay.
      const now = await invoke<number | null>('allow_media_file', { path }).catch(() => before);
      if (now === before) continue;
      this._images.set(path, now);
      changed.add(path);
    }
    if (changed.size) this._changedImages.set(changed);
  }

  getFileUrl(path: string): Promise<string> {
    if (ImageFile.test(path)) return this._imageUrl(path);
    let url = this._urls.get(path);
    if (!url) {
      url = invoke('allow_media_file', { path }).then(() => convertFileSrc(path));
      // Si falla (ej. se borro el archivo) se puede volver a intentar.
      url.catch(() => this._urls.delete(path));
      this._urls.set(path, url);
    }
    return url;
  }

  private async _imageUrl(path: string): Promise<string> {
    const modified = (await invoke<number | null>('allow_media_file', { path })) ?? null;
    this._images.set(path, modified);
    const url = convertFileSrc(path);
    return modified === null ? url : `${url}?v=${modified}`;
  }
}
