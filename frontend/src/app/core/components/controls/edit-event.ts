/**
 * Protocolo común de edición de los controles (como en Nexus): cada gesto
 * del usuario empieza (`start`), muestra el resultado en vivo (`preview`) y
 * termina guardando (`end`) o volviendo atrás (`cancel`). Quien escucha
 * previsualiza sin guardar y guarda una sola vez al terminar, así cada gesto
 * es un único paso de deshacer.
 */
export type EditPhase = 'start' | 'preview' | 'end' | 'cancel';

export interface EditEvent<T> {
  phase: EditPhase;
  /** En `start` y `cancel`, el valor de antes; en `preview` y `end`, el nuevo. */
  value: T;
}

/** Limita a [min, max] y redondea al paso/decimales del control. */
export function normalizeNumber(value: number, min: number, max: number, decimals: number | null): number {
  const clamped = Math.min(max, Math.max(min, value));
  return decimals === null ? clamped : Number(clamped.toFixed(decimals));
}

/** Cantidad de decimales que implica un paso (0.01 → 2). */
export function stepDecimals(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0;
  const text = String(step);
  if (text.includes('e-')) return Number(text.split('e-')[1]);
  return text.includes('.') ? text.split('.')[1].length : 0;
}

/** Color con transparencia de los controles: hex de 6 dígitos y opacidad 0–100. */
export interface ColorValue {
  color: string;
  opacity: number;
}

export interface PositionValue {
  x: number;
  y: number;
}

/** `#rrggbb` + opacidad → `rgba(...)` para dibujar la muestra. */
export function colorToCss({ color, opacity }: ColorValue): string {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16) || 0);
  return `rgba(${r}, ${g}, ${b}, ${Math.min(100, Math.max(0, opacity)) / 100})`;
}
