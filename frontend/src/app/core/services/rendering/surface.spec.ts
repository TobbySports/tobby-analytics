import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { TimeCode } from '../../classes/time-code.class';
import { createSurfaceOptions } from '../../factories/rendering/shape-options.factory';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { RendererAnimationEngine } from './animations/renderer-animation-engine';
import type { RenderingContext } from './base-object.renderer';
import { f16ToNumber, parseSurfaceFile, SurfaceHandler, SurfaceInvalidValue, SurfaceLibrary } from './binary-data/surface-player';
import { createDefaultRenderingController } from './controllers/default-controllers';
import { SurfaceRenderer, type SurfaceOptions, type SurfaceSource } from './effects/surface.renderer';
import { GpuRenderer, RenderEngine } from './render-engine';
import { RenderingCanvasType } from './rendering.model';
import { evaluatePredicate, fillValues } from './element-settings/element-settings.rules';

/** f16 de un número (sólo valores exactos en half: lo justo para armar archivos de prueba). */
function toF16(value: number): number {
  if (value === 0) return 0;
  const sign = value < 0 ? 0x8000 : 0;
  const abs = Math.abs(value);
  const exp = Math.floor(Math.log2(abs));
  const mantissa = Math.round((abs / 2 ** exp - 1) * 1024);
  return sign | ((exp + 15) << 10) | mantissa;
}

/** Un `.srf` como el que escribe `surface_import_json` (formato de Metrica). */
function srf(frames: number[][], width: number, height: number, fps = 25, fromFrame = 0): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + frames.length * width * height * 2);
  const view = new DataView(buffer);
  'SRF_'.split('').forEach((c, i) => view.setUint8(i, c.charCodeAt(0)));
  view.setInt32(4, 1, true);
  view.setInt32(8, frames.length, true);
  view.setInt32(12, fromFrame, true);
  view.setFloat32(16, fps, true);
  view.setInt32(20, width, true);
  view.setInt32(24, height, true);
  view.setFloat32(28, 0, true);
  view.setFloat32(32, 1, true);
  frames.flat().forEach((v, i) => view.setUint16(44 + i * 2, toF16(v), true));
  return buffer;
}

describe('archivo de superficie (.srf)', () => {
  it('rechaza dimensiones o FPS corruptos y oculta celdas no finitas', () => {
    for (const [offset, value] of [[20, -1], [24, 0], [40, -1]]) {
      const bad = srf([[1]], 1, 1);
      new DataView(bad).setInt32(offset, value, true);
      expect(() => parseSurfaceFile(bad)).toThrow(/no es válido/);
    }
    const badFps = srf([[1]], 1, 1, 0);
    expect(() => parseSurfaceFile(badFps)).toThrow(/no es válido/);
    const nonFinite = srf([[1, 1]], 2, 1);
    new DataView(nonFinite).setUint16(44, 0x7c00, true);
    new DataView(nonFinite).setUint16(46, 0x7e00, true);
    expect([...parseSurfaceFile(nonFinite).data]).toEqual([SurfaceInvalidValue, SurfaceInvalidValue]);
  });
  it('decodifica f16', () => {
    expect(f16ToNumber(0x3c00)).toBe(1);
    expect(f16ToNumber(0xc000)).toBe(-2);
    expect(f16ToNumber(0x3800)).toBe(0.5);
    expect(f16ToNumber(toF16(-100))).toBe(-100);
    expect(f16ToNumber(0x0001)).toBeCloseTo(2 ** -24);
  });

  it('lee encabezado y valores', () => {
    const { header, data } = parseSurfaceFile(srf([[0, 0.25], [0.5, 1]], 2, 1, 50, 3));
    expect(header).toMatchObject({ version: 1, nFrames: 2, fromFrame: 3, fps: 50, width: 2, height: 1, limitLow: 0, limitHigh: 1 });
    expect([...data]).toEqual([0, 0.25, 0.5, 1]);
  });

  it('rechaza archivos que no son superficies o están cortados', () => {
    expect(() => parseSurfaceFile(new ArrayBuffer(10))).toThrow(/incompleto/);
    const wrong = srf([[1]], 1, 1);
    new DataView(wrong).setUint8(0, 'X'.charCodeAt(0));
    expect(() => parseSurfaceFile(wrong)).toThrow(/no es una superficie/);
    expect(() => parseSurfaceFile(srf([[1, 2]], 2, 1).slice(0, 46))).toThrow(/incompleto/);
  });

  it('da el cuadro con el corrimiento del video y marca los que no tienen datos', () => {
    const { header, data } = parseSurfaceFile(srf([[0.1, 0.2], [SurfaceInvalidValue, SurfaceInvalidValue], [0.3, SurfaceInvalidValue]], 2, 1));
    const handler = new SurfaceHandler(header, data, 10);
    expect(handler.isValid(9)).toBe(false);
    expect(handler.isValid(10)).toBe(true);
    expect([...handler.getFrameData(10)]).toEqual([expect.closeTo(0.1, 3), expect.closeTo(0.2, 3)]);
    // Cuadro con todas las celdas sin dato: no se dibuja.
    expect(handler.isValid(11)).toBe(false);
    expect(handler.isValid(12)).toBe(true);
    expect(handler.isValid(13)).toBe(false);
    expect([...handler.getFrameData(99)]).toEqual([SurfaceInvalidValue, SurfaceInvalidValue]);
  });

  it('lee cada archivo una sola vez', async () => {
    let reads = 0;
    const library = new SurfaceLibrary(async () => {
      reads++;
      return srf([[1]], 1, 1);
    });
    const [a, b] = await Promise.all([library.load('x.srf', '1'), library.load('x.srf', '1')]);
    expect(a).toBe(b);
    expect(reads).toBe(1);
    await library.load('x.srf', '2');
    expect(reads).toBe(2);
    const broken = new SurfaceLibrary(async () => new ArrayBuffer(4));
    expect(await broken.load('roto.srf')).toBeNull();
    // Una lectura fallida no queda para siempre: la siguiente vuelve al disco.
    let ready = false;
    const busy = new SurfaceLibrary(async () => (ready ? srf([[1]], 1, 1) : new ArrayBuffer(4)));
    expect(await busy.load('x.srf')).toBeNull();
    ready = true;
    expect(await busy.load('x.srf')).not.toBeNull();
  });
});

