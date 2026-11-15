import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createFreehandOptions, createLineOptions } from '../../factories/rendering/line-options.factory';
import { createCircleOptions, createPolygonOptions, createShapePlanarAnnotationOptions } from '../../factories/rendering/shape-options.factory';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { RendererAnimationEngine } from './animations/renderer-animation-engine';
import { RenderingContext } from './base-object.renderer';
import { createDefaultRenderingController } from './controllers/default-controllers';
import { polylineLength, smoothFreehand, smoothThroughPoints, Vec3 } from './geometry/curve.utils';
import { FillMaterial } from './geometry/fill-material';
import { RibbonLineMaterial } from './geometry/line-material';
import { createPlanarShape, shapeOutline } from './geometry/shape.utils';
import { ArrowHeadLength, BaseLineRenderer, DashGap } from './lines/base-line.renderer';
import { buildPolylineCurve, buildRepeatedArrowHeads, buildSegmentCurve, buildShadowPath, slicePath } from './lines/line-path.utils';
import { FreehandRenderer, LineRenderer, PolygonRenderer } from './lines/line.renderers';
import { GpuRenderer, RenderEngine } from './render-engine';
import { RenderingCanvasType } from './rendering.model';
import { CircleRenderer, ShapePlanarRenderer } from './shapes/shape.renderers';

function createEngine() {
  let target: THREE.WebGLRenderTarget | null = null;
  const gpu: GpuRenderer = {
    autoClear: true,
    outputColorSpace: '',
    setPixelRatio: () => {},
    setSize: () => {},
    setViewport: () => {},
    getRenderTarget: () => target,
    setRenderTarget: (t) => (target = t),
    setClearAlpha: () => {},
    clear: () => {},
    clearDepth: () => {},
    render: () => {},
    dispose: () => {},
  };
  const engine = new RenderEngine({ gpuRendererFactory: () => gpu });
  engine.setup({ width: 1600, height: 900 } as unknown as HTMLCanvasElement);
  return engine;
}

function setup() {
  const engine = createEngine();
  const animations = new RendererAnimationEngine();
  const context: RenderingContext = { renderEngine: engine, animationEngine: animations, canvasType: RenderingCanvasType.Annotation, allowEdition: false, timeCode: null, getMedia: () => null };
  const rendering = createDefaultRenderingController();
  rendering.setup(context);
  return { engine, animations, context, rendering };
}

const pts = (...coords: [number, number][]) => coords.map(([x, y]) => ({ x: { value: x }, y: { value: y } }));
const bbox = (mesh: THREE.Mesh) => {
  mesh.geometry.computeBoundingBox();
  return mesh.geometry.boundingBox!;
};

function add<T>(rendering: ReturnType<typeof setup>['rendering'], id: string, type: VideoComponentType, options: any): T {
  rendering.addRenderer(id, type, options);
  rendering.markAsReady(id, type);
  return rendering.getRenderer(id, type) as T;
}

