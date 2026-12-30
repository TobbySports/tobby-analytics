import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { TimeCode } from '../../classes/time-code.class';
import { createTacticalBoardOptions, createSlideOptions } from '../../factories/rendering/slide-options.factory';
import { createGroupVideoAnnotationOptions } from '../../factories/rendering/group-options.factory';
import { createAnnotationBaseRendererOptions } from '../../factories/rendering/annotation-base-options.factory';
import { createTextAnnotationOptions } from '../../factories/rendering/text-options.factory';
import { createShapePlanarAnnotationOptions } from '../../factories/rendering/shape-options.factory';
import { DistanceType, SpeedType } from '../../models/units.model';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { ClipDescriptionLocalStorage } from '../local-storage/settings-local-storages';
import { AnimationType } from '../../models/rendering/animations/animation-type.model';
import { RendererAnimationEngine } from './animations/renderer-animation-engine';
import { RenderingContext } from './base-object.renderer';
import { createDefaultRenderingController } from './controllers/default-controllers';
import { loadAnimatedFrames } from './media/image-loading';
import { createAnimationSprite, GroupVideoRenderer, SlideRenderer, SpriteRenderer, TacticalBoardRenderer, WatermarkRenderer } from './media/image.renderers';
import { GpuRenderer, RenderEngine } from './render-engine';
import { RenderingCanvasType } from './rendering.model';
import { ShapePlanarRenderer } from './shapes/shape.renderers';
import { ClipDescriptionRenderer } from './text/clip-description.renderer';
import { getFontUrl, loadSystemFonts, needsSystemFonts, setSystemFontLoader, TextMeshLike } from './text/text-mesh';
import { TextRenderer, TextSizeFactor, toMaxWidth } from './text/text.renderer';
import { formatTimer, parseTextVariables, replaceTextVariables, TextVariableExamples, TextVariableType } from './text/text-variables';

/** Texto simulado: alto = lineas x tamano, `sync` responde enseguida. */
function createFakeText(): TextMeshLike {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial()) as unknown as TextMeshLike & { syncs: number };
  Object.assign(mesh, { text: '', fontSize: 0.05, syncs: 0, anchorX: 'center', anchorY: 'middle' });
  mesh.sync = (callback?: () => void) => {
    (mesh as any).syncs++;
    const lines = String(mesh.text).split('\n').length;
    mesh.geometry.boundingBox = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.3, lines * mesh.fontSize, 0));
    callback?.();
  };
  mesh.dispose = () => {};
  return mesh;
}

function setup(frame = 0, extra: Partial<RenderingContext> = {}) {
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
  const time = { value: new TimeCode({ timeCode: frame, frameRate: 25 }) };
  const context: RenderingContext = {
    renderEngine: engine,
    animationEngine: new RendererAnimationEngine(),
    canvasType: RenderingCanvasType.Annotation,
    allowEdition: false,
    get timeCode() {
      return time.value;
    },
    getMedia: () => null,
    createTextMesh: createFakeText,
    getTimelineInfo: () => ({ name: 'Contra 12', notes: 'Pressing alto', tags: ['ataque', 'derecha'] }),
    ...extra,
  };
  const rendering = createDefaultRenderingController();
  rendering.setup(context);
  return { engine, context, rendering, time };
}

const media = { id: 'm', timelineId: 't', workspaceId: 'w', width: 1920, height: 1080 };

