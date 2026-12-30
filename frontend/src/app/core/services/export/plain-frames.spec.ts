import { describe, expect, it } from 'vitest';
import type { AnnotationDocument } from '../database/annotation-database';
import { fillsOutput } from './export-frame-renderer';
import { annotationsInRange, plainFrameRuns } from './plain-frames';

const drawing = (startTime: number, endTime: number) => ({ startTime, endTime }) as AnnotationDocument;

describe('annotationsInRange', () => {
  it('conserva grupos, margen y tiempos dudosos en el orden original', () => {
    const items = [0, 1000, 0, 2040, NaN, 2041, 0].map((t, i) => ({
      ...drawing(t, t), _id: String(i), parentId: i === 1 || i === 2 ? '0' : null,
    }));
    expect(annotationsInRange(items, 1000, 2000, 50)).toEqual(items.slice(0, 5));
  });
});

describe('plainFrameRuns', () => {
  it('sin dibujos, todo el video va directo', () => {
    expect(plainFrameRuns([], 60_000, 500, 50)).toEqual([{ first: 0, count: 500, mediaTime: 60_000 }]);
  });

  it('dibuja los cuadros del dibujo con un margen y pasa directo el resto', () => {
    // De 4 a 5 s (cuadros 200 a 250) en 10 s a 50 cps.
    const runs = plainFrameRuns([drawing(64_000, 65_000)], 60_000, 500, 50);
    expect(runs).toEqual([{ first: 0, count: 198, mediaTime: 60_000 }, { first: 253, count: 247, mediaTime: 65_060 }]);
  });

  it('un hueco corto entre dibujos se dibuja; los de fuera del rango no cuentan', () => {
    expect(plainFrameRuns([drawing(60_000, 64_000), drawing(65_000, 70_000)], 60_000, 500, 50)).toEqual([]);
    expect(plainFrameRuns([drawing(0, 59_000), drawing(80_000, 90_000)], 60_000, 500, 50)).toHaveLength(1);
  });

  it('un dibujo sin tiempos obliga a dibujar todo', () => {
    expect(plainFrameRuns([{} as AnnotationDocument], 0, 500, 50)).toEqual([]);
  });

  it('las pausas se dibujan y después el video sigue donde estaba', () => {
    const runs = plainFrameRuns([], 0, 500, 50, [{ start: 4000, end: 6000 }]);
    expect(runs[0]).toMatchObject({ first: 0, mediaTime: 0 });
    expect(runs[0].count).toBeGreaterThanOrEqual(200);
    expect(runs[0].count).toBeLessThanOrEqual(201);
    const last = runs[runs.length - 1];
    expect(last.first + last.count).toBe(500);
    expect(last.mediaTime).toBeCloseTo(last.first * 20 - 2000, 6);
  });
});

describe('fillsOutput', () => {
  it('solo va directo el video derecho y con la forma de la salida', () => {
    expect(fillsOutput({ width: 1920, height: 1080, rotation: 0 }, 1280, 720)).toBe(true);
    expect(fillsOutput({ width: 1280, height: 720 }, 1920, 1080)).toBe(true);
    expect(fillsOutput({ width: 1280, height: 720, rotation: 180 }, 1280, 720)).toBe(false);
    expect(fillsOutput({ width: 1440, height: 1080 }, 1920, 1080)).toBe(false);
  });
});
