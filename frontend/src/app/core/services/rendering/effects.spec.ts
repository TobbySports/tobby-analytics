import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { TimeCode } from '../../classes/time-code.class';
import { createTraceOptions, createFutureTrailOptions, createLineOptions } from '../../factories/rendering/line-options.factory';
import { createHaloOptions, createRadarOptions, createRingAnnotationOptions, createShape3dOptions } from '../../factories/rendering/shape-options.factory';
import { createDraggerOptions, createMagnifierOptions, createOffsideOptions, createTeamSizeOptions } from '../../factories/rendering/tracking-options.factory';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { RendererAnimationEngine } from './animations/renderer-animation-engine';
import { BaseObjectRenderer, RenderingContext } from './base-object.renderer';
import { createDefaultRenderingController } from './controllers/default-controllers';
import { ChromaKeyRenderer, MaxChromaKeyColors } from './effects/chroma-key.renderer';
import { HaloRenderer, RadarRenderer, ringArcs, RingRenderer, Shape3dRenderer } from './effects/marker.renderers';
import {
  computeOffside,
  OffsideColors,
  OffsideRenderer,
  sampleAt,
  closestCurvePosition,
  simplifyPolyline,
  TeamBounds,
  teamBoundsOf,
  TeamSizeRenderer,
  TrackingOverlaySource,
  TrailRenderer,
  TrailSample,
  trailProgress,
  trailWindow,
} from './effects/tracking-overlays.renderers';
import { dominantColor, DraggerRenderer, isFrameDecoded, MagnifierRenderer, magnifierSpan, videoUvTransform, VideoImageSource } from './effects/video-effects.renderers';
import { Vec3 } from './geometry/curve.utils';
import { RibbonLineMaterial } from './geometry/line-material';
import { GpuRenderer, RenderEngine } from './render-engine';
import { RenderingCanvasType } from './rendering.model';
import { TextMeshLike } from './text/text-mesh';
import { TextRenderer } from './text/text.renderer';
import { LineRenderer } from './lines/line.renderers';
import { builtinItemOptions } from '../visualization.service';
import { toBuiltinVisualization } from '../visualization-catalog';
import { BuiltinDesigns as BuiltinPresetsData } from '../visualization-designs';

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

/** Texto simulado (troika usa workers y WebGL, que el entorno de tests no tiene). */
function createFakeText(): TextMeshLike {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial()) as unknown as TextMeshLike;
  Object.assign(mesh, { text: '', fontSize: 0.05 });
  mesh.sync = (callback?: () => void) => callback?.();
  mesh.dispose = () => {};
  return mesh;
}

/** Video simulado: ocupa todo el lienzo 16:9 y su imagen es cesped verde con un jugador blanco. */
function createFakeVideo(): VideoImageSource & { reads: number } {
  const texture = new THREE.Texture();
  texture.image = { width: 1280, height: 720 };
  const rect = { x: 0, y: 0, width: 16 / 9, height: 1 };
  const fake = {
    reads: 0,
    getTexture: () => texture,
    getVideoRect: () => rect,
    canvasToUv: (x: number, y: number): [number, number] => [(x - rect.x) / rect.width, (y - rect.y) / rect.height],
    readRegion: () => {
      fake.reads++;
      const data = new Uint8ClampedArray(10 * 10 * 4);
      for (let i = 0; i < 100; i++) {
        const player = i % 10 > 6;
        data.set(player ? [250, 250, 250, 255] : [30, 140, 40, 255], i * 4);
      }
      return { data, width: 10, height: 10 };
    },
  };
  return fake;
}

const at = (ms: number) => new TimeCode({ timeCode: new Date(ms), frameRate: 25 });

function setup(extra: Partial<RenderingContext> = {}) {
  const engine = createEngine();
  const animations = new RendererAnimationEngine();
  let timeCode: TimeCode | null = null;
  const context: RenderingContext = {
    renderEngine: engine,
    animationEngine: animations,
    canvasType: RenderingCanvasType.Annotation,
    allowEdition: false,
    get timeCode() {
      return timeCode;
    },
    getMedia: () => null,
    createTextMesh: createFakeText,
    ...extra,
  };
  const rendering = createDefaultRenderingController();
  rendering.setup(context);
  const add = <T>(id: string, type: VideoComponentType, options: any): T => {
    rendering.addRenderer(id, type, options);
    rendering.markAsReady(id, type);
    return rendering.getRenderer(id, type) as T;
  };
  /** Mueve el tiempo y actualiza un renderer como lo haria el lienzo. */
  const tick = (renderer: { update(t: TimeCode | null): void }, ms: number) => {
    timeCode = at(ms);
    renderer.update(timeCode);
  };
  return { engine, animations, context, rendering, add, tick };
}

const bbox = (mesh: THREE.Mesh) => {
  mesh.geometry.computeBoundingBox();
  return mesh.geometry.boundingBox!.clone();
};

describe('registro de efectos', () => {
  it('todos los efectos de la 5c-4 tienen renderer', () => {
    const { add } = setup();
    expect(add('r', VideoComponentType.Ring, createRingAnnotationOptions({}, null, 'r', null, null))).toBeInstanceOf(RingRenderer);
    expect(add('h', VideoComponentType.Halo, createHaloOptions({}, null, 'h', null, null))).toBeInstanceOf(HaloRenderer);
    expect(add('ra', VideoComponentType.Radar, createRadarOptions({}, null, 'ra', null, null))).toBeInstanceOf(RadarRenderer);
    expect(add('s', VideoComponentType.Shape3d, createShape3dOptions({}, null, 's', null))).toBeInstanceOf(Shape3dRenderer);
    expect(add('m', VideoComponentType.Magnifier, createMagnifierOptions({}, null, 'm', null, null))).toBeInstanceOf(MagnifierRenderer);
    expect(add('d', VideoComponentType.Dragger, createDraggerOptions({}, null, 'd', null, null))).toBeInstanceOf(DraggerRenderer);
    expect(add('t', VideoComponentType.Trace, createTraceOptions({}, null, 't', null, null))).toBeInstanceOf(TrailRenderer);
    expect(add('f', VideoComponentType.FutureTrail, createFutureTrailOptions({}, null, 'f', null, null))).toBeInstanceOf(TrailRenderer);
    expect(add('o', VideoComponentType.Offside, createOffsideOptions({}, null, 'o', null, null))).toBeInstanceOf(OffsideRenderer);
    expect(add('ts', VideoComponentType.TeamSize, createTeamSizeOptions({}, null, 'ts', null, null))).toBeInstanceOf(TeamSizeRenderer);
    expect(add('ck', VideoComponentType.ChromaKey, createMagnifierOptions({}, null, 'ck', null, null))).toBeInstanceOf(ChromaKeyRenderer);
  });
});

