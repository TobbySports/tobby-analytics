import type { Texture } from 'three';

/**
 * Las letras de troika van en una sola imagen para toda la app, la usen los motores que la usen.
 * Cada motor que la dibuja le deja un aviso (`dispose`) que three.js no quita al apagarlo: ese aviso
 * mantenía vivos el lienzo, el video y su memoria en la gráfica, unos 160 MB cada vez que se
 * cerraba y se reabría un proyecto.
 */
const sheets = new Set<Texture>();

/** Anota la imagen de letras que usa un texto ya armado. */
export function rememberGlyphSheet(text: object): void {
  const sheet = (text as { textRenderInfo?: { sdfTexture?: Texture } | null }).textRenderInfo?.sdfTexture;
  if (sheet) sheets.add(sheet);
}

/** Al apagar un motor: suelta las letras de la gráfica. Los que siguen abiertos las suben otra vez en su próximo cuadro. */
export function releaseGlyphSheets(): void {
  sheets.forEach((sheet) => sheet.dispose());
}
