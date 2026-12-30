import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn(async () => {}), listen: vi.fn(async () => () => {}) }));
import { createBaseRendererOptions } from '../../factories/rendering/base-renderer-options.factory';
import { createField3dOptions, createFieldRadarOptions, defaultFieldSettings } from '../../factories/rendering/field-options.factory';
import { AnimationTimeType, AnimationType } from '../../models/rendering/animations/animation-type.model';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { PlaybackKind } from '../organizer/organizer-bridges';
import { Playback } from '../playback/playback.class';
import { computeAnimationProgress, interpolateTarget, loopTarget, RendererAnimation, RendererAnimationEngine } from './animations/renderer-animation-engine';
import { AnimationEasing, AnimationEasingLabels, applyEasing } from './animations/easing';
import { BaseObjectRenderer, RenderingContext } from './base-object.renderer';
import { createDefaultRenderingController } from './controllers/default-controllers';
import { RendererController } from './controllers/renderer.controller';
import { RenderingController } from './controllers/rendering.controller';
import { Field3dRenderer } from './fields/field-3d.renderer';
import { FlatBoundingBox } from './geometry/bounding-box';
import { curvedLine, dashPolyline, liftArc, polylineLength, quadraticPoint, removeDuplicatePoints, smoothThroughPoints, subdivideQuadratic, truncatePolyline, Vec3 } from './geometry/curve.utils';
import { RibbonLineMaterial } from './geometry/line-material';
import { buildArrowHead, buildRibbon, mergeRibbons, toBufferGeometry } from './geometry/ribbon-geometry';
import { connectPlaybackToEngine } from './playback-canvas.controller';
import { GpuRenderer, RenderEngine } from './render-engine';
import { RenderingCanvasType } from './rendering.model';
import { fieldCalibrationCamera } from './tracking/field-calibration.camera';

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

function createContext(engine = createEngine(), animationEngine: RendererAnimationEngine | undefined = new RendererAnimationEngine()): RenderingContext {
  return { renderEngine: engine, animationEngine, canvasType: RenderingCanvasType.Annotation, allowEdition: false, timeCode: null, getMedia: () => null };
}

const fade = (type: AnimationType, duration = 1000, extra: Partial<RendererAnimation> = {}): RendererAnimation => ({
  id: `fade-${type}`,
  type,
  duration,
  targetParams: [{ container: 'opacity', from: type === AnimationType.Out ? 1 : 0, to: type === AnimationType.Out ? 0 : 1 }],
  ...extra,
});

class Box extends BaseObjectRenderer {
  updates = 0;
  constructor(context: RenderingContext, id: string, payload: object = {}) {
    super(context, id, { ...createBaseRendererOptions(payload as any, id, 'db'), startTime: 1000, endTime: 5000 } as any, VideoComponentType.ShapePlanar);
  }
  protected override onUpdate(): void {
    this.updates++;
  }
}

