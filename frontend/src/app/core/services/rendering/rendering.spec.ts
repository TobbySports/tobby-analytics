import { colorToCss } from '../../components/controls/edit-event';
import { TrackRoleColors } from '../../constants/tracking-data.constants';
import { createFieldRadarOptions } from '../../factories/rendering/field-options.factory';
import { createFreehandOptions, createLineOptions } from '../../factories/rendering/line-options.factory';
import { shapeFromGesture } from './drawing-gesture';
import { AnnotationDatabase } from '../database/annotation-database';
import { toBuiltinVisualization } from '../visualization-catalog';
import { BuiltinDesigns as BuiltinPresetsData } from '../visualization-designs';
import type { FieldRadarRenderer } from './fields/field-radar.renderer';
import { createCircleOptions, createPolygonOptions, createRingAnnotationOptions, createShape3dOptions, createShapePlanarAnnotationOptions } from '../../factories/rendering/shape-options.factory';
import { createGroupVideoAnnotationOptions } from '../../factories/rendering/group-options.factory';
import { describe, expect, it, vi } from 'vitest';
import { BehaviorSubject } from 'rxjs';
import * as THREE from 'three';
vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn(async () => {}), listen: vi.fn(async () => () => {}) }));
import { createBaseRendererOptions } from '../../factories/rendering/base-renderer-options.factory';
import { createVideoOptions } from '../../factories/rendering/slide-options.factory';
import { MediaType } from '../../models/database/media.model';
import { TimelineType } from '../../models/database/timeline.model';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { AnnotationType } from '../../models/rendering/annotation-type.model';
import { MediaDataPlayerService } from '../media-data-player.service';
import { PlaybackKind } from '../organizer/organizer-bridges';
import { Playback } from '../playback/playback.class';
import { PlaybackTimelineBridge } from '../playback/playback-timeline-bridge.class';
import { BaseObjectRenderer, RendererState, RenderingContext } from './base-object.renderer';
import { computeCamera2dFrustum, computeCanvasZoom, fitBoxZoom, fitMediaInCanvas, screenToWorld, zoomAroundPoint } from './camera.utils';
import { VideoRenderer } from './media/video.renderer';
import { FieldCalibrationPlayer } from './binary-data/field-calibration-player';
import { connectPlaybackToEngine, PlaybackCanvasController, resizeByCorner } from './playback-canvas.controller';
import { compareRenderObjects, computeRenderOrder, needsNewScene } from './render-order.utils';
import { GpuRenderer, RenderEngine } from './render-engine';
import { RendererUserData, RenderingCanvasType, RenderingType } from './rendering.model';

/** GPU simulada: registra que se dibujo y en que destino. */
function createFakeGpu() {
  let target: THREE.WebGLRenderTarget | null = null;
  const gpu: GpuRenderer & { renders: { scene: THREE.Object3D; camera: THREE.Camera; target: THREE.WebGLRenderTarget | null }[]; sizes: [number, number][]; disposed: boolean } = {
    autoClear: true,
    outputColorSpace: '',
    renders: [],
    sizes: [],
    disposed: false,
    setPixelRatio: () => {},
    setSize: (w, h) => gpu.sizes.push([w, h]),
    setViewport: () => {},
    getRenderTarget: () => target,
    setRenderTarget: (t) => (target = t),
    setClearAlpha: () => {},
    clear: () => {},
    clearDepth: () => {},
    render: (scene, camera) => gpu.renders.push({ scene, camera, target }),
    dispose: () => (gpu.disposed = true),
  };
  return gpu;
}

function createEngine(options: ConstructorParameters<typeof RenderEngine>[0] = {}) {
  const gpu = createFakeGpu();
  const engine = new RenderEngine({ ...options, gpuRendererFactory: () => gpu });
  const canvas = { width: 1600, height: 900 } as unknown as HTMLCanvasElement;
  expect(engine.setup(canvas)).toBe(true);
  return { engine, gpu };
}

function createContext(engine: RenderEngine, extra: Partial<RenderingContext> = {}): RenderingContext {
  return { renderEngine: engine, canvasType: RenderingCanvasType.Annotation, allowEdition: false, timeCode: null, getMedia: () => null, ...extra };
}

/** Renderer de prueba: un cuadrado que cuenta sus actualizaciones. */
class SquareRenderer extends BaseObjectRenderer {
  readonly mesh = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial());
  updates = 0;
  lastOpacity = 1;
  constructor(context: RenderingContext, id: string, payload: object = {}) {
    super(context, id, createBaseRendererOptions(payload as any, id, 'db'), VideoComponentType.ShapePlanar);
    this.addMesh(this.mesh, 'square', true, false, this.groupObject);
  }
  protected override onUpdate(): void {
    this.updates++;
  }
  protected override onOpacity(opacity: number): void {
    this.lastOpacity = opacity;
  }
}

function ready<T extends BaseObjectRenderer>(renderer: T): T {
  renderer.create();
  renderer.markAsReady();
  return renderer;
}

