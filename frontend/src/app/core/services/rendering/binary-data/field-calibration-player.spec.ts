import { describe, expect, it } from 'vitest';
import { FieldCalibrationPlayer } from './field-calibration-player';
import type { FieldCalibrationFrame, LocalFieldCalibration } from './local-field-calibration.model';

const matrix: FieldCalibrationFrame['field_to_video_homography'] = [2, 0, 10, 0, 3, 20, 0, 0, 1];
const projection: NonNullable<NonNullable<FieldCalibrationFrame['camera']>['projection_matrix']> = [2, 0, 4, 10, 0, 3, -2, 20, 0, 0, 0, 1];

function frame(timestamp_ms: number, scene_id = 0): FieldCalibrationFrame {
  return {
    frame_index: timestamp_ms / 40, timestamp_ms, scene_id, state: 'propagated', source: 'propagated',
    observations: [], field_to_video_homography: matrix, camera: null, quality: null,
  };
}

function file(frames: FieldCalibrationFrame[]): LocalFieldCalibration {
  return {
    version: 1, videoPath: 'video.mp4', startMs: 0, endMs: 1000, fps: 25,
    videoWidth: 1920, videoHeight: 1080, fieldLengthM: 105, fieldWidthM: 68,
    proposalModel: 'small', refinementModel: 'w18', seconds: 1, confirmedAnchors: 1,
    candidateFrames: 0, propagatedFrames: frames.length, gaps: 0, frames,
  };
}

/** Mediciones cada 4 cuadros de un video de 50 por segundo: una por cada `x` (la cancha solo se mueve de lado). */
function exact(xs: readonly (number | null)[], images = '', scenes: readonly number[] = []): LocalFieldCalibration {
  const frames = xs.flatMap((x, index) => x === null ? [] : [{
    ...frame(index * 80, scenes[index] ?? 0), frame_index: index,
    field_to_video_homography: [2, 0, x, 0, 3, 20, 0, 0, 1] as unknown as FieldCalibrationFrame['field_to_video_homography'],
  }]);
  return { ...file(frames), version: 4, endMs: xs.length * 80, fps: 12.5, sourceRate: [50, 1], ...(images && { images }) };
}

