import { describe, expect, it } from 'vitest';
import { mediaChunks, mediaTimeAt, normalizePauses, pauseAt, timelineTimeAt, totalPauseMs } from './pauses';

describe('pausas de la secuencia', () => {
  const pauses = normalizePauses([{ start: 10_000, end: 15_000 }, { start: 2000, end: 3000 }]);

  it('ordena y une las que se pisan', () => {
    expect(normalizePauses([{ start: 5, end: 10 }, { start: 0, end: 6 }, { start: 20, end: 20 }])).toEqual([{ start: 0, end: 10 }]);
    expect(totalPauseMs(pauses)).toBe(6000);
  });

  it('el video queda quieto en la pausa y después se corre lo que duró', () => {
    expect(mediaTimeAt(1000, pauses)).toBe(1000);
    expect(mediaTimeAt(2000, pauses)).toBe(2000);
    expect(mediaTimeAt(2999, pauses)).toBe(2000);
    expect(mediaTimeAt(3000, pauses)).toBe(2000);
    expect(mediaTimeAt(9000, pauses)).toBe(8000);
    expect(mediaTimeAt(12_000, pauses)).toBe(9000);
    expect(mediaTimeAt(20_000, pauses)).toBe(14_000);
    expect(pauseAt(2500, pauses)).toEqual({ start: 2000, end: 3000 });
    expect(pauseAt(3000, pauses)).toBeNull();
  });

  it('de un tiempo del video vuelve al primer momento de la secuencia que lo muestra', () => {
    expect(timelineTimeAt(1000, pauses)).toBe(1000);
    // El cuadro donde empieza la pausa ya se ve al comienzo de la pausa.
    expect(timelineTimeAt(2000, pauses)).toBe(2000);
    expect(timelineTimeAt(8000, pauses)).toBe(9000);
    expect(timelineTimeAt(14_000, pauses)).toBe(20_000);
    for (const media of [0, 1500, 2000, 2500, 9000, 9500, 12_345]) expect(mediaTimeAt(timelineTimeAt(media, pauses), pauses)).toBe(media);
  });

  it('arma los tramos del archivo con el congelado de cada pausa', () => {
    expect(mediaChunks(0, 20_000, pauses)).toEqual([
      { mediaStart: 0, mediaEnd: 2000, padBefore: 0, padAfter: 1000 },
      { mediaStart: 2000, mediaEnd: 9000, padBefore: 0, padAfter: 5000 },
      { mediaStart: 9000, mediaEnd: 14_000, padBefore: 0, padAfter: 0 },
    ]);
    // Empieza dentro de una pausa y termina dentro de otra.
    expect(mediaChunks(2500, 12_000, pauses)).toEqual([
      { mediaStart: 2000, mediaEnd: 9000, padBefore: 500, padAfter: 2000 },
    ]);
    // Sin pausas: un solo tramo.
    expect(mediaChunks(0, 5000, [])).toEqual([{ mediaStart: 0, mediaEnd: 5000, padBefore: 0, padAfter: 0 }]);
    // Todo en pausa: un cuadro estirado.
    expect(mediaChunks(10_000, 12_000, pauses, 40)).toEqual([{ mediaStart: 9000, mediaEnd: 9040, padBefore: 0, padAfter: 1960 }]);
  });

  it('la duración exportada es la misma que la de la secuencia', () => {
    for (const [start, end] of [[0, 20_000], [2500, 12_000], [1000, 2500]] as const) {
      const length = mediaChunks(start, end, pauses).reduce((sum, c) => sum + c.mediaEnd - c.mediaStart + c.padBefore + c.padAfter, 0);
      expect(length).toBe(end - start);
    }
  });
});