describe('marcadores', () => {
  it('el anillo es un aro cerrado o arcos con huecos', () => {
    expect(ringArcs(0, 0.5)).toHaveLength(1);
    const arcs = ringArcs(4, 0.5);
    expect(arcs).toHaveLength(4);
    // Como la referencia: cada arco cubre 31/32 de 1/(1 + gap) de su cuarto de vuelta, en sentido horario.
    const last = arcs[0][arcs[0].length - 1];
    expect(Math.atan2(last[1], last[0])).toBeCloseTo((-31 / 32) * (Math.PI / 3));
  });

  it('cambiar el radio y el color del anillo llega al dibujo', () => {
    const { add, rendering } = setup();
    const options = createRingAnnotationOptions({}, null, 'r', null, null) as any;
    const ring = add<RingRenderer>('r', VideoComponentType.Ring, options);
    const next = structuredClone(options);
    next.radius.value = 0.3;
    next.color.color = '#ff0000';
    rendering.updateRenderer('r', VideoComponentType.Ring, options, next);
    expect(ring.ringMesh.scale.x).toBeCloseTo(0.3);
    expect(((ring.ringMesh.material as THREE.ShaderMaterial).uniforms['color'].value as THREE.Color).getHexString()).toBe('ff0000');
  });

  it('anillo, halo y radar guardan la proporción con el alto del jugador, no con el ancho de su zancada', () => {
    const foot = { x: 0.5, y: 0.5, w: 0.04, h: 0.12, bodyHeight: 0.1 };
    const { add } = setup({ playerPosition: () => foot });
    const tracking = { isTracking: { checked: true }, trackIds: { values: ['7'] } };
    const ringOptions = createRingAnnotationOptions(tracking as any, null, 'tracked-ring', null, null) as any;
    const haloOptions = createHaloOptions(tracking as any, null, 'tracked-halo', null, null) as any;
    const radarOptions = createRadarOptions(tracking as any, null, 'tracked-radar', null, null) as any;
    const ring = add<RingRenderer>('tracked-ring', VideoComponentType.Ring, ringOptions);
    const halo = add<HaloRenderer>('tracked-halo', VideoComponentType.Halo, haloOptions);
    const radar = add<RadarRenderer>('tracked-radar', VideoComponentType.Radar, radarOptions);
    const physicalRadius = (mesh: THREE.Object3D, owner: BaseObjectRenderer) => mesh.scale.x * owner.groupObject.scale.x;
    const radii = () => {
      for (const renderer of [ring, halo, radar]) renderer.update(null);
      return [physicalRadius(ring.ringMesh, ring), physicalRadius(halo.ringMesh.parent!, halo), physicalRadius(radar.radarMesh, radar)];
    };
    const before = radii();
    expect(before[0]).toBeCloseTo((ringOptions.radius.value * 0.1) / 0.07);
    // Abre las piernas y se agacha en una zancada: el dibujo no late.
    Object.assign(foot, { w: 0.12, h: 0.09 });
    radii().forEach((value, index) => expect(value).toBeCloseTo(before[index]));
    // El jugador se ve el doble de alto: el dibujo también.
    foot.bodyHeight = 0.2;
    radii().forEach((value, index) => expect(value).toBeCloseTo(before[index] * 2));
  });

  it('en la cancha calibrada el anillo mide lo mismo sobre el césped aunque cambie la caja', () => {
    const foot = { x: 0.5, y: 0.5, w: 0.04, h: 0.12 };
    const { add } = setup({ playerPosition: () => foot });
    const options = createRingAnnotationOptions({ is3d: { checked: true }, isTracking: { checked: true }, trackIds: { values: ['7'] }, radius: { value: 0.007 } } as any, null, 'field-ring', null, null) as any;
    const ring = add<RingRenderer>('field-ring', VideoComponentType.Ring, options);
    for (const w of [0.04, 0.12]) {
      foot.w = w;
      ring.update(null);
      expect(ring.ringMesh.scale.x * ring.groupObject.scale.x).toBeCloseTo(0.007, 6);
    }
  });

  it('la forma 3D conserva volumen, profundidad y escalado en cubo, esfera y cilindro', () => {
    const { add, rendering, engine } = setup();
    const options = createShape3dOptions({
      type: { selected: 'cube' },
      size: { x: { value: 0.4 }, y: { value: 0.2 }, z: { value: 0.3 } },
    } as any, null, 's', null) as any;
    const shape = add<Shape3dRenderer>('s', VideoComponentType.Shape3d, options);
    expect(shape.mesh.geometry).toBeInstanceOf(THREE.BoxGeometry);
    expect(shape.mesh.scale.toArray()).toEqual([0.4, 0.2, 0.3]);
    expect(shape.mesh.material.depthTest).toBe(true);
    expect(shape.mesh.material.depthWrite).toBe(true);
    expect(shape.mesh.userData['is3d']).toBe(true);
    const sphere = structuredClone(options);
    sphere.type.selected = 'sphere';
    rendering.updateRenderer('s', VideoComponentType.Shape3d, options, sphere);
    expect(shape.mesh.geometry).toBeInstanceOf(THREE.SphereGeometry);
    const cylinder = structuredClone(sphere);
    cylinder.type.selected = 'cylinder';
    rendering.updateRenderer('s', VideoComponentType.Shape3d, sphere, cylinder);
    expect(shape.mesh.geometry).toBeInstanceOf(THREE.CylinderGeometry);
    expect(engine.getCamera3d()).toBeInstanceOf(THREE.PerspectiveCamera);
    expect(engine.getCamera3d().near).toBeGreaterThan(0);
  });

  it('la forma 3D usa su posición estable de cancha cuando hay calibración', () => {
    const { add } = setup({ getFieldCalibration: () => ({ lengthM: 105, widthM: 68 }) });
    const options = createShape3dOptions({
      position: { x: { value: 0.8 }, y: { value: 0.7 }, z: { value: 0.02 } },
      fieldPosition: { x: 0.25, y: 0.3 },
    } as any, null, 'field-shape', null) as any;
    const shape = add<Shape3dRenderer>('field-shape', VideoComponentType.Shape3d, options);
    shape.update(null);
    // fieldPosition es el apoyo sobre el césped; el centro sube medio alto.
    expect(shape.rootGroupObject.position.toArray()).toEqual([0.25, 0.3, 0.03]);
  });
});

