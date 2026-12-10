import { addPlayer, applyFollow, emptyTrackingFile, setPlayerBox, type PlayerFollowFile } from './player-follow-merge';

const box = (x: number) => ({ x1: x, y1: 100, x2: x + 10, y2: 130 });

describe('player-follow-merge', () => {
  it('crea un jugador en un resultado vacío y corre el inicio si el clic es antes', () => {
    const file = emptyTrackingFile('v.mp4', 10_000, 20_000, 1920, 1080);
    const a = addPlayer(file, 12, box(0));
    expect(a).toBe(1);
    expect(file.tracks.tracks[0].frames[0].frame).toBe(25);
    const b = addPlayer(file, 9.6, box(50));
    expect(b).toBe(2);
    // 9,6 s queda 5 cuadros antes del inicio: todo se corre 5.
    expect(file.segmentStartMs).toBeCloseTo(9_600);
    expect(file.tracks.tracks[0].frames[0].frame).toBe(30);
    expect(file.tracks.tracks[1].frames[0].frame).toBe(0);
  });

  it('reemplaza el tramo seguido, rellena huecos cortos y marca la duda', () => {
    const file = emptyTrackingFile('v.mp4', 0, 60_000, 1920, 1080);
    addPlayer(file, 0, box(0));
    // Cajas viejas que se deben reemplazar entre 1,0 y 1,4 s, y una después que se conserva.
    const t = file.tracks.tracks[0];
    t.frames.push({ frame: 13, bbox: box(999), interpolated: false }, { frame: 30, bbox: box(777), interpolated: false });
    const follow: PlayerFollowFile = {
      fps: 12.5, width: 1920, height: 1080, startSeconds: 0.8,
      players: [{ id: 1, frames: [{ seconds: 0.8, bbox: box(10) }, { seconds: 0.88, bbox: box(11) }, { seconds: 1.12, bbox: box(14) }] }],
      stops: [{ id: 1, seconds: 1.36, reason: 'duda' }],
    };
    const followed = applyFollow(file, follow);
    expect(followed.get(1)).toBeCloseTo(0.32);
    const frames = new Map(t.frames.map((f) => [f.frame, f]));
    expect(frames.get(12)?.bbox.x1).toBeCloseTo(12); // interpolado entre 11 (cuadro 11) y 14 (cuadro 14)
    expect(frames.get(13)?.bbox.x1).toBeCloseTo(13);
    expect(frames.get(13)?.interpolated).toBe(true);
    expect(frames.get(14)?.bbox.x1).toBe(14);
    expect(frames.get(30)?.bbox.x1).toBe(777);
    expect(t.review).toEqual([17]);
  });

  it('mueve la caja de un jugador en un cuadro', () => {
    const file = emptyTrackingFile('v.mp4', 0, 60_000, 1920, 1080);
    addPlayer(file, 0, box(0));
    setPlayerBox(file, 1, 0, box(5));
    setPlayerBox(file, 1, 0.4, box(8));
    expect(file.tracks.tracks[0].frames.map((f) => [f.frame, f.bbox.x1])).toEqual([[0, 5], [5, 8]]);
  });
});
