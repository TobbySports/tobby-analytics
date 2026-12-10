/** Una opción del desplegable de zoom: `value` es la escala (1 = 100 %). */
export interface ZoomLevel {
  id: string;
  label: string;
  value: number;
  /** El zoom actual cuando no es uno de los pasos (se muestra pero no se elige). */
  invalid?: boolean;
}

const percent = (value: number) => `${Math.round(value * 1000) / 10}%`;

/**
 * Pasos del desplegable de zoom, como la referencia (createZoomPercentageLevels):
 * el mínimo, luego cada 100 % entero hasta el máximo, el máximo y el zoom actual.
 */
export function zoomPercentageLevels(minZoom: number, maxZoom: number, currentZoom: number): ZoomLevel[] {
  const levels: ZoomLevel[] = [];
  const level = (value: number): ZoomLevel => ({ id: value.toString(), label: percent(value), value });
  if (minZoom <= maxZoom) {
    levels.push(level(minZoom));
    // Después del mínimo se sigue desde el entero siguiente (100 %, 200 %...).
    const next = Number.isInteger(minZoom) ? minZoom + 1 : Math.ceil(minZoom);
    for (let value = next; value <= maxZoom; value += 1) levels.push(level(value));
  }
  if (!levels.some((v) => v.value === maxZoom)) levels.push({ id: maxZoom.toString(), label: percent(maxZoom), value: maxZoom });
  const current = levels.find((v) => v.value === currentZoom);
  if (current) current.invalid = true;
  else levels.push({ id: currentZoom.toString(), label: percent(currentZoom), value: currentZoom, invalid: true });
  return levels.sort((a, b) => a.value - b.value);
}

/** Factores de resolución del reproductor, como la referencia. */
export const ResolutionFactorOptions: readonly { label: string; value: number }[] = [
  { label: 'Full', value: 1.0 },
  { label: '3/4', value: 0.75 },
  { label: '2/3', value: 0.66 },
  { label: '1/2', value: 0.5 },
  { label: '1/3', value: 0.33 },
  { label: '1/4', value: 0.25 },
  { label: '1/8', value: 0.125 },
  { label: '1/16', value: 0.0625 },
];
