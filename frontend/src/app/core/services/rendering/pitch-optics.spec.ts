import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FieldCalibrationPlayer } from './binary-data/field-calibration-player';
import { validateCalibrationFile } from './binary-data/local-field-calibration-queue.class';
import type { CalibrationShot, LocalFieldCalibration } from './binary-data/local-field-calibration.model';
import { Lens } from './lens';
import { idealArea, LensPass } from './lens-pass';
import { GroundSurface, PitchGround, PitchOptics } from './pitch-optics';
import { type GpuRenderer, RenderEngine } from './render-engine';
import { fieldCalibrationCamera } from './tracking/field-calibration.camera';

// Un cuadro de Recording 9 seguido por su pintura, con la cámara de su plano.
const homography = [11.9025206904, -8.0120421382, 299.5279593945, 0.191513531, 0.7566983195, 183.867964132, -0.0017396397, -0.0079076706, 1];
const projection = [11.9025206904, -8.0120421382, 1.4045813757, 299.5279593945, 0.191513531, 0.7566983195, 13.6171844559, 183.867964132, -0.0017396397, -0.0079076706, 0.0021979237, 1];
const shot: CalibrationShot = { firstFrame: 0, lastFrame: 1, center: [51.003, 109.594, -20.31], curvature: [-0.0412, 0.0035], principal: [0.0153, -0.0383], crown: [0.0753, 0.1037] };

function file(shots: CalibrationShot[] = [shot]): LocalFieldCalibration {
  const frame = (index: number) => ({ frame_index: index, timestamp_ms: index * 80, scene_id: 0, state: 'propagated', source: 'propagated', observations: [], field_to_video_homography: homography, camera: { projection_matrix: projection }, quality: null });
  return {
    version: 4, videoPath: 'v.mp4', startMs: 0, endMs: 320, fps: 12.5, videoWidth: 1280, videoHeight: 720,
    fieldLengthM: 105, fieldWidthM: 68, shots, frames: [0, 1, 2, 3].map(frame),
  } as unknown as LocalFieldCalibration;
}

/** Los mismos números están en `pitch_optics.rs`: la pantalla dibuja lo que el motor mide. */
const seen: [[number, number], [number, number]][] = [
  [[20, 5], [537.147386, 207.827660]],
  [[52.5, 34], [1024.614598, 343.061554]],
  [[2, 13.84], [232.250272, 218.534096]],
  [[50, 67], [938.599453, 644.936067]],
];
const rect = { x: 0.3, y: -0.1, width: 16 / 9, height: 1 };