describe('camara 2D', () => {
  it('sin escala fija se ve el lienzo entero y la Y crece hacia abajo', () => {
    const state = { center: { x: 8 / 9, y: 0.5 }, zoom: 1, canvasZoom: 1, startCanvasSize: { width: 1600, height: 900 }, startAspectRatio: 16 / 9, startCanvasCenter: null };
    const { frustum } = computeCamera2dFrustum(state, false, 1600, 900);
    expect(frustum.left).toBeCloseTo(0);
    expect(frustum.right).toBeCloseTo(16 / 9);
    expect(frustum.top).toBeCloseTo(0);
    expect(frustum.bottom).toBeCloseTo(1);
  });

  it('con escala fija, agrandar el lienzo no cambia el zoom del dibujo', () => {
    expect(computeCanvasZoom(true, 900, 1800)).toBe(1);
    expect(computeCanvasZoom(false, 900, 1800)).toBe(0.5);
  });

  it('el zoom sobre un punto lo deja quieto en pantalla', () => {
    const center = { x: 1, y: 0.5 };
    const size = { x: 2, y: 1 };
    const screen = { x: 1.5, y: 0.2 };
    const before = screenToWorld(screen, center, size, 1);
    const nextCenter = zoomAroundPoint(center, size, 1, 2, screen);
    const after = screenToWorld(screen, nextCenter, size, 2);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('encuadrar una caja deja un 5% de margen', () => {
    const fit = fitBoxZoom({ minX: 0, minY: 0, maxX: 1, maxY: 0.5 }, 2)!;
    expect(fit.center).toEqual({ x: 0.5, y: 0.25 });
    expect(fit.zoom).toBeCloseTo(0.95 / 0.5);
    expect(fitBoxZoom({ minX: Infinity, minY: 0, maxX: -Infinity, maxY: 0 }, 2)).toBeNull();
  });

  it('el video entra entero y centrado', () => {
    expect(fitMediaInCanvas(16 / 9, 4 / 3)).toEqual({ x: 8 / 9, y: 0.5, scaleX: 4 / 3, scaleY: 1 });
    const narrow = fitMediaInCanvas(1, 16 / 9);
    expect(narrow.scaleX).toBe(1);
    expect(narrow.scaleY).toBeCloseTo(9 / 16);
    expect(narrow.y).toBe(0.5);
  });
});

describe('orden de dibujo', () => {
  const obj = (userData: RendererUserData, renderOrder = 0, z = 0) => ({ userData, renderOrder, z });

  it('fondo primero, ayudas de edicion al final y medias antes que anotaciones', () => {
    const items = [
      obj({ rendererType: VideoComponentType.Line, storageType: 'db', isEdition: true, date: 1 }),
      obj({ rendererType: VideoComponentType.Line, storageType: 'db', date: 2 }),
      obj({ rendererType: VideoComponentType.Video, storageType: 'db', date: 3 }),
      obj({ rendererType: VideoComponentType.Canvas, storageType: 'db', date: 4 }),
      obj({ rendererType: VideoComponentType.Text, storageType: null, date: 5 }),
    ];
    const sorted = [...items].sort(compareRenderObjects).map((v) => v.userData.date);
    expect(sorted).toEqual([4, 3, 2, 5, 1]);
  });

  it('entre anotaciones decide el grupo, despues el orden propio, la Z y la fecha', () => {
    const items = [
      obj({ rendererType: VideoComponentType.Line, storageType: 'db', groupOrder: 2, date: 1 }),
      obj({ rendererType: VideoComponentType.Line, storageType: 'db', groupOrder: 1, date: 2 }, 5),
      obj({ rendererType: VideoComponentType.Line, storageType: 'db', groupOrder: 1, date: 3 }, 1, 0.5),
      obj({ rendererType: VideoComponentType.Line, storageType: 'db', groupOrder: 1, date: 4 }, 1, 0.1),
    ];
    expect([...items].sort(compareRenderObjects).map((v) => v.userData.date)).toEqual([4, 3, 2, 1]);
  });

  it('el recorte del chroma key va después de lo marcado y antes de los demás dibujos', () => {
    const at = (userData: RendererUserData, date: number) => ({ userData: { storageType: 'db', date, ...userData } as RendererUserData, renderOrder: 0, z: 0 });
    const marked = at({ rendererType: VideoComponentType.Line, useChromaKey: true }, 3);
    const chroma = at({ rendererType: VideoComponentType.ChromaKey }, 9);
    const plain = at({ rendererType: VideoComponentType.Circle }, 1);
    const sorted = [plain, chroma, marked].sort(compareRenderObjects);
    expect(sorted.map((o) => o.userData.rendererType)).toEqual([VideoComponentType.Line, VideoComponentType.ChromaKey, VideoComponentType.Circle]);
  });

  it('escena nueva al cambiar 2D/3D, empezar edicion o rodear un chroma key', () => {
    const scene = { is3d: false, isExternal: false };
    expect(needsNewScene(null, null, {})).toBe(true);
    expect(needsNewScene(scene, { storageType: 'db' }, { storageType: 'db' })).toBe(false);
    expect(needsNewScene(scene, { storageType: 'db' }, { storageType: 'db', is3d: true })).toBe(true);
    expect(needsNewScene(scene, { storageType: 'db' }, { storageType: 'db', isEdition: true })).toBe(true);
    expect(needsNewScene(scene, { storageType: 'db', rendererType: VideoComponentType.ChromaKey }, { storageType: 'db' })).toBe(true);
    expect(needsNewScene(scene, { storageType: 'db' }, { storageType: 'live' })).toBe(true);
  });

  it('las animaciones quedan encima de todo y los hijos despues de los padres', () => {
    expect(computeRenderOrder(2, 1, { groupOrder: 3, originalRenderOrder: 4 })).toBe(2107);
    expect(computeRenderOrder(2, 0, { renderingType: RenderingType.Animation })).toBe(2000000);
  });
});

describe('RenderEngine', () => {
  it('usa la cámara calibrada solo para escenas 3D sin cámara propia', () => {
    const { engine, gpu } = createEngine();
    const renderer = ready(new SquareRenderer(createContext(engine), '3d', { is3d: { checked: true } }));
    renderer.set3dPerspective(true);
    const calibrated = new THREE.Camera();
    engine.setCalibratedCamera3d(calibrated);
    engine.render();
    expect(gpu.renders.find((entry) => entry.scene.userData['is3d'])?.camera).toBe(calibrated);
    engine.setCalibratedCamera3d(null);
    engine.render();
    expect(gpu.renders.filter((entry) => entry.scene.userData['is3d']).at(-1)?.camera).toBe(engine.getCamera3d());
  });

  it('con otra cámara calibrada (ej. otro zoom en pausa) los dibujos se vuelven a actualizar', () => {
    const { engine } = createEngine();
    const renderer = ready(new SquareRenderer(createContext(engine), '3d-zoom', { is3d: { checked: true } }));
    const update = vi.spyOn(renderer, 'update');
    engine.update(null);
    const before = update.mock.calls.length;
    // Mismo cuadro: sin cambios no se actualiza otra vez.
    engine.update(null);
    expect(update.mock.calls.length).toBe(before);
    engine.setCalibratedCamera3d(new THREE.Camera());
    engine.update(null);
    expect(update.mock.calls.length).toBe(before + 1);
  });

  it('prepara la GPU y solo dibuja cuando algo cambio', () => {
    const { engine, gpu } = createEngine();
    expect(gpu.autoClear).toBe(false);
    expect(gpu.outputColorSpace).toBe(THREE.SRGBColorSpace);
    engine.render();
    const count = gpu.renders.length;
    engine.render();
    expect(gpu.renders.length).toBe(count);
    engine.markRenderAsDirty();
    engine.render();
    expect(gpu.renders.length).toBeGreaterThanOrEqual(count);
  });

  it('las ayudas de edicion van en una escena aparte, despues del resto', () => {
    const { engine } = createEngine();
    const context = createContext(engine);
    const a = ready(new SquareRenderer(context, 'a'));
    const b = ready(new SquareRenderer(context, 'b'));
    b.setIsEdition(true);
    engine.render();
    const scenes = engine.scenes;
    expect(scenes.length).toBe(2);
    expect(scenes[0].children.includes(a.rootGroupObject)).toBe(true);
    expect(scenes[1].children.includes(b.rootGroupObject)).toBe(true);
    // Cada escena limpia la profundidad: la de edicion queda encima.
    expect(scenes[1].userData['isEdition']).toBe(true);
  });

  it('zoom con la rueda, limites y volver al zoom normal', () => {
    const { engine } = createEngine();
    const zooms: number[] = [];
    engine.on('zoom', (zoom) => zooms.push(zoom));
    engine.zoomIn({ x: 0.2, y: 0.2 });
    expect(engine.getCamera2dZoom()).toBeCloseTo(1.125);
    for (let i = 0; i < 100; i++) {
      engine.zoomIn();
    }
    expect(engine.getCamera2dZoom()).toBe(10);
    engine.resetZoom();
    expect(engine.getCamera2dZoom()).toBe(1);
    expect(zooms.length).toBeGreaterThan(0);
  });

  it('a menos resolucion dibuja a una textura y la copia a pantalla', () => {
    const { engine, gpu } = createEngine();
    const context = createContext(engine);
    ready(new SquareRenderer(context, 'a'));
    engine.setResolutionFactor(0.5);
    engine.render();
    const targets = gpu.renders.map((v) => v.target);
    expect(targets.some((t) => t instanceof THREE.WebGLRenderTarget && t.width === 800)).toBe(true);
    // La ultima pasada (la copia) va a la pantalla.
    expect(gpu.renders[gpu.renders.length - 1].target).toBeNull();
  });

  it('encuadra lo dibujado y avisa redimensiones', () => {
    const { engine } = createEngine({ centerOnMedia: true });
    const context = createContext(engine);
    const square = ready(new SquareRenderer(context, 'a'));
    square.setPosition(0.5, 0.5, 0);
    engine.fitCamera2dToScene();
    expect(engine.getCamera2dCenter().x).toBeCloseTo(0.5);
    expect(engine.getCamera2dZoom()).toBeCloseTo(0.95);
    const sizes: number[][] = [];
    engine.on('resize', (w, h) => sizes.push([w, h]));
    engine.setSize(800, 600);
    engine.render();
    expect(sizes).toEqual([[800, 600]]);
  });

  it('al cerrarse destruye los renderers y libera la GPU', () => {
    const { engine, gpu } = createEngine();
    const square = ready(new SquareRenderer(createContext(engine), 'a'));
    engine.tearDown();
    expect(square.state).toBe(RendererState.Destroyed);
    expect(gpu.disposed).toBe(true);
  });
});

describe('BaseObjectRenderer', () => {
  it('no se ve ni se actualiza hasta estar listo', () => {
    const { engine } = createEngine();
    const square = new SquareRenderer(createContext(engine), 'a');
    expect(square.rootGroupObject.visible).toBe(false);
    square.update(null);
    expect(square.updates).toBe(0);
    ready(square);
    expect(square.rootGroupObject.visible).toBe(true);
    expect(square.updates).toBe(1);
  });

  it('un hijo cuelga del anclaje del padre y hereda su opacidad', () => {
    const { engine } = createEngine();
    const context = createContext(engine);
    const parent = ready(new SquareRenderer(context, 'p'));
    const child = ready(new SquareRenderer(context, 'c'));
    child.setParentId('p', VideoComponentType.ShapePlanar);
    expect(child.rootGroupObject.parent).toBe(parent.groupObject);
    expect(engine.getRootRenderer('c')).toBe(parent);
    expect(engine.getHierarchyLevel('c')).toBe(1);
    parent.setOpacity(0.5);
    expect(child.opacity).toBe(0.5);
    expect(child.lastOpacity).toBe(0.5);
    child.setOpacity(0.5);
    expect(child.opacity).toBe(0.25);
    child.setParentId(null, null);
    expect(child.opacity).toBe(0.5);
    expect(child.rootGroupObject.parent).toBeInstanceOf(THREE.Scene);
  });

  it('las banderas de orden solo tocan sus propios objetos', () => {
    const { engine } = createEngine();
    const context = createContext(engine);
    const parent = ready(new SquareRenderer(context, 'p'));
    const child = ready(new SquareRenderer(context, 'c'));
    child.setParentId('p', VideoComponentType.ShapePlanar);
    parent.setOrder(7);
    expect((parent.mesh.userData as RendererUserData).groupOrder).toBe(7);
    expect((child.mesh.userData as RendererUserData).groupOrder).toBe(0);
  });

  it('avisa a la entrada que objetos se pueden elegir', () => {
    const { engine } = createEngine();
    const selectable: string[] = [];
    const removed: string[] = [];
    const context = createContext(engine, {
      allowEdition: true,
      addSelectableObject: (object) => selectable.push((object.userData as RendererUserData).rendererId!),
      removeSelectableObjects: (id) => removed.push(id),
    });
    const square = ready(new SquareRenderer(context, 'a'));
    expect(selectable).toEqual(['a']);
    square.destroy();
    expect(removed).toEqual(['a']);
    expect(engine.getRendererObject('a')).toBeNull();
  });
});

describe('VideoRenderer', () => {
  const media = (width: number, height: number, rotation = 0) => ({ id: 'm1', timelineId: 't1', workspaceId: 'w', type: MediaType.Video, video: { width, height, rotation, hasVideo: true } }) as any;

  function createVideo(mediaData: any, element: HTMLVideoElement | null) {
    const { engine } = createEngine();
    const context = createContext(engine, { getMedia: () => mediaData, getMediaElement: () => element });
    const options = createVideoOptions({}, { id: 'm1', timelineId: 't1', workspaceId: 'w', width: mediaData.video.width, height: mediaData.video.height }, 'v1', 'db');
    return { engine, video: ready(new VideoRenderer(context, 'v1', options)) };
  }

  it('mantiene la calibración en el cuadro presentado durante un salto y en pausa', () => {
    const element = document.createElement('video');
    let present!: VideoFrameRequestCallback;
    element.requestVideoFrameCallback = (cb) => { present = cb; return 1; };
    const { video } = createVideo(media(1280, 720), element);
    present(0, { mediaTime: 1666.16 } as VideoFrameCallbackMetadata);
    element.currentTime = 1680;
    expect(video.displayedSeconds).toBe(1666.16);
    present(1, { mediaTime: 1680 } as VideoFrameCallbackMetadata);
    expect(video.displayedSeconds).toBe(1680);
  });

  it('usa el <video> como textura, derecho (la camara tiene la Y hacia abajo)', () => {
    const element = document.createElement('video');
    const { video } = createVideo(media(1920, 1080), element);
    expect(video.texture).toBeInstanceOf(THREE.VideoTexture);
    expect(video.texture!.flipY).toBe(false);
    expect(video.texture!.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(video.areResourcesReady).toBe(true);
  });

  it('como la referencia: sin renderizado directo en GPU el cuadro se copia por la CPU antes de dibujarse', () => {
    const element = document.createElement('video');
    const { video } = createVideo(media(1920, 1080), element);
    expect(video.directGpuRendering).toBe(true);
    video.setDirectGpuRendering(false);
    expect(video.texture).toBeInstanceOf(THREE.CanvasTexture);
    expect(video.texture!.flipY).toBe(false);
    video.setDirectGpuRendering(true);
    expect(video.texture).toBeInstanceOf(THREE.VideoTexture);
  });

  it('entra centrado en el lienzo y con la forma en que se ve, sin girarlo otra vez', () => {
    const { video, engine } = createVideo(media(1440, 1080), null);
    const mesh = video.mesh;
    const root = video.rootGroupObject.position;
    // Lienzo 16:9, video 4:3: alto completo y bandas a los costados.
    expect(mesh.scale.x).toBeCloseTo(4 / 3);
    expect(mesh.scale.y).toBeCloseTo(1);
    expect(mesh.position.x + root.x).toBeCloseTo(engine.getAspectRatio() / 2);
    expect(mesh.position.y + root.y).toBeCloseTo(0.5);

    const rotated = createVideo(media(1920, 1080, 90), null).video.mesh;
    // La imagen llega ya derecha: girarla aquí la dejaría de lado.
    expect(rotated.rotation.z).toBe(0);
    // Las medidas del medio ya son las que se ven.
    expect(rotated.scale.x).toBeCloseTo(16 / 9);
    expect(rotated.scale.y).toBeCloseTo(1);
  });

  it.each([0, 90, 180, 270])('convierte puntos del lienzo a la imagen con rotacion %s', (rotation) => {
    const { video } = createVideo(media(1920, 1080, rotation), null);
    video.mesh.updateWorldMatrix(true, false);
    const point = video.mesh.localToWorld(new THREE.Vector3(-0.3, 0.2, 0));
    const uv = video.canvasToUv(point.x, point.y)!;
    expect(uv[0]).toBeCloseTo(0.2);
    expect(uv[1]).toBeCloseTo(0.7);
  });

  it('cada salto del video pide redibujar y al destruirse suelta la textura', () => {
    const element = document.createElement('video');
    const { video, engine } = createVideo(media(1920, 1080), element);
    engine.update(null);
    engine.render();
    expect(engine.isDirty()).toBe(false);
    element.dispatchEvent(new Event('seeked'));
    expect(engine.isDirty()).toBe(true);
    video.destroy();
    expect(video.texture).toBeNull();
  });
});

describe('conexion con el reproductor', () => {
  const timeline = (id: string, withVideo = true) => ({
    workspace: { id: 'w', name: 'w', path: '', folderPath: 'C:/w', lastOpened: 0, createdAt: null },
    timeline: {
      _id: id,
      timelineType: TimelineType.Video,
      start: 0,
      startOffset: 0,
      end: 10000,
      endOffset: 0,
      fps: 25,
      length: 10000,
      backgroundColor: '#112233',
      medias: withVideo ? [{ id: `m-${id}`, timelineId: id, workspaceId: 'w', type: MediaType.Video, video: { width: 1920, height: 1080, rotation: 0, hasVideo: true } }] : [],
    } as any,
  });

  it('los saltos actualizan todo y cada tick dibuja', () => {
    const { engine, gpu } = createEngine();
    const square = ready(new SquareRenderer(createContext(engine), 'a'));
    const clock = { t: 0 };
    const playback = new Playback('p', PlaybackKind.Annotation, { now: () => clock.t });
    playback.setTimes('t', { start: 0, startOffset: 0, end: 5000, endOffset: 0, fps: 25, length: 5000 });
    const subscription = connectPlaybackToEngine(playback, engine);
    const before = square.updates;
    playback.seekTime(2000);
    expect(square.updates).toBe(before + 1);
    playback.startAnimation();
    playback.play();
    clock.t += 40;
    const renders = gpu.renders.length;
    playback.animate();
    expect(gpu.renders.length).toBeGreaterThan(renders);
    playback.setResolutionFactor(0.5);
    expect(engine.getResolutionFactor()).toBe(0.5);
    subscription.unsubscribe();
  });

  it('muestra los dibujos por intervalo, aplica cambios y los retira al cambiar secuencia', () => {
    const save = vi.fn();
    const playback = new Playback('annotations', PlaybackKind.Annotation);
    const bridge = new PlaybackTimelineBridge(playback, new MediaDataPlayerService());
    const timelines = new BehaviorSubject<any>(timeline('t1'));
    bridge.setWorkspaceTimeline(timelines);
    const controller = new PlaybackCanvasController(playback, bridge, new MediaDataPlayerService(), { canvasType: RenderingCanvasType.Annotation, allowEdition: true, saveAnnotation: save, gpuRendererFactory: () => createFakeGpu() });
    controller.setup({ width: 1280, height: 720 } as HTMLCanvasElement);
    const item = AnnotationDatabase.GetDefaultDocument('annotation|test', 'w');
    item.timelineId = 't1';
    item.innerType = VideoComponentType.Circle;
    item.startTime = 1000; item.endTime = 3000;
    item.options = createCircleOptions({ radius: { x: { value: 0.1 }, y: { value: 0.1 } } });
    controller.setAnnotations([item]);
    expect(controller.videoRenderers[0].storageType).toBe('db');
    const renderer = controller.engine.getRendererObject(item._id)! as BaseObjectRenderer;
    expect(compareRenderObjects(
      { userData: controller.videoRenderers[0].rootGroupObject.userData, renderOrder: 0, z: 0 },
      { userData: renderer.rootGroupObject.userData, renderOrder: 0, z: 0 },
    )).toBeLessThan(0);
    expect(renderer.rootGroupObject.visible).toBe(false);
    playback.seekTime(2000);
    expect(renderer.rootGroupObject.visible).toBe(true);
    const inputEvent = { hit: { rendererId: item._id }, delta: { x: 0.2, y: 0.1 }, world: { x: 0, y: 0 }, additive: false, originalEvent: new Event('test') };
    const emit = (kind: string) => (controller.input as any).events.next({ ...inputEvent, kind });
    emit('dragstart'); emit('drag');
    expect(save).not.toHaveBeenCalled();
    emit('cancel');
    expect(renderer.rootGroupObject.position.x).toBe(item.options!['position'].x.value);
    emit('dragstart'); emit('drag'); emit('dragend');
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].options.position.x.value).toBeCloseTo(item.options!['position'].x.value + 0.2);
    playback.seekTime(4000);
    expect(renderer.rootGroupObject.visible).toBe(false);
    const moved = structuredClone(item);
    moved.options!['position'].x.value = 0.9;
    controller.setAnnotations([moved]);
    expect(renderer.rootGroupObject.position.x).toBe(0.9);
    timelines.next(timeline('t2'));
    expect(controller.engine.getRendererObject(item._id)).toBeNull();
    controller.tearDown();
  });

  it('crea por gesto sin guardar la previsualización y cancela sin documentos residuales', () => {
    const playback = new Playback('gestures', PlaybackKind.Annotation);
    const bridge = new PlaybackTimelineBridge(playback, new MediaDataPlayerService());
    const timelines = new BehaviorSubject<any>(timeline('t1'));
    bridge.setWorkspaceTimeline(timelines);
    const draft = AnnotationDatabase.GetDefaultDocument('annotation|draft', 'w');
    draft.timelineId = 't1'; draft.innerType = VideoComponentType.Circle; draft.endTime = 5000;
    draft.options = createCircleOptions({ radius: { x: { value: 0.1 }, y: { value: 0.1 } } });
    const save = vi.fn();
    const controller = new PlaybackCanvasController(playback, bridge, new MediaDataPlayerService(), { canvasType: RenderingCanvasType.Annotation, allowEdition: true, newAnnotation: () => draft, saveAnnotation: save, gpuRendererFactory: () => createFakeGpu() });
    controller.setup({ width: 1280, height: 720 } as HTMLCanvasElement);
    controller.setDrawingTool('circle');
    const emit = (kind: string) => (controller.input as any).events.next({ kind, hit: null, delta: { x: -0.4, y: 0.2 }, world: { x: 0.2, y: 0.6 }, originalEvent: new Event('test') });
    emit('dragstart'); emit('drag');
    expect(save).not.toHaveBeenCalled();
    expect(controller.engine.getRendererObject(draft._id)).not.toBeNull();
    emit('cancel');
    expect(controller.engine.getRendererObject(draft._id)).toBeNull();
    emit('dragstart'); emit('dragend');
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].options.radius.x.value).toBeCloseTo(0.2);
    expect(save.mock.calls[0][0].options.position.x.value).toBeCloseTo(0.4);
    timelines.next(timeline('t2'));
    expect(controller.engine.getRendererObject(draft._id)).toBeNull();
    controller.tearDown();
  });

  function canvasFor(extra: Record<string, unknown> = {}) {
    const playback = new Playback(`p-${Math.random()}`, PlaybackKind.Annotation);
    const bridge = new PlaybackTimelineBridge(playback, new MediaDataPlayerService());
    const timelines = new BehaviorSubject<any>(timeline('t1'));
    bridge.setWorkspaceTimeline(timelines);
    const save = vi.fn();
    const controller = new PlaybackCanvasController(playback, bridge, new MediaDataPlayerService(), { canvasType: RenderingCanvasType.Annotation, allowEdition: true, saveAnnotation: save, gpuRendererFactory: () => createFakeGpu(), ...extra });
    controller.setup({ width: 1280, height: 720 } as HTMLCanvasElement);
    const emit = (kind: string, world = { x: 0, y: 0 }, hit: unknown = null, delta = { x: 0, y: 0 }) => (controller.input as any).events.next({ kind, hit, delta, world, additive: false, originalEvent: new Event('test') });
    return { playback, controller, save, emit, timelines };
  }

  function doc(id: string, type: VideoComponentType, options: any, parentId: string | null = null) {
    const item = AnnotationDatabase.GetDefaultDocument(id, 'w');
    item.timelineId = 't1';
    item.innerType = type;
    item.endTime = 5000;
    item.parentId = parentId;
    item.options = options;
    return item;
  }

  it('al saltar en pausa, el anillo va a los pies del jugador en el cuadro que llega después', () => {
    const { playback, controller } = canvasFor();
    const video = document.createElement('video');
    let shown = 0;
    Object.defineProperties(video, { currentTime: { get: () => shown }, paused: { value: true }, seeking: { value: false } });
    controller.setMediaElement('m-t1', video);
    vi.spyOn(controller.videoRenderers[0], 'media', 'get').mockReturnValue({ id: 'm-t1' } as any);
    const boxOf = (_: string, seconds: number) => { const u = seconds < 1 ? 0.2 : 0.6; return { id: 7, u1: u, u2: u + 0.1, v1: 0.3, v2: 0.5 }; };
    controller.setPlayerPositionSource({ boxOf, boxesAt: () => [] } as any);
    controller.setAnnotations([doc('annotation|sigue', VideoComponentType.Ring, createRingAnnotationOptions({ isTracking: { checked: true }, trackIds: { values: ['7'] }, position: { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } } } as any, null, null, null, null))]);
    const clock = { t: performance.now() + 100 };
    (playback as any)._now = () => clock.t;
    playback.startAnimation();
    playback.animate();
    clock.t += 40;
    playback.animate();
    const ring = controller.engine.getRendererObject('annotation|sigue') as BaseObjectRenderer;
    const before = ring.rootGroupObject.position.x;
    // El tiempo del reproductor ya no cambia: solo llega el cuadro nuevo.
    shown = 3;
    clock.t += 40;
    playback.animate();
    const foot = (controller as any)._playerPosition('7');
    expect(foot.x).not.toBeCloseTo(before);
    expect(ring.rootGroupObject.position.x).toBeCloseTo(foot.x);
    controller.tearDown();
  });

  it('en todos los radares del catálogo, cada punto tiene el color del recuadro de ese jugador', () => {
    const { controller } = canvasFor();
    vi.spyOn(controller.videoRenderers[0], 'media', 'get').mockReturnValue({ id: 'm-t1' } as any);
    const roles = ['team0', 'team1', 'referee'] as const;
    controller.setPlayerPositionSource({ boxOf: () => null, boxesAt: () => [], players: () => roles.map((role, id) => ({ id, role })) } as any);
    const radars = BuiltinPresetsData.map(toBuiltinVisualization).flatMap((preset) => preset.items).filter((item) => item.innerType === VideoComponentType.FieldRadar);
    expect(radars).toHaveLength(6);
    controller.setAnnotations(radars.map((item, i) => doc(`annotation|radar-${i}`, item.innerType, createFieldRadarOptions(structuredClone(item.options)))));
    radars.forEach((item, i) => {
      const radar = controller.engine.getRendererObject(`annotation|radar-${i}`) as unknown as FieldRadarRenderer;
      const dots = roles.map((role, id) => [role, radar.playerMeshes.get(String(id))!.material as THREE.MeshPhongMaterial] as const);
      expect(dots.map(([role, dot]) => [item.name, role, `#${dot.color.getHexString()}`, dot.opacity])).toEqual(roles.map((role) => [item.name, role, TrackRoleColors[role], 1]));
    });
    controller.tearDown();
  });

  it('los radares y sus áreas de equipo van del color de los recuadros del video', () => {
    const items = BuiltinPresetsData.flatMap((data) => toBuiltinVisualization(data).items);
    const radars = items.filter((item) => item.innerType === VideoComponentType.FieldRadar);
    expect(radars).toHaveLength(6);
    for (const { options } of radars) {
      expect([options['teamAColor'].color, options['teamBColor'].color, options['teamCColor'].color].map((c: string) => c.toLowerCase()))
        .toEqual([TrackRoleColors.team0, TrackRoleColors.team1, TrackRoleColors.referee].map((c) => c.toLowerCase()));
    }
    const board = toBuiltinVisualization(BuiltinPresetsData.find((data) => data.id === 'builtin|field-radar-2d-team-size')!).items;
    const areas = board.filter((item) => item.innerType === VideoComponentType.ShapePlanar)
      .map((item) => [board.find((parent) => parent.key === item.parentKey)?.options['metadata']?.teamType, item.options['color'].color]);
    expect(areas).toEqual([
      ['home', colorToCss({ color: TrackRoleColors.team0, opacity: 30 })],
      ['away', colorToCss({ color: TrackRoleColors.team1, opacity: 30 })],
    ]);
  });

  it('no guarda visualizaciones 3D sin calibración activa y explica el motivo', () => {
    const rejected = vi.fn();
    const { controller, save } = canvasFor({ onDrawingRejected: rejected });
    const shape = doc('annotation|3d-no-field', VideoComponentType.Shape3d, {
      position: { x: { value: 0.2 }, y: { value: 0.3 }, z: { value: 0 } },
    });

    (controller as any)._saveAnnotation(shape, true);

    expect(save).not.toHaveBeenCalled();
    expect(rejected).toHaveBeenCalledWith('field-calibration-required');
    controller.tearDown();
  });

  it('con pausas en la secuencia, la calibración y el tracking se leen en el tiempo del video', () => {
    // Pausa de 1 s a 3 s: a los 5 s de la secuencia se ve el segundo 3 del video.
    const { controller, playback } = canvasFor({ pauses: () => [{ start: 1000, end: 3000 }] });
    const frameAt = vi.fn(() => ({ frame_index: 0 }));
    (controller as any)._fieldCalibrationPlayer = { frameAt, projectionAt: () => null };
    playback.seekTime(5000);
    expect((controller as any)._hasActiveFieldCalibration()).toBe(true);
    expect(frameAt).toHaveBeenLastCalledWith(3000);
    // Dentro de la pausa, el cuadro congelado (el del inicio de la pausa).
    playback.seekTime(2000);
    (controller as any)._hasActiveFieldCalibration();
    expect(frameAt).toHaveBeenLastCalledWith(1000);
    expect((controller as any)._context.mediaTimeMs(5000)).toBe(3000);
    controller.tearDown();
  });

  it('una línea 3D dibujada (ej. la «Distancia») guarda sus puntos en coordenadas de cancha', () => {
    const draft = doc('annotation|line-3d', VideoComponentType.Line, createLineOptions({ is3d: { checked: true } }, null, null, null, null));
    const { controller, save, emit } = canvasFor({ newAnnotation: () => draft });
    // Cancha simulada: el césped que se ve en (x, y) del lienzo es (x/2, y/2).
    vi.spyOn(controller.engine, 'groundPointAtCanvas').mockImplementation((x, y) => ({ x: x / 2, y: y / 2 }));
    controller.setDrawingTool('line');
    // Del (0,2; 0,2) al (0,6; 0,4) del lienzo.
    emit('dragstart', { x: 0.6, y: 0.4 }, null, { x: 0.4, y: 0.2 });
    emit('dragend', { x: 0.6, y: 0.4 }, null, { x: 0.4, y: 0.2 });
    expect(save).toHaveBeenCalledTimes(1);
    const options = save.mock.calls[0][0].options;
    // Antes quedaba (0,4; 0,3): el punto medio del lienzo leído como si fuera de cancha.
    expect([options.position.x.value, options.position.y.value].map((v: number) => +v.toFixed(4))).toEqual([0.2, 0.15]);
    const ends = options.points.map((p: any) => [p.x.value + options.position.x.value, p.y.value + options.position.y.value].map((v: number) => +v.toFixed(4)));
    expect(ends).toEqual([[0.1, 0.1], [0.3, 0.2]]);
    controller.tearDown();
  });

  it('arrastrar un dibujo 3D lo mueve sobre el césped, también si sigue a un jugador', () => {
    const { controller } = canvasFor();
    (controller as any)._hasActiveFieldCalibration = () => true;
    // El césped se ve al doble en el lienzo.
    vi.spyOn(controller.engine, 'canvasPointOfGround').mockImplementation((x, y) => ({ x: x * 2, y: y * 2 }));
    vi.spyOn(controller.engine, 'groundPointAtCanvas').mockImplementation((x, y) => ({ x: x / 2, y: y / 2 }));
    const line = doc('annotation|drag-3d', VideoComponentType.Line, createLineOptions({ is3d: { checked: true }, position: { x: { value: 0.3 }, y: { value: 0.2 }, z: { value: 0 } } }, null, null, null, null));
    (controller as any)._dragAnchor = new THREE.Vector3(0.3, 0.2, 0);
    let moved = (controller as any)._translateForDrag(line, 0.2, 0);
    // 0,2 del lienzo son 0,1 de cancha (antes se sumaba 0,2 tal cual).
    expect(moved.options.position.x.value).toBeCloseTo(0.4);
    expect(moved.options.position.y.value).toBeCloseTo(0.2);
    // Con jugador la posición es un desplazamiento desde sus pies: se suma lo mismo.
    const tracked = doc('annotation|drag-3d-tracked', VideoComponentType.Ring, { is3d: { checked: true }, position: { x: { value: 0.01 }, y: { value: 0 }, z: { value: 0 } } });
    (controller as any)._dragAnchor = new THREE.Vector3(0.5, 0.5, 0);
    moved = (controller as any)._translateForDrag(tracked, 0.2, 0);
    expect(moved.options.position.x.value).toBeCloseTo(0.11);
    controller.tearDown();
  });

  it('un punto y una copia con Alt de un dibujo 3D quedan bajo el ratón, no corridos', () => {
    const duplicate = vi.fn();
    const { controller, save, emit } = canvasFor({ duplicateAnnotation: duplicate });
    (controller as any)._hasActiveFieldCalibration = () => true;
    // El césped se ve al doble en el lienzo.
    vi.spyOn(controller.engine, 'canvasPointOfGround').mockImplementation((x, y) => ({ x: x * 2, y: y * 2 }));
    vi.spyOn(controller.engine, 'groundPointAtCanvas').mockImplementation((x, y) => ({ x: x / 2, y: y / 2 }));
    const at = (x: number, y: number) => ({ x: { value: x }, y: { value: y } });
    const line = doc('annotation|puntos', VideoComponentType.Line, createLineOptions({ is3d: { checked: true }, position: { ...at(0.3, 0.2), z: { value: 0 } }, points: [at(-0.1, 0), at(0.1, 0)] } as any, null, null, null, null));
    controller.setAnnotations([line]);
    const hit = { rendererId: line._id, object: { userData: { annotationPointIndex: 1 } } };
    emit('dragstart', { x: 0.8, y: 0.4 }, hit);
    emit('dragend', { x: 1, y: 0.4 }, hit, { x: 0.2, y: 0 });
    expect(save.mock.calls[0][0].options.points[1].x.value).toBeCloseTo(0.2);
    const alt = (kind: string, delta: { x: number; y: number }) => (controller.input as any).events.next({ kind, hit: { rendererId: line._id }, delta, world: delta, additive: false, originalEvent: new MouseEvent('pointermove', { altKey: true }) });
    alt('dragstart', { x: 0, y: 0 });
    alt('dragend', { x: 0.2, y: 0 });
    expect(duplicate.mock.calls[0][1]).toBeCloseTo(0.1);
    controller.tearDown();
  });

  it('si la misma secuencia pasa a otro medio (video recortado), se muestra el nuevo', () => {
    const { controller, timelines } = canvasFor();
    const next = timeline('t1');
    next.timeline.medias[0].id = 'm-recortado';
    timelines.next(next);
    const video = document.createElement('video');
    controller.setMediaElement('m-recortado', video);
    expect(controller.videoRenderers.map((renderer) => [renderer.mediaId, (renderer as any)._element === video])).toEqual([['m-recortado', true]]);
    controller.tearDown();
  });

  it('agrupar no cambia la escena ni el sitio de cada dibujo, y uno de cancha se sigue arrastrando sobre el césped', () => {
    const { controller, save, emit } = canvasFor();
    (controller as any)._hasActiveFieldCalibration = () => true;
    vi.spyOn(controller.engine, 'canvasPointOfGround').mockImplementation((x, y) => ({ x: x * 2, y: y * 2 }));
    vi.spyOn(controller.engine, 'groundPointAtCanvas').mockImplementation((x, y) => ({ x: x / 2, y: y / 2 }));
    const at = (x: number, y: number) => ({ x: { value: x }, y: { value: y }, z: { value: 0 } });
    const zone = doc('annotation|zona', VideoComponentType.ShapePlanar, createShapePlanarAnnotationOptions({ is3d: { checked: true }, position: at(0.6, 0.3), size: { x: { value: 0.1 }, y: { value: 0.1 } } } as any, null, 'annotation|zona', 'db', null));
    const circle = doc('annotation|circulo', VideoComponentType.Circle, createCircleOptions({ position: at(0.4, 0.5), radius: { x: { value: 0.1 }, y: { value: 0.1 } } } as any));
    const cube = doc('annotation|cubo', VideoComponentType.Shape3d, createShape3dOptions({ position: at(0.5, 0.5) } as any));
    const all = [zone, circle, cube];
    const places = () => all.map(({ _id }) => {
      const { rootGroupObject } = controller.engine.getRendererObject(_id) as BaseObjectRenderer;
      let top: THREE.Object3D = rootGroupObject;
      while (top.parent) top = top.parent;
      return [!!top.userData['is3d'], ...rootGroupObject.getWorldPosition(new THREE.Vector3()).toArray()];
    });
    controller.setAnnotations(all);
    const before = places();
    expect(before.map(([is3d]) => is3d)).toEqual([true, false, true]);
    const group = (type: AnnotationType) => {
      const item = doc(`annotation|${type}`, VideoComponentType.Group, createGroupVideoAnnotationOptions({ position: at(0, 0), endTime: 5000 }, null, `annotation|${type}`, 'db', null));
      item.type = type;
      return [item, ...all.map((v) => ({ ...v, parentId: item._id }))];
    };
    // También un grupo de los que se guardaron antes (enlazado y plano).
    for (const type of [AnnotationType.Video, AnnotationType.Group]) {
      controller.setAnnotations(group(type));
      expect(places()).toEqual(before);
      expect(controller.selectionTarget(zone._id, false)).toBe(zone._id);
    }
    // 0,2 del lienzo son 0,1 de cancha: antes, dentro de un grupo, se sumaba 0,2 y saltaba.
    vi.spyOn(controller as any, '_fieldPointAtCanvas').mockReturnValue({ x: 0.55, y: 0.2 });
    for (const { _id } of [zone, cube]) {
      emit('dragstart', { x: 0, y: 0 }, { rendererId: _id });
      emit('dragend', { x: 0.2, y: 0 }, { rendererId: _id }, { x: 0.2, y: 0 });
    }
    expect(save.mock.calls[0][0]._id).toBe(zone._id);
    expect(save.mock.calls[0][0].options.position.x.value).toBeCloseTo(0.7);
    expect(save.mock.calls[1][0].options.fieldPosition).toEqual({ x: 0.55, y: 0.2 });
    controller.tearDown();
  });

  it('guarda la Forma 3D con la posición estable que entrega la calibración', () => {
    const rejected = vi.fn();
    const { controller, save } = canvasFor({ onDrawingRejected: rejected });
    const shape = doc('annotation|3d-field', VideoComponentType.Shape3d, {
      position: { x: { value: 0.2 }, y: { value: 0.3 }, z: { value: 0 } },
    });
    vi.spyOn(controller as any, '_fieldPointAtCanvas').mockReturnValue({ x: 0.42, y: 0.31 });

    (controller as any)._saveAnnotation(shape);

    expect(rejected).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].options.fieldPosition).toEqual({ x: 0.42, y: 0.31 });
    controller.tearDown();
  });

  it('el Círculo del catálogo queda sobre el césped donde se arrastró, y sin cancha donde se ve', () => {
    let id = 0;
    const circle = () => doc(`annotation|circle-${id++}`, VideoComponentType.Circle, createCircleOptions({ is3d: { checked: true } } as any, null, 'circle', null, null));
    const { controller, save, emit } = canvasFor({ newAnnotation: circle });
    const drag = () => {
      controller.setDrawingTool('circle');
      emit('dragstart', { x: 0.4, y: 0.6 });
      emit('dragend', { x: 0.8, y: 0.4 });
      return save.mock.calls.at(-1)![0].options;
    };
    const plain = drag();
    expect(plain.position.x.value).toBeCloseTo(0.6);
    expect(plain.radius.x.value).toBeCloseTo(0.2);

    vi.spyOn(controller as any, '_hasActiveFieldCalibration').mockReturnValue(true);
    vi.spyOn(controller.engine, 'groundPointAtCanvas').mockImplementation((x: number, y: number) => ({ x: x / 2 + 0.1, y: y / 4 }) as any);
    const ground = drag();
    expect(ground.position.x.value).toBeCloseTo(0.4);
    expect(ground.position.y.value).toBeCloseTo(0.125);
    expect(ground.radius.x.value).toBeCloseTo(0.1);
    expect(ground.radius.y.value).toBeCloseTo(0.025);
    controller.tearDown();
  });

  it('no guarda una forma plana anclada al césped sin un cuadro calibrado', () => {
    const rejected = vi.fn();
    const { controller, save } = canvasFor({ onDrawingRejected: rejected });
    const shape = doc('annotation|ground-no-field', VideoComponentType.ShapePlanar, {
      is3d: { checked: true },
      position: { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } },
      size: { x: { value: 0.1 }, y: { value: 0.1 } },
    });

    (controller as any)._saveAnnotation(shape, true);

    expect(save).not.toHaveBeenCalled();
    expect(rejected).toHaveBeenCalledWith('field-calibration-required');
    controller.tearDown();
  });

  it('al editar una forma 3D sin cuadro calibrado no la descarta ni avisa', () => {
    const rejected = vi.fn();
    const { controller, save } = canvasFor({ onDrawingRejected: rejected });
    const planar = doc('annotation|ground-edit', VideoComponentType.ShapePlanar, {
      is3d: { checked: true },
      position: { x: { value: 0.5 }, y: { value: 0.3 }, z: { value: 0 } },
      size: { x: { value: 0.1 }, y: { value: 0.1 } },
    });
    const cube = doc('annotation|cube-edit', VideoComponentType.Shape3d, {
      position: { x: { value: 0.2 }, y: { value: 0.3 }, z: { value: 0 } },
      fieldPosition: { x: 0.4, y: 0.3 },
    });

    (controller as any)._saveAnnotation(planar);
    (controller as any)._saveAnnotation(cube);

    expect(rejected).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][0].options.fieldPosition).toEqual({ x: 0.4, y: 0.3 });
    controller.tearDown();
  });

  it('mover una Forma 3D recalcula su punto de la cancha', () => {
    const { controller, save } = canvasFor();
    const cube = doc('annotation|cube-move', VideoComponentType.Shape3d, {
      position: { x: { value: 0.6 }, y: { value: 0.5 }, z: { value: 0 } },
      fieldPosition: { x: 0.1, y: 0.1 },
    });
    vi.spyOn(controller as any, '_fieldPointAtCanvas').mockReturnValue({ x: 0.55, y: 0.2 });

    (controller as any)._saveAnnotation(cube);

    expect(save.mock.calls[0][0].options.fieldPosition).toEqual({ x: 0.55, y: 0.2 });
    controller.tearDown();
  });

  it('los hijos cuelgan de su grupo y arrastrar un hijo mueve el grupo entero', () => {
    const { controller, save, emit } = canvasFor();
    const group = doc('annotation|g', VideoComponentType.Group, createGroupVideoAnnotationOptions({ position: { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } }, endTime: 5000 }, null, 'annotation|g', 'db', null));
    const child = doc('annotation|c', VideoComponentType.Circle, createCircleOptions({ radius: { x: { value: 0.1 }, y: { value: 0.1 } } }), group._id);
    // El hijo llega antes que el grupo: igual se arma la jerarquía.
    controller.setAnnotations([child, group]);
    const childRenderer = controller.engine.getRendererObject(child._id) as BaseObjectRenderer;
    expect(childRenderer.parentId).toBe(group._id);
    emit('dragstart', { x: 0, y: 0 }, { rendererId: child._id });
    emit('drag', { x: 0.1, y: 0 }, { rendererId: child._id }, { x: 0.1, y: 0 });
    emit('dragend', { x: 0.1, y: 0 }, { rendererId: child._id }, { x: 0.1, y: 0 });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0]._id).toBe(group._id);
    expect(save.mock.calls[0][0].options.position.x.value).toBeCloseTo(0.1);
    controller.tearDown();
  });

  it('como la referencia: Ctrl/Cmd toma la pieza (y se mueve en el espacio de su grupo); un grupo estándar no se toma entero', () => {
    const { controller, save, emit } = canvasFor();
    const group = doc('annotation|g', VideoComponentType.Group, createGroupVideoAnnotationOptions({ position: { x: { value: 0.5 }, y: { value: 0 }, z: { value: 0 } }, scale: { x: { value: 2 }, y: { value: 2 }, z: { value: 1 } }, endTime: 5000 }, null, 'annotation|g', 'db', null));
    const child = doc('annotation|c', VideoComponentType.Circle, createCircleOptions({ radius: { x: { value: 0.1 }, y: { value: 0.1 } } }), group._id);
    const standard = doc('annotation|s', VideoComponentType.Group, createGroupVideoAnnotationOptions({ position: { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } }, endTime: 5000 }, null, 'annotation|s', 'db', null));
    standard.type = AnnotationType.Group;
    const piece = doc('annotation|p', VideoComponentType.Circle, createCircleOptions({ radius: { x: { value: 0.1 }, y: { value: 0.1 } } }), standard._id);
    controller.setAnnotations([group, child, standard, piece]);
    expect(controller.selectionTarget(child._id, false)).toBe(group._id);
    expect(controller.selectionTarget(child._id, true)).toBe(child._id);
    expect(controller.selectionTarget(piece._id, false)).toBe(piece._id);
    // Con Ctrl se arrastra la pieza: el desplazamiento se lleva a la escala de su grupo (× 2 → la mitad).
    const ctrl = (kind: string, delta: { x: number; y: number }) => (controller.input as any).events.next({ kind, hit: { rendererId: child._id }, delta, world: delta, additive: false, inner: true, originalEvent: new MouseEvent('pointermove', { ctrlKey: true }) });
    const x0 = child.options!['position'].x.value;
    ctrl('dragstart', { x: 0, y: 0 });
    ctrl('drag', { x: 0.2, y: 0 });
    ctrl('dragend', { x: 0.2, y: 0 });
    expect(save.mock.calls[0][0]._id).toBe(child._id);
    expect(save.mock.calls[0][0].options.position.x.value).toBeCloseTo(x0 + 0.1);
    // La pieza de un grupo estándar se mueve sola.
    emit('dragstart', { x: 0, y: 0 }, { rendererId: piece._id });
    emit('dragend', { x: 0.1, y: 0 }, { rendererId: piece._id }, { x: 0.1, y: 0 });
    expect(save.mock.calls[1][0]._id).toBe(piece._id);
    controller.tearDown();
  });

  it('al quitar la selección se borran las esquinas y la marca del anclaje, que no sale en un grupo estándar', () => {
    const { controller } = canvasFor();
    const shape = doc('annotation|cubo', VideoComponentType.Shape3d, createShape3dOptions({ position: { x: { value: 0.5 }, y: { value: 0.5 }, z: { value: 0 } } } as any));
    const standard = doc('annotation|s', VideoComponentType.Group, createGroupVideoAnnotationOptions({ position: { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } }, endTime: 5000 }, null, 'annotation|s', 'db', null));
    standard.type = AnnotationType.Group;
    const flat = doc('annotation|plano', VideoComponentType.Circle, createCircleOptions({ radius: { x: { value: 0.1 }, y: { value: 0.1 } } }));
    controller.setAnnotations([shape, flat, standard, { ...shape, _id: 'annotation|pieza', parentId: standard._id }]);
    controller.setShowAnchorPoint(true);
    // Sin avisar al motor, lo quitado seguía pintado hasta que cambiaba el video.
    const painted = vi.spyOn(controller.engine as any, '_doRender');
    for (const { _id } of [shape, flat]) {
      controller.input.setSelection([_id]);
      expect(controller.anchorMarker).not.toBeNull();
      expect((controller as any)._handles.length).toBe(_id === flat._id ? 4 : 0);
      painted.mockClear();
      controller.input.setSelection([]);
      expect(controller.anchorMarker).toBeNull();
      expect((controller as any)._handles.length).toBe(0);
      expect(painted).toHaveBeenCalledTimes(1);
    }
    controller.input.setSelection([standard._id]);
    expect(controller.anchorMarker).toBeNull();
    controller.input.setSelection([shape._id]);
    painted.mockClear();
    controller.setShowAnchorPoint(false);
    expect(controller.anchorMarker).toBeNull();
    expect(painted).toHaveBeenCalledTimes(1);
    controller.tearDown();
  });

  it('como la referencia: Alt + arrastrar deja el original quieto y copia donde se suelta', () => {
    const duplicate = vi.fn();
    const { controller, save } = canvasFor({ duplicateAnnotation: duplicate });
    const item = doc('annotation|a', VideoComponentType.Circle, createCircleOptions({ radius: { x: { value: 0.1 }, y: { value: 0.1 } } }));
    controller.setAnnotations([item]);
    const renderer = controller.engine.getRendererObject(item._id) as BaseObjectRenderer;
    const alt = (kind: string, delta: { x: number; y: number }) => (controller.input as any).events.next({ kind, hit: { rendererId: item._id }, delta, world: delta, additive: false, originalEvent: new MouseEvent('pointermove', { altKey: true }) });
    const x0 = renderer.rootGroupObject.position.x;
    alt('dragstart', { x: 0, y: 0 });
    alt('drag', { x: 0.3, y: 0.1 });
    expect(renderer.rootGroupObject.position.x).toBeCloseTo(x0);
    alt('dragend', { x: 0.3, y: 0.1 });
    expect(save).not.toHaveBeenCalled();
    expect(duplicate).toHaveBeenCalledWith(item._id, 0.3, 0.1);
    controller.tearDown();
  });

  it('un dibujo bloqueado no se arrastra', () => {
    const { controller, save, emit } = canvasFor();
    const item = doc('annotation|l', VideoComponentType.Circle, createCircleOptions({ radius: { x: { value: 0.1 }, y: { value: 0.1 } }, isLocked: { checked: true } }));
    controller.setAnnotations([item]);
    emit('dragstart', { x: 0, y: 0 }, { rendererId: item._id });
    emit('dragend', { x: 0.2, y: 0 }, { rendererId: item._id }, { x: 0.2, y: 0 });
    expect(save).not.toHaveBeenCalled();
    controller.tearDown();
  });

  it('el polígono se arma con clics y se cierra con doble clic; con menos de tres puntos no se guarda', () => {
    const counts: number[] = [];
    let n = 0;
    const draft = () => doc(`annotation|poly${n++}`, VideoComponentType.Polygon, createPolygonOptions({ closed: { checked: true }, points: [] }, null, null, 'db', null));
    const { controller, save, emit } = canvasFor({ newAnnotation: draft, onPolygonChange: (points: number) => counts.push(points) });
    controller.setDrawingTool('polygon');
    emit('click', { x: 0.2, y: 0.2 });
    emit('click', { x: 0.6, y: 0.2 });
    expect(controller.finishPolygon()).toBe(false);
    expect(save).not.toHaveBeenCalled();
    emit('click', { x: 0.2, y: 0.2 });
    emit('click', { x: 0.6, y: 0.2 });
    emit('click', { x: 0.4, y: 0.6 });
    emit('click', { x: 0.4, y: 0.6 });
    emit('doubleclick', { x: 0.4, y: 0.6 });
    expect(save).toHaveBeenCalledTimes(1);
    const saved = save.mock.calls[0][0];
    expect(saved.options.points).toHaveLength(3);
    expect(saved.options.position.x.value).toBeCloseTo(0.2);
    expect(counts.at(-1)).toBe(0);
    expect(counts).toContain(3);
    controller.tearDown();
  });

  it('las herramientas de un clic ponen el dibujo donde se hace clic', () => {
    const ring = doc('annotation|ring', VideoComponentType.Ring, createRingAnnotationOptions({}, null, 'annotation|ring', 'db', null));
    const { controller, save, emit } = canvasFor({ newAnnotation: () => ring });
    controller.setDrawingTool('ring');
    emit('click', { x: 0.3, y: 0.4 });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].options.position.x.value).toBeCloseTo(0.3);
    expect(controller.engine.getRendererObject(ring._id)).not.toBeNull();
    controller.tearDown();
  });

  it('un arrastre de lupa guarda una sola anotación aunque haya varios movimientos', () => {
    const id = 'annotation|magnifier';
    const source = doc(id, VideoComponentType.Magnifier, createMagnifierOptions({}, null, id, 'db', null));
    const { controller, save, emit } = canvasFor({ newAnnotation: () => source });
    controller.setDrawingTool('magnifier');
    emit('dragstart', { x: 0.3, y: 0.4 });
    for (const x of [0.4, 0.5, 0.6]) emit('drag', { x, y: 0.4 });
    expect(save).not.toHaveBeenCalled();
    emit('dragend', { x: 0.6, y: 0.4 });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].options.radius.value).toBeCloseTo(0.3);
    controller.tearDown();
  });

  it('como la referencia, las esquinas de la lupa cambian su escala desde la esquina opuesta; previsualiza, cancela y guarda una vez', () => {
    const id = 'annotation|resizable-magnifier';
    const item = doc(id, VideoComponentType.Magnifier, createMagnifierOptions({ radius: { value: 0.4 } }, null, id, 'db', null));
    const { controller, save, emit } = canvasFor();
    controller.setAnnotations([item]);
    controller.input.setSelection([id]);
    const renderer = controller.engine.getRendererObject(id) as BaseObjectRenderer;
    const handles = renderer.rootGroupObject.children.filter(child => child.userData['annotationResizeCorner']);
    expect(handles).toHaveLength(4);
    expect(renderer.rootGroupObject.children.some(child => child.name.startsWith('resize-outline'))).toBe(true);
    const handle = handles.find(child => child.userData['annotationResizeCorner'].x === 1 && child.userData['annotationResizeCorner'].y === 1)!;
    const hit = { rendererId: id, object: handle };
    const options = () => renderer.getOptions() as any;
    const x0 = options().position.x.value;
    emit('dragstart', { x: 0, y: 0 }, hit);
    emit('drag', { x: 0.1, y: 0.1 }, hit, { x: 0.1, y: 0.1 });
    expect(save).not.toHaveBeenCalled();
    // La lupa mide 0,4: la esquina se aleja 0,1 → escala 1,25 (el radio no cambia).
    expect(options().scale.x.value).toBeCloseTo(1.25);
    expect(options().scale.y.value).toBeCloseTo(1.25);
    expect(options().radius.value).toBeCloseTo(0.4);
    // La esquina opuesta queda quieta: el centro se corre la mitad.
    expect(options().position.x.value).toBeCloseTo(x0 + 0.05);
    emit('cancel', { x: 0.1, y: 0.1 }, hit, { x: 0.1, y: 0.1 });
    expect(options().scale.x.value).toBeCloseTo(1);
    emit('dragstart', { x: 0, y: 0 }, hit);
    emit('drag', { x: 0.1, y: 0.1 }, hit, { x: 0.1, y: 0.1 });
    emit('dragend', { x: 0.1, y: 0.1 }, hit, { x: 0.1, y: 0.1 });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].options.scale.x.value).toBeCloseTo(1.25);
    controller.tearDown();
  });

  it('como la referencia, un rectángulo se agranda por sus esquinas manteniendo la proporción, y con Shift libre', () => {
    const corner = { x: 1 as const, y: 1 as const };
    const box = new THREE.Box3(new THREE.Vector3(-0.2, -0.1, 0), new THREE.Vector3(0.2, 0.1, 0));
    const start = { box, inverse: new THREE.Matrix4(), quaternion: new THREE.Quaternion() };
    const item = doc('annotation|rect', VideoComponentType.ShapePlanar, createShapePlanarAnnotationOptions({ position: { x: { value: 0.5 }, y: { value: 0.5 }, z: { value: 0 } } }, null, 'r', 'db', null));
    const keep = resizeByCorner(item, corner, start, { delta: { x: 0.1, y: 0 }, originalEvent: new MouseEvent('mousemove') });
    // 0,4 de ancho + 0,1 → × 1,25 en los dos ejes (mantiene la proporción).
    expect(keep.options!['scale'].x.value).toBeCloseTo(1.25);
    expect(keep.options!['scale'].y.value).toBeCloseTo(1.25);
    // La esquina opuesta (-0,2; -0,1) queda quieta.
    expect(keep.options!['position'].x.value - 0.2 * 1.25).toBeCloseTo(0.5 - 0.2);
    const free = resizeByCorner(item, corner, start, { delta: { x: 0.1, y: 0 }, originalEvent: new MouseEvent('mousemove', { shiftKey: true }) });
    expect(free.options!['scale'].x.value).toBeCloseTo(1.25);
    expect(free.options!['scale'].y.value).toBeCloseTo(1);
    // Con Alt crece desde el centro: el doble y sin moverse.
    const center = resizeByCorner(item, corner, start, { delta: { x: 0.1, y: 0 }, originalEvent: new MouseEvent('mousemove', { altKey: true, shiftKey: true }) });
    expect(center.options!['scale'].x.value).toBeCloseTo(1.5);
    expect(center.options!['position'].x.value).toBeCloseTo(0.5);
  });

  it('como la referencia, la mano alzada no tiene manijas y un hijo de un grupo no muestra esquinas', () => {
    const id = 'annotation|free';
    const item = doc(id, VideoComponentType.Freehand, createFreehandOptions({ points: [{ x: { value: 0 }, y: { value: 0 } }, { x: { value: 0.2 }, y: { value: 0.1 } }, { x: { value: 0.3 }, y: { value: 0 } }] } as any, null, id, 'db', null));
    const { controller } = canvasFor();
    controller.setAnnotations([item]);
    controller.input.setSelection([id]);
    const renderer = controller.engine.getRendererObject(id) as BaseObjectRenderer;
    expect(renderer.rootGroupObject.children.filter(child => child.userData['annotationPointIndex'] !== undefined || child.userData['annotationResizeCorner'])).toHaveLength(0);
    controller.tearDown();
  });

  it('un dibujo 3D (cubo) no tiene esquinas 2D: se elige y se arrastra entero', () => {
    const id = 'annotation|cubo';
    const item = doc(id, VideoComponentType.Shape3d, createShape3dOptions({ position: { x: { value: 0.5 }, y: { value: 0.5 }, z: { value: 0 } } }, null, id, 'db'));
    const { controller, save, emit } = canvasFor();
    controller.setAnnotations([item]);
    controller.input.setSelection([id]);
    const renderer = controller.engine.getRendererObject(id) as BaseObjectRenderer;
    expect(renderer.rootGroupObject.children.filter(child => child.userData['annotationResizeCorner'])).toHaveLength(0);
    const hit = { rendererId: id, object: (renderer as any).mesh };
    emit('dragstart', { x: 0.5, y: 0.5 }, hit);
    emit('drag', { x: 0.6, y: 0.55 }, hit, { x: 0.1, y: 0.05 });
    emit('dragend', { x: 0.6, y: 0.55 }, hit, { x: 0.1, y: 0.05 });
    expect(save).toHaveBeenCalledTimes(1);
    const saved = save.mock.calls[0][0].options;
    expect(saved.position.x.value).toBeCloseTo(0.6);
    expect(saved.position.y.value).toBeCloseTo(0.55);
    expect(saved.scale.x.value).toBe(item.options!['scale'].x.value);
    controller.tearDown();
  });

  it('al terminar una lupa, una línea o un polígono vuelve a selección y no duplica el dibujo', () => {
    for (const [tool, type, options] of [
      ['magnifier', VideoComponentType.Magnifier, createMagnifierOptions({}, null, 'm', 'db', null)],
      ['line', VideoComponentType.Line, createLineOptions({}, null, 'l', 'db', null)],
      ['polygon', VideoComponentType.Polygon, createPolygonOptions({}, null, 'p', 'db', null)],
    ] as const) {
      const source = doc(`annotation|${tool}`, type, options);
      const finished = vi.fn();
      const { controller, save, emit } = canvasFor({ newAnnotation: () => source, onDrawingFinished: finished });
      controller.setDrawingTool(tool);
      if (tool === 'magnifier') emit('click', { x: 0.2, y: 0.2 });
      else if (tool === 'line') {
        emit('dragstart', { x: 0.2, y: 0.2 });
        emit('dragend', { x: 0.4, y: 0.4 });
      } else {
        for (const point of [{ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.1 }, { x: 0.2, y: 0.3 }]) emit('click', point);
        expect(controller.finishPolygon()).toBe(true);
      }
      expect(save).toHaveBeenCalledTimes(1);
      expect(finished).toHaveBeenCalledTimes(1);
      emit('click', { x: 0.6, y: 0.6 });
      expect(save).toHaveBeenCalledTimes(1);
      controller.tearDown();
    }
  });

  it('el chroma key aparece con colores y se va sin ellos', () => {
    const { controller } = canvasFor();
    expect(controller.chromaKey).toBeNull();
    controller.setChromaKeyColors([{ r: 0.1, g: 0.5, b: 0.1, threshold: 0.2, smoothing: 0.05 }]);
    expect(controller.chromaKey?.colorCount).toBe(1);
    controller.setChromaKeyColors([]);
    expect(controller.chromaKey).toBeNull();
    controller.tearDown();
  });

  it('con croma, las líneas y los puntos de la cancha van encima del recorte y vuelven al quitarlo', () => {
    // La línea del medio campo cae sobre la pintura blanca: el recorte la repinta y la tapaba.
    const { controller, playback } = canvasFor();
    controller.setFieldCalibrationPlayer(new FieldCalibrationPlayer({
      videoWidth: 1050, videoHeight: 680, fieldLengthM: 105, fieldWidthM: 68, fps: 25, startMs: 0, endMs: 1000,
      frames: [{ frame_index: 0, timestamp_ms: 0, scene_id: 0, state: 'confirmed', source: 'manual', observations: [], field_to_video_homography: [10, 0, 0, 0, 10, 0, 0, 0, 1] }],
    } as any), true);
    playback.seekTime(0);
    controller.setFieldCalibrationPoints([{ x: 525, y: 340 }], 1050, 680, 0);
    const image = controller.videoRenderers[0].mesh;
    const guides = () => [(controller as any)._fieldCalibrationOverlay, (controller as any)._fieldCalibrationMarkers] as THREE.Object3D[];
    expect(guides().map((guide) => guide.parent)).toEqual([image, image]);
    controller.setChromaKeyColors([{ r: 0.1, g: 0.5, b: 0.1 }]);
    const chroma = controller.chromaKey!;
    for (const guide of guides()) {
      expect(guide.parent).toBe(chroma.rootGroupObject);
      guide.traverse((part) => { if (part !== guide || !guide.children.length) expect(part.renderOrder).toBeGreaterThan(chroma.frameMesh.renderOrder); });
      guide.updateWorldMatrix(true, false);
      expect(guide.matrixWorld.elements).toEqual(image.matrixWorld.elements);
    }
    controller.setChromaKeyColors([]);
    expect(guides().map((guide) => guide.parent)).toEqual([image, image]);
    controller.tearDown();
  });

  it('elegir color: el próximo clic devuelve el color y no dibuja ni mueve', async () => {
    const { controller, save, emit } = canvasFor();
    const pick = controller.pickVideoColor();
    emit('click', { x: 0.5, y: 0.5 });
    // Sin <video> real no hay pixeles que leer: devuelve null.
    await expect(pick).resolves.toBeNull();
    expect(save).not.toHaveBeenCalled();
    controller.tearDown();
  });

  it('edita puntos bajo escala y rotación y restaura el punto al cancelar', () => {
    const playback = new Playback('points', PlaybackKind.Annotation);
    const bridge = new PlaybackTimelineBridge(playback, new MediaDataPlayerService());
    bridge.setWorkspaceTimeline(new BehaviorSubject<any>(timeline('t1')));
    const save = vi.fn();
    const controller = new PlaybackCanvasController(playback, bridge, new MediaDataPlayerService(), { canvasType: RenderingCanvasType.Annotation, allowEdition: true, saveAnnotation: save, gpuRendererFactory: () => createFakeGpu() });
    controller.setup({ width: 1280, height: 720 } as HTMLCanvasElement);
    const item = AnnotationDatabase.GetDefaultDocument('annotation|points', 'w');
    item.innerType = VideoComponentType.Line; item.endTime = 5000;
    item.options = createLineOptions({ points: [{ x: { value: 0 }, y: { value: 0 } }, { x: { value: 0.3 }, y: { value: 0 } }], scale: { x: { value: 2 }, y: { value: 0.5 }, z: { value: 1 } }, rotation2d: { x: { value: 0 }, y: { value: 0 }, z: { value: Math.PI / 2 } } }, null, item._id, 'db', null);
    controller.setAnnotations([item]);
    controller.input.setSelection([item._id]);
    const renderer = controller.engine.getRendererObject(item._id) as BaseObjectRenderer;
    const handle = renderer.rootGroupObject.children.find(child => child.userData['annotationPointIndex'] === 1)!;
    expect(handle).toBeDefined();
    const emit = (kind: string) => (controller.input as any).events.next({ kind, hit: { rendererId: item._id, object: handle }, delta: { x: 0.1, y: 0.2 }, world: { x: 0, y: 0 }, originalEvent: new Event('test') });
    emit('dragstart'); emit('drag');
    expect(save).not.toHaveBeenCalled();
    emit('cancel');
    expect((renderer.getOptions() as any)['points']).toEqual(item.options!['points']);
    emit('dragstart'); emit('dragend');
    expect(save).toHaveBeenCalledTimes(1);
    const next = save.mock.calls[0][0];
    expect(next.options.points[1].x.value).toBeCloseTo(0.4);
    expect(next.options.points[1].y.value).toBeCloseTo(-0.2);
    expect(next.options.points[0]).toEqual(item.options!['points'][0]);
    expect(renderer.rootGroupObject.children.filter(child => child.userData['annotationPointIndex'] !== undefined)).toHaveLength(2);
    controller.tearDown();
  });

  it('sitúa el rectángulo en las esquinas arrastradas incluso en sentido inverso', () => {
    const draft = AnnotationDatabase.GetDefaultDocument('annotation|rectangle', 'w');
    draft.innerType = VideoComponentType.ShapePlanar;
    draft.options = createBaseRendererOptions();
    const next = shapeFromGesture(draft, { x: 0.8, y: 0.9 }, { x: 0.2, y: 0.1 });
    const options = next.options!;
    expect(options['position'].x.value).toBeCloseTo(0.2);
    expect(options['position'].y.value).toBeCloseTo(0.1);
    expect(options['position'].x.value + options['size'].x.value).toBeCloseTo(0.8);
    expect(options['position'].y.value + options['size'].y.value).toBeCloseTo(0.9);
  });

  it('convierte los extremos del gesto en puntos locales conservando el sentido de la flecha', () => {
    const draft = AnnotationDatabase.GetDefaultDocument('annotation|arrow', 'w');
    draft.innerType = VideoComponentType.Line;
    draft.options = createBaseRendererOptions();
    const next = shapeFromGesture(draft, { x: 0.8, y: 0.9 }, { x: 0.2, y: 0.1 });
    expect(next.options!['position'].x.value).toBeCloseTo(0.5);
    expect(next.options!['points'][0].x.value).toBeCloseTo(0.3);
    expect(next.options!['points'][1].x.value).toBeCloseTo(-0.3);
  });

  it('el lienzo arma el video del timeline abierto y lo cambia con el timeline', () => {
    const playback = new Playback('p', PlaybackKind.Annotation);
    const medias = new MediaDataPlayerService();
    const bridge = new PlaybackTimelineBridge(playback, medias);
    const timeline$ = new BehaviorSubject<any>(timeline('t1'));
    bridge.setWorkspaceTimeline(timeline$);
    const gpu = createFakeGpu();
    const controller = new PlaybackCanvasController(playback, bridge, medias, { canvasType: RenderingCanvasType.Annotation, gpuRendererFactory: () => gpu });
    expect(controller.setup({ width: 1280, height: 720 } as unknown as HTMLCanvasElement)).toBe(true);
    expect(controller.videoRenderers.map((v) => v.mediaId)).toEqual(['m-t1']);

    const element = document.createElement('video');
    controller.setMediaElement('m-t1', element);
    expect(controller.videoRenderers[0].texture).toBeInstanceOf(THREE.VideoTexture);

    timeline$.next(timeline('t2'));
    expect(controller.videoRenderers.map((v) => v.mediaId)).toEqual(['m-t2']);
    timeline$.next(timeline('t3', false));
    expect(controller.videoRenderers).toEqual([]);

    controller.tearDown();
    expect(gpu.disposed).toBe(true);
  });

  it('conecta el ratón real al vídeo y amplía la misma textura con calidad completa', () => {
    const playback = new Playback('p', PlaybackKind.Annotation);
    const medias = new MediaDataPlayerService();
    const bridge = new PlaybackTimelineBridge(playback, medias);
    bridge.setWorkspaceTimeline(new BehaviorSubject<any>(timeline('mouse')));
    const gpu = createFakeGpu();
    const controller = new PlaybackCanvasController(playback, bridge, medias, { canvasType: RenderingCanvasType.Annotation, gpuRendererFactory: () => gpu });
    const canvas = document.createElement('canvas');
    canvas.width = 1600; canvas.height = 900;
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 450 }) as DOMRect;
    canvas.setPointerCapture = () => {};
    controller.setup(canvas);
    const video = document.createElement('video');
    controller.setMediaElement('m-mouse', video);
    const texture = controller.videoRenderers[0].texture;
    controller.engine.setResolutionFactor(0.5);
    const pointer = (type: string) => {
      const event = new MouseEvent(type, { clientX: 400, clientY: 225, button: 0 });
      Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
      canvas.dispatchEvent(event);
    };
    pointer('pointerdown'); pointer('pointerup');
    // Un clic sobre el video no lo reproduce: eso es sólo de los botones.
    expect(playback.isPlaying).toBe(false);
    controller.engine.render();
    const scene = controller.videoRenderers[0].rootGroupObject.parent;
    expect(gpu.renders.filter(r => r.scene === scene).at(-1)?.target).not.toBeNull();
    canvas.dispatchEvent(new WheelEvent('wheel', { clientX: 400, clientY: 225, deltaY: -100 }));
    expect(controller.videoRenderers[0].texture).toBe(texture);
    expect(controller.engine.getEffectiveResolutionFactor()).toBe(1);
    expect(gpu.renders.filter(r => r.scene === scene).at(-1)?.target).toBeNull();
    controller.tearDown();
  });

  it('sin WebGL2 el lienzo no arranca', () => {
    const playback = new Playback('p', PlaybackKind.Annotation);
    const medias = new MediaDataPlayerService();
    const controller = new PlaybackCanvasController(playback, new PlaybackTimelineBridge(playback, medias), medias, { canvasType: RenderingCanvasType.Coding, gpuRendererFactory: () => null });
    expect(controller.setup({ width: 10, height: 10 } as unknown as HTMLCanvasElement)).toBe(false);
  });
});