describe('FieldCalibrationPlayer', () => {
  it('projects metres with the homography of the current frame', () => {
    const player = new FieldCalibrationPlayer(file([frame(400)]));
    expect(player.project(5, 7, 410)).toEqual({ x: 20, y: 41 });
    const field = player.unproject(20, 41, 410)!;
    expect(field.x).toBeCloseTo(5, 10);
    expect(field.y).toBeCloseTo(7, 10);
  });

  it('does not invent calibration across a missing frame', () => {
    const player = new FieldCalibrationPlayer(file([frame(400), frame(800, 1)]));
    expect(player.frameAt(420)?.timestamp_ms).toBe(400);
    expect(player.frameAt(600)).toBeNull();
  });

  it('ignores candidates even when they contain a provisional matrix', () => {
    const candidate = { ...frame(400), state: 'candidate' as const, source: 'automatic' as const };
    expect(new FieldCalibrationPlayer(file([candidate])).frameAt(400)).toBeNull();
  });

  it('projects a 3D point with the camera matrix and keeps the ground plane exact', () => {
    const calibrated: FieldCalibrationFrame = {
      ...frame(400),
      camera: {
        translation: [0, 0, 1] as [number, number, number],
        rotation_rodrigues: [0, 0, 0] as [number, number, number],
        focal: [1, 1] as [number, number], principal_point: [0, 0] as [number, number],
        distortion: [0, 0, 0, 0, 0] as [number, number, number, number, number],
        projection_matrix: projection,
        confidence: 1,
      },
    };
    const player = new FieldCalibrationPlayer(file([calibrated]));
    expect(player.project3d(5, 7, 0, 410)).toEqual(player.project(5, 7, 410));
    expect(player.project3d(5, 7, 2, 410)).toEqual({ x: 28, y: 37 });
  });

  describe('entre dos mediciones', () => {
    const pan = (timestamp_ms: number, x: number, scene_id = 0, scale = 1): FieldCalibrationFrame => ({
      ...frame(timestamp_ms, scene_id),
      field_to_video_homography: ([2, 0, x, 0, 3, 20, 0, 0, 1] as const).map((v) => v * scale) as any,
      camera: { projection_matrix: [2, 0, 4, x, 0, 3, -2, 20, 0, 0, 0, 1].map((v) => v * scale) } as any,
    });

    it('la cancha acompaña a la cámara en vez de avanzar a saltos', () => {
      const player = new FieldCalibrationPlayer(file([pan(400, 10), pan(440, 30)]));
      expect([400, 410, 420, 430, 440].map((t) => player.project(0, 0, t)!.x)).toEqual([10, 15, 20, 25, 30]);
      expect(player.project3d(5, 7, 0, 430)!.x).toBeCloseTo(player.project(5, 7, 430)!.x, 9);
      expect(player.project3d(5, 7, 2, 430)!.y).toBeCloseTo(37, 9);
      const back = player.unproject(25, 20, 430)!;
      expect(back.x).toBeCloseTo(0, 9);
    });

    it('da igual la escala o el signo con que venga guardada cada matriz', () => {
      const player = new FieldCalibrationPlayer(file([pan(400, 10), pan(440, 30, 0, -4)]));
      expect(player.project(0, 0, 420)!.x).toBeCloseTo(20, 9);
      expect(player.project3d(0, 0, 0, 420)!.x).toBeCloseTo(20, 9);
      expect(player.project3d(0, 0, 2, 420)!.x).toBeCloseTo(28, 9);
    });

    it('avanza con las imágenes del video, no con el reloj', () => {
      const xs = (player: FieldCalibrationPlayer, frames: number[]) => frames.map((k) => player.project(0, 0, k * 20)!.x);
      expect(xs(new FieldCalibrationPlayer(exact([10, 30])), [0, 1, 2, 3, 4])).toEqual([10, 15, 20, 25, 30]);
      // Un partido de 25 imágenes por segundo guardado a 50: cada una se ve dos veces.
      expect(xs(new FieldCalibrationPlayer(exact([10, 30], '01010101')), [0, 1, 2, 3, 4])).toEqual([10, 10, 20, 20, 30]);
      // La hora de un cuadro puede venir redondeada o caer en medio de él.
      const player = new FieldCalibrationPlayer(exact([10, 30]));
      expect(player.project(0, 0, 39.6)!.x).toBe(20);
      expect(player.project(0, 0, 55)!.x).toBe(20);
    });

    it('en un corte usa la cámara de la imagen que se ve, aunque todavía no se haya medido', () => {
      // El plano nuevo empieza en el cuadro 6, entre las mediciones de los cuadros 4 y 8.
      const player = new FieldCalibrationPlayer(exact([10, 30, 500, 540], '0000002', [0, 0, 1, 1]));
      expect([4, 5, 6, 7, 8].map((k) => player.project(0, 0, k * 20)!.x)).toEqual([30, 35, 480, 490, 500]);
      expect([5, 6].map((k) => player.frameAt(k * 20)!.scene_id)).toEqual([0, 1]);
    });

    it('un corte hacia un plano sin cancha no arrastra la anterior', () => {
      const player = new FieldCalibrationPlayer(exact([10, 30, null], '0000002'));
      expect(player.project(0, 0, 5 * 20)!.x).toBe(35);
      expect(player.project(0, 0, 6 * 20)).toBeNull();
      expect(player.project(0, 0, 8 * 20)).toBeNull();
    });

    it('no mezcla dos planos distintos ni cruza un hueco', () => {
      expect(new FieldCalibrationPlayer(file([pan(400, 10), pan(440, 500, 1)])).project(0, 0, 420)!.x).toBe(10);
      expect(new FieldCalibrationPlayer(file([pan(400, 10), pan(520, 500)])).project(0, 0, 420)!.x).toBe(10);
    });
  });

  describe('al corregir un cuadro a mano', () => {
    it('elige la medición más cercana, sin cruzar un corte', () => {
      const player = new FieldCalibrationPlayer(exact([10, 30, 500, 540], '0000002', [0, 0, 1, 1]));
      const nearest = (frame: number) => player.nearestSample(frame * 20);
      expect(nearest(1)).toEqual({ index: 0, timeMs: 0 });
      expect(nearest(3)).toEqual({ index: 1, timeMs: 80 });
      // El 5 está igual de cerca de su plano; el 7 y el 6 ya son del siguiente.
      expect([5, 6, 7].map((frame) => nearest(frame).index)).toEqual([1, 2, 2]);
      expect(player.nearestSample(-50).index).toBe(0);
      expect(player.nearestSample(9_000).index).toBe(3);
      expect(new FieldCalibrationPlayer(file([frame(400)])).nearestSample(425)).toEqual({ index: 11, timeMs: 440 });
    });

    it('lleva a la imagen medida un punto marcado en otra', () => {
      const player = new FieldCalibrationPlayer(exact([10, 30, 500], '', [0, 0, 1]));
      expect(player.carry({ x: 100, y: 50 }, 40, 80).x).toBeCloseTo(110, 9);
      expect(player.carry({ x: 100, y: 50 }, 80, 80).x).toBeCloseTo(100, 9);
      // De otro plano no se puede llevar nada.
      expect(player.carry({ x: 100, y: 50 }, 160, 80)).toEqual({ x: 100, y: 50 });
    });

    it('ofrece las referencias que se ven en la imagen', () => {
      const player = new FieldCalibrationPlayer(exact([-100]));
      const seen = player.visibleLandmarks(0);
      expect(seen.find((point) => point.landmark === 'halfway-bottom')).toEqual({ landmark: 'halfway-bottom', x: 5, y: 224 });
      expect(seen.some((point) => point.landmark === 'top-left-corner')).toBe(false);
      expect(player.visibleLandmarks(500)).toEqual([]);
    });
  });
});
