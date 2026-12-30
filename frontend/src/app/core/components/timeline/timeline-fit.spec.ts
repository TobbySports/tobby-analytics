import { fitRows } from './timeline-fit';

describe('fitRows', () => {
  it('conserva el alto si todo cabe', () => {
    expect(fitRows(32, 400, 1, 5)).toEqual({ rowPx: 32, extra: 0 });
  });

  it('con sitio para dos filas y media, las ajusta para que entren filas enteras', () => {
    for (let space = 100; space < 700; space++) {
      const { rowPx, extra } = fitRows(32, space, 3, 40);
      const rows = (space - extra) / rowPx - 3;
      if (space / 32 - 3 < 1) continue;
      expect(Number.isInteger(rows)).toBe(true);
      expect(rows).toBeGreaterThanOrEqual(1);
      expect(Math.abs(rowPx - 32)).toBeLessThanOrEqual(4);
      expect(extra).toBeLessThan(rowPx);
    }
  });
});