describe('curvas', () => {
  const square: Vec3[] = [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
  ];

  it('largo, recorte por progreso y guiones', () => {
    expect(polylineLength(square)).toBe(2);
    expect(truncatePolyline(square, 0.75)).toEqual([
      [0, 0, 0],
      [1, 0, 0],
      [1, 0.5, 0],
    ]);
    expect(truncatePolyline(square, 0)).toEqual([[0, 0, 0]]);
    const dashes = dashPolyline(square, 0.5, 0.5);
    expect(dashes).toHaveLength(2);
    expect(polylineLength(dashes[0])).toBeCloseTo(0.5);
    expect(dashes[1][0]).toEqual([1, 0, 0]);
  });

  /** Distancia de un punto a la polilinea (en el plano XY). */
  function distanceToPolyline(p: Vec3, polyline: Vec3[]): number {
    let best = Infinity;
    for (let i = 1; i < polyline.length; i++) {
      const [ax, ay] = polyline[i - 1];
      const [bx, by] = polyline[i];
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.min(1, Math.max(0, ((p[0] - ax) * dx + (p[1] - ay) * dy) / len2)) : 0;
      best = Math.min(best, Math.hypot(p[0] - (ax + dx * t), p[1] - (ay + dy * t)));
    }
    return best;
  }

  it('la mano alzada suavizada empieza y termina en los puntos dados', () => {
    const smooth = smoothThroughPoints(square);
    expect(smooth[0]).toEqual([0, 0, 0]);
    expect(smooth[smooth.length - 1]).toEqual([1, 1, 0]);
    expect(smooth.length).toBeGreaterThan(3);
  });

  it('la subdivision adaptativa respeta la tolerancia en toda la curva', () => {
    const p0: Vec3 = [0, 0, 0];
    const control: Vec3 = [0.5, 0.8, 0];
    const p1: Vec3 = [1, 0, 0];
    const tolerance = 0.001;
    const polyline = [p0, ...subdivideQuadratic(p0, control, p1, tolerance)];
    expect(polyline[polyline.length - 1]).toEqual(p1);
    for (let i = 0; i <= 200; i++) {
      expect(distanceToPolyline(quadraticPoint(p0, control, p1, i / 200), polyline)).toBeLessThanOrEqual(tolerance * 1.01);
    }
  });

  it('mas puntos donde la curva se dobla mas, uno solo si es recta', () => {
    const gentle = curvedLine([0, 0, 0], [1, 0, 0], 0.05);
    const tight = curvedLine([0, 0, 0], [1, 0, 0], 0.5);
    expect(tight.length).toBeGreaterThan(gentle.length);
    // Control sobre la cuerda: ya es recta, va directo al final.
    expect(subdivideQuadratic([0, 0, 0], [0.5, 0, 0], [1, 0, 0])).toEqual([[1, 0, 0]]);
    // Una tolerancia mas fina da mas puntos.
    expect(curvedLine([0, 0, 0], [1, 0, 0], 0.25, 0.0001).length).toBeGreaterThan(curvedLine([0, 0, 0], [1, 0, 0], 0.25, 0.01).length);
  });

  it('con tolerancia cero no divide sin fin', () => {
    expect(subdivideQuadratic([0, 0, 0], [0.5, 1, 0], [1, 0, 0], 0)).toHaveLength(4096);
  });

  it('una linea curvada se aleja del centro lo pedido y se puede levantar en arco', () => {
    const curve = curvedLine([0, 0, 0], [1, 0, 0], 0.25);
    expect(Math.max(...curve.map((p) => p[1]))).toBeCloseTo(0.25, 3);
    expect(curve[0]).toEqual([0, 0, 0]);
    expect(curve[curve.length - 1]).toEqual([1, 0, 0]);
    expect(curvedLine([0, 0, 0], [1, 0, 0], 0)).toHaveLength(2);
    const arc = liftArc(curve, 0.3);
    expect(arc[0][2]).toBeCloseTo(0);
    expect(Math.max(...arc.map((p) => p[2]))).toBeCloseTo(0.3, 1);
    expect(arc[arc.length - 1][2]).toBeCloseTo(0);
  });

  it('quita puntos repetidos seguidos', () => {
    expect(
      removeDuplicatePoints([
        [0, 0, 0],
        [0, 0, 0],
        [1, 0, 0],
      ]),
    ).toHaveLength(2);
  });
});

