import { describe, expect, it } from 'vitest';
import { describeError, errorText, plainLine } from './describe-error';

describe('errores en palabras', () => {
  it('dice qué hacer y conserva el texto original como detalle', () => {
    const cases: [unknown, string][] = [
      ['io: Acceso denegado. (os error 5)', 'permisos'],
      [new Error('sqlite: database or disk is full'), 'espacio'],
      ['The process cannot access the file because it is being used by another process. (os error 32)', 'Otro programa'],
      ['El sistema no puede encontrar el archivo especificado. (os error 2)', 'No se encuentra'],
      ['No connection could be made (os error 10061)', 'respuesta'],
    ];
    for (const [error, expected] of cases) {
      const { text, detail } = describeError(error);
      expect(text, String(error)).toContain(expected);
      expect(detail).toBeTruthy();
    }
  });

  it('los fallos internos no enseñan jerga; los mensajes de Tobby quedan como están', () => {
    expect(describeError(new TypeError("Cannot read properties of undefined (reading 'x')"))).toEqual({
      text: expect.stringContaining('Algo falló dentro de Tobby'), detail: "TypeError: Cannot read properties of undefined (reading 'x')",
    });
    expect(describeError('Error: la fuente ya está abierta')).toEqual({ text: 'La fuente ya está abierta', detail: null });
    expect(errorText(new Error('Selecciona al menos dos dibujos'))).toBe('Selecciona al menos dos dibujos');
    expect(errorText(null)).toContain('Algo falló');
  });

  it('conserva lo que se intentaba y explica el motivo', () => {
    expect(describeError('No se pudo abrir la cámara: Acceso denegado. (os error 5)')).toEqual({
      text: 'No se pudo abrir la cámara. Windows no deja usar ese archivo o carpeta. Revisa sus permisos o elige otra carpeta.', detail: 'Acceso denegado. (os error 5)',
    });
    expect(errorText('No se pudo compartir el video: la sala no quedó abierta')).toBe('No se pudo compartir el video: la sala no quedó abierta');
  });

  it('una línea de aviso solo cambia si era del sistema', () => {
    expect(plainLine('notifications.ioError.description')).toBe('notifications.ioError.description');
    expect(plainLine('partido.mp4')).toBe('partido.mp4');
    expect(plainLine('io: Acceso denegado. (os error 5)')).toContain('permisos');
  });
});
