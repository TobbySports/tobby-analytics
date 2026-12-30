import { describe, expect, it } from 'vitest';
import { barTone } from './timeline-bar-tone';

function luminance(color: string): number {
  const [r, g, b] = color.match(/\d+/g)!.map((v) => (+v / 255 <= 0.04045 ? +v / 255 / 12.92 : ((+v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe('color de las barras de la línea de tiempo', () => {
  it('el nombre, en blanco, se lee sobre cualquier color (4,5:1)', () => {
    for (const color of ['#ffffff', '#ffff00', '#00ff00', '#ffe60a', '#ee7b61', '#5beda6', '#000000', '#cc0000', '#1010ff', '#663399'])
      expect(1.05 / (luminance(barTone(color).fill) + 0.05), color).toBeGreaterThanOrEqual(4.5);
  });

  it('la barra elegida se distingue del fondo aunque su color sea casi negro, y colores distintos siguen siendo distintos', () => {
    expect(luminance(barTone('#050505').bright)).toBeGreaterThan(0.13);
    expect(barTone('#cc0000').fill).not.toBe(barTone('#0000cc').fill);
  });
});