function setup(source: SurfaceSource | undefined, field: { lengthM: number; widthM: number } | null = { lengthM: 105, widthM: 68 }) {
  let target: THREE.WebGLRenderTarget | null = null;
  const gpu: GpuRenderer = {
    autoClear: true, outputColorSpace: '', setPixelRatio: () => {}, setSize: () => {}, setViewport: () => {},
    getRenderTarget: () => target, setRenderTarget: (t) => (target = t), setClearAlpha: () => {}, clear: () => {}, clearDepth: () => {}, render: () => {}, dispose: () => {},
  };
  const engine = new RenderEngine({ gpuRendererFactory: () => gpu });
  engine.setup({ width: 1600, height: 900 } as unknown as HTMLCanvasElement);
  const media = { id: 'm', video: { fps: 25, fromTime: 1000 } } as any;
  const context: RenderingContext = {
    renderEngine: engine,
    animationEngine: new RendererAnimationEngine(),
    canvasType: RenderingCanvasType.Annotation,
    allowEdition: false,
    timeCode: null,
    getMedia: () => media,
    getFieldCalibration: () => field,
    surfaceSource: source,
  };
  const rendering = createDefaultRenderingController();
  rendering.setup(context);
  rendering.addRenderer('s', VideoComponentType.Surface, createSurfaceOptions({ mediaId: 'm' }, null, 's', null, null));
  rendering.markAsReady('s', VideoComponentType.Surface);
  const renderer = rendering.getRenderer('s', VideoComponentType.Surface) as SurfaceRenderer;
  const at = (ms: number) => new TimeCode({ timeCode: new Date(ms), frameRate: 25 });
  return { rendering, renderer, at };
}