describe('transiciones propias de cada tipo (como la referencia)', () => {
  const animation = (container: string, data: unknown) => ({ id: container, type: 'in', duration: 500, targetParams: [{ container, from: 0, to: 1, data }] }) as any;

  it('ancho de anillo y fundido de halo suman progreso × el valor elegido en su editor', () => {
    const { add } = setup();
    const ring = add<RingRenderer>('r', VideoComponentType.Ring, createRingAnnotationOptions({}, null, 'r', null, null) as any);
    ring.updateGeometry();
    ring.ringMesh.geometry.computeBoundingBox();
    const before = ring.ringMesh.geometry.boundingBox!.max.x;
    ring.applyAnimationValue('width', 0.5, animation('width', { value: 2 }));
    expect(ring.animatedValue('width')).toBe(1);
    ring.updateGeometry();
    ring.ringMesh.geometry.computeBoundingBox();
    expect(ring.ringMesh.geometry.boundingBox!.max.x).toBeGreaterThan(before);
    const halo = add<HaloRenderer>('h', VideoComponentType.Halo, createHaloOptions({}, null, 'h', null, null) as any);
    halo.applyAnimationValue('haloFade', 1, animation('haloFade', { value: -0.5 }));
    expect(halo.animatedValue('haloFade')).toBe(-0.5);
    // Sin valor elegido cuenta 1 (los dibujos guardados antes).
    halo.applyAnimationValue('haloFade', 0.25, animation('haloFade', undefined));
    expect(halo.animatedValue('haloFade')).toBe(0.25);
  });
});

describe('lupa y arrastrador', () => {
  it('la lupa amplia la zona del video donde esta', () => {
    const video = createFakeVideo();
    const { add, engine, rendering } = setup();
    engine.getImageMediaRenderer = (() => video) as any;
    const options = createMagnifierOptions({ position: { x: { value: 16 / 9 / 2 }, y: { value: 0.25 }, z: { value: 0 } } }, null, 'm', null, null) as any;
    const lens = add<MagnifierRenderer>('m', VideoComponentType.Magnifier, options);
    lens.update(null);
    expect(lens.uniforms['hasFrame'].value).toBe(true);
    const center = lens.uniforms['center'].value as THREE.Vector2;
    expect(center.x).toBeCloseTo(0.5);
    expect(center.y).toBeCloseTo(0.25);
    expect(magnifierSpan(1)).toBeLessThan(magnifierSpan(0.5));
    const next = structuredClone(options);
    next.radius.value = 0.2;
    rendering.updateRenderer('m', VideoComponentType.Magnifier, options, next);
    expect(lens.lensMesh.scale.x).toBeCloseTo(0.2);
  });

  it('la lupa que sigue a un jugador amplía donde está él ahora, no donde estaba', () => {
    const video = createFakeVideo();
    const foot = { x: 16 / 9 / 4, y: 0.25, w: 0.04, h: 0.12 };
    const { add, engine } = setup({ playerPosition: () => foot });
    engine.getImageMediaRenderer = (() => video) as any;
    const options = createMagnifierOptions({ isTracking: { checked: true }, trackIds: { values: ['7'] }, position: { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } } } as any, null, 'm', null, null) as any;
    const lens = add<MagnifierRenderer>('m', VideoComponentType.Magnifier, options);
    lens.update(null);
    foot.x = 16 / 9 / 2;
    lens.update(null);
    const expected = video.canvasToUv(lens.rootGroupObject.position.x, lens.rootGroupObject.position.y)!;
    expect(expected[0]).toBeCloseTo(0.5);
    expect((lens.uniforms['center'].value as THREE.Vector2).x).toBeCloseTo(expected[0]);
  });

  it('sin video la lupa no muestra imagen', () => {
    const { add } = setup();
    const lens = add<MagnifierRenderer>('m', VideoComponentType.Magnifier, createMagnifierOptions({}, null, 'm', null, null));
    lens.update(null);
    expect(lens.uniforms['hasFrame'].value).toBe(false);
  });

  it('el color dominante es el del cesped, no el del jugador', () => {
    const color = dominantColor(createFakeVideo().readRegion!(0, 0, 1, 1)!.data)!;
    expect(color[1]).toBeGreaterThan(color[0]);
    expect(color[1]).toBeCloseTo(140 / 255, 2);
    expect(dominantColor(new Uint8ClampedArray(0))).toBeNull();
  });

  it('el arrastrador mide el cesped una vez y se mueve del inicio al final', () => {
    const video = createFakeVideo();
    const { add, engine, rendering } = setup();
    engine.getImageMediaRenderer = (() => video) as any;
    const p = (x: number, y: number) => ({ x: { value: x }, y: { value: y }, z: { value: 0 } });
    const options = createDraggerOptions({ position: p(0.5, 0.5), startPoint: p(0.5, 0.5), endPoint: p(1, 0.5) }, null, 'd', null, null) as any;
    const dragger = add<DraggerRenderer>('d', VideoComponentType.Dragger, options);
    dragger.update(null);
    expect(dragger.chromaColor![1]).toBeCloseTo(140 / 255, 2);
    // En el origen, como la referencia, el jugador se tapa con el cesped y queda 'sourceOpacity' de él.
    const ghost = (dragger.ghostMesh.material as THREE.ShaderMaterial).uniforms;
    expect(ghost['isSource'].value).toBe(true);
    expect(ghost['imageOpacity'].value).toBeCloseTo(options.sourceOpacity.value);
    expect(dragger.ghostMesh.position.x).toBeCloseTo(0.5);
    expect(dragger.movedMesh.position.x).toBeCloseTo(1);
    dragger.update(null);
    expect(video.reads).toBe(1);
    // Con la transicion de entrada a mitad de camino, va por la mitad.
    (dragger.animationDatas as Record<string, { progress: number }>)['moveIn'] = { progress: 0.5 };
    dragger.update(null);
    expect(dragger.movedMesh.position.x).toBeCloseTo(0.75);
    // Como la referencia, mover la pieza (su zona) obliga a volver a medir el cesped.
    const next = structuredClone(options);
    next.position.x.value = 0.6;
    rendering.updateRenderer('d', VideoComponentType.Dragger, options, next);
    dragger.update(null);
    expect(video.reads).toBe(2);
  });
});