describe('Cancha de un plano seguido', () => {
  it('pone cada punto donde lo midió el motor, y vuelve a los mismos metros', () => {
    const player = new FieldCalibrationPlayer(file());
    for (const [[x, y], [u, v]] of seen) {
      const pixel = player.project(x, y, 0)!;
      expect(Math.hypot(pixel.x - u, pixel.y - v)).toBeLessThan(1e-4);
      const back = player.unproject(u, v, 0)!;
      expect(Math.hypot(back.x - x, back.y - y)).toBeLessThan(1e-4);
      const ground = player.project3d(x, y, 0, 0)!;
      expect(Math.hypot(ground.x - u, ground.y - v)).toBeLessThan(1e-4);
    }
  });

  it('cada cuadro usa la óptica de su plano y no se mezcla con el siguiente', () => {
    const wide: CalibrationShot = { ...shot, firstFrame: 3, lastFrame: 3, curvature: [0.15, -0.08] };
    const player = new FieldCalibrationPlayer(file([shot, wide]));
    // El cuadro 2 quedó fuera de los planos: cámara perfecta sobre césped plano.
    expect(player.opticsAt(160)).toBeNull();
    expect(player.opticsAt(0)!.lens.k).toBe(-0.0412);
    expect(player.opticsAt(240)!.lens.k).toBe(0.15);
    const [first, last] = [player.project(20, 5, 100)!, player.project(20, 5, 0)!];
    expect(first.x).toBeCloseTo(last.x, 9);
  });

  it('el lienzo apunta al mismo césped que el reproductor, también con el video corrido', () => {
    const engine = new RenderEngine({ gpuRendererFactory: () => ({ setPixelRatio: () => {}, setSize: () => {}, dispose: () => {} }) as unknown as GpuRenderer });
    engine.setup({ width: 1280, height: 720 } as unknown as HTMLCanvasElement);
    engine.setCamera2dSettings({ x: 8 / 9, y: 0.5 }, 1);
    const player = new FieldCalibrationPlayer(file());
    engine.setCalibratedCamera3d(fieldCalibrationCamera(projection, { width: 1280, height: 720 }, 105, rect, engine.getCamera2d()), player.opticsAt(0)!.on(rect, 720));
    for (const [[x, y], [u, v]] of seen) {
      const canvas = { x: rect.x + (u / 1280) * rect.width, y: rect.y + (v / 720) * rect.height };
      const ground = engine.groundPointAtCanvas(canvas.x, canvas.y)!;
      expect(Math.hypot(ground.x * 105 - x, ground.y * 105 - y)).toBeLessThan(1e-3);
      const back = engine.canvasPointOfGround(ground.x, ground.y)!;
      expect(Math.hypot(back.x - canvas.x, back.y - canvas.y)).toBeLessThan(1e-6);
    }
    engine.tearDown();
  });

  it('sobre el horizonte y en el centro el césped no mueve nada', () => {
    const surface = new GroundSurface(shot.center, shot.crown, 52.5, 34);
    const ground = PitchGround.of(surface, homography, { x: 640, y: 720 })!;
    expect(ground.raise({ x: 640, y: -400 })).toEqual({ x: 640, y: -400 });
    expect(surface.flatten(52.5, 34)).toEqual({ x: 52.5, y: 34 });
    const corner = surface.flatten(0, 0);
    expect(Math.hypot(corner.x, corner.y)).toBeGreaterThan(0.5);
    const back = surface.raise(corner.x, corner.y);
    expect(Math.hypot(back.x, back.y)).toBeLessThan(1e-6);
  });

  it('la textura cubre todo lo que se busca en ella', () => {
    const optics = new FieldCalibrationPlayer(file()).opticsAt(0)!.on(rect, 720);
    const [first, last] = [{ x: 0.3, y: 0.9 }, { x: 0.3 + 16 / 9, y: -0.1 }];
    const area = idealArea(optics, first, last);
    for (let i = 0; i <= 40; i++) for (let j = 0; j <= 40; j++) {
      const p = optics.undistort(first.x + ((last.x - first.x) * i) / 40, first.y + ((last.y - first.y) * j) / 40);
      const [u, v] = [(p.x - area.x0) / (area.x1 - area.x0), (p.y - area.y0) / (area.y1 - area.y0)];
      expect(u >= 0 && u <= 1 && v >= 0 && v <= 1).toBe(true);
    }
  });

  it('el dibujo recibe la misma cámara y el mismo césped', () => {
    let material: THREE.ShaderMaterial | null = null;
    const gpu = { setViewport: () => {}, setRenderTarget: () => {}, setClearAlpha: () => {}, clear: () => {}, render: (scene: THREE.Scene) => { const mesh = scene.children[0] as THREE.Mesh | undefined; if (mesh?.material instanceof THREE.ShaderMaterial) material = mesh.material; } } as unknown as GpuRenderer;
    const camera2d = new THREE.OrthographicCamera(0, 16 / 9, 0, 1, -1, 1);
    const pass = new LensPass();
    const optics = new FieldCalibrationPlayer(file()).opticsAt(0)!.on(rect, 720);
    pass.draw(gpu, new THREE.Scene(), new THREE.Camera(), optics, camera2d, 64, 36);
    pass.blend(gpu);
    const uniforms = material!.uniforms;
    expect(uniforms['k'].value.toArray()).toEqual([-0.0412, 0.0035]);
    expect(uniforms['crown'].value.toArray()).toEqual([0.0753, 0.1037]);
    // La matriz del sombreador lleva metros al lienzo igual que la del reproductor.
    const point = new THREE.Vector3(20, 5, 1).applyMatrix3(uniforms['toImage'].value);
    const flat = { x: rect.x + ((homography[0] * 20 + homography[1] * 5 + homography[2]) / (homography[6] * 20 + homography[7] * 5 + 1) / 1280) * rect.width };
    expect(point.x / point.z).toBeCloseTo(flat.x, 9);
    pass.draw(gpu, new THREE.Scene(), new THREE.Camera(), new PitchOptics(new Lens(0.05, 0.9, 0.5, 0.9), null), camera2d, 64, 36);
    expect(uniforms['crown'].value.toArray()).toEqual([0, 0]);
    pass.dispose();
  });

  it('un archivo con planos imposibles se rechaza', () => {
    expect(() => validateCalibrationFile(file())).not.toThrow();
    const broken: Partial<CalibrationShot>[] = [{ center: [51, 109, 20] }, { curvature: [3, 0] }, { lastFrame: -1 }, { crown: [Number.NaN, 0] }];
    for (const change of broken) expect(() => validateCalibrationFile(file([{ ...shot, ...change }]))).toThrow('Plano');
    expect(() => validateCalibrationFile(file([shot, { ...shot }]))).toThrow('Plano');
  });
});