describe('regresiones del ciclo de dibujo', () => {
  it('el reloj actualiza objetos sin transiciones mientras reproduce', () => {
    const { engine } = createEngine();
    const square = ready(new SquareRenderer(createContext(engine), 'clock'));
    const clock = { t: 0 };
    const playback = new Playback('clock', PlaybackKind.Annotation, { now: () => clock.t });
    playback.setTimes('t', { start: 0, startOffset: 0, end: 5000, endOffset: 0, fps: 25, length: 5000 });
    const subscription = connectPlaybackToEngine(playback, engine);
    playback.startAnimation();
    playback.play();
    clock.t = 40;
    playback.animate();
    const before = square.updates;
    clock.t = 80;
    playback.animate();
    expect(square.updates).toBeGreaterThan(before);
    subscription.unsubscribe();
    engine.tearDown();
  });

  it('restaura el destino GPU aunque falle el callback de dibujo', () => {
    const { engine, gpu } = createEngine();
    const previous = new THREE.WebGLRenderTarget(2, 2);
    const temporary = new THREE.WebGLRenderTarget(2, 2);
    gpu.setRenderTarget(previous);
    expect(() => engine.renderToTarget(temporary, new THREE.Scene(), engine.getCamera2d(), () => { throw new Error('lectura'); })).toThrow('lectura');
    expect(gpu.getRenderTarget()).toBe(previous);
    previous.dispose();
    temporary.dispose();
    engine.tearDown();
  });
});
import { createMagnifierOptions } from '../../factories/rendering/tracking-options.factory';
