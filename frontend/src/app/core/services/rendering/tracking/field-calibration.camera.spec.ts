import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { fieldCalibrationCamera } from './field-calibration.camera';

describe('fieldCalibrationCamera', () => {
  it('projects the ground plane to the same video pixel under canvas zoom', () => {
    const canvas = new THREE.OrthographicCamera(0.25, 1.75, 0.1, 1.1, 0, 10);
    canvas.position.z = 1;
    canvas.zoom = 1.4;
    canvas.updateProjectionMatrix();
    canvas.updateMatrixWorld(true);
    const projection = [2, 0, 4, 10, 0, 3, -2, 20, 0, 0, 0, 1];
    const rect = { x: 0.2, y: 0.15, width: 1.2, height: 0.7 };
    const camera = fieldCalibrationCamera(projection, { width: 120, height: 70 }, 10, rect, canvas)!;
    const actual = new THREE.Vector3(0.5, 0.7, 0).project(camera);
    const pixel = { x: 2 * 5 + 10, y: 3 * 7 + 20 };
    const world = new THREE.Vector3(rect.x + rect.width * pixel.x / 120, rect.y + rect.height * pixel.y / 70, 0).project(canvas);
    expect(actual.x).toBeCloseTo(world.x, 10);
    expect(actual.y).toBeCloseTo(world.y, 10);
  });

  it('rejects incomplete and non-finite matrices', () => {
    const canvas = new THREE.OrthographicCamera(0, 1, 0, 1, 0, 10);
    const input = { width: 100, height: 100 };
    const rect = { x: 0, y: 0, width: 1, height: 1 };
    expect(fieldCalibrationCamera([1, 2], input, 105, rect, canvas)).toBeNull();
    expect(fieldCalibrationCamera([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, Number.NaN], input, 105, rect, canvas)).toBeNull();
  });
});