describe('chroma key', () => {
  it('recorta hasta 32 colores, sigue al video y tiene vistas de edicion', () => {
    const video = createFakeVideo();
    const { add, engine } = setup();
    engine.getImageMediaRenderer = (() => video) as any;
    const chroma = add<ChromaKeyRenderer>('ck', VideoComponentType.ChromaKey, createMagnifierOptions({}, null, 'ck', null, null));
    expect(chroma.frameMesh.visible).toBe(false);
    chroma.setColors(Array.from({ length: 40 }, () => ({ r: 0.1, g: 0.5, b: 0.1, threshold: 0.2, smoothing: 0.05 })));
    expect(chroma.colorCount).toBe(MaxChromaKeyColors);
    expect(chroma.frameMesh.visible).toBe(true);
    expect(chroma.frameMesh.scale.x).toBeCloseTo(16 / 9);
    chroma.setMaskType('mono');
    expect(chroma.maskType).toBe('mono');
    chroma.setMaskType('color');
    expect((chroma.frameMesh.material as THREE.ShaderMaterial).uniforms['maskType'].value).toBe(2);
    chroma.setColors([]);
    expect(chroma.frameMesh.visible).toBe(false);
  });

  it('calcula la mascara a resolución reducida y sólo cuando hay un cuadro visible', () => {
    const video = createFakeVideo();
    const { add, engine } = setup({
      getMedia: () => ({ chromaKey: { colors: { values: [] }, blurRadius: { value: 1 }, resolutionFactor: { value: 0.5 } } }) as any,
    });
    engine.getImageMediaRenderer = (() => video) as any;
    const renderTarget = vi.spyOn(engine, 'renderToTarget');
    const chroma = add<ChromaKeyRenderer>('ck', VideoComponentType.ChromaKey, createMagnifierOptions({ mediaId: 'm' }, null, 'ck', null, null));
    // Un video chico no se reduce: las piernas de los jugadores se perdían.
    expect(chroma.maskResolution).toEqual([1280, 720]);
    engine.render();
    expect(renderTarget).not.toHaveBeenCalled();
    chroma.setColors([{ r: 0.1, g: 0.5, b: 0.1, threshold: 0.2, smoothing: 0.05 }]);
    engine.render();
    expect(renderTarget).toHaveBeenCalledTimes(1);
    // Un 4K al tercio procesa 1280x720 píxeles, no 3840x2160 por cada color.
    const image = video.getTexture()!.image as { width: number; height: number };
    image.width = 3840;
    image.height = 2160;
    chroma.setResolutionFactor(1 / 3);
    chroma.update(null);
    expect(chroma.maskResolution).toEqual([1280, 720]);
  });
});

