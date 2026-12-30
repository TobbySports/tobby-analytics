import { describe, expect, it } from 'vitest';
import { FieldCalibrationPlayer } from '../binary-data/field-calibration-player';
import type { LocalFieldCalibration } from '../binary-data/local-field-calibration.model';
import { fieldCalibrationVertices } from './field-calibration.overlay';

/** La cancha vista desde arriba: diez píxeles por metro y justo del tamaño del video. */
const file: LocalFieldCalibration = {
  version: 1, videoPath: 'v', startMs: 0, endMs: 1000, fps: 25,
  videoWidth: 1050, videoHeight: 680, fieldLengthM: 105, fieldWidthM: 68,
  proposalModel: 's', refinementModel: 'w', seconds: 0, confirmedAnchors: 1,
  candidateFrames: 0, propagatedFrames: 0, gaps: 0,
  frames: [{ frame_index: 0, timestamp_ms: 0, scene_id: 0, state: 'confirmed', source: 'manual', observations: [], camera: null, quality: null,
    field_to_video_homography: [10, 0, 0, 0, 10, 0, 0, 0, 1] }],
};

it('projects and clips the field strictly inside the video texture', () => {
  const vertices = fieldCalibrationVertices(new FieldCalibrationPlayer(file), 0);
  expect(vertices.length).toBeGreaterThan(100);
  for (let index = 0; index < vertices.length; index += 3) {
    expect(vertices[index]).toBeGreaterThanOrEqual(-0.5);
    expect(vertices[index]).toBeLessThanOrEqual(0.5);
    expect(vertices[index + 1]).toBeGreaterThanOrEqual(-0.5);
    expect(vertices[index + 1]).toBeLessThanOrEqual(0.5);
  }
});

it('dibuja cada línea por el centro de la pintura, no por su borde de fuera', () => {
  const vertices = fieldCalibrationVertices(new FieldCalibrationPlayer(file), 0);
  const metres = (axis: 0 | 1, size: number) =>
    Array.from(vertices).filter((_, index) => index % 3 === axis).map((value) => (value + 0.5) * size);
  const [x, y] = [metres(0, 105), metres(1, 68)];
  expect(Math.min(...x)).toBeCloseTo(0.055, 3);
  expect(Math.max(...x)).toBeCloseTo(104.945, 3);
  expect(Math.min(...y)).toBeCloseTo(0, 3); // la del medio campo llega hasta la banda
  for (const line of [16.445, 5.445, 52.5, 52.5 + 9.095, 88.555]) {
    expect(Math.min(...x.map((value) => Math.abs(value - line)))).toBeLessThan(0.002);
  }
});

describe('missing calibration', () => {
  it('draws nothing outside a calibrated frame', () => {
    const player = { frameAt: () => null, opticsAt: () => null, project: () => null, file: { fieldLengthM: 105, fieldWidthM: 68, videoWidth: 1920, videoHeight: 1080 } } as unknown as FieldCalibrationPlayer;
    expect(fieldCalibrationVertices(player, 0)).toHaveLength(0);
  });
});

