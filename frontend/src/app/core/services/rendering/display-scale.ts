/**
 * Tamaño del lienzo en píxeles de pantalla.
 *
 * Como la referencia (`_adjustSize`), el lienzo se dibuja con los píxeles reales de la
 * pantalla: con la escala de Windows al 150 %, un lienzo de 560 px de interfaz mide
 * 840 px. Si se dibujara a 560 y el navegador lo estirara, se vería borroso.
 */

/** Tope de la escala: más arriba (4K al 250 %) cuesta mucha GPU y casi no se nota. */
export const MaxCanvasDisplayScale = 2;

/** Escala del lienzo para un `devicePixelRatio` (1 si no es válido, con tope). */
export function canvasDisplayScale(devicePixelRatio: number): number {
  const ratio = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(MaxCanvasDisplayScale, ratio);
}

/**
 * Píxeles del lienzo para un tamaño de interfaz. Si se conoce el tamaño exacto en píxeles
 * de pantalla (`devicePixelContentBoxSize`) y la escala no tiene tope, se usa ese: evita
 * medio píxel de diferencia al redondear.
 */
export function canvasPixelSize(
  cssWidth: number,
  cssHeight: number,
  scale: number,
  devicePixels: { width: number; height: number } | null = null,
  devicePixelRatio = scale,
): { width: number; height: number } {
  if (devicePixels && devicePixels.width > 0 && devicePixels.height > 0 && scale === devicePixelRatio) {
    return { width: Math.round(devicePixels.width), height: Math.round(devicePixels.height) };
  }
  return { width: Math.max(1, Math.round(cssWidth * scale)), height: Math.max(1, Math.round(cssHeight * scale)) };
}