describe('estelas', () => {
  const samples: TrailSample[] = [0, 1, 2, 3, 4].map((i) => ({ time: 1000 + i * 1000, x: i * 0.1, y: i % 2 ? 0.05 : 0 }));

  it('rastro hasta ahora y trayectoria desde ahora, con el punto interpolado', () => {
    expect(sampleAt(samples, 1500)).toEqual([0.05, 0.025, 0]);
    expect(sampleAt(samples, 500)).toBeNull();
    const past = trailWindow(samples, 2500, false);
    expect(past).toHaveLength(3);
    expect(past[2][0]).toBeCloseTo(0.15);
    const future = trailWindow(samples, 2500, true);
    expect(future[0][0]).toBeCloseTo(0.15);
    expect(future).toHaveLength(4);
    // Antes de empezar: no hay rastro y la trayectoria es entera; despues, al reves.
    expect(trailWindow(samples, 0, false)).toEqual([]);
    expect(trailWindow(samples, 0, true)).toHaveLength(5);
    expect(trailWindow(samples, 9000, false)).toHaveLength(5);
    expect(trailWindow(samples, 9000, true)).toEqual([]);
  });

  it('simplificar quita puntos alineados y deja las esquinas', () => {
    const line: Vec3[] = [[0, 0, 0], [0.5, 0, 0], [1, 0, 0], [1, 0.5, 0], [1, 1, 0]];
    expect(simplifyPolyline(line, 0.001)).toEqual([[0, 0, 0], [1, 0, 0], [1, 1, 0]]);
  });

  it('calcula el avance por la posición proyectada sobre la curva, no por el tiempo', () => {
    const curve: Vec3[] = [[0, 0, 0], [1, 0, 0], [1, 1, 0]];
    const position = closestCurvePosition(curve, [1, 0.5, 0]);
    expect(position?.progress).toBeCloseTo(0.75);
    expect(position?.segment).toBe(1);
  });

  it('mantiene la rama local cuando una trayectoria se cruza consigo misma', () => {
    const crossing: Vec3[] = [[0, 0, 0], [1, 1, 0], [0, 1, 0], [1, 0, 0]];
    const intersection: Vec3 = [0.5, 0.5, 0];
    expect(closestCurvePosition(crossing, intersection)?.segment).toBe(0);
    // Al venir de la última rama sólo se inspecciona su vecindad, como durante reproducción.
    expect(closestCurvePosition(crossing, intersection, 2, 2)?.segment).toBe(2);
    expect(closestCurvePosition(crossing, intersection, 2, 2)?.progress).toBeGreaterThan(0.75);
  });

  function trailSetup(showFuture: boolean) {
    const requests: [string, number, number][] = [];
    const source: TrackingOverlaySource = {
      getTrail: (id, _media, start, end) => {
        requests.push([id, start, end]);
        return samples;
      },
    };
    const env = setup({ trackingSource: source });
    const factory = showFuture ? createFutureTrailOptions : createTraceOptions;
    const options = factory({ startTime: 1000, endTime: 5000 }, null, 'trail', null, null) as any;
    const trail = env.add<TrailRenderer>('trail', showFuture ? VideoComponentType.FutureTrail : VideoComponentType.Trace, options);
    return { ...env, trail, options, requests };
  }

  it('como la referencia: el rastro es todo el recorrido y se ve lo que el jugador ya paso', () => {
    const { trail, tick, requests } = trailSetup(false);
    tick(trail, 1500);
    // Se dibuja el recorrido entero del tiempo de la estela (al reves: desde el final), en
    // coordenadas absolutas de la cancha: la geometría es relativa a la posición del dibujo.
    const origin = trail.rootGroupObject.position.x;
    expect(bbox(trail.lineMesh).max.x + origin).toBeCloseTo(0.4, 1);
    expect(bbox(trail.lineMesh).min.x + origin).toBeLessThan(0.02);
    const material = trail.lineMesh.material as RibbonLineMaterial;
    expect(material.settings.style).toBe('freehand');
    const early = trail.visibleFrom;
    expect(material.settings.fadeStart).toBeCloseTo(early);
    tick(trail, 4000);
    // Con el tiempo se ve mas recorrido (se esconde menos del final hacia atras).
    expect(trail.visibleFrom).toBeLessThan(early);
    expect(trailProgress(samples, 3000)).toBeCloseTo(0.5);
    expect(trail.shadowMesh.visible).toBe(false);
    expect(requests.length).toBe(1);
    expect(requests[0]).toEqual(['trail', 1000, 5000]);
  });

  it('la trayectoria futura es todo el recorrido con flecha y se ve lo que falta; cambiar el intervalo la vuelve a pedir', () => {
    const { trail, tick, requests, rendering, options } = trailSetup(true);
    tick(trail, 1000);
    expect(trail.visibleFrom).toBeCloseTo(0);
    tick(trail, 3500);
    expect(trail.visibleFrom).toBeGreaterThan(0.5);
    // La flecha sigue 0,03 después del último punto (como la referencia) y es más ancha que la estela.
    const bounds = bbox(trail.lineMesh);
    const end = trail.path[trail.path.length - 1];
    const origin = trail.rootGroupObject.position;
    expect(Math.hypot(end[0] + origin.x - 0.4, end[1] + origin.y)).toBeCloseTo(0.03, 3);
    // Al llegar el jugador al último punto, lo que queda visible es ese tramo de la flecha.
    tick(trail, 5000);
    expect(trail.visibleFrom).toBeLessThan(1);
    expect(trail.visibleFrom).toBeGreaterThan(0.85);
    const next = structuredClone(options);
    next.endTime = 4000;
    rendering.updateRenderer('trail', VideoComponentType.FutureTrail, options, next);
    tick(trail, 3500);
    expect(requests.at(-1)).toEqual(['trail', 1000, 4000]);
  });

  it.each([VideoComponentType.Trace, VideoComponentType.FutureTrail])('empieza plana sobre el césped y «Grosor» le da volumen (%s)', (type) => {
    const env = setup({ trackingSource: { getTrail: () => samples } });
    const factory = type === VideoComponentType.Trace ? createTraceOptions : createFutureTrailOptions;
    const options = factory({ startTime: 1000, endTime: 5000 }, null, 'trail', null, null) as any;
    const trail = env.add<TrailRenderer>('trail', type, options);
    env.tick(trail, 3000);
    expect(trail.is3d).toBe(true);
    expect(trail.lineMesh.visible).toBe(true);
    const { min, max } = bbox(trail.lineMesh);
    expect(max.z - min.z).toBe(0);

    const thick = { ...options, thicknessMultiplier: { value: 2 } };
    env.rendering.updateRenderer('trail', type, options, thick);
    env.tick(trail, 3000);
    const raised = bbox(trail.lineMesh);
    expect(raised.max.z - raised.min.z).toBeGreaterThan(0);
  });

  it('las líneas comunes conservan su volumen en 3D', () => {
    const options = createLineOptions({}, null, 'line', null, null) as any;
    options.is3d = { checked: true };
    options.points = [{ x: { value: 0 }, y: { value: 0 } }, { x: { value: 1 }, y: { value: 0 } }];
    const line = setup().add<LineRenderer>('line', VideoComponentType.Line, options);
    const { min, max } = bbox(line.lineMesh);
    expect(max.z - min.z).toBeGreaterThan(0);
  });

  it('sin fuente de tracking no se dibuja nada', () => {
    const { add, tick } = setup();
    const trail = add<TrailRenderer>('t', VideoComponentType.Trace, createTraceOptions({ startTime: 0, endTime: 1000 }, null, 't', null, null));
    tick(trail, 500);
    expect(trail.lineMesh.visible).toBe(false);
  });

  it('vuelve a pedir el recorrido al elegir un jugador después de crear la estela', () => {
    let calls = 0;
    const env = setup({
      trackingSource: {
        getTrail: () => (++calls === 1 ? null : samples),
      },
    });
    const options = createFutureTrailOptions({ startTime: 1000, endTime: 5000 }, null, 'trail', null, null) as any;
    const trail = env.add<TrailRenderer>('trail', VideoComponentType.FutureTrail, options);
    env.tick(trail, 2000);
    expect(trail.lineMesh.visible).toBe(false);

    const withPlayer = structuredClone(options);
    withPlayer.trackIds = { values: ['20'] };
    env.rendering.updateRenderer('trail', VideoComponentType.FutureTrail, options, withPlayer);
    env.tick(trail, 2000);

    expect(calls).toBe(2);
    expect(trail.samples).toEqual(samples);
    expect(trail.lineMesh.visible).toBe(true);
  });
});