describe('variables de texto', () => {
  it('reconoce cada variable con sus partes', () => {
    const vars = parseTextVariables('%speed.mph.track-7.2% y %distance.default-m.track-1.track-2.0% %countdown.1+5:30% %dimension.yd.width.away.1% %nada%');
    expect(vars.map((v) => v.type)).toEqual([TextVariableType.Speed, TextVariableType.Distance, TextVariableType.Timer, TextVariableType.Dimension]);
    expect(vars[0]).toMatchObject({ unit: SpeedType.Mph, trackId: '7', decimals: 2, useDefault: false });
    expect(vars[1]).toMatchObject({ unit: DistanceType.Meters, trackId: '1', toTrackId: '2', decimals: 0, useDefault: true });
    expect(vars[2]).toMatchObject({ countdown: true, decimals: 1, startOffsetSeconds: 330 });
    expect(vars[3]).toMatchObject({ unit: DistanceType.Yards, dimension: 'width', team: 'away', decimals: 1 });
  });

  it('el catálogo inserta las nueve variables con los valores por defecto de la referencia', () => {
    const examples = [
      TextVariableExamples.name('7'), TextVariableExamples.speed('7'), TextVariableExamples.distance('1', '2'),
      TextVariableExamples.distanceCovered('7'), TextVariableExamples.timer, TextVariableExamples.countdown,
      TextVariableExamples.homeWidth, TextVariableExamples.homeLength, TextVariableExamples.awayWidth,
      TextVariableExamples.awayLength, TextVariableExamples.title, TextVariableExamples.notes, TextVariableExamples.tags,
    ];
    expect(examples.every((value) => parseTextVariables(value).length === 1)).toBe(true);
    expect(TextVariableExamples.distance('1', '2')).toBe('%distance.default-m.track-1.track-2.0%');
    expect(new Set(examples.flatMap((value) => parseTextVariables(value).map((v) => v.type)))).toEqual(new Set(Object.values(TextVariableType)));
  });

  it('temporizador, cuenta regresiva y datos del clip', () => {
    const source = { time: 75500, startTime: 5000, endTime: 95000, title: 'Gol', notes: 'Remate', tags: ['a', 'b'] };
    expect(replaceTextVariables('%timer% / %countdown% / %timer.1+1:00%', source)).toBe('1:10 / 0:19 / 2:10.5');
    expect(replaceTextVariables('%title% - %notes% - %tags%', source)).toBe('Gol - Remate - a, b');
    expect(formatTimer(-3, 0)).toBe('0:00');
    expect([5.97, 59.96, 60, 0.3].map((v) => formatTimer(v, 1))).toEqual(['0:05.9', '0:59.9', '1:00.0', '0:00.3']);
  });

  it('sin tracking muestra valores neutros y con datos convierte unidades', () => {
    const base = { time: 0, startTime: 0, endTime: 0 };
    expect(replaceTextVariables('%name% %speed.kmh.1% %distance.m.0%', base)).toBe('Name – km/h – m');
    expect(replaceTextVariables('%distance-covered.yd.1% %dimension.m.width.home.0%', base)).toBe('– yd – m');
    // Un cero medido sí se muestra; las miniaturas llevan su número de ejemplo.
    expect(replaceTextVariables('%speed.kmh.1% %distance.m.1%', { ...base, speed: () => 0, distance: () => 0 })).toBe('0.0 km/h 0.0 m');
    expect(replaceTextVariables('%speed.kmh.1%', { ...base, noMeasure: '0.0' })).toBe('0.0 km/h');
    expect(replaceTextVariables('%speed.mph.0%', { ...base, speed: () => 10 })).toBe('22 mph');
    expect(replaceTextVariables('%distance.yd.1%', { ...base, distance: () => 10 })).toBe('10.9 yd');
    expect(replaceTextVariables('%speed.default-kmh.0%', { ...base, speed: () => 5, speedUnit: SpeedType.Mph })).toBe('11 mph');
  });

  it('las fuentes son locales y una desconocida usa la normal', () => {
    expect(getFontUrl('default', 'bold')).toBe('assets/fonts/inter-latin-700-normal.woff');
    expect(getFontUrl('inventada', 'cursiva')).toBe('assets/fonts/inter-latin-400-normal.woff');
    expect(toMaxWidth(-1)).toBe(Infinity);
  });

  it('usa las fuentes del sistema como la referencia (impact|regular), buscándolas una sola vez', async () => {
    const loader = vi.fn(async () => [
      { id: 'impact|regular', url: 'asset://impact.ttf' },
      { id: 'arial|bold', url: 'asset://arialbd.ttf' },
      { id: 'arial|regular', url: 'asset://arial.ttf' },
    ]);
    setSystemFontLoader(loader);
    try {
      // Antes de buscarlas se dibuja con Inter.
      expect(needsSystemFonts('impact')).toBe(true);
      expect(needsSystemFonts('default')).toBe(false);
      expect(getFontUrl('impact', 'regular')).toBe('assets/fonts/inter-latin-400-normal.woff');
      expect(getFontUrl('impact', 'bold')).toBe('assets/fonts/inter-latin-700-normal.woff');
      await loadSystemFonts();
      await loadSystemFonts();
      expect(loader).toHaveBeenCalledTimes(1);
      expect(needsSystemFonts('impact')).toBe(false);
      expect(getFontUrl('impact', 'regular')).toBe('asset://impact.ttf');
      expect(getFontUrl('arial', 'bold')).toBe('asset://arialbd.ttf');
      // Un estilo que la fuente no trae usa su normal; una familia que no está, Inter.
      expect(getFontUrl('impact', 'italic')).toBe('asset://impact.ttf');
      expect(getFontUrl('inventada', 'regular')).toBe('assets/fonts/inter-latin-400-normal.woff');
      expect(getFontUrl('default', 'regular')).toBe('assets/fonts/inter-latin-400-normal.woff');
    } finally {
      setSystemFontLoader(null);
    }
  });

  it('si no se pueden leer las fuentes del sistema sigue con Inter', async () => {
    setSystemFontLoader(async () => {
      throw new Error('sin permiso');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      await loadSystemFonts();
      expect(getFontUrl('impact', 'regular')).toBe('assets/fonts/inter-latin-400-normal.woff');
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      setSystemFontLoader(null);
    }
  });
});

describe('TextRenderer', () => {
  it('aplica estilo, gira para leerse derecho y actualiza las variables con el tiempo', () => {
    const { rendering, time } = setup(0);
    const options = createTextAnnotationOptions({ text: { text: '%title% %timer%' }, fontSize: { value: 0.2 }, outlineWidth: { value: 0.01 }, startTime: 1000, endTime: 9000 } as any, media, 'x', 'db', null);
    rendering.addRenderer('x', VideoComponentType.Text, options);
    rendering.markAsReady('x', VideoComponentType.Text);
    const text = rendering.getRenderer('x', VideoComponentType.Text) as TextRenderer;
    expect(text.textMesh.fontSize).toBeCloseTo(0.2 * TextSizeFactor);
    expect(text.textMesh.rotation.x).toBeCloseTo(Math.PI);
    expect(text.textMesh.outlineOffsetX).toBeGreaterThan(0);
    expect(text.displayedText).toBe('Contra 12 0:00');
    time.value = new TimeCode({ timeCode: 25 * 66, frameRate: 25 });
    text.update(time.value);
    expect(text.displayedText).toBe('Contra 12 1:05');
    expect(text.getHeight()).toBeGreaterThan(0);
  });

  it('sobre la cancha 3D vista desde arriba el texto no queda espejado (en 2D sigue igual)', () => {
    const { engine, rendering } = setup();
    // Cámara como la calibrada o la del radar: arriba de la cancha, mirando hacia abajo.
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.01, 100);
    camera.position.set(0.5, -0.3, 0.6);
    camera.up.set(0, 0, 1);
    camera.lookAt(0.5, 0.3, 0);
    camera.updateMatrixWorld();
    engine.setCalibratedCamera3d(camera);
    const add = (id: string, is3d: boolean, extra: object = {}) => {
      rendering.addRenderer(id, VideoComponentType.Text, createTextAnnotationOptions({ text: { text: '38 m' }, is3d: { checked: is3d }, ...extra } as any, media, id, 'db', null));
      rendering.markAsReady(id, VideoComponentType.Text);
      const text = rendering.getRenderer(id, VideoComponentType.Text) as TextRenderer;
      text.update(null);
      return text;
    };
    const flat = add('plano', false);
    expect(flat.textMesh.rotation.x).toBeCloseTo(Math.PI);
    const ground = add('cesped', true);
    expect(ground.textMesh.rotation.x).toBe(0);
    // En pantalla: la derecha del texto va a la derecha y su «arriba» hacia arriba.
    const mesh = ground.textMesh;
    mesh.updateWorldMatrix(true, false);
    const at = (x: number, y: number) => new THREE.Vector3(x, y, 0).applyMatrix4(mesh.matrixWorld).project(camera);
    const o = at(0, 0);
    const r = at(1e-3, 0).sub(o);
    const u = at(0, 1e-3).sub(o);
    expect(r.x * u.y - r.y * u.x).toBeGreaterThan(0);
    // Girado 180° sobre la cancha queda de cabeza: con «Orientar a cámara» se endereza.
    const upsideDown = add('cabeza', true, { rotation3d: { x: { value: 0 }, y: { value: 0 }, z: { value: Math.PI } }, orientateToCamera: { checked: true } });
    expect(upsideDown.textMesh.rotation.z).toBeCloseTo(Math.PI);
  });

  it('el controlador cambia contenido y estilo por separado', () => {
    const { rendering } = setup();
    const options = createTextAnnotationOptions({ text: { text: 'Hola' } } as any, media, 'x', 'db', null);
    rendering.addRenderer('x', VideoComponentType.Text, options);
    rendering.markAsReady('x', VideoComponentType.Text);
    const text = rendering.getRenderer('x', VideoComponentType.Text) as TextRenderer;
    const spyStyle = vi.spyOn(text, 'applyStyle');
    rendering.updateRenderer('x', VideoComponentType.Text, options, { ...options, text: { text: 'Chau' } } as any);
    expect(text.displayedText).toBe('Chau');
    expect(spyStyle).not.toHaveBeenCalled();
    rendering.updateRenderer('x', VideoComponentType.Text, options, { ...options, color: { color: '#ff0000' } } as any);
    expect(spyStyle).toHaveBeenCalled();
  });
});