describe('geometria de cinta', () => {
  it('una cinta plana tiene dos vertices por punto, U a lo largo y V a lo ancho', () => {
    const ribbon = buildRibbon(
      [
        [0, 0, 0],
        [2, 0, 0],
      ],
      { width: 0.2, planar: true },
    );
    expect(ribbon.positions).toHaveLength(4 * 3);
    expect(ribbon.indices).toHaveLength(6);
    expect(ribbon.length).toBe(2);
    expect(ribbon.uvs).toEqual([0, 1, 0, 0, 1, 1, 1, 0]);
    // Ancho perpendicular a la direccion.
    expect(ribbon.positions[1]).toBeCloseTo(-0.1);
    expect(ribbon.positions[4]).toBeCloseTo(0.1);
  });

  it('con grosor agrega los costados y cerrada vuelve al inicio', () => {
    const points: Vec3[] = [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
    ];
    const thick = buildRibbon(points, { width: 0.1, thickness: 0.05 });
    // Cara de arriba, costados y las dos tapas de los extremos.
    expect(thick.positions.length / 3).toBe(3 * 2 + 3 * 4 + 2 * 4);
    expect(Math.max(...thick.positions.filter((_, i) => i % 3 === 2))).toBeCloseTo(0.05);
    const closed = buildRibbon(points, { width: 0.1, closed: true, planar: true });
    expect(closed.positions.length / 3).toBe(4 * 2);
    expect(buildRibbon([[0, 0, 0]], { width: 1 }).positions).toEqual([]);
  });

  it('la flecha apunta en la direccion del ultimo tramo', () => {
    const arrow = buildArrowHead(
      [
        [0, 0, 0],
        [1, 0, 0],
      ],
      0.2,
      0.3,
    );
    expect(arrow.positions.slice(6, 9)).toEqual([1.3, 0, 0]);
    const merged = mergeRibbons([buildRibbon([[0, 0, 0], [1, 0, 0]], { width: 0.1, planar: true }), arrow]);
    expect(Math.max(...merged.indices)).toBe(merged.positions.length / 3 - 1);
    const geometry = toBufferGeometry(merged);
    expect(geometry.getIndex()!.count).toBe(9);
    expect(geometry.boundingBox!.max.x).toBeCloseTo(1.3);
  });

  it('el material guarda y cambia sus ajustes', () => {
    const material = new RibbonLineMaterial({ color: '#ff0000', dashSize: 0.1 });
    expect(material.settings.color).toBe(0xff0000);
    material.update({ progress: 0.5, opacity: 0.25 });
    expect(material.settings.progress).toBe(0.5);
    expect(material.settings.dashSize).toBe(0.1);
    expect(material.transparent).toBe(true);
  });

  it('la caja plana ignora la altura', () => {
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 4));
    root.add(mesh);
    const box = new FlatBoundingBox().expandByObjectRelativeTo(mesh, root);
    expect(box.max.z).toBe(0);
    expect(box.max.x).toBeCloseTo(0.5);
  });
});