describe('fuera de juego', () => {
  const home: TeamBounds = { left: 0.2, right: 0.6, bottom: 0.1, top: 0.5 };
  const away: TeamBounds = { left: 0.4, right: 0.55, bottom: 0.1, top: 0.5 };

  it('el local ataca a la derecha: esta en fuera de juego si pasa al ultimo defensor', () => {
    expect(computeOffside(home, away, true)).toEqual({ defense: 0.55, attack: 0.6, isOffside: true });
    expect(computeOffside(home, { ...away, right: 0.7 }, true).isOffside).toBe(false);
    // Eligiendo al visitante: defiende el borde izquierdo del local.
    expect(computeOffside(home, away, false)).toEqual({ defense: 0.2, attack: 0.4, isOffside: false });
  });

  it('como la referencia: ubica sus piezas con los datos y el color automatico marca el fuera de juego', () => {
    let awayNow = away;
    const source: TrackingOverlaySource = { getTeamBounds: (_m, team) => (team === 0 ? home : awayNow), getFieldHeight: () => 0.65 };
    const env = setup({ trackingSource: source });
    const pieces = addBuiltin(env, 'offside');
    const root = pieces.root as OffsideRenderer;
    const defense = pieces.bySub('defense') as LineRenderer;
    const attack = pieces.bySub('attack') as LineRenderer;
    const gradient = pieces.byType(VideoComponentType.ShapePlanar)!;
    env.tick(root, 0);
    expect(defense.rootGroupObject.position.x).toBeCloseTo(0.55);
    expect(attack.rootGroupObject.position.x).toBeCloseTo(0.6);
    // Las lineas van de lado a lado de la cancha.
    expect(defense.rootGroupObject.scale.y).toBeCloseTo(0.65);
    const attackColor = () => ((attack.lineMesh.material as RibbonLineMaterial).uniforms['color'].value as THREE.Color).getHexString();
    expect(attackColor()).toBe(new THREE.Color(OffsideColors.offside).getHexString());
    // En fuera de juego no se ve el degradado.
    expect(gradient.rootGroupObject.visible).toBe(false);
    awayNow = { ...away, right: 0.7 };
    env.tick(root, 40);
    expect(attackColor()).toBe(new THREE.Color(OffsideColors.onside).getHexString());
    // Sin fuera de juego, el degradado va de la defensa hasta el arco.
    expect(gradient.rootGroupObject.visible).toBe(true);
    expect(gradient.rootGroupObject.scale.x).toBeCloseTo(0.3);
    expect(gradient.rootGroupObject.position.x).toBeCloseTo(0.7 + 0.15);
  });

  it('sin datos de los dos equipos sus piezas no se ven', () => {
    const env = setup({ trackingSource: { getTeamBounds: (_m, team) => (team === 0 ? home : null) } });
    const pieces = addBuiltin(env, 'offside');
    env.tick(pieces.root, 0);
    expect(pieces.children.every((piece) => !piece.rootGroupObject.visible)).toBe(true);
  });
});

describe('tamano de equipo', () => {
  const home: TeamBounds = { left: 0.1, right: 0.5, bottom: 0.1, top: 0.4 };
  const away: TeamBounds = { left: 0.3, right: 0.5, bottom: 0.2, top: 0.3 };
  const source: TrackingOverlaySource = { getTeamBounds: (_m, team) => (team === 0 ? home : away), getFieldLength: () => 100 };

  it('como la referencia: cada equipo va a su rectangulo, con las lineas por los lados y las medidas', () => {
    const env = setup({ trackingSource: source });
    const pieces = addBuiltin(env, 'team-size-lines');
    env.tick(pieces.root, 0);
    const homeGroup = pieces.byTeam('home');
    expect(homeGroup.rootGroupObject.visible).toBe(true);
    expect(homeGroup.rootGroupObject.position.x).toBeCloseTo(0.3);
    expect(homeGroup.rootGroupObject.position.y).toBeCloseTo(0.25);
    const length = pieces.inTeam('home', 'length', VideoComponentType.Line) as LineRenderer;
    // La linea del largo mide lo que el equipo y va por un costado (el local, del lado de abajo).
    expect(length.path[length.path.length - 1][0]).toBeCloseTo(0.4);
    expect(length.rootGroupObject.position.x).toBeCloseTo(-0.2);
    expect(length.rootGroupObject.position.y).toBeCloseTo(-0.15);
    const text = pieces.inTeam('home', 'length', VideoComponentType.Text) as TextRenderer;
    env.tick(text, 0);
    expect(text.textMesh.text).toBe('40 m');
  });

  it('el area toma el tamaño del equipo y eligiendo al visitante los textos cambian de equipo', () => {
    const env = setup({ trackingSource: source });
    const pieces = addBuiltin(env, 'team-size-area', { team: { selected: 'away' } });
    env.tick(pieces.root, 0);
    const shape = pieces.inTeam('home', undefined, VideoComponentType.ShapePlanar)!;
    // El grupo "local" muestra al equipo elegido primero (el visitante).
    expect(shape.rootGroupObject.scale.x).toBeCloseTo(0.2);
    expect(shape.rootGroupObject.scale.y).toBeCloseTo(0.1);
    const text = pieces.inTeam('home', 'width', VideoComponentType.Text) as TextRenderer;
    env.tick(text, 0);
    expect(text.textMesh.text).toBe('10 m');
  });

  it('el área más pequeña queda encima, aunque cambien los tamaños o el equipo elegido', () => {
    let swapped = false;
    const env = setup({ trackingSource: { ...source, getTeamBounds: (_m, team) => ((team === 0) !== swapped ? home : away) } });
    for (const selected of ['home', 'away']) {
      swapped = false;
      const pieces = addBuiltin(env, 'team-size-area', { team: { selected } });
      const order = (team: string) => pieces.inTeam(team, undefined, VideoComponentType.ShapePlanar)!.rootGroupObject.userData['groupOrder'];
      const bigFirst = selected === 'home';
      env.tick(pieces.root, 0);
      expect([order('home'), order('away')]).toEqual(bigFirst ? [2, 3] : [3, 2]);
      swapped = true;
      env.tick(pieces.root, 40);
      expect([order('home'), order('away')]).toEqual(bigFirst ? [3, 2] : [2, 3]);
      [pieces.root, ...pieces.children].reverse().forEach((renderer) => renderer.destroy());
    }
  });

  it('las posiciones negativas no estiran el rectángulo del equipo', () => {
    expect(teamBoundsOf([{ x: -0.02, y: 0.3 }, { x: 0.2, y: -0.01 }, { x: 0.5, y: 0.4 }])).toEqual({ left: 0.2, right: 0.5, bottom: 0.3, top: 0.4 });
    expect(teamBoundsOf([{ x: -0.1, y: 0.2 }])).toBeNull();
    expect(teamBoundsOf([])).toBeNull();
  });

  it('sin datos no se ve', () => {
    const env = setup();
    const pieces = addBuiltin(env, 'team-size-lines');
    env.tick(pieces.root, 0);
    expect(pieces.groups.every((group) => !group.rootGroupObject.visible)).toBe(true);
  });
});