describe('tramos de linea', () => {
  const flat = { curvature: 0, height: 0, heightCenter: 0, is3d: false };

  it('sin curvatura ni altura es una recta de dos puntos', () => {
    expect(buildSegmentCurve([0, 0, 0], [1, 0, 0], flat)).toEqual([
      [0, 0, 0],
      [1, 0, 0],
    ]);
  });

  it('en 2D la altura arquea hacia un costado y siempre al mismo lado de la pantalla', () => {
    const right = buildSegmentCurve([0, 0, 0], [1, 0, 0], { ...flat, height: 0.05 });
    const left = buildSegmentCurve([1, 0, 0], [0, 0, 0], { ...flat, height: 0.05 });
    const peak = (curve: Vec3[]) => curve.reduce((acc, p) => (Math.abs(p[1]) > Math.abs(acc) ? p[1] : acc), 0);
    // Pico de una cuadratica = mitad del corrimiento del control (4 x altura).
    expect(Math.abs(peak(right))).toBeCloseTo(0.1, 3);
    expect(Math.sign(peak(right))).toBe(Math.sign(peak(left)));
  });

  it('en 3D sube en arco y heightCenter levanta una punta', () => {
    const arc = buildSegmentCurve([0, 0, 0], [1, 0, 0], { ...flat, is3d: true, height: 0.2 });
    expect(Math.max(...arc.map((p) => p[2]))).toBeCloseTo(0.1, 3);
    const highEnd = buildSegmentCurve([0, 0, 0], [1, 0, 0], { ...flat, is3d: true, height: 0.2, heightCenter: 1 });
    expect(highEnd[highEnd.length - 1][2]).toBeCloseTo(0.2);
    expect(highEnd[0][2]).toBe(0);
  });

  it('una polilinea cerrada vuelve al inicio y la sombra queda en el suelo, corrida hacia abajo', () => {
    const square: Vec3[] = [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
    ];
    const closed = buildPolylineCurve(square, flat, true);
    expect(closed[closed.length - 1]).toEqual([0, 0, 0]);
    const shadow = buildShadowPath(square, flat, 0.01);
    expect(shadow[0]).toEqual([0, 0.01, 0]);
    const lifted = buildShadowPath(square, { ...flat, is3d: true, height: 0.3 }, 0.01);
    expect(lifted.every((p) => p[2] === 0)).toBe(true);
  });

  it('se puede mostrar solo una parte: dibujar o borrar de a poco', () => {
    const line: Vec3[] = [
      [0, 0, 0],
      [2, 0, 0],
    ];
    expect(slicePath(line, 0, 1)).toEqual(line);
    expect(slicePath(line, 0, 0.5)[1][0]).toBeCloseTo(1);
    const tail = slicePath(line, 0.5, 1);
    expect(tail[0][0]).toBeCloseTo(1);
    expect(tail[tail.length - 1][0]).toBeCloseTo(2);
    expect(polylineLength(slicePath(line, 0.25, 0.75))).toBeCloseTo(1);
  });

  it('las flechas dinamicas se repiten a lo largo', () => {
    const heads = buildRepeatedArrowHeads(
      [
        [0, 0, 0],
        [1, 0, 0],
      ],
      0.25,
      0.02,
      0.02,
    );
    expect(heads.positions.length / 9).toBe(4);
  });
});