describe('transiciones', () => {
  const range = { start: 1000, end: 5000 };

  it('progreso de entrada, salida y bucle', () => {
    expect(computeAnimationProgress(fade(AnimationType.In), 1500, range)).toBe(0.5);
    expect(computeAnimationProgress(fade(AnimationType.Out), 4500, range)).toBe(0.5);
    const loop = fade(AnimationType.Loop, 1000, { direction: 'alternate' });
    expect(computeAnimationProgress(loop, 1250, range)).toBeCloseTo(0.25);
    expect(computeAnimationProgress(loop, 2250, range)).toBeCloseTo(0.75);
    expect(computeAnimationProgress(fade(AnimationType.Loop, 1000, { delay: 500 }), 1200, range)).toBe(0);
    expect(computeAnimationProgress(fade(AnimationType.In, 0), 1500, range)).toBeNull();
  });

  it('interpola con keyframes repartidos parejo y oscila en los bucles', () => {
    expect(interpolateTarget({ container: 'scale', from: 0, keyframes: [10, 0] }, 0.5)).toBe(10);
    expect(interpolateTarget({ container: 'scale', from: 0, keyframes: [10, 0] }, 0.75)).toBe(5);
    expect(interpolateTarget({ container: 'opacity', from: 0, to: 1 }, 2)).toBe(1);
    // Como la referencia: el bucle va de desplazamiento − amplitud a desplazamiento + amplitud.
    expect(loopTarget({ container: 'scale', from: 1, to: 2 }, 0, 0.5)).toMatchObject({ from: -0.5, to: 0.5 });
    expect(loopTarget({ container: 'rotation', from: 0, to: Math.PI * 2 }, 0.25, 1)).toMatchObject({ from: -0.75, to: 1.25 });
    // Los bucles propios sin factores no cambian.
    expect(loopTarget({ container: 'scale', from: 1, to: 1.15 })).toMatchObject({ from: 1, to: 1.15 });
  });

  it('el renderer aparece y desaparece segun el tiempo, y la salida gana', () => {
    const animations = new RendererAnimationEngine();
    const box = new Box(createContext(createEngine(), animations), 'b', {
      hasTransitionIn: { checked: true },
      transitionsIn: { values: [fade(AnimationType.In)] },
      hasTransitionOut: { checked: true },
      transitionsOut: { values: [fade(AnimationType.Out)] },
    });
    box.create();
    box.markAsReady();
    expect(animations.size).toBe(2);
    animations.seek(1500, 0);
    expect(box.opacity).toBe(0.5);
    animations.seek(3000, 0);
    expect(box.opacity).toBe(1);
    animations.seek(4750, 0);
    expect(box.opacity).toBe(0.25);
    box.destroy();
    expect(animations.size).toBe(0);
  });

  it('pausado justo en el inicio se ve completo (no a medio aparecer)', () => {
    const animations = new RendererAnimationEngine();
    const box = new Box(createContext(createEngine(), animations), 'b', { hasTransitionIn: { checked: true }, transitionsIn: { values: [fade(AnimationType.In)] } });
    box.create();
    animations.seek(1000, 0, { isPlaying: false, isSeeking: false, frameDuration: 40 });
    expect(box.opacity).toBe(1);
    animations.seek(1000, 0, { isPlaying: true, isSeeking: false, frameDuration: 40 });
    expect(box.opacity).toBe(0);
  });

  it('posición, giro y escala animados se aplican como la referencia y se restauran', () => {
    const animations = new RendererAnimationEngine();
    const at = (container: string, type: AnimationType, from: number, to: number, data: object) => ({ id: container, type, duration: 1000, targetParams: [{ container, from, to, data }] });
    const box = new Box(createContext(createEngine(), animations), 'm', {
      position: { x: { value: 1 }, y: { value: 1 }, z: { value: 0 } },
      scale: { x: { value: 2 }, y: { value: 2 }, z: { value: 1 } },
      hasTransitionIn: { checked: true },
      transitionsIn: { values: [
        at('position', AnimationType.In, 1, 0, { x: { value: -0.5 }, y: { value: 0 }, z: { value: 0 } }),
        at('scale', AnimationType.In, 0, 1, { x: { value: 0 }, y: { value: 0 }, z: { value: 1 } }),
      ] },
      hasTransitionLoop: { checked: true },
      transitionsLoop: { values: [at('rotation', AnimationType.Loop, 0, 1, { x: { value: 0 }, y: { value: 0 }, z: { value: 1 } })] },
    });
    box.create();
    box.markAsReady();
    // Box vive de 1000 a 5000 ms: a los 1500 ms la entrada (1 s) va por la mitad.
    animations.seek(1500, 1500);
    box.update(null);
    const root = box.rootGroupObject;
    // A mitad de la entrada: corrido -0,25 en X y con la mitad de la escala (de 0 a 2).
    expect(root.position.x).toBeCloseTo(0.75);
    expect(root.scale.x).toBeCloseTo(1);
    expect(root.scale.z).toBeCloseTo(1);
    expect(root.rotation.z).toBeCloseTo(box.animationDatas['rotation']!.progress * Math.PI * 2);
    animations.removeByRenderer('m');
    box.update(null);
    expect([root.position.x, root.scale.x, root.rotation.z]).toEqual([1, 2, 0]);
  });

  it('combina transiciones distintas y las del grupo se heredan en sus hijos', () => {
    const engine = createEngine();
    const animations = new RendererAnimationEngine();
    const context = createContext(engine, animations);
    const transitions = {
      hasTransitionIn: { checked: true },
      transitionsIn: { values: [
        fade(AnimationType.In),
        { id: 'scale-in', type: AnimationType.In, duration: 1000, targetParams: [{ container: 'scale', from: 0, to: 1 }] },
      ] },
    };
    const parent = new Box(context, 'parent', transitions);
    const child = new Box(context, 'child', { hasTransitionIn: { checked: true }, transitionsIn: { values: [fade(AnimationType.In)] } });
    parent.create();
    child.create();
    parent.markAsReady();
    child.setParentId('parent', VideoComponentType.ShapePlanar);
    child.markAsReady();
    animations.seek(1500, 0);
    parent.update(null);
    child.update(null);
    expect(parent.opacity).toBeCloseTo(0.5);
    // La opacidad propia del hijo (0,5) se multiplica por la del grupo (0,5).
    expect(child.opacity).toBeCloseTo(0.25);
    expect(parent.rootGroupObject.scale.x).toBeCloseTo(0.5);
    child.rootGroupObject.updateWorldMatrix(true, false);
    expect(new THREE.Vector3().setFromMatrixScale(child.rootGroupObject.matrixWorld).x).toBeCloseTo(0.5);
  });

  it('respeta el retraso de entrada y conserva el bucle hasta que la entrada termina', () => {
    const animations = new RendererAnimationEngine();
    const box = new Box(createContext(createEngine(), animations), 'delayed', {
      hasTransitionIn: { checked: true },
      transitionsIn: { values: [fade(AnimationType.In, 1000, { delay: 300 })] },
      hasTransitionLoop: { checked: true },
      transitionsLoop: { values: [fade(AnimationType.Loop, 1000)] },
    });
    box.create();
    box.markAsReady();
    animations.seek(1200, 0);
    expect(box.opacity).toBe(0);
    animations.seek(1800, 0);
    // 500 ms después del retraso: la entrada tiene prioridad sobre el bucle.
    expect(box.opacity).toBeCloseTo(0.5);
    animations.seek(2500, 0);
    // Terminada la entrada vuelve a mandar el bucle.
    expect(box.opacity).toBeCloseTo(0.5);
  });

  it('las animaciones de movimiento quedan como datos y piden actualizar', () => {
    const animations = new RendererAnimationEngine();
    const box = new Box(createContext(createEngine(), animations), 'b', {
      hasTransitionLoop: { checked: true },
      transitionsLoop: { values: [{ id: 'pulse', type: AnimationType.Loop, duration: 1000, targetParams: [{ container: 'scale', from: 0, to: 1, data: { x: 2 } }] }] },
    });
    box.create();
    box.markAsReady();
    const before = box.updates;
    animations.seek(1500, 0);
    expect(box.animationDatas['scale']).toEqual({ progress: 0.5, data: { x: 2 }, loop: true });
    box.update(null);
    expect(box.updates).toBe(before + 1);
    animations.removeByRenderer('b');
    expect(box.animationDatas['scale']).toBeUndefined();
  });

  it('las animaciones en vivo usan el reloj acumulado', () => {
    const animations = new RendererAnimationEngine();
    const box = new Box(createContext(createEngine(), animations), 'b');
    box.create();
    animations.add(box, { ...fade(AnimationType.In, 200), timeType: AnimationTimeType.AccumulatedTime });
    animations.seek(99999, 100);
    expect(box.opacity).toBe(0.5);
  });

  it('el lienzo anima en cada salto del reproductor', () => {
    const engine = createEngine();
    const animations = new RendererAnimationEngine();
    const box = new Box(createContext(engine, animations), 'b', { hasTransitionIn: { checked: true }, transitionsIn: { values: [fade(AnimationType.In)] } });
    box.create();
    const playback = new Playback('p', PlaybackKind.Annotation);
    playback.setTimes('t', { start: 0, startOffset: 0, end: 10000, endOffset: 0, fps: 25, length: 10000 });
    const subscription = connectPlaybackToEngine(playback, engine, animations);
    playback.seekTime(1240);
    expect(box.opacity).toBeCloseTo(0.24);
    subscription.unsubscribe();
  });

  it('al exportar, los bordes de un dibujo no destellan aunque se avance cuadro a cuadro', () => {
    const borders = (continuous: boolean) => {
      const animations = new RendererAnimationEngine();
      const engine = createEngine();
      const box = new Box(createContext(engine, animations), 'b', {
        hasTransitionIn: { checked: true },
        transitionsIn: { values: [fade(AnimationType.In)] },
        hasTransitionOut: { checked: true },
        transitionsOut: { values: [{ ...fade(AnimationType.Out), id: 'salida', targetParams: [{ container: 'opacity', from: 1, to: 0 }] }] },
      });
      box.create();
      const playback = new Playback('p', PlaybackKind.Annotation);
      playback.setTimes('t', { start: 0, startOffset: 0, end: 10000, endOffset: 0, fps: 25, length: 10000 });
      const subscription = connectPlaybackToEngine(playback, engine, animations, undefined, undefined, continuous);
      const range = box.getAnimationTimeRange()!;
      const at = (time: number) => {
        playback.seekTime(time, false, false, true);
        return box.opacity;
      };
      const values = [at(range.start), at(range.end)];
      subscription.unsubscribe();
      return values;
    };
    // En pausa se ve completo justo en el borde, para poder editarlo.
    expect(borders(false)).toEqual([1, 1]);
    expect(borders(true)).toEqual([0, 0]);
  });
});

