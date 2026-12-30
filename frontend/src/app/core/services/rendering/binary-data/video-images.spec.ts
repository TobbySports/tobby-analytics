import { describe, expect, it } from 'vitest';
import { trackBoxAt, indexTracks, type PlayerTrackingFile } from '../../automated-tracking-data.service';
import { VideoImages } from './video-images';

describe('VideoImages', () => {
  it('da el cuadro que se ve en cada instante, también con horas redondeadas', () => {
    const images = new VideoImages(1_000, [30_000, 1_001]);
    // 29,97 por segundo: los cuadros empiezan en 1000, 1033,37, 1066,73…
    expect([1_000, 1_033, 1_033.367, 1_060, 1_067].map((ms) => images.frameAt(ms))).toEqual([0, 1, 1, 1, 2]);
  });

  it('cuenta imágenes nuevas y encuentra los cortes', () => {
    const images = new VideoImages(0, [50, 1], '01012');
    expect(images.newBetween(0, 3)).toBe(1);
    expect(images.newBetween(0, 6)).toBe(4);
    expect([images.cutBetween(0, 3), images.cutBetween(3, 4), images.cutBetween(4, 8)]).toEqual([false, true, false]);
  });

  it('las cajas de los jugadores no avanzan mientras el video repite la imagen', () => {
    const box = (x: number) => ({ x1: x, y1: 0, x2: x + 10, y2: 20 });
    const file = {
      segmentStartMs: 0,
      tracks: { fps: 12.5, width: 100, height: 100, tracks: [{ id: 1, role: 'team0', frames: [{ frame: 0, bbox: box(0) }, { frame: 1, bbox: box(8) }], review: [] }], stats: {} },
    } as unknown as PlayerTrackingFile;
    const [track] = indexTracks(file);
    const left = (images: VideoImages | null) => [0, 20, 40, 60, 80].map((ms) => Math.round(trackBoxAt(file, track, ms / 1000, images)!.u1 * 100));
    expect(left(null)).toEqual([0, 2, 4, 6, 8]);
    expect(left(new VideoImages(0, [50, 1], '01010'))).toEqual([0, 0, 4, 4, 8]);
  });
});