/** Arma una visualización incluida como en la miniatura: sus piezas con su jerarquía. */
function addBuiltin(env: ReturnType<typeof setup>, presetId: string, rootExtra: Record<string, unknown> = {}) {
  const preset = BuiltinPresetsData.map(toBuiltinVisualization).find((p) => p.id === `builtin|${presetId}`)!;
  const ids = new Map(preset.items.map((item, i) => [item.key, `${presetId}|${i}`]));
  const renderers = new Map<string, BaseObjectRenderer<any>>();
  for (const item of preset.items) {
    const parent = item.parentKey ? preset.items.find((p) => p.key === item.parentKey) : undefined;
    const options = builtinItemOptions(item, parent, false, { x: 0, y: 0 }, true)!;
    Object.assign(options, { startTime: 0, endTime: 5000 }, item.parentKey ? {} : rootExtra);
    renderers.set(item.key, env.add<BaseObjectRenderer<any>>(ids.get(item.key)!, item.innerType, options));
  }
  for (const item of preset.items) {
    const parent = item.parentKey ? preset.items.find((p) => p.key === item.parentKey) : undefined;
    if (parent) {
      env.rendering.setParentId(ids.get(item.key)!, item.innerType, ids.get(parent.key)!, parent.innerType);
      env.rendering.updateHierarchy(ids.get(item.key)!, item.innerType);
    }
  }
  const meta = (key: string) => (preset.items.find((i) => i.key === key)!.options['metadata'] ?? {}) as { teamType?: string; subType?: string };
  const entries = preset.items.map((item) => ({ item, renderer: renderers.get(item.key)! }));
  const root = entries.find((e) => !e.item.parentKey)!.renderer;
  const groups = entries.filter((e) => e.item.innerType === VideoComponentType.Group).map((e) => e.renderer);
  return {
    root,
    groups,
    children: entries.filter((e) => e.item.parentKey).map((e) => e.renderer),
    bySub: (sub: string) => entries.find((e) => meta(e.item.key).subType === sub)!.renderer,
    byType: (type: VideoComponentType) => entries.find((e) => e.item.innerType === type)?.renderer,
    byTeam: (team: string) => entries.find((e) => e.item.innerType === VideoComponentType.Group && meta(e.item.key).teamType === team)!.renderer,
    inTeam: (team: string, sub: string | undefined, type: VideoComponentType) => {
      const group = entries.find((e) => e.item.innerType === VideoComponentType.Group && meta(e.item.key).teamType === team)!;
      return entries.find((e) => e.item.parentKey === group.item.key && e.item.innerType === type && meta(e.item.key).subType === sub)?.renderer;
    },
  };
}

describe('integridad física de los 70 presets', () => {
  it('todos se construyen, actualizan y conservan transformaciones/geometrías finitas con datos dinámicos', () => {
    const team = (index: 0 | 1) => index === 0
      ? { left: 0.15, right: 0.55, bottom: 0.1, top: 0.5 }
      : { left: 0.45, right: 0.85, bottom: 0.15, top: 0.55 };
    const tracking: TrackingOverlaySource = {
      getTrail: () => [{ time: 0, x: 0.2, y: 0.2 }, { time: 2500, x: 0.5, y: 0.35 }, { time: 5000, x: 0.75, y: 0.25 }],
      getTeamBounds: (_media, index) => team(index),
      getFieldHeight: () => 68 / 105,
      getFieldLength: () => 105,
    };
    const radarSource = {
      tracks: () => [{ trackId: '1', teamIndex: 0, number: 7, order: 0 }, { trackId: '3', teamIndex: 1, number: 9, order: 1 }],
      position: (id: string) => id === '1' ? [0.3, 0.2] as [number, number] : [0.7, 0.4] as [number, number],
      ball: () => [0.58, 0.32] as [number, number],
    };
    let count = 0;
    for (const data of BuiltinPresetsData) {
      const preset = toBuiltinVisualization(data);
      const env = setup({
        trackingSource: tracking,
        radarTrackSource: radarSource,
        getFieldCalibration: () => ({ lengthM: 105, widthM: 68 }),
        playerPosition: () => ({ x: 0.5, y: 0.5, w: 0.04, h: 0.12 }),
        playerName: (id) => `Jugador ${id}`,
        playerSpeed: () => 8,
        playerDistance: () => 12,
        playerDistanceCovered: () => 30,
        loadImageTexture: async () => null,
      });
      const pieces = addBuiltin(env, preset.id.replace('builtin|', ''));
      const renderers = [...new Set([pieces.root, ...pieces.children])];
      for (const renderer of renderers) {
        env.tick(renderer, 2500);
        renderer.rootGroupObject.updateMatrixWorld(true);
        renderer.rootGroupObject.traverse((object) => {
          expect([...object.position.toArray(), ...object.scale.toArray(), ...object.quaternion.toArray()].every(Number.isFinite), `${preset.name}: transformación inválida`).toBe(true);
          const position = (object as THREE.Mesh).geometry?.getAttribute?.('position') as THREE.BufferAttribute | undefined;
          if (position) expect(Array.from(position.array as ArrayLike<number>).every(Number.isFinite), `${preset.name}: geometría inválida`).toBe(true);
        });
      }
      [...renderers].reverse().forEach((renderer) => renderer.destroy());
      count += 1;
    }
    expect(count).toBe(70);
  });
});


