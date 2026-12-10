import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { TimeCode } from '../../classes/time-code.class';
import { createLineOptions } from '../../factories/rendering/line-options.factory';
import { createTextAnnotationOptions } from '../../factories/rendering/text-options.factory';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { RendererAnimationEngine } from './animations/renderer-animation-engine';
import type { PlayerFoot, RenderingContext } from './base-object.renderer';
import { createDefaultRenderingController } from './controllers/default-controllers';
import { LineRenderer } from './lines/line.renderers';
import { GpuRenderer, RenderEngine } from './render-engine';
import { RenderingCanvasType } from './rendering.model';
import type { TextMeshLike } from './text/text-mesh';
import { TextRenderer } from './text/text.renderer';

function createFakeText(): TextMeshLike {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial()) as unknown as TextMeshLike;
  Object.assign(mesh, { text: '', fontSize: 0.05, anchorX: 'center', anchorY: 'middle' });
  mesh.sync = (callback?: () => void) => {
    mesh.geometry.boundingBox = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.3, mesh.fontSize, 0));
    callback?.();
  };
  mesh.dispose = () => {};
  return mesh;
}

const media = { id: 'm', timelineId: 't', workspaceId: 'w', width: 1920, height: 1080 };

/** Pies de cada jugador en el lienzo (ancho y alto de la caja = 0). */
function setup(feet: Record<string, PlayerFoot | null>) {
  const gpu = {
    autoClear: true, outputColorSpace: '', setPixelRatio: () => {}, setSize: () => {}, setViewport: () => {},
    getRenderTarget: () => null, setRenderTarget: () => {}, setClearAlpha: () => {}, clear: () => {}, clearDepth: () => {}, render: () => {}, dispose: () => {},
  } as unknown as GpuRenderer;
  const engine = new RenderEngine({ gpuRendererFactory: () => gpu });
  engine.setup({ width: 1600, height: 900 } as unknown as HTMLCanvasElement);
  // Cancha simulada: el punto del lienzo es el del césped (largo de la cancha = 100 m).
  vi.spyOn(engine, 'groundPointAtCanvas').mockImplementation((x, y) => ({ x, y }));
  const playerDistance = vi.fn((_m: string | null, from: string, to: string) => {
    const a = feet[from];
    const b = feet[to];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) * 100 : null;
  });
  const context: RenderingContext = {
    renderEngine: engine,
    animationEngine: new RendererAnimationEngine(),
    canvasType: RenderingCanvasType.Annotation,
    allowEdition: false,
    timeCode: new TimeCode({ timeCode: 0, frameRate: 25 }),
    getMedia: () => null,
    createTextMesh: createFakeText,
    playerPosition: (id: string) => feet[id] ?? null,
    playerDistance,
    trackingSource: { getFieldLength: () => 100 },
  } as RenderingContext;
  const rendering = createDefaultRenderingController();
  rendering.setup(context);
  return { rendering, playerDistance };
}

function addDistance(rendering: ReturnType<typeof createDefaultRenderingController>, trackIds: string[], points: [number, number][]) {
  const line = createLineOptions(
    { trackIds: { values: trackIds }, isTracking: { checked: true }, position: { x: { value: 0.1 }, y: { value: 0.2 }, z: { value: 0 } }, points: points.map(([x, y]) => ({ x: { value: x }, y: { value: y } })) } as any,
    media, 'line', 'db', null,
  );
  rendering.addRenderer('line', VideoComponentType.Line, line);
  rendering.addRenderer('label', VideoComponentType.Text, createTextAnnotationOptions({ text: { text: '%distance.m.1%' } } as any, media, 'label', 'db', 'line'));
  rendering.setParentId('label', VideoComponentType.Text, 'line', VideoComponentType.Line);
  rendering.markAsReady('line', VideoComponentType.Line);
  rendering.markAsReady('label', VideoComponentType.Text);
  const lineRenderer = rendering.getRenderer('line', VideoComponentType.Line) as LineRenderer;
  const text = rendering.getRenderer('label', VideoComponentType.Text) as TextRenderer;
  lineRenderer.update(null);
  text.update(null);
  return { line: lineRenderer, text };
}

const foot = (x: number, y: number): PlayerFoot => ({ x, y, w: 0, h: 0 });

describe('Distancia como la referencia', () => {
  it('con un jugador, el inicio queda fijo y la medida va del punto fijo al jugador', () => {
    const { rendering } = setup({ '7': foot(0.5, 0.2) });
    // Punto fijo en (0,1 + 0) = 0,1; el segundo punto lo reemplaza el jugador.
    const { line, text } = addDistance(rendering, ['7'], [[0, 0], [0.3, 0]]);
    expect(line.segmentTrackIds(0)).toEqual([null, '7']);
    const [a, b] = line.segmentWorld(0)!;
    expect([a.x, a.y]).toEqual([0.1, 0.2]);
    expect(b.x).toBeCloseTo(0.5);
    expect(b.y).toBeCloseTo(0.2);
    // La línea no se traslada a los pies del jugador.
    expect(line.rootGroupObject.position.x).toBeCloseTo(0.1);
    expect(text.textMesh.text).toBe('40.0 m');
  });

  it('con tres jugadores hay una medida por tramo', () => {
    const { rendering, playerDistance } = setup({ a: foot(0.1, 0.1), b: foot(0.4, 0.5), c: foot(0.4, 0.7) });
    const { line, text } = addDistance(rendering, ['a', 'b', 'c'], [[0, 0], [0.1, 0]]);
    expect(line.segmentCount).toBe(2);
    expect(text.textMesh.text).toBe('50.0 m');
    const copies = text.rootGroupObject.children.filter((c) => c.name === 'segment-copy');
    expect(copies).toHaveLength(1);
    expect((copies[0].children[0] as TextMeshLike).text).toBe('20.0 m');
    expect(playerDistance.mock.calls.map((c) => c.slice(1, 3))).toEqual(expect.arrayContaining([['a', 'b'], ['b', 'c']]));
    // La copia queda sobre el segundo tramo (de b a c).
    const copyMesh = copies[0].children[0];
    copyMesh.updateWorldMatrix(true, false);
    const position = new THREE.Vector3().setFromMatrixPosition(copyMesh.matrixWorld);
    text.textMesh.updateWorldMatrix(true, false);
    const main = new THREE.Vector3().setFromMatrixPosition(text.textMesh.matrixWorld);
    expect(main.x).toBeGreaterThanOrEqual(0.1 - 1e-6);
    expect(main.x).toBeLessThanOrEqual(0.4 + 1e-6);
    expect(position.x).toBeCloseTo(0.4, 1);
    expect(position.y).toBeGreaterThan(0.45);
  });

  it('sin jugadores mide entre los puntos puestos a mano (también en 2D) y no copia el texto', () => {
    const { rendering } = setup({});
    const { text } = addDistance(rendering, [], [[0, 0], [0, 0.3], [0.2, 0.3]]);
    expect(text.textMesh.text).toBe('30.0 m');
    expect(text.rootGroupObject.children.some((c) => c.name === 'segment-copy')).toBe(false);
  });
});