describe('imagenes', () => {
  const fakeTexture = (width = 400, height = 200) => {
    const texture = new THREE.Texture();
    texture.image = { width, height };
    return texture;
  };

  it('el slide tiene el color de fondo y la imagen entra entera cuando carga', async () => {
    let resolve!: (t: THREE.Texture) => void;
    const { rendering } = setup(0, { loadImageTexture: () => new Promise((r) => (resolve = r)) });
    const options = createSlideOptions({ color: { color: '#112233' }, image: { path: 'C:/x.png' } } as any, media, 's', 'db');
    rendering.addRenderer('s', VideoComponentType.Slide, options);
    rendering.markAsReady('s', VideoComponentType.Slide);
    const slide = rendering.getRenderer('s', VideoComponentType.Slide) as SlideRenderer;
    expect(slide.backgroundMesh.material.color.getHexString()).toBe('112233');
    expect(slide.areResourcesReady).toBe(false);
    resolve(fakeTexture(400, 400));
    await vi.waitFor(() => expect(slide.areResourcesReady).toBe(true));
    expect(slide.image.mesh.visible).toBe(true);
    expect(slide.image.material.map!.flipY).toBe(false);
    // Imagen cuadrada en lienzo 16:9: alto completo.
    expect(slide.image.mesh.scale.y).toBeCloseTo(1);
  });

  it('la pizarra trae su cancha en 3D y le pasa la camara al lienzo', () => {
    const { rendering, engine } = setup();
    const options = createTacticalBoardOptions({}, media, 'b', 'db');
    rendering.addRenderer('b', VideoComponentType.TacticalBoard, options);
    rendering.markAsReady('b', VideoComponentType.TacticalBoard);
    const board = rendering.getRenderer('b', VideoComponentType.TacticalBoard) as TacticalBoardRenderer;
    expect(board.fieldRadar.is3d).toBe(true);
    expect(engine.getCamera3d().matrixWorld.equals(board.fieldRadar.camera3d.matrixWorld)).toBe(true);
    const camera = { ...options.camera3d, position: { x: { value: 0.5 }, y: { value: 2 }, z: { value: 1 } } };
    rendering.updateRenderer('b', VideoComponentType.TacticalBoard, options, { ...options, camera3d: camera } as any);
    expect(engine.getCamera3d().matrixWorld.elements[13]).toBeCloseTo(2);
    rendering.removeRenderer('b', VideoComponentType.TacticalBoard);
    expect(engine.getRendererObject('field-radar-b')).toBeNull();
  });

  it('un sprite animado avanza de cuadro con su transicion', async () => {
    const frames = [fakeTexture(), fakeTexture(), fakeTexture(), fakeTexture()];
    const { context } = setup(0, { loadImageFrames: async () => frames });
    const options = { ...createAnnotationBaseRendererOptions({ startTime: 0, endTime: 4000 } as any, media, 'sp', 'db'), sprite: { path: 'x.gif' }, sizeAll: { value: 0.2 }, hasTransitionLoop: { checked: true }, transitionsLoop: { values: [{ id: 'anim', type: AnimationType.Loop, duration: 1000, targetParams: [{ container: 'sprite', from: 0, to: 1 }] }] } } as any;
    const sprite = new SpriteRenderer(context, 'sp', options);
    sprite.create();
    sprite.markAsReady();
    await vi.waitFor(() => expect(sprite.frameCount).toBe(4));
    expect(sprite.billboard.visible).toBe(true);
    expect(sprite.groupObject.scale.x).toBeCloseTo(0.2);
    context.animationEngine!.seek(500, 0);
    expect(sprite.frameIndex).toBe(2);
    context.animationEngine!.seek(1750, 0);
    expect(sprite.frameIndex).toBe(3);
  });

  it('el rectángulo centrado (como la referencia) deja sus hijos en el centro y ancla hacia afuera', () => {
    const { context } = setup();
    const size = { x: { value: 0.4 }, y: { value: 0.1 } };
    const centered = new ShapePlanarRenderer(context, 'c', createShapePlanarAnnotationOptions({ size, centeredShape: { checked: true }, anchorPointVisualization: { x: { value: 0 }, y: { value: -0.5 }, z: { value: 0 } } }, media, 'c', 'db', null) as any);
    expect([centered.fillMesh.position.x, centered.fillMesh.position.y]).toEqual([-0.2, -0.05]);
    expect([centered.groupObject.position.x, centered.groupObject.position.y]).toEqual([0, -0.05]);
    // Los dibujos guardados antes (sin la marca) siguen saliendo de su esquina.
    const legacy = new ShapePlanarRenderer(context, 'l', createShapePlanarAnnotationOptions({ size, anchorPointVisualization: { x: { value: 0.5 }, y: { value: 0.5 }, z: { value: 0 } } }, media, 'l', 'db', null) as any);
    expect([legacy.fillMesh.position.x, legacy.groupObject.position.x]).toEqual([0, -0.2]);
  });

  it('offsetWidth hace que el fondo ligado a un jugador siga el ancho de su caja', () => {
    let width = 0.04;
    const { context } = setup(0, { playerPosition: () => ({ x: 0.5, y: 0.5, w: width, h: 0.12 }) });
    const options = createShapePlanarAnnotationOptions({
      size: { x: { value: 0.1 }, y: { value: 0.05 } },
      offsetWidth: { value: 2 },
      centeredShape: { checked: true },
      isTracking: { checked: true },
      trackIds: { values: ['7'] },
    } as any, media, 'tracked-shape', 'db', null) as any;
    const shape = new ShapePlanarRenderer(context, 'tracked-shape', options);
    shape.create();
    shape.markAsReady();
    const physicalWidth = () => Math.abs(shape.fillMesh.scale.x * shape.groupObject.scale.x);
    const before = physicalWidth();
    width = 0.12;
    shape.update(null);
    expect(physicalWidth()).toBeGreaterThan(before);
    shape.destroy();
  });

  it('como la referencia, los textos con «default-» usan las unidades elegidas en los ajustes', () => {
    const { rendering } = setup(0, { getUnits: () => ({ speedUnit: SpeedType.Mph, distanceUnit: DistanceType.Yards }) });
    const options = createTextAnnotationOptions({ text: { text: '%speed.default-kmh% %distance.default-m%' } } as any, media, 'u', 'db', null);
    rendering.addRenderer('u', VideoComponentType.Text, options);
    rendering.markAsReady('u', VideoComponentType.Text);
    const text = rendering.getRenderer('u', VideoComponentType.Text) as TextRenderer;
    text.update(null);
    expect(text.textMesh.text).toBe('– mph – yd');
  });

  it('las variables físicas leen velocidad, distancia y recorrido del tracking calibrado', () => {
    const speed = vi.fn((_mediaId: string | null, _trackId: string, _timeMs: number) => 10);
    const distance = vi.fn((_mediaId: string | null, _from: string, _to: string, _timeMs: number) => 12.5);
    const covered = vi.fn((_mediaId: string | null, _trackId: string, _startMs: number, _endMs: number) => 31.25);
    const { rendering } = setup(50, { playerSpeed: speed, playerDistance: distance, playerDistanceCovered: covered });
    const value = '%speed.kmh.track-7.1% · %distance.m.track-7.track-9.1% · %distance-covered.m.track-7.1%';
    const options = createTextAnnotationOptions({ text: { text: value }, startTime: 10 } as any, media, 'metrics', 'db', null);
    rendering.addRenderer('metrics', VideoComponentType.Text, options);
    rendering.markAsReady('metrics', VideoComponentType.Text);
    const renderer = rendering.getRenderer('metrics', VideoComponentType.Text) as TextRenderer;
    renderer.update(null);
    expect(renderer.textMesh.text).toBe('36.0 km/h · 12.5 m · 31.3 m');
    expect(speed.mock.calls[0].slice(0, 2)).toEqual(['m', '7']);
    expect(distance.mock.calls[0].slice(0, 3)).toEqual(['m', '7', '9']);
    expect(covered.mock.calls[0][1]).toBe('7');
  });

  it('como la referencia, la forma crece para abarcar su texto con «ajustar la forma al texto» (fitParentBounds)', () => {
    const { rendering } = setup();
    // Caja de 0,2 × 0,1 centrada; el texto de prueba mide 0,3 de ancho.
    rendering.addRenderer('box', VideoComponentType.ShapePlanar, createShapePlanarAnnotationOptions({ size: { x: { value: 0.2 }, y: { value: 0.1 } }, centeredShape: { checked: true } }, media, 'box', 'db', null));
    rendering.markAsReady('box', VideoComponentType.ShapePlanar);
    // El texto de prueba va de 0 a 0,3 en X: se corre para quedar centrado en la caja (como el de troika).
    const options = createTextAnnotationOptions({ text: { text: '12:00' }, fontSize: { value: 0.02 }, fitParentBounds: { checked: true }, position: { x: { value: -0.15 }, y: { value: 0 }, z: { value: 0 } } } as any, media, 'txt', 'db', null);
    rendering.addRenderer('txt', VideoComponentType.Text, options);
    rendering.markAsReady('txt', VideoComponentType.Text);
    rendering.setParentId('txt', VideoComponentType.Text, 'box', VideoComponentType.ShapePlanar);
    rendering.updateHierarchy('txt', VideoComponentType.Text);
    const text = rendering.getRenderer('txt', VideoComponentType.Text) as TextRenderer;
    const box = rendering.getRenderer('box', VideoComponentType.ShapePlanar) as ShapePlanarRenderer;
    text.update(null);
    const container = box.fillMesh.parent!;
    // El texto (0,3) sobresale de la caja (0,2): crece × 1,5 y un 5 % de margen.
    expect(container.scale.x).toBeCloseTo(1.5 * 1.05);
    // Nunca se achica por debajo de su tamaño.
    expect(container.scale.y).toBeGreaterThanOrEqual(1);
    // Sin la opción, vuelve a su tamaño.
    rendering.updateRenderer('txt', VideoComponentType.Text, options, { ...options, fitParentBounds: { checked: false } });
    text.update(null);
    expect(container.scale.x).toBe(1);
  });

  it('al cambiar de rectángulo a hexágono redondeado el borde sale completo (todos sus tramos)', () => {
    const { context } = setup(0);
    const options = createShapePlanarAnnotationOptions({ size: { x: { value: 0.4 }, y: { value: 0.2 } }, strokeWidth: { value: 0.21 } }, media, 'hex', 'db', null) as any;
    const shape = new ShapePlanarRenderer(context, 'hex', options);
    shape.create();
    shape.markAsReady();
    const segments = () => (shape.strokeMesh.geometry.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute).count;
    const rectangle = segments();
    // Lo que hace three.js al dibujar: recuerda cuántos tramos tenía.
    (shape.strokeMesh.geometry as unknown as { _maxInstanceCount: number })._maxInstanceCount = rectangle;
    const next = structuredClone(options);
    next.shapeType.selected = 'hexagon';
    next.borderRadius.value = 0.5;
    shape.setOptions(next);
    shape.updateGeometry();
    const geometry = shape.strokeMesh.geometry as unknown as { _maxInstanceCount?: number };
    expect(segments()).toBeGreaterThan(rectangle);
    // Geometría nueva: sin el conteo viejo, three.js dibuja todos los tramos.
    expect(geometry._maxInstanceCount).toBeUndefined();
  });

  it('la transición «Contorno de Forma» engrosa el borde (progreso × valor), como la referencia', () => {
    const { context } = setup(0);
    const shape = new ShapePlanarRenderer(context, 'stroke', createShapePlanarAnnotationOptions({ strokeWidth: { value: 0.01 } }, media, 'stroke', 'db', null) as any);
    shape.create();
    shape.markAsReady();
    const width = () => (shape as unknown as { _strokeMaterial: { linewidth: number } })._strokeMaterial.linewidth;
    const base = width();
    shape.applyAnimationValue('stroke', 0.5, { id: 'shape-stroke', type: 'in', targetParams: [{ container: 'stroke', from: 1, to: 0, data: { value: 0.02 } }] } as any);
    shape.update(null);
    expect(width()).toBeCloseTo(base * 2);
    shape.applyAnimationValue('stroke', null, { id: 'shape-stroke', type: 'in', targetParams: [] } as any);
    shape.update(null);
    expect(width()).toBeCloseTo(base);
  });

  it('el rectángulo se rellena con su imagen, teñida y con el desplazamiento de la forma', async () => {
    const texture = new THREE.Texture();
    const loadImageTexture = vi.fn(async () => texture);
    const { context } = setup(0, { loadImageTexture });
    const options = createShapePlanarAnnotationOptions({ size: { x: { value: 0.2 }, y: { value: 0.1 } }, image: { path: 'app:visualizations/tick.svg' }, shapeType: { selected: 'circle' } }, media, 'img', 'db', null) as any;
    const shape = new ShapePlanarRenderer(context, 'img', options);
    shape.create();
    shape.markAsReady();
    await Promise.resolve();
    await Promise.resolve();
    expect(loadImageTexture).toHaveBeenCalledWith('app:visualizations/tick.svg');
    const uniforms = (shape.fillMesh.material as THREE.ShaderMaterial).uniforms;
    expect(uniforms['hasTexture'].value).toBe(true);
    expect(uniforms['frame'].value).toBe(texture);
    // Círculo: la imagen se centra y se achica un poco, como la referencia.
    expect([uniforms['offset'].value.x, uniforms['repeat'].value.x]).toEqual([0.5, 0.9]);
    // Sin imagen (o con la marca de «elegir imagen») queda el color pleno.
    const plain = new ShapePlanarRenderer(context, 'plain', createShapePlanarAnnotationOptions({ image: { path: '*image required*' } }, media, 'plain', 'db', null) as any);
    plain.create();
    expect((plain.fillMesh.material as THREE.ShaderMaterial).uniforms['hasTexture'].value).toBe(false);
    expect(loadImageTexture).toHaveBeenCalledTimes(1);
  });

  it('una imagen reemplazada en el disco se vuelve a cargar, solo en los dibujos que la usan', async () => {
    let version = 1;
    const loadImageTexture = vi.fn(async (path: string) => Object.assign(fakeTexture(200, 100), { name: `${path}#${version}` }));
    const { context } = setup(0, { loadImageTexture });
    const shape = new ShapePlanarRenderer(context, 'img', createShapePlanarAnnotationOptions({ size: { x: { value: 0.2 }, y: { value: 0.1 } }, image: { path: 'C:/logo.png' } }, media, 'img', 'db', null) as any);
    const watermark = new WatermarkRenderer(context, 'wm', createAnnotationBaseRendererOptions({}, media, 'wm', 'db'), 'C:/logo.png');
    const other = new WatermarkRenderer(context, 'o', createAnnotationBaseRendererOptions({}, media, 'o', 'db'), 'C:/otra.png');
    const all = [shape, watermark, other];
    for (const renderer of all) { renderer.create(); renderer.markAsReady(); }
    const shown = () => [(shape.fillMesh.material as THREE.ShaderMaterial).uniforms['frame'].value?.name, watermark.image.material.map?.name, other.image.material.map?.name];
    await vi.waitFor(() => expect(shown()).toEqual(['C:/logo.png#1', 'C:/logo.png#1', 'C:/otra.png#1']));
    version = 2;
    for (const renderer of all) renderer.reloadImages(new Set(['C:/logo.png']));
    await vi.waitFor(() => expect(shown()).toEqual(['C:/logo.png#2', 'C:/logo.png#2', 'C:/otra.png#1']));
    expect(loadImageTexture).toHaveBeenCalledTimes(5);
  });

  it('el grupo atenua a sus hijos', () => {
    const { rendering, context } = setup();
    const options = createGroupVideoAnnotationOptions({ opacity: { value: 0.5 } }, media, 'g', 'db');
    rendering.addRenderer('g', VideoComponentType.Group, options);
    rendering.markAsReady('g', VideoComponentType.Group);
    const group = rendering.getRenderer('g', VideoComponentType.Group) as GroupVideoRenderer;
    const shape = new ShapePlanarRenderer(context, 'child', createShapePlanarAnnotationOptions({ size: { x: { value: 0.1 }, y: { value: 0.1 } } }, media, 'child', 'db', null) as any);
    shape.create();
    shape.markAsReady();
    shape.setParentId('g', VideoComponentType.Group);
    expect(shape.opacity).toBeCloseTo(0.5);
    rendering.updateRenderer('g', VideoComponentType.Group, options, { ...options, opacity: { value: 0.2 } } as any);
    group.update(null);
    expect(shape.opacity).toBeCloseTo(0.2);
    // Como la referencia, la transición (aparecer a la mitad) se multiplica por la opacidad del grupo.
    group.opacityAnimation = 0.5;
    expect(shape.opacity).toBeCloseTo(0.1);
  });

  it('la marca de agua es una imagen propia abajo a la derecha, encima de todo', async () => {
    const { context, engine } = setup(0, { loadImageTexture: async () => fakeTexture(200, 100) });
    const watermark = new WatermarkRenderer(context, 'wm', createAnnotationBaseRendererOptions({}, media, 'wm', 'db'), 'C:/logo.png');
    watermark.create();
    watermark.markAsReady();
    await vi.waitFor(() => expect(watermark.image.mesh.visible).toBe(true));
    expect(watermark.storageType).toBeNull();
    expect(watermark.image.mesh.scale.y).toBeCloseTo(watermark.image.mesh.scale.x / 2);
    expect(watermark.rootGroupObject.position.x).toBeGreaterThan(engine.getAspectRatio() / 2);
    expect(watermark.rootGroupObject.position.y).toBeGreaterThan(0.5);
  });

  it('decodifica cuadros de una imagen animada con la API del navegador', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ arrayBuffer: async () => new ArrayBuffer(4) } as Response);
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => {} } as any);
    class FakeDecoder {
      tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: 3 } };
      async decode() {
        return { image: { displayWidth: 4, displayHeight: 2, close: () => {} } as any };
      }
      close() {}
    }
    const frames = await loadAnimatedFrames('asset://x.gif', 'C:/x.gif', FakeDecoder as any);
    expect(frames).toHaveLength(3);
    expect(await loadAnimatedFrames('asset://x.jpg', 'C:/x.jpg', FakeDecoder as any)).toBeNull();
    expect(await loadAnimatedFrames('asset://x.gif', 'C:/x.gif', undefined)).toBeNull();
    fetchSpy.mockRestore();
    getContext.mockRestore();
  });
});