describe('formas y materiales', () => {
  it('las formas quedan dentro del cuadrado unitario', () => {
    for (const type of ['rectangle', 'triangle', 'hexagon', 'circle'] as const) {
      const outline = shapeOutline(createPlanarShape(type, 0.1, 0.4, 0.2));
      expect(outline.length).toBeGreaterThan(3);
      expect(outline[0]).toEqual(outline[outline.length - 1]);
      for (const [x, y] of outline) {
        expect(x).toBeGreaterThanOrEqual(-1e-9);
        expect(x).toBeLessThanOrEqual(1 + 1e-9);
        expect(y).toBeGreaterThanOrEqual(-1e-9);
        expect(y).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
    expect(shapeOutline(createPlanarShape('hexagon', 0))).toHaveLength(7);
  });

  it('como la referencia: hexágono con punta a los costados, triángulo centrado por su caja y redondeo según el ancho', () => {
    const hexagon = shapeOutline(createPlanarShape('hexagon', 0));
    // Puntas a izquierda y derecha (empieza en 90°).
    expect(hexagon.some(([x, y]) => Math.abs(x - 1) < 1e-9 && Math.abs(y - 0.5) < 1e-9)).toBe(true);
    expect(hexagon.some(([x, y]) => Math.abs(x) < 1e-9 && Math.abs(y - 0.5) < 1e-9)).toBe(true);
    const triangle = shapeOutline(createPlanarShape('triangle', 0));
    const ys = triangle.map(([, y]) => y);
    // La caja del triángulo queda centrada en el cuadrado (como geometry.center()).
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(0.5);
    // Más ancho = esquinas más chicas (el redondeo se divide por el ancho).
    const corner = (width: number) => Math.max(...shapeOutline(createPlanarShape('triangle', 0.2, width, 0.2)).map(([, y]) => y));
    expect(corner(2)).toBeGreaterThan(corner(0.2));
  });

  it('como la referencia, en 3D la altura del arco se multiplica por la proporción de la cancha', () => {
    const settings = { curvature: 0, height: 0.1, heightCenter: 0, is3d: true };
    const peak = (fieldAspectRatio?: number) => Math.max(...buildSegmentCurve([0, 0, 0], [1, 0, 0], { ...settings, fieldAspectRatio }).map(([, , z]) => z));
    expect(peak(1.5)).toBeCloseTo(peak(1) * 1.5);
  });

  it('como la referencia, la mano alzada es más suave que una curva por los puntos medios', () => {
    const zigzag: Vec3[] = [[0, 0, 0], [0.1, 0.1, 0], [0.2, 0, 0], [0.3, 0.1, 0], [0.4, 0, 0]];
    const peak = (points: Vec3[]) => Math.max(...points.map(([, y]) => y));
    expect(peak(smoothFreehand(zigzag))).toBeLessThan(peak(smoothThroughPoints(zigzag)));
  });

  it('el relleno cambia entre pleno, rayas y cuadros', () => {
    const material = new FillMaterial({ type: 'stripes' });
    expect(material.fillType).toBe('stripes');
    // El giro va en radianes (como la referencia).
    material.update({ type: 'squared', rotation: Math.PI / 4 });
    expect(material.fillType).toBe('squared');
    expect(material.uniforms['fillRotation'].value).toBeCloseTo(Math.PI / 4);
  });
});

describe('lineas', () => {
  it('una flecha termina en el ultimo punto con una punta mas ancha y corta, y tiene sombra', () => {
    const { rendering } = setup();
    const options = createLineOptions({ points: pts([0, 0], [0.5, 0]), arrowMultiplier: { value: 3 } }, null, 'l', 'db', null);
    const line = add<LineRenderer>(rendering, 'l', VideoComponentType.Line, options);
    const height = () => bbox(line.lineMesh).max.y - bbox(line.lineMesh).min.y;
    expect(line.lineMesh.visible).toBe(true);
    // Como la referencia: la punta no sobresale, mide un largo fijo y su base es `arrowMultiplier` anchos.
    expect(bbox(line.lineMesh).max.x).toBeCloseTo(0.5);
    expect(height()).toBeCloseTo(3 * line.lineWidth);
    const positions = line.lineMesh.geometry.getAttribute('position');
    const wide = Array.from({ length: positions.count }, (_, i) => i).filter((i) => Math.abs(positions.getY(i)) > line.lineWidth);
    expect(Math.min(...wide.map((i) => positions.getX(i)))).toBeCloseTo(0.5 - ArrowHeadLength);
    expect(line.shadowMesh.visible).toBe(true);
    expect(line.fillMesh.visible).toBe(false);
    rendering.updateRenderer('l', VideoComponentType.Line, options, { ...options, arrowMultiplier: { value: 0.5 } } as any);
    expect(bbox(line.lineMesh).max.x).toBeCloseTo(0.5);
    expect(height()).toBeCloseTo(line.lineWidth);
  });

  it('como la referencia, lo que cuelga de la linea va en el punto del anclaje, a un costado y girado con ella', () => {
    const { rendering } = setup();
    const options = createLineOptions({ points: pts([0, 0], [0, 0.4]), widthMultiplier: { value: 1 }, anchorPointVisualization: { x: { value: 0.5 }, y: { value: 1 }, z: { value: 0 } } }, null, 'l', 'db', null);
    const line = add<LineRenderer>(rendering, 'l', VideoComponentType.Line, options);
    // Mitad del largo, corrida 2 × 0,01 × ancho hacia un costado, y girada 90° como la linea.
    expect(line.groupObject.position.y).toBeCloseTo(0.2);
    expect(line.groupObject.position.x).toBeCloseTo(0.02);
    expect(line.groupObject.rotation.z).toBeCloseTo(Math.PI / 2);
  });

  it('punteada, ancho y color salen de las opciones', () => {
    const { rendering } = setup();
    const options = createLineOptions({ points: pts([0, 0], [0.5, 0]), arrowType: { selected: 'dashed' }, widthMultiplier: { value: 2 }, color: { color: '#ff0000' } }, null, 'l', 'db', null);
    const line = add<LineRenderer>(rendering, 'l', VideoComponentType.Line, options);
    const material = line.lineMesh.material as RibbonLineMaterial;
    // Como la referencia: hueco fijo y guion de 2 × dashSize huecos; 0,01 de cada lado por unidad de ancho.
    expect(material.settings.dashSize).toBeCloseTo(2 * 3 * DashGap);
    expect(material.settings.dashGap).toBeCloseTo(DashGap);
    expect(material.settings.color).toBe(0xff0000);
    expect(line.lineWidth).toBeCloseTo(0.04);
    const bounds = bbox(line.lineMesh);
    expect(bounds.max.y - bounds.min.y).toBeGreaterThanOrEqual(0.04 - 1e-9);
  });

  it('cambiar los puntos rehace la linea y en 3D tiene grosor', () => {
    const { rendering } = setup();
    const options = createLineOptions({ points: pts([0, 0], [0.5, 0]) }, null, 'l', 'db', null);
    const line = add<LineRenderer>(rendering, 'l', VideoComponentType.Line, options);
    const next = { ...options, points: pts([0, 0], [0, 0.8]), is3d: { checked: true } };
    rendering.updateRenderer('l', VideoComponentType.Line, options, next);
    expect(line.path[line.path.length - 1]).toEqual([0, 0.8, 0]);
    expect(bbox(line.lineMesh).max.z).toBeGreaterThan(0);
  });

  it('la transicion de dibujar la muestra de a poco', () => {
    const { rendering, animations } = setup();
    const options = createLineOptions(
      {
        points: pts([0, 0], [1, 0]),
        arrowMultiplier: { value: 0 },
        hasTransitionIn: { checked: true },
        transitionsIn: { values: [{ id: 'draw', duration: 1000, targetParams: [{ container: 'curveIn', from: 0, to: 1 }] }] },
        startTime: 0,
        endTime: 5000,
      },
      null,
      'l',
      'db',
      null,
    );
    const line = add<LineRenderer>(rendering, 'l', VideoComponentType.Line, options);
    animations.seek(500, 0);
    line.update(null);
    expect(bbox(line.lineMesh).max.x).toBeCloseTo(0.5);
    animations.seek(2000, 0);
    line.update(null);
    expect(bbox(line.lineMesh).max.x).toBeCloseTo(1);
  });

  it('como la referencia, el polígono se dibuja lado por lado: cada uno con su largo y su propio inicio', () => {
    const { rendering } = setup();
    const options = createPolygonOptions({ points: pts([0, 0], [0.4, 0], [0.4, 0.2]), closed: { checked: true } }, null, 'p', 'db', null);
    const polygon = add<PolygonRenderer>(rendering, 'p', VideoComponentType.Polygon, options);
    const geometry = polygon.lineMesh.geometry;
    const lengths = new Set(Array.from(geometry.getAttribute('segmentLength').array as Float32Array).map((v) => v.toFixed(3)));
    // Tres lados: 0,4, 0,2 y la diagonal de cierre.
    expect([...lengths].sort()).toEqual(['0.200', '0.400', (Math.hypot(0.4, 0.2)).toFixed(3)].sort());
    // Cada lado empieza en U = 0 (su propio inicio oscuro y desvanecido).
    const us = Array.from(geometry.getAttribute('uv').array as Float32Array).filter((_, i) => i % 2 === 0);
    expect(us.filter((u) => u < 0.001).length).toBeGreaterThanOrEqual(3 * 2);
  });

  it('el poligono cerrado tiene relleno y no lleva flecha', () => {
    const { rendering } = setup();
    const options = createPolygonOptions({ points: pts([0, 0], [0.4, 0], [0.4, 0.4]), closed: { checked: true }, arrowMultiplier: { value: 2 } }, null, 'p', 'db', null);
    const polygon = add<PolygonRenderer>(rendering, 'p', VideoComponentType.Polygon, options);
    expect(polygon.fillMesh.visible).toBe(true);
    expect(polygon.path[polygon.path.length - 1]).toEqual([0, 0, 0]);
    expect(bbox(polygon.lineMesh).max.x).toBeLessThan(0.4 + 0.01);
  });

  it('la mano alzada se suaviza, no tiene sombra y la flecha es opcional', () => {
    const { rendering } = setup();
    const options = createFreehandOptions({ points: pts([0, 0], [0.2, 0.1], [0.4, 0], [0.6, 0.1]), hasArrow: { checked: false } }, null, 'f', 'db', null);
    const freehand = add<FreehandRenderer>(rendering, 'f', VideoComponentType.Freehand, options);
    expect(freehand.path.length).toBeGreaterThan(4);
    expect(freehand.shadowMesh.visible).toBe(false);
    const span = () => bbox(freehand.lineMesh).max.y - bbox(freehand.lineMesh).min.y;
    const without = span();
    rendering.updateRenderer('f', VideoComponentType.Freehand, options, { ...options, hasArrow: { checked: true } } as any);
    // La punta es mas ancha que el trazo.
    expect(span()).toBeGreaterThan(without);
  });

  it('la opacidad del renderer llega a la linea y al relleno', () => {
    const { rendering } = setup();
    const options = createPolygonOptions({ points: pts([0, 0], [0.4, 0], [0.4, 0.4]), closed: { checked: true } }, null, 'p', 'db', null);
    const polygon = add<BaseLineRenderer>(rendering, 'p', VideoComponentType.Polygon, options);
    polygon.setOpacity(0.5);
    expect((polygon.lineMesh.material as RibbonLineMaterial).settings.opacity).toBeCloseTo(0.5);
    expect((polygon.fillMesh.material as FillMaterial).uniforms['opacity'].value).toBeCloseTo(0.25);
  });
});

describe('circulos y formas', () => {
  it('el circulo se estira al radio y el borde es una fraccion del radio', () => {
    const { rendering } = setup();
    const options = createCircleOptions({ radius: { x: { value: 0.2 }, y: { value: 0.1 } } }, null, 'c', 'db', null);
    const circle = add<CircleRenderer>(rendering, 'c', VideoComponentType.Circle, options);
    expect(circle.fillMesh.parent!.scale.x).toBeCloseTo(0.2);
    expect(circle.fillMesh.parent!.scale.y).toBeCloseTo(0.1);
    expect(circle.borderFraction).toBeCloseTo(0.1);
    rendering.updateRenderer('c', VideoComponentType.Circle, options, { ...options, fillType: { selected: 'stripes' }, borderWidth: { value: 4 } } as any);
    expect((circle.fillMesh.material as FillMaterial).fillType).toBe('stripes');
    expect(circle.borderFraction).toBeCloseTo(0.2);
    expect(bbox(circle.fillMesh).max.x).toBeCloseTo(0.8, 2);
  });

  it('la forma plana toma el tamano, el anclaje en su centro y el borde', () => {
    const { rendering } = setup();
    const options = createShapePlanarAnnotationOptions({ size: { x: { value: 0.4 }, y: { value: 0.2 } }, anchorPointVisualization: { x: { value: 0.5 }, y: { value: 0.5 }, z: { value: 0 } } }, null, 's', 'db', null);
    const shape = add<ShapePlanarRenderer>(rendering, 's', VideoComponentType.ShapePlanar, options);
    expect(shape.fillMesh.scale.x).toBeCloseTo(0.4);
    expect(shape.groupObject.position.x).toBeCloseTo(-0.2);
    expect(shape.groupObject.position.y).toBeCloseTo(-0.1);
    expect(shape.strokeMesh.visible).toBe(true);
    rendering.updateRenderer('s', VideoComponentType.ShapePlanar, options, { ...options, shapeType: { selected: 'triangle' }, strokeWidth: { value: 0 } } as any);
    expect(shape.strokeMesh.visible).toBe(false);
    expect(bbox(shape.fillMesh).max.y).toBeLessThanOrEqual(1);
  });
});
