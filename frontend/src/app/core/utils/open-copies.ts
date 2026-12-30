import { signal } from '@angular/core';

/**
 * Dos copias de un proyecto comparten los identificadores de sus videos. Lo que se analiza se guarda
 * por carpeta y video, y quien pregunta solo por el video recibe lo de la copia abierta: antes, un
 * análisis empezado en una copia aparecía en la otra.
 */
export class OpenCopies {
  private readonly _open = signal<ReadonlyMap<string, string>>(new Map());

  /** Identificador de ese video en ese proyecto. */
  key(folderPath: string, mediaId: string): string {
    return `${folderPath}|${mediaId}`;
  }

  /** El video que se está usando es el de esa copia. */
  open(folderPath: string, mediaId: string): string {
    const key = this.key(folderPath, mediaId);
    if (this._open().get(mediaId) !== key) this._open.update((open) => new Map(open).set(mediaId, key));
    return key;
  }

  /** Como `open`, si todavía no se abrió ninguna copia de ese video. */
  openFirst(folderPath: string, mediaId: string): void {
    if (!this._open().has(mediaId)) this.open(folderPath, mediaId);
  }

  /** El identificador completo de un video: el que ya venga completo o el de la copia abierta. */
  resolve(id: string): string {
    return id.includes('|') ? id : (this._open().get(id) ?? id);
  }

  isOpen(key: string): boolean {
    return this._open().get(mediaIdOf(key)) === key;
  }
}

/** El video, sin la carpeta de su proyecto. */
export function mediaIdOf(key: string): string {
  return key.slice(key.lastIndexOf('|') + 1);
}