describe('sprites creados por una transicion', () => {
  const frames = () => [0, 1, 2, 3].map(() => {
    const texture = new THREE.Texture();
    texture.image = { width: 10, height: 10 };
    return texture;
  });

  function createOwner(type: AnimationType) {
    const { context } = setup(0, { loadImageFrames: async () => frames(), createAnimationSprite: (owner, id, options) => createAnimationSprite(owner, id, options) });
    const transitionKey = type === AnimationType.In ? 'In' : type === AnimationType.Out ? 'Out' : 'Loop';
    const options = createShapePlanarAnnotationOptions(
      {
        size: { x: { value: 0.2 }, y: { value: 0.2 } },
        startTime: 1000,
        endTime: 5000,
        [`hasTransition${transitionKey}`]: { checked: true },
        [`transitions${transitionKey}`]: { values: [{ id: 'explosion', type, duration: 1000, targetParams: [{ container: 'sprite', from: 0, to: 1, data: { options: { sprite: { path: 'C:/fx.gif' }, sizeAll: { value: 0.3 } } } }] }] },
      },
      media,
      'owner',
      'db',
      null,
    ) as any;
    const owner = new ShapePlanarRenderer(context, 'owner', options);
    owner.create();
    owner.markAsReady();
    return { owner, context };
  }

  it('aparece solo mientras corre la transicion, colgado de la anotacion, y avanza sus cuadros', async () => {
    const { owner, context } = createOwner(AnimationType.In);
    context.animationEngine!.seek(500, 0);
    expect(owner.animationSprites.size).toBe(0);
    context.animationEngine!.seek(1500, 0);
    const sprite = owner.animationSprites.get('explosion') as SpriteRenderer;
    expect(sprite).toBeInstanceOf(SpriteRenderer);
    expect(sprite.parentId).toBe('owner');
    expect(sprite.rootGroupObject.visible).toBe(true);
    expect(sprite.renderingType).toBe('animation');
    await vi.waitFor(() => expect(sprite.frameCount).toBe(4));
    context.animationEngine!.seek(1600, 0);
    expect(sprite.frameIndex).toBe(2);
    context.animationEngine!.seek(3000, 0);
    expect(sprite.rootGroupObject.visible).toBe(false);
  });

  it('se elimina con la anotacion y al cambiar sus transiciones', () => {
    const { owner, context } = createOwner(AnimationType.Loop);
    context.animationEngine!.seek(1500, 0);
    const sprite = owner.animationSprites.get('explosion') as SpriteRenderer;
    expect(sprite.rootGroupObject.visible).toBe(true);
    owner.reloadAnimations();
    expect(sprite.state).toBe('destroyed');
    context.animationEngine!.seek(1600, 0);
    const again = owner.animationSprites.get('explosion') as SpriteRenderer;
    expect(again).not.toBe(sprite);
    owner.destroy();
    expect(again.state).toBe('destroyed');
    expect(owner.animationSprites.size).toBe(0);
  });

  it('sin fabrica de sprites la transicion no rompe nada', () => {
    const { context } = setup();
    const options = createShapePlanarAnnotationOptions(
      { startTime: 0, endTime: 1000, hasTransitionLoop: { checked: true }, transitionsLoop: { values: [{ id: 'fx', type: AnimationType.Loop, duration: 500, targetParams: [{ container: 'sprite', from: 0, to: 1 }] }] } },
      media,
      'o',
      'db',
      null,
    ) as any;
    const owner = new ShapePlanarRenderer(context, 'o', options);
    owner.create();
    owner.markAsReady();
    context.animationEngine!.seek(200, 0);
    expect(owner.animationSprites.size).toBe(0);
  });
});

