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

    it('no mezcla dos planos distintos ni cruza un hueco', () => {
      expect(new FieldCalibrationPlayer(file([pan(400, 10), pan(440, 500, 1)])).project(0, 0, 420)!.x).toBe(10);
      expect(new FieldCalibrationPlayer(file([pan(400, 10), pan(520, 500)])).project(0, 0, 420)!.x).toBe(10);
    });
  });
});