describe('curvas de aceleracion', () => {
  const all = Object.values(AnimationEasing);

  it.each(all)('%s empieza en 0 y termina en 1', (easing) => {
    expect(applyEasing(easing, 0)).toBeCloseTo(0, 6);
    expect(applyEasing(easing, 1)).toBeCloseTo(1, 6);
  });

  it('valores conocidos, simetria y efectos que se pasan de los extremos', () => {
    expect(applyEasing(AnimationEasing.EaseInQuad, 0.5)).toBeCloseTo(0.25);
    expect(applyEasing(AnimationEasing.EaseOutQuad, 0.5)).toBeCloseTo(0.75);
    expect(applyEasing(AnimationEasing.EaseInOutCubic, 0.5)).toBeCloseTo(0.5);
    expect(applyEasing(AnimationEasing.EaseInOutSine, 0.25) + applyEasing(AnimationEasing.EaseInOutSine, 0.75)).toBeCloseTo(1);
    // "Con retroceso" va un poco hacia atras antes de avanzar.
    expect(applyEasing(AnimationEasing.EaseInBack, 0.2)).toBeLessThan(0);
    expect(applyEasing(AnimationEasing.EaseOutElastic, 0.2)).toBeCloseTo(1.125);
    // Fuera de rango se limita y una desconocida es lineal.
    expect(applyEasing(AnimationEasing.EaseInQuad, 2)).toBe(1);
    expect(applyEasing('inventada', 0.3)).toBeCloseTo(0.3);
    expect(applyEasing(undefined, 0.3)).toBeCloseTo(0.3);
  });

  it('se aplica al interpolar (tambien con keyframes)', () => {
    expect(interpolateTarget({ container: 'opacity', from: 0, to: 10 }, 0.5, AnimationEasing.EaseInQuad)).toBeCloseTo(2.5);
    expect(interpolateTarget({ container: 'scale', from: 0, keyframes: [10, 20] }, 0.5, AnimationEasing.EaseOutQuad)).toBeCloseTo(15);
  });

  it('el motor usa la curva de cada animacion', () => {
    const animations = new RendererAnimationEngine();
    const box = new Box(createContext(createEngine(), animations), 'b', {
      hasTransitionIn: { checked: true },
      transitionsIn: { values: [fade(AnimationType.In, 1000, { easing: AnimationEasing.EaseInQuad })] },
    });
    box.create();
    animations.seek(1500, 0);
    expect(box.opacity).toBeCloseTo(0.25);
  });

  it('todas tienen nombre en espanol para elegirlas', () => {
    expect(AnimationEasingLabels.map((v) => v.easing).sort()).toEqual([...all].sort());
    expect(AnimationEasingLabels[0].label).toBe('Lineal');
  });
});