describe('descripcion de clip', () => {
  it('apila titulo, notas y etiquetas sobre un fondo y se ubica abajo', () => {
    const { context, engine } = setup();
    const settings = ClipDescriptionLocalStorage.GetDefaultData();
    const description = new ClipDescriptionRenderer(context, 'cd', settings, { title: 'Contra 12', notes: 'Pressing alto', tags: 'ataque, derecha' });
    description.create();
    description.markAsReady();
    const title = description.getText('title')!;
    const notes = description.getText('notes')!;
    const tags = description.getText('tags')!;
    expect(notes.rootGroupObject.position.y).toBeGreaterThan(title.rootGroupObject.position.y);
    expect(tags.rootGroupObject.position.y).toBeGreaterThan(notes.rootGroupObject.position.y);
    expect(description.background!.rootGroupObject.scale.x).toBeCloseTo(description.boxWidth);
    expect(description.background!.rootGroupObject.scale.y).toBeCloseTo(description.contentHeight);
    // groupPosition.y = 0.97: casi abajo, sin salirse.
    expect(description.rootGroupObject.position.y + description.contentHeight).toBeLessThanOrEqual(1);
    expect(description.rootGroupObject.position.x).toBeLessThan(engine.getAspectRatio());
  });

  it('sin notas ni fondo solo quedan los textos con contenido', () => {
    const { context } = setup();
    const settings = { ...ClipDescriptionLocalStorage.GetDefaultData(), hasBackground: { checked: false } };
    const description = new ClipDescriptionRenderer(context, 'cd', settings, { title: 'Gol', notes: '', tags: 'remate' });
    description.create();
    description.markAsReady();
    expect(description.getText('notes')).toBeNull();
    expect(description.background).toBeNull();
    description.setTexts({ title: '', notes: '', tags: '' });
    expect(description.contentHeight).toBe(0);
  });
});
