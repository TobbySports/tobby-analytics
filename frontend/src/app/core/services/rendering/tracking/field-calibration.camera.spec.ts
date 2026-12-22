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

  it('pone la altura positiva por encima del césped, venga como venga la calibración', () => {
    // Proyección guardada por Tobby en un partido real: su Z apunta bajo el suelo.
    const projection = [9.874380578, -8.568232075, 1.381748341, 448.6149346, 0.07999800471, 0.1950447539, 12.35256885, 217.4768411, -0.002395111001, -0.007744164935, 0.002187368948, 1.0];
    const video = { width: 1280, height: 720 };
    const canvas = new THREE.OrthographicCamera(0, 16 / 9, 0, 1, 0, 10);
    canvas.position.z = 1;
    canvas.updateMatrixWorld(true);
    const rect = { x: 0, y: 0, width: 16 / 9, height: 1 };
    const flipped = projection.map((value, index) => (index % 4 === 2 ? -value : value));
    for (const matrix of [projection, flipped]) {
      const camera = fieldCalibrationCamera(matrix, video, 105, rect, canvas)!;
      const feet = new THREE.Vector3(0.5, 0.32, 0).project(camera);
      const head = new THREE.Vector3(0.5, 0.32, 1.8 / 105).project(camera);
      // En pantalla (NDC), arriba es Y mayor.
      expect(head.y).toBeGreaterThan(feet.y);
      expect(Math.abs(head.x - feet.x)).toBeLessThan(Math.abs(head.y - feet.y));
    }
  });

  it('rejects incomplete and non-finite matrices', () => {
    const canvas = new THREE.OrthographicCamera(0, 1, 0, 1, 0, 10);
    const input = { width: 100, height: 100 };
    const rect = { x: 0, y: 0, width: 1, height: 1 };
    expect(fieldCalibrationCamera([1, 2], input, 105, rect, canvas)).toBeNull();
    expect(fieldCalibrationCamera([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, Number.NaN], input, 105, rect, canvas)).toBeNull();
  });
});
