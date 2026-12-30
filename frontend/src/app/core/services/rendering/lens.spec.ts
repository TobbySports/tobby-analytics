import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FieldCalibrationPlayer } from './binary-data/field-calibration-player';
import { validateCalibrationFile } from './binary-data/local-field-calibration-queue.class';
import type { LocalFieldCalibration } from './binary-data/local-field-calibration.model';
import { Lens } from './lens';
import { idealArea } from './lens-pass';
import { PitchOptics } from './pitch-optics';
import { GpuRenderer, RenderEngine } from './render-engine';
import { fieldCalibrationCamera } from './tracking/field-calibration.camera';
import { fieldCalibrationVertices } from './tracking/field-calibration.overlay';

const homography = [9, 2.6, 140, 0, 6.6, 255, 0, 0.0042, 1];
const projection = [9, 2.6, 0, 140, 0, 6.6, -9, 255, 0, 0.0042, 0, 1];

function file(lensCurvature?: number): LocalFieldCalibration {
  return {
    version: 2, videoPath: 'v.mp4', startMs: 0, endMs: 80, fps: 12.5, videoWidth: 1280, videoHeight: 720,
    fieldLengthM: 105, fieldWidthM: 68, lensCurvature,
    frames: [{ frame_index: 0, timestamp_ms: 0, scene_id: 0, state: 'confirmed', source: 'small_v2', observations: [], field_to_video_homography: homography, camera: { projection_matrix: projection }, quality: null }],
  } as unknown as LocalFieldCalibration;
}

function engineWith(gpu: Partial<GpuRenderer> = {}): RenderEngine {
  let target: THREE.WebGLRenderTarget | null = null;
  const engine = new RenderEngine({
    gpuRendererFactory: () => ({
      autoClear: true, outputColorSpace: '', setPixelRatio: () => {}, setSize: () => {}, setViewport: () => {}, getRenderTarget: () => target,
      setRenderTarget: (t: THREE.WebGLRenderTarget | null) => (target = t), setClearAlpha: () => {}, clear: () => {}, clearDepth: () => {}, render: () => {}, dispose: () => {}, ...gpu,
    }),
  });
  engine.setup({ width: 1280, height: 720 } as unknown as HTMLCanvasElement);
  return engine;
}

const rect = { x: 0, y: 0, width: 16 / 9, height: 1 };
const canvasLens = (k: number) => new Lens(k, 8 / 9, 0.5, 8 / 9);

function calibrate(engine: RenderEngine, k: number): void {
  engine.setCamera2dSettings({ x: 8 / 9, y: 0.5 }, 1);
  engine.setCalibratedCamera3d(fieldCalibrationCamera(projection, { width: 1280, height: 720 }, 105, rect, engine.getCamera2d()), k ? new PitchOptics(canvasLens(k), null) : null);
}

describe('Lens', () => {
  it('quitar y poner la curvatura son inversas, y muy lejos no se dobla hacia el centro', () => {
    for (const [k, k2] of [[-0.08, 0], [-0.035, 0], [0.05, 0], [0.156, -0.085], [-0.04, 0.004]]) {
      const lens = Lens.forVideo(k, 1280, 720, k2);
      for (const [x, y] of [[0, 0], [1279, 719], [640, 360], [100, 600]]) {
        const ideal = lens.undistort(x, y);
        const back = lens.distort(ideal.x, ideal.y);
        expect(Math.hypot(back.x - x, back.y - y)).toBeLessThan(1e-6);
      }
    }
    const lens = Lens.forVideo(-0.08, 1280, 720);
    expect(lens.distort(9000, 360).x).toBeGreaterThan(lens.distort(3000, 360).x);
    const far = lens.undistort(9000, 360);
    expect(lens.distort(far.x, far.y).x).toBeCloseTo(9000, 3);
    expect(new FieldCalibrationPlayer(file()).opticsAt(0)).toBeNull();
    expect(new FieldCalibrationPlayer(file(-0.08)).opticsAt(0)!.lens.k).toBe(-0.08);
  });

  it('la zona dibujada cubre todo lo que se ve, con lentes hacia dentro y hacia fuera', () => {
    for (const k of [-0.06, 0.06]) {
      const lens = canvasLens(k);
      // Con la Y del lienzo hacia abajo, la primera esquina queda abajo.
      const [first, last] = [{ x: 0.2, y: 1 }, { x: 1.2, y: 0.3 }];
      const area = idealArea(lens, first, last);
      for (let i = 0; i <= 40; i++) for (let j = 0; j <= 40; j++) {
        const p = lens.undistort(first.x + ((last.x - first.x) * i) / 40, first.y + ((last.y - first.y) * j) / 40);
        const [u, v] = [(p.x - area.x0) / (area.x1 - area.x0), (p.y - area.y0) / (area.y1 - area.y0)];
        expect(u >= 0 && u <= 1 && v >= 0 && v <= 1).toBe(true);
      }
    }
  });
});

