import { describe, expect, it } from 'vitest';
import { trackedRanges } from './player-tracking-band.utils';

type File = Parameters<typeof trackedRanges>[0];
/** Jugadores seguidos del cuadro `from` al `to`, a 25 cuadros por segundo. */
const file = (...spans: [from: number, to: number][]): File => ({
  requestedStartMs: 1000, requestedEndMs: 9000, segmentStartMs: 0,
  tracks: { fps: 25, tracks: spans.map(([from, to]) => ({ frames: [{ frame: from }, { frame: to }] })) },
}) as unknown as File;

describe('tramos con jugadores seguidos', () => {
  it('une los que se tocan o casi, y deja aparte los que tienen un hueco de verdad', () => {
    expect(trackedRanges(file([50, 74], [80, 99], [150, 174]))).toEqual([{ startMs: 2000, endMs: 4000 }, { startMs: 6000, endMs: 7000 }]);
  });

  it('no cuenta lo que se siguió fuera del tramo pedido', () => {
    expect(trackedRanges(file([0, 10], [0, 249]))).toEqual([{ startMs: 1000, endMs: 9000 }]);
    expect(trackedRanges(file())).toEqual([]);
  });
});
