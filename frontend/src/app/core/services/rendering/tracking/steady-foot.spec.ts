import { describe, expect, it } from 'vitest';
import { FieldCalibrationPlayer } from '../binary-data/field-calibration-player';
import { steadyFoot } from './steady-foot';

const Step = 80;
/** Cámara que se desplaza: 10 píxeles por metro, y `pan` píxeles más en cada cuadro. */
const player = (count = 20, pan = 0) => new FieldCalibrationPlayer({
  fps: 1000 / Step, fieldLengthM: 105, fieldWidthM: 68, videoWidth: 1280, videoHeight: 720,
  frames: Array.from({ length: count }, (_, i) => ({ frame_index: i, timestamp_ms: i * Step, scene_id: 0, state: 'confirmed', source: 'model', observations: [], field_to_video_homography: [10, 0, i * pan, 0, 10, 0, 0, 0, 1], camera: null, quality: null })),
} as any);

describe('pies estabilizados', () => {
  it('un jugador que corre recto a velocidad constante no se atrasa ni se adelanta', () => {
    const at = (ms: number) => ({ x: 100 + ms * 0.05, y: 200 });
    for (const time of [400, 430, 479]) {
      const foot = steadyFoot(player(), at, time)!;
      expect(foot.x).toBeCloseTo(at(time).x, 6);
      expect(foot.y).toBeCloseTo(200, 6);
    }
  });

  it('quita el vaivén de las zancadas', () => {
    const at = (ms: number) => ({ x: 100, y: 200 + (Math.round(ms / Step) % 2 ? 3 : -3) });
    expect(Math.abs(steadyFoot(player(), at, 400)!.y - 200)).toBeLessThan(1);
    expect(Math.abs(steadyFoot(player(), at, 480)!.y - 200)).toBeLessThan(1);
  });

  it('el movimiento de la cámara no cuenta como movimiento del jugador', () => {
    const at = (ms: number) => ({ x: 100 + (ms / Step) * 25, y: 200 });
    expect(steadyFoot(player(20, 25), at, 400)!.x).toBeCloseTo(at(400).x, 6);
  });

  it('no mezcla un salto a otro jugador, y en los extremos usa la posición tal cual', () => {
    const jump = (ms: number) => ({ x: ms > 400 ? 600 : 100, y: 200 });
    expect(steadyFoot(player(), jump, 400)!.x).toBeCloseTo(100, 6);
    expect(steadyFoot(player(), (ms) => (ms < 0 ? null : { x: 100 + ms, y: 200 }), 0)!.x).toBeCloseTo(100, 6);
  });

  it('sin cancha calibrada o sin jugador no hay posición', () => {
    expect(steadyFoot(player(3), () => ({ x: 1, y: 1 }), 5000)).toBeNull();
    expect(steadyFoot(player(), () => null, 400)).toBeNull();
  });
});