describe('Cancha con la lente corregida', () => {
  it('metros y píxeles del video van y vuelven, y la altura cero coincide con el suelo', () => {
    const [flat, curved] = [new FieldCalibrationPlayer(file()), new FieldCalibrationPlayer(file(-0.035))];
    const seen = curved.project(100, 60, 0)!;
    const straight = flat.project(100, 60, 0)!;
    expect(Math.hypot(seen.x - straight.x, seen.y - straight.y)).toBeGreaterThan(3);
    const back = curved.unproject(seen.x, seen.y, 0)!;
    expect(back.x).toBeCloseTo(100, 6);
    expect(back.y).toBeCloseTo(60, 6);
    const ground = curved.project3d(100, 60, 0, 0)!;
    expect(ground.x).toBeCloseTo(seen.x, 6);
    expect(ground.y).toBeCloseTo(seen.y, 6);
  });

  it('el lienzo apunta al mismo césped que el reproductor de la calibración', () => {
    const engine = engineWith();
    calibrate(engine, -0.035);
    const player = new FieldCalibrationPlayer(file(-0.035));
    for (const [x, y] of [[20, 10], [52.5, 34], [100, 60]]) {
      const pixel = player.project(x, y, 0)!;
      const canvas = { x: (pixel.x / 1280) * (16 / 9), y: pixel.y / 720 };
      const ground = engine.groundPointAtCanvas(canvas.x, canvas.y)!;
      expect(ground.x * 105).toBeCloseTo(x, 4);
      expect(ground.y * 105).toBeCloseTo(y, 4);
      const back = engine.canvasPointOfGround(ground.x, ground.y)!;
      expect(back.x).toBeCloseTo(canvas.x, 6);
      expect(back.y).toBeCloseTo(canvas.y, 6);
    }
    expect(engine.activeCameraNdc({ x: 0.9, y: 0.9 }).x).toBeLessThan(0.9);
    engine.tearDown();
  });

  it('solo las escenas de la cancha pasan por la curvatura, y sin lente se dibuja directo', () => {
    const drawn: { scene: THREE.Object3D; target: THREE.WebGLRenderTarget | null }[] = [];
    let target: THREE.WebGLRenderTarget | null = null;
    const engine = engineWith({ getRenderTarget: () => target, setRenderTarget: (t) => (target = t), render: (scene) => drawn.push({ scene, target }) });
    const field = engine.createScene(true, false, null);
    const flat = engine.createScene(false, false, null);
    for (const scene of [field, flat]) {
      scene.add(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial()));
      engine.addExternalScene(scene);
    }
    calibrate(engine, 0);
    engine.render();
    expect(drawn.map((d) => d.target)).toEqual([null, null]);
    drawn.length = 0;
    calibrate(engine, -0.035);
    engine.render();
    // La cancha a su textura, la textura curvada al lienzo y lo 2D directo.
    expect(drawn).toHaveLength(3);
    const textured = drawn.find((d) => d.scene === field)!;
    expect(textured.target).not.toBeNull();
    // Con otro formato WebGL no copia el dibujo suavizado y la cancha queda vacía.
    expect(textured.target!.texture.internalFormat).toBe('RGBA8');
    expect(drawn.filter((d) => d !== textured).every((d) => d.target === null)).toBe(true);
    engine.tearDown();
  });

  it('la cancha de guía sigue la curva y un archivo con una curvatura imposible se rechaza', () => {
    expect(fieldCalibrationVertices(new FieldCalibrationPlayer(file(-0.035)), 0).length).toBeGreaterThan(fieldCalibrationVertices(new FieldCalibrationPlayer(file()), 0).length);
    expect(() => validateCalibrationFile(file(-0.035))).not.toThrow();
    expect(() => validateCalibrationFile(file())).not.toThrow();
    expect(() => validateCalibrationFile(file(3))).toThrow('Curvatura');
  });
});