describe('renderer de superficie', () => {
  const header = { version: 1, nFrames: 2, fromFrame: 0, fps: 25, width: 2, height: 2, limitLow: 0, limitHigh: 1 };
  // Cuadros 25 y 26 del video (1 s de corrimiento del media).
  const handler = new SurfaceHandler(header, new Float32Array([0, 0.25, 0.5, 1, 1, 1, 1, 1]), 25);

  it('existe para el tipo Surface', () => {
    const { renderer } = setup(undefined);
    expect(renderer).toBeInstanceOf(SurfaceRenderer);
    // Sin datos no se ve.
    expect(renderer.mesh.visible).toBe(false);
  });

  it('cubre la cancha calibrada: x de 0 a 1 e y de 0 a ancho/largo', () => {
    const { renderer } = setup(undefined, { lengthM: 100, widthM: 50 });
    renderer.mesh.updateMatrix();
    const box = new THREE.Box3().setFromObject(renderer.mesh);
    renderer.mesh.geometry.computeBoundingBox();
    const local = renderer.mesh.geometry.boundingBox!.clone().applyMatrix4(renderer.mesh.matrix);
    expect(local.min.x).toBeCloseTo(0);
    expect(local.max.x).toBeCloseTo(1);
    expect(local.min.y).toBeCloseTo(0);
    expect(local.max.y).toBeCloseTo(0.5);
    expect(box).toBeTruthy();
  });

  it('muestra los valores del cuadro del video y se oculta fuera de los datos', () => {
    const asked: unknown[] = [];
    const { renderer, at } = setup({ getSurface: (mediaId, id, index) => (asked.push([mediaId, id, index]), handler) });
    renderer.update(at(0)); // cuadro 25
    expect(asked[0]).toEqual(['m', '', 0]);
    expect(renderer.mesh.visible).toBe(true);
    expect([...renderer.shownFrame!]).toEqual([0, 0.25, 0.5, 1]);
    const texture = renderer.material.uniforms['map'].value as THREE.DataTexture;
    expect(texture.image.width).toBe(2);
    expect(texture.image.height).toBe(2);
    renderer.update(at(40)); // cuadro 26
    expect([...renderer.shownFrame!]).toEqual([1, 1, 1, 1]);
    renderer.update(at(200)); // cuadro 30: no hay datos
    expect(renderer.mesh.visible).toBe(false);
    expect(renderer.shownFrame).toBeNull();
  });

  it('aplica colores, límites y opacidad; con dos colores usa otro shader', () => {
    const { rendering, renderer } = setup(undefined);
    const previous = renderer.getOptions();
    const next: SurfaceOptions = { ...previous, startColor: { color: '#00ff00' }, limitHigh: { value: 2 }, surfaceOpacity: { value: 0.25 } };
    rendering.updateRenderer('s', VideoComponentType.Surface, previous, next);
    const uniforms = renderer.material.uniforms;
    expect((uniforms['startColor'].value as THREE.Color).getHexString()).toBe(new THREE.Color('#00ff00').getHexString());
    expect(uniforms['limitHigh'].value).toBe(2);
    expect(uniforms['opacity'].value).toBeCloseTo(0.25);
    const three = renderer.material;
    expect(three.fragmentShader).toContain('NUM_COLORS = 3');
    const twoColors: SurfaceOptions = { ...next, threeColors: { checked: false } };
    rendering.updateRenderer('s', VideoComponentType.Surface, next, twoColors);
    expect(renderer.material).not.toBe(three);
    expect(renderer.material.fragmentShader).toContain('NUM_COLORS = 2');
    expect(renderer.mesh.material).toBe(renderer.material);
  });
});

describe('ajustes de superficie', () => {
  const ctx = (surfaces: { id: string; name: string }[]) => ({ item: {} as any, items: [], hasCalibration: true, hasTracking: false, hasBall: false, aspect: 16 / 9, surfaces });

  it('el selector se ve sólo con más de una superficie y lista sus nombres', () => {
    expect(evaluatePredicate('isSurfaceSelectorHidden', ctx([{ id: 'a', name: 'Presión' }]))).toBe(true);
    const two = ctx([{ id: 'a', name: 'Presión' }, { id: 'b', name: '' }]);
    expect(evaluatePredicate('isSurfaceSelectorHidden', two)).toBe(false);
    expect(fillValues('fillSurfaceIndexValues', { selected: '0' }, two).options).toEqual([{ id: '0', label: 'Presión' }, { id: '1', label: 'Superficie 2' }]);
  });
});

it('repintar el mismo cuadro no vuelve a subir la superficie a la gráfica', () => {
  const header = { version: 1, nFrames: 2, fromFrame: 0, fps: 25, width: 2, height: 2, limitLow: 0, limitHigh: 1 };
  const handler = new SurfaceHandler(header, new Float32Array([0, 0.25, 0.5, 1, 1, 1, 1, 1]), 25);
  const { renderer, at } = setup({ getSurface: () => handler });
  const paint = (ms: number) => (renderer as unknown as { onUpdate(time: TimeCode): void }).onUpdate(at(ms));
  const version = () => (renderer as unknown as { _texture: THREE.Texture })._texture.version;
  paint(0);
  const before = version();
  for (let n = 0; n < 5; n++) paint(0);
  expect(version()).toBe(before);
  paint(40);
  expect(version()).toBe(before + 1);
});
