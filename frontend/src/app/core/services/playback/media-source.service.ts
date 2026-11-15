import { Injectable } from '@angular/core';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import type { TimelineMedia } from '../../models/database/media.model';
import { MediaType } from '../../models/database/media.model';
import { getAbsolutePath, WorkspaceInfo } from '../../utils/workspace.utils';

/**
 * URL para que un `<video>` lea el archivo de un media. Rust habilita solo
 * ese archivo (`allow_media_file`) y la vista lo pide por el protocolo de
 * assets de Tauri. Se cachea por ruta: habilitar dos veces no hace falta.
 */
@Injectable({ providedIn: 'root' })
export class MediaSourceService {
  private readonly _urls = new Map<string, Promise<string>>();

  /** `null` si el media no tiene archivo (slides, pizarras) o ya no existe. */
  async getMediaUrl(workspace: Pick<WorkspaceInfo, 'folderPath'>, media: TimelineMedia): Promise<string | null> {
    if (media.type !== MediaType.Video || !media.video.filePath || media.video.exists === false) {
      return null;
    }
    return this.getFileUrl(getAbsolutePath(workspace, media.video));
  }

  getFileUrl(path: string): Promise<string> {
    let url = this._urls.get(path);
    if (!url) {
      url = invoke('allow_media_file', { path }).then(() => convertFileSrc(path));
      // Si falla (ej. se borro el archivo) se puede volver a intentar.
      url.catch(() => this._urls.delete(path));
      this._urls.set(path, url);
    }
    return url;
  }
}