describe('animaciones de un solo uso', () => {
  const flash = (onComplete: () => void, duration = 400): RendererAnimation => ({
    id: 'flash',
    type: AnimationType.Disposable,
    timeType: AnimationTimeType.AccumulatedTime,
    duration,
    targetParams: [{ container: 'opacity', from: 1, to: 0.2 }],
    onComplete,
  });

  it('al terminar se retiran solas, el objeto vuelve a la normalidad y avisan una vez', () => {
    const animations = new RendererAnimationEngine();
    const box = new Box(createContext(createEngine(), animations), 'b');
    box.create();
    const onComplete = vi.fn();
    animations.add(box, flash(onComplete));
    animations.seek(0, 200);
    expect(box.opacity).toBeCloseTo(0.6);
    expect(onComplete).not.toHaveBeenCalled();
    animations.seek(0, 400);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(animations.size).toBe(0);
    expect(box.opacity).toBe(1);
    animations.seek(0, 500);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('si el tiempo salta mas alla del final tambien terminan', () => {
    const animations = new RendererAnimationEngine();
    const box = new Box(createContext(createEngine(), animations), 'b');
    box.create();
    const onComplete = vi.fn();
    animations.add(box, flash(onComplete));
    animations.seek(0, 5000);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(animations.size).toBe(0);
  });

  it('antes de empezar no hacen nada', () => {
    const animations = new RendererAnimationEngine();
    const box = new Box(createContext(createEngine(), animations), 'b');
    box.create();
    const onComplete = vi.fn();
    animations.add(box, { ...flash(onComplete), delay: 300 });
    animations.seek(0, 100);
    expect(box.opacity).toBe(1);
    expect(animations.size).toBe(1);
  });
});

describe('controladores', () => {
  it('crea, aplica solo lo que cambio y quita', () => {
    const context = createContext();
    const controller = new RendererController((c, id, o) => new Box(c, id, o));
    controller.setup(context);
    const options = createBaseRendererOptions({}, 'b', 'db');
    const box = controller.addRenderer('b', options)! as Box;
    controller.markAsReady('b');
    const spyPosition = vi.spyOn(box, 'setPosition');
    const spyVisible = vi.spyOn(box, 'setVisible');
    const next = structuredClone(options);
    next.position = { x: { value: 0.3 }, y: { value: 0.4 }, z: { value: 0 } };
    controller.updateRenderer('b', options, next);
    expect(spyPosition).toHaveBeenCalledWith(0.3, 0.4, 0);
    expect(spyVisible).not.toHaveBeenCalled();
    expect(box.rootGroupObject.position.x).toBeCloseTo(0.3);
    // Las opciones se copian: cambiar el original no toca al renderer.
    next.position.x.value = 9;
    expect(box.getOptions().position.x.value).toBe(0.3);
    controller.removeRenderer('b');
    expect(controller.getRenderer('b')).toBeNull();
  });

  it('el registro reparte por tipo y un tipo puede tener varios controladores', () => {
    const context = createContext();
    const extra = new RendererController((c, id, o) => new Box(c, `${id}-extra`, o));
    const rendering = createDefaultRenderingController().register(VideoComponentType.Field3d, extra);
    rendering.setup(context);
    const options = createField3dOptions({}, null, defaultFieldSettings('football'), 'f', 'db');
    const renderers = rendering.addRenderer('f', VideoComponentType.Field3d, options);
    expect(renderers).toHaveLength(2);
    rendering.markAsReady('f', VideoComponentType.Field3d);
    const field = rendering.getRenderer('f', VideoComponentType.Field3d) as Field3dRenderer;
    expect(field).toBeInstanceOf(Field3dRenderer);
    rendering.updateRenderer('f', VideoComponentType.Field3d, options, { ...options, ...defaultFieldSettings('custom-grid'), lineColor: { color: '#00ff00' } } as any);
    expect(field.fieldModel.fieldType).toBe('custom-grid');
    expect(rendering.addRenderer('x', VideoComponentType.ColorPicker, options)).toEqual([]);
    rendering.removeRenderer('f', VideoComponentType.Field3d);
    expect(rendering.getRenderer('f', VideoComponentType.Field3d)).toBeNull();
    rendering.tearDown();
  });

  it('el radar actualiza solo sus propiedades cambiadas', () => {
    const rendering: RenderingController = createDefaultRenderingController();
    rendering.setup(createContext());
    const options = createFieldRadarOptions({}, null, defaultFieldSettings('football'), 'r', 'db');
    rendering.addRenderer('r', VideoComponentType.FieldRadar, options);
    rendering.markAsReady('r', VideoComponentType.FieldRadar);
    const radar = rendering.getRenderer('r', VideoComponentType.FieldRadar)!;
    const spy = vi.spyOn(radar as any, 'setBackgroundPadding');
    const spyTeam = vi.spyOn(radar as any, 'setTeamColor');
    rendering.updateRenderer('r', VideoComponentType.FieldRadar, options, { ...options, backgroundPadding: { value: 0.1 } } as any);
    expect(spy).toHaveBeenCalledWith(0.1);
    expect(spyTeam).not.toHaveBeenCalled();
  });
});

describe('RenderEngine: dibujos fuera de su tiempo', () => {
  it('no los actualiza, y al acercarse los pone al día antes de mostrarlos', () => {
    const engine = createEngine();
    const context = createContext(engine);
    const [near, always] = ['cerca', 'siempre'].map((id) => { const box = new Box(context, id); box.create(); box.markAsReady(); return box; });
    near.setAwakeRange({ start: 4000, end: 6000 });
    const at = (timeCount: number) => { const before = [near.updates, always.updates]; engine.seek({ timeCount } as any); return [near.updates - before[0], always.updates - before[1]]; };
    expect(at(1000)).toEqual([0, 1]);
    expect(at(4000)).toEqual([1, 1]);
    expect(at(6000)).toEqual([1, 1]);
    expect(at(6001)).toEqual([0, 1]);
    near.setAwakeRange(null);
    expect(at(5000)).toEqual([0, 1]);
    near.setAwakeRange(undefined);
    expect(at(5000)).toEqual([1, 1]);
  });
});

describe('RenderEngine.requestRender', () => {
  it('junta varias peticiones del mismo cuadro en un solo dibujo y se cancela al desmontar', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames[id - 1] = () => {}; });
    try {
      let draws = 0;
      const gpu: GpuRenderer = {
        autoClear: true, outputColorSpace: '', setPixelRatio: () => {}, setSize: () => {}, setViewport: () => {},
        getRenderTarget: () => null, setRenderTarget: () => {}, setClearAlpha: () => {}, clear: () => {}, clearDepth: () => {},
        render: () => {}, dispose: () => {},
      };
      const engine = new RenderEngine({ gpuRendererFactory: () => gpu });
      engine.setup({ width: 1600, height: 900 } as unknown as HTMLCanvasElement);
      engine.on('frameReady', () => draws++);
      engine.render();
      const before = draws;
      for (let i = 0; i < 5; i++) {
        engine.markRenderAsDirty();
        engine.requestRender();
      }
      expect(frames).toHaveLength(1);
      frames[0](0);
      const one = draws - before;
      expect(one).toBeGreaterThan(0);
      // Si ya se dibujó (nada sucio), el pedido no vuelve a dibujar.
      engine.requestRender();
      frames[1](0);
      expect(draws - before).toBe(one);
      // Un pedido pendiente se cancela al desmontar.
      engine.markRenderAsDirty();
      engine.requestRender();
      engine.tearDown();
      frames[2](0);
      expect(draws - before).toBe(one);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('RenderEngine.groundPointAtCanvas', () => {
  it('lleva un punto del lienzo al césped con la cámara calibrada (ida y vuelta)', () => {
    const engine = createEngine();
    const canvas = engine.getCamera2d();
    // Matriz 3×4 en metros (cámara en perspectiva mirando la cancha de 105 m).
    const projection = [10, 0, 2, 100, 0, 3, 8, 50, 0, 0.01, -0.02, 1];
    const rect = { x: 0, y: 0, width: 16 / 9, height: 1 };
    engine.setCalibratedCamera3d(fieldCalibrationCamera(projection, { width: 1280, height: 720 }, 105, rect, canvas));
    for (const ground of [{ x: 0.4, y: 0.3 }, { x: 0.1, y: 0.05 }, { x: 0.8, y: 0.6 }]) {
      const ndc = new THREE.Vector3(ground.x, ground.y, 0).project(engine.getActiveCamera3d());
      const onCanvas = new THREE.Vector3(ndc.x, ndc.y, 0).unproject(canvas);
      const back = engine.groundPointAtCanvas(onCanvas.x, onCanvas.y)!;
      expect(back.x).toBeCloseTo(ground.x, 6);
      expect(back.y).toBeCloseTo(ground.y, 6);
    }
    // Y al revés: del césped al lienzo, igual que proyectar con la cámara.
    for (const ground of [{ x: 0.4, y: 0.3 }, { x: 0.8, y: 0.6 }]) {
      const onCanvas = engine.canvasPointOfGround(ground.x, ground.y)!;
      const back = engine.groundPointAtCanvas(onCanvas.x, onCanvas.y)!;
      expect(back.x).toBeCloseTo(ground.x, 6);
      expect(back.y).toBeCloseTo(ground.y, 6);
    }
  });
});

describe('RenderEngine.setCalibrationGap', () => {
  it('en un cuadro sin calibración no dibuja lo 3D de la cancha, y vuelve a dibujarlo después', () => {
    const drawn: THREE.Scene[] = [];
    const gpu: GpuRenderer = {
      autoClear: true, outputColorSpace: '', setPixelRatio: () => {}, setSize: () => {}, setViewport: () => {},
      getRenderTarget: () => null, setRenderTarget: () => {}, setClearAlpha: () => {}, clear: () => {}, clearDepth: () => {},
      render: (scene) => { drawn.push(scene as THREE.Scene); }, dispose: () => {},
    };
    const engine = new RenderEngine({ gpuRendererFactory: () => gpu });
    engine.setup({ width: 1600, height: 900 } as unknown as HTMLCanvasElement);
    const scene2d = engine.createScene(false, false, null, true);
    const scene3d = engine.createScene(true, false, null, true);
    scene2d.add(new THREE.Mesh());
    scene3d.add(new THREE.Mesh());
    engine.addExternalScene(scene2d);
    engine.addExternalScene(scene3d);

    engine.setCalibrationGap(true);
    engine.markRenderAsDirty();
    engine.render();
    expect(drawn).toContain(scene2d);
    expect(drawn).not.toContain(scene3d);

    drawn.length = 0;
    engine.setCalibrationGap(false);
    engine.render();
    expect(drawn).toContain(scene3d);
  });
});
