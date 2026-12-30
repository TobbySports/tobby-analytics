/** Cuánto puede encoger o crecer una fila para que entre un número entero de ellas. */
const FitRowPx = 4;

/**
 * Alto de fila con el que, al desplazar, se ven filas enteras entre lo que queda fijo (`space` es el
 * sitio de las filas y de lo fijo que mide lo mismo que ellas: `fixed` filas más). `extra` son los píxeles que
 * sobran. Si todo cabe, la fila conserva su alto.
 */
export function fitRows(rowPx: number, space: number, fixed: number, rows: number): { rowPx: number; extra: number } {
  const room = space / rowPx - fixed;
  if (rows <= room || room < 1) return { rowPx, extra: 0 };
  const shown = Math.max(1, Math.round(room));
  const size = Math.max(rowPx - FitRowPx, Math.min(rowPx + FitRowPx, Math.floor(space / (shown + fixed))));
  // Si ni así entran, se muestra una fila menos y sobra ese hueco.
  return { rowPx: size, extra: (space - fixed * size) % size };
}
