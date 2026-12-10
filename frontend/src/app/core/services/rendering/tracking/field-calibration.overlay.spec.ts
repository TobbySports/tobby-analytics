import { describe, expect, it } from 'vitest';
import { FieldCalibrationPlayer } from '../binary-data/field-calibration-player';
import type { LocalFieldCalibration } from '../binary-data/local-field-calibration.model';
import { fieldCalibrationVertices } from './field-calibration.overlay';

it('projects and clips the field strictly inside the video texture', () => {
  const file: LocalFieldCalibration = {
    version: 1, videoPath: 'v', startMs: 0, endMs: 1000, fps: 25,
    videoWidth: 1050, videoHeight: 680, fieldLengthM: 105, fieldWidthM: 68,
    proposalModel: 's', refinementModel: 'w', seconds: 0, confirmedAnchors: 1,
    candidateFrames: 0, propagatedFrames: 0, gaps: 0,
    frames: [{ frame_index: 0, timestamp_ms: 0, scene_id: 0, state: 'confirmed', source: 'manual', observations: [], camera: null, quality: null,
      field_to_video_homography: [10, 0, 0, 0, 10, 0, 0, 0, 1] }],
  };
  const vertices = fieldCalibrationVertices(new FieldCalibrationPlayer(file), 0);
  expect(vertices.length).toBeGreaterThan(100);
  for (let index = 0; index < vertices.length; index += 3) {
    expect(vertices[index]).toBeGreaterThanOrEqual(-0.5);
    expect(vertices[index]).toBeLessThanOrEqual(0.5);
    expect(vertices[index + 1]).toBeGreaterThanOrEqual(-0.5);
    expect(vertices[index + 1]).toBeLessThanOrEqual(0.5);
  }
});

describe('missing calibration', () => {
  it('draws nothing outside a calibrated frame', () => {
    const player = { frameAt: () => null, project: () => null, file: { fieldLengthM: 105, fieldWidthM: 68, videoWidth: 1920, videoHeight: 1080 } } as unknown as FieldCalibrationPlayer;
    expect(fieldCalibrationVertices(player, 0)).toHaveLength(0);
  });
});

