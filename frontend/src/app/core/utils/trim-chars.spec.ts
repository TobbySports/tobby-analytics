import { describe, expect, it } from 'vitest';
import { sanitizeFilename } from '../libs/sanitize-filename';
import { trimChars, trimEndChars, trimStartChars } from './trim-chars.utils';
import { zoomPercentageLevels } from './zoom-levels.utils';

describe('recortar caracteres sin expresiones regulares', () => {
  it('quita sólo los caracteres pedidos al principio, al final o en ambos lados', () => {
    expect(trimEndChars('C:\\videos\\//', '\\/')).toBe('C:\\videos');
    expect(trimEndChars('nombre. . ', '. ')).toBe('nombre');
    expect(trimEndChars('mkv\0\0', '\0')).toBe('mkv');
    expect(trimStartChars('--a-b--', '-')).toBe('a-b--');
    expect(trimChars('--a-b--', '-')).toBe('a-b');
    expect(trimChars('----', '-')).toBe('');
    expect(trimEndChars('', '/')).toBe('');
  });

  it('es lineal con textos largos que casi coinciden', () => {
    const start = performance.now();
    trimEndChars(`${'. '.repeat(100_000)}x`, '. ');
    trimChars(`${'-'.repeat(100_000)}a${'-'.repeat(100_000)}`, '-');
    expect(performance.now() - start).toBeLessThan(200);
  });

  it('sanitizeFilename reemplaza el tramo final de puntos y espacios como antes', () => {
    expect(sanitizeFilename('nombre. .')).toBe('nombre');
    expect(sanitizeFilename('nombre. .', { replacement: '_' })).toBe('nombre_');
    expect(sanitizeFilename('nombre.mp4')).toBe('nombre.mp4');
  });
});

describe('niveles de zoom', () => {
  const values = (min: number, max: number, current: number) => zoomPercentageLevels(min, max, current).map((level) => level.value);

  it('empieza en el mínimo y sigue desde el entero siguiente', () => {
    expect(values(0.5, 3, 1)).toEqual([0.5, 1, 2, 3]);
    expect(values(1, 4, 2)).toEqual([1, 2, 3, 4]);
    expect(values(0.25, 2.5, 1)).toEqual([0.25, 1, 2, 2.5]);
  });

  it('marca el zoom actual y lo añade si no es un paso', () => {
    const levels = zoomPercentageLevels(0.5, 3, 1.5);
    expect(levels.map((level) => level.value)).toEqual([0.5, 1, 1.5, 2, 3]);
    expect(levels.find((level) => level.value === 1.5)?.invalid).toBe(true);
  });

  it('con un mínimo mayor que el máximo sólo quedan el máximo y el actual', () => {
    expect(values(5, 3, 4)).toEqual([3, 4]);
  });
});