describe('regresiones de la revisión de efectos', () => {
  it('distingue los cuadros que la GPU ya convierte (WebCodecs, exportación) de los del video', () => {
    const srgb = <T extends THREE.Texture>(texture: T): T => Object.assign(texture, { colorSpace: THREE.SRGBColorSpace });
    expect(isFrameDecoded(srgb(new THREE.DataTexture(new Uint8Array(4), 1, 1)))).toBe(true);
    expect(isFrameDecoded(srgb(Object.assign(new THREE.Texture(), { isVideoTexture: true })))).toBe(false);
    expect(isFrameDecoded(new THREE.Texture())).toBe(false);
    expect(isFrameDecoded(null)).toBe(false);
  });

  it('la etiqueta de «ID + Anillo» va sobre la cabeza y el anillo a los pies', () => {
    const foot = { x: 0.8, y: 0.6, w: 0.04, h: 0.12 };
    const env = setup({ playerPosition: () => foot });
    const zero = { position: { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } } };
    const common = { startTime: 0, endTime: 5000, isTracking: { checked: true } };
    const make = (id: string, extra: Record<string, unknown>, type = VideoComponentType.Ring) =>
      env.add<BaseObjectRenderer<any>>(id, type, { ...createRingAnnotationOptions({}, null, id, null, null), ...common, ...zero, ...extra });
    const group = make('grupo', { trackIds: { values: ['1'] } }, VideoComponentType.Group);
    const label = make('etiqueta', { inheritedTrackIds: ['1'], anchorPointTracking: { x: { value: 0 }, y: { value: -1.1 }, z: { value: 0 } } });
    const ring = make('anillo', { inheritedTrackIds: ['1'] });
    for (const id of ['etiqueta', 'anillo']) env.rendering.setParentId(id, VideoComponentType.Ring, 'grupo', VideoComponentType.Group);
    for (const renderer of [group, label, ring]) env.tick(renderer, 2500);
    const world = (renderer: BaseObjectRenderer<any>) => renderer.rootGroupObject.getWorldPosition(new THREE.Vector3());
    expect(world(ring).y).toBeCloseTo(0.6, 6);
    expect(world(label).x).toBeCloseTo(0.8, 6);
    expect(world(label).y).toBeCloseTo(0.6 - 1.1 * 0.12, 6);
  });

  it('los puntos del arrastrador se editan de forma independiente', () => {
    const options = createDraggerOptions();
    options.startPoint.x.value = 0.8;
    expect(options.endPoint.x.value).toBe(0);
    expect(options.position.x.value).toBe(0);
  });

  it('el arrastrador toma la imagen del origen y la actualiza al moverlo', () => {
    const video = createFakeVideo();
    const { add, engine, rendering } = setup();
    engine.getImageMediaRenderer = (() => video) as any;
    const options = createDraggerOptions();
    // Como la referencia, la zona se toma en la posicion de la pieza (al dibujarla, el punto de inicio).
    options.position.x.value = options.startPoint.x.value = 0.5;
    options.position.y.value = options.startPoint.y.value = 0.25;
    const dragger = add<DraggerRenderer>('d', VideoComponentType.Dragger, options);
    const center = () => (dragger.movedMesh.material as THREE.ShaderMaterial).uniforms['regionCenter'].value as THREE.Vector2;
    expect(center().x).toBeCloseTo(0.5 / (16 / 9));
    expect(center().y).toBeCloseTo(0.25);
    const next = structuredClone(options);
    next.position.x.value = next.startPoint.x.value = 0.8;
    rendering.updateRenderer('d', VideoComponentType.Dragger, options, next);
    dragger.update(null);
    expect(center().x).toBeCloseTo(0.8 / (16 / 9));
    expect(video.reads).toBe(2);
    (dragger.animationDatas as Record<string, { progress: number }>)['moveOut'] = { progress: 1 };
    dragger.update(null);
    expect(dragger.movedMesh.position.x).toBeCloseTo(0.8);
    dragger.updateMedia();
    dragger.update(null);
    expect(video.reads).toBe(3);
  });

  it('el chroma limpia los colores cuando el nuevo media no tiene ajustes', () => {
    let media: any = { chromaKey: { colors: { values: [{ r: 0, g: 0.5, b: 0, smoothing: 0.05 }] }, blurRadius: { value: 2 } } };
    const { add, engine } = setup({ getMedia: () => media });
    engine.getImageMediaRenderer = (() => createFakeVideo()) as any;
    const chroma = add<ChromaKeyRenderer>('ck', VideoComponentType.ChromaKey, createMagnifierOptions({ mediaId: 'm' }, null, 'ck', null, null));
    expect(chroma.colorCount).toBe(1);
    media = null;
    chroma.updateMedia();
    expect(chroma.colorCount).toBe(0);
    expect(chroma.frameMesh.visible).toBe(false);
  });

  it('el chroma respeta la opacidad heredada y evita umbrales sin suavizado válido', () => {
    const { add } = setup();
    const chroma = add<ChromaKeyRenderer>('ck', VideoComponentType.ChromaKey, createMagnifierOptions({}, null, 'ck', null, null));
    chroma.setColors([{ r: 0, g: 0.5, b: 0, smoothing: 0 }]);
    const u = chroma.frameMesh.material.uniforms;
    expect(u['chromaParams'].value[0].y).toBeGreaterThan(0);
    chroma.setOpacity(0.4);
    expect(u['opacity'].value).toBeCloseTo(0.4);
  });
});


it('los efectos conservan la orientacion del video girado', () => {
  const source = createFakeVideo();
  source.canvasToUv = (x, y) => [y, 1 - x / (16 / 9)];
  const transform = videoUvTransform(source, source.getVideoRect()!);
  const topLeft = new THREE.Vector3(0, 0, 1).applyMatrix3(transform);
  const bottomRight = new THREE.Vector3(1, 1, 1).applyMatrix3(transform);
  expect(topLeft.toArray()).toEqual([0, 1, 1]);
  expect(bottomRight.toArray()).toEqual([1, 0, 1]);
});
