import { Observable, Subject } from 'rxjs';
import * as THREE from 'three';
import type { ReadonlyTimeCode } from '../playback/playback.class';
import { generateObjectId } from '../../utils/object-id.utils';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import type { DataStorageType } from '../../models/rendering/component-types.model';
import {
  CameraBounds,
  Camera2dState,
  clampToBounds,
  computeCamera2dFrustum,
  computeCanvasZoom,
  fitBoxZoom,
  MaxCameraZoom,
  MinCameraZoom,
  nextZoomIn,
  nextZoomOut,
  zoomAroundPoint,
} from './camera.utils';
import { compareRenderObjects, computeRenderOrder, MediaVideoComponents, needsNewScene } from './render-order.utils';
import type { PitchOptics } from './pitch-optics';
import { releaseGlyphSheets } from './text/shared-glyphs';
import { LensPass } from './lens-pass';
import { Point2, RendererUserData, SceneUserData } from './rendering.model';

/** Lo que el motor usa del `WebGLRenderer` de three.js (en tests se simula). */
export interface GpuRenderer {
  autoClear: boolean;
  outputColorSpace: string;
  setPixelRatio(ratio: number): void;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  setViewport(x: number | THREE.Vector4, y?: number, width?: number, height?: number): void;
  getRenderTarget(): THREE.WebGLRenderTarget | null;
  setRenderTarget(target: THREE.WebGLRenderTarget | null): void;
  setClearAlpha(alpha: number): void;
  clear(): void;
  clearDepth(): void;
  render(scene: THREE.Object3D, camera: THREE.Camera): void;
  dispose(): void;
  forceContextLoss?(): void;
}

export type GpuRendererFactory = (canvas: HTMLCanvasElement | OffscreenCanvas) => GpuRenderer | null;

/** Crea el renderer WebGL2 real (null si el equipo no tiene WebGL2). */
export const createWebGlRenderer: GpuRendererFactory = (canvas) => {
  const context = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
  if (!context) {
    return null;
  }
  return new THREE.WebGLRenderer({ canvas, context, antialias: true });
};

/** Lo que no es un dibujo: no cuenta para saber si una capa tiene algo. */
const LayerBackground: readonly VideoComponentType[] = [VideoComponentType.Canvas, VideoComponentType.ChromaKey, ...MediaVideoComponents];

/** Lo que el motor necesita de cada cosa que dibuja. */
export interface EngineRenderer {
  readonly objectId: string;
  readonly type: VideoComponentType;
  readonly parentId: string | null;
  readonly rootGroupObject: THREE.Object3D;
  readonly groupObject: THREE.Object3D;
  update(timeCode: ReadonlyTimeCode | null): void;
  /** Está fuera de su tiempo: no hace falta actualizarlo hasta que se acerque. */
  isAsleep?(time: number): boolean;
  updateMedia(): void;
  destroy(): void;
}

type RenderEventMap = {
  resize: [width: number, height: number];
  zoom: [zoom: number];
  renderPreStage: [];
  orderPreStage: [];
  frameReady: [];
};

export interface RenderEngineOptions {
  /** Los lienzos de anotacion fijan la escala (agrandar muestra mas area). */
  lockScaleOnResize?: boolean;
  /** Centra la camara en el video (lienzos de anotacion y presentacion). */
  centerOnMedia?: boolean;
  gpuRendererFactory?: GpuRendererFactory;
}

/**
 * Motor de dibujo de un lienzo. Junta los objetos de three.js de todos los
 * renderers en escenas (2D/3D, edicion...), los ordena, maneja la camara 2D
 * (zoom, desplazamiento, ajuste al contenido) y dibuja solo cuando algo
 * cambio (marcas de "sucio" de actualizacion, orden, tamano y dibujo).
 */
export class RenderEngine {
  private _cameraBounds: CameraBounds | null = null;
  private readonly _uniqueId = `render-engine-${generateObjectId()}`;
  private readonly _listeners = new Map<keyof RenderEventMap, Set<(...args: any[]) => void>>();
  private readonly _options: RenderEngineOptions;
  private _gpu: GpuRenderer | null = null;
  private _width = 1280;
  private _height = 720;
  private _viewport: THREE.Vector4 | null = null;
  private _pixelRatio = 1.0;
  private _displayScale = 1.0;
  private _resolutionFactor = 1.0;
  private _backgroundColor: THREE.Color | null = null;
  private _backgroundScene: THREE.Scene | null = new THREE.Scene();
  private _scenes: THREE.Scene[] = [];
  private _renderers: EngineRenderer[] = [];
  private _lowRes: { target: THREE.WebGLRenderTarget; scene: THREE.Scene; mesh: THREE.Mesh } | null = null;
  private _updateIsDirty = true;
  private _lastUpdateTime: number | null | undefined;
  private _renderIsDirty = true;
  private _resting = false;
  private _layered = false;
  private _sizeIsDirty = true;
  private _orderIsDirty = true;
  private _requestedFrame: number | null = null;
  private _lockScale = false;
  private readonly _camera2dUpdated$ = new Subject<void>();
  private readonly _camera2d = new THREE.OrthographicCamera(0, 16 / 9, 0, 1, 0, 10);
  private readonly _camera3d = new THREE.PerspectiveCamera(54.0, 16 / 9, 0.01, 100.0);
  private _calibratedCamera3d: THREE.Camera | null = null;
  /** Curvatura de la lente del video, en unidades del lienzo (null = no hay que curvar). */
  /** Lo que separa el video de la cancha dibujada, en unidades del lienzo. */
  private _optics: PitchOptics | null = null;
  private _lensPass: LensPass | null = null;
  /** El video tiene calibración pero no en este cuadro: lo 3D sobre la cancha no se dibuja. */
  private _calibrationGap = false;
  private readonly _camera: Camera2dState = {
    center: { x: 0, y: 0 },
    zoom: 1.0,
    canvasZoom: 1.0,
    startCanvasSize: { width: 0, height: 0 },
    startAspectRatio: 1.0,
    startCanvasCenter: null,
  };
  private _cameraSize: Point2 = { x: 16 / 9, y: 1 };

  constructor(options: RenderEngineOptions = {}) {
    this._options = options;
    this._camera2d.name = 'camera-2d';
    // Z positiva para no tener que darle Z a cada objeto 2D.
    this._camera2d.position.z = 1.0;
    this._camera3d.name = 'camera-3d';
    this._backgroundScene!.name = 'scene-background';
  }

  // -- Ciclo de vida ---------------------------------------------------------

  /** Conecta el motor a un `<canvas>`; devuelve false si no hay WebGL2. */
  setup(canvas: HTMLCanvasElement | OffscreenCanvas): boolean {
    this._width = canvas.width;
    this._height = canvas.height;
    const gpu = (this._options.gpuRendererFactory ?? createWebGlRenderer)(canvas);
    if (!gpu) {
      return false;
    }
    this._gpu = gpu;
    gpu.setPixelRatio(this._pixelRatio);
    gpu.setSize(this._width, this._height, false);
    // Entrada sRGB -> espacio lineal -> salida sRGB.
    gpu.outputColorSpace = THREE.SRGBColorSpace;
    // Se mezclan escenas 2D y 3D: cada una limpia solo la profundidad.
    gpu.autoClear = false;
    if (this._options.centerOnMedia) {
      this._camera.center.x = 0.5 * this.getAspectRatio();
      this._camera.center.y = 0.5;
    }
    this._camera.startCanvasSize = { width: this.getWidth(), height: this.getHeight() };
    this._camera.startAspectRatio = this.getAspectRatio();
    this.setLockScaleOnResize(!!this._options.lockScaleOnResize);
    return true;
  }

  tearDown(forceContextLoss = false): void {
    if (this._requestedFrame !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._requestedFrame);
    }
    this._requestedFrame = null;
    this._camera2dUpdated$.complete();
    for (const renderer of [...this._renderers]) {
      renderer.destroy();
    }
    this._renderers = [];
    this._disposeLowRes();
    this._lensPass?.dispose();
    this._lensPass = null;
    this._scenes.forEach((scene) => scene.clear());
    this._scenes = [];
    this._backgroundScene?.clear();
    this._backgroundScene = null;
    this._backgroundColor = null;
    // Antes de apagar la gráfica: si no, las letras compartidas la mantienen viva.
    if (this._gpu) releaseGlyphSheets();
    this._gpu?.dispose();
    if (forceContextLoss) this._gpu?.forceContextLoss?.();
    this._gpu = null;
    this._listeners.clear();
  }

  // -- Eventos ---------------------------------------------------------------

  on<K extends keyof RenderEventMap>(event: K, listener: (...args: RenderEventMap[K]) => void): void {
    let set = this._listeners.get(event);
    if (!set) {
      set = new Set();
      this._listeners.set(event, set);
    }
    set.add(listener);
  }

  off<K extends keyof RenderEventMap>(event: K, listener: (...args: RenderEventMap[K]) => void): void {
    this._listeners.get(event)?.delete(listener);
  }

  private _emit<K extends keyof RenderEventMap>(event: K, ...args: RenderEventMap[K]): void {
    this._listeners.get(event)?.forEach((listener) => listener(...args));
  }

  get camera2dUpdated$(): Observable<void> {
    return this._camera2dUpdated$.asObservable();
  }

  // -- Lectura ---------------------------------------------------------------

  get scenes(): readonly THREE.Scene[] {
    return this._scenes;
  }
  get renderers(): readonly EngineRenderer[] {
    return this._renderers;
  }
  get lockScaleOnResize(): boolean {
    return this._lockScale;
  }
  get gpuRenderer(): GpuRenderer | null {
    return this._gpu;
  }
  getCamera2d(): THREE.OrthographicCamera {
    return this._camera2d;
  }
  getCamera3d(): THREE.PerspectiveCamera {
    return this._camera3d;
  }
  /** Cámara activa de las escenas 3D sobre video; los radares externos conservan la propia. */
  getActiveCamera3d(): THREE.Camera {
    return this._calibratedCamera3d ?? this._camera3d;
  }
  /**
   * Punto del césped (plano z = 0 del mundo 3D, en unidades de cancha: largo = 1)
   * que se ve en ese punto del lienzo 2D, con la cámara 3D activa (la calibrada si
   * hay). `null` si el rayo no llega al césped (ej. se apunta al cielo).
   */
  groundPointAtCanvas(x: number, y: number): Point2 | null {
    const camera2d = this._camera2d;
    camera2d.updateMatrixWorld();
    const ideal = this._optics?.undistort(x, y) ?? { x, y };
    const ndc = new THREE.Vector3(ideal.x, ideal.y, 0).project(camera2d);
    const camera = this.getActiveCamera3d();
    camera.updateMatrixWorld();
    const near = new THREE.Vector3(ndc.x, ndc.y, -1).unproject(camera);
    const far = new THREE.Vector3(ndc.x, ndc.y, 1).unproject(camera);
    const dz = far.z - near.z;
    if (![near.x, near.y, near.z, far.x, far.y, far.z].every(Number.isFinite) || Math.abs(dz) < 1e-12) return null;
    const t = -near.z / dz;
    if (!(t >= 0)) return null;
    return { x: near.x + t * (far.x - near.x), y: near.y + t * (far.y - near.y) };
  }
  /** Lo inverso de `groundPointAtCanvas`: dónde se ve en el lienzo 2D un punto del césped. */
  canvasPointOfGround(x: number, y: number): Point2 | null {
    const camera = this.getActiveCamera3d();
    camera.updateMatrixWorld();
    const ndc = new THREE.Vector3(x, y, 0).project(camera);
    if (![ndc.x, ndc.y].every(Number.isFinite)) return null;
    const camera2d = this._camera2d;
    camera2d.updateMatrixWorld();
    const point = new THREE.Vector3(ndc.x, ndc.y, 0).unproject(camera2d);
    return this._optics?.distort(point.x, point.y) ?? { x: point.x, y: point.y };
  }
  /** Dónde apuntar (en NDC) con la cámara 3D activa para lo que se ve en ese punto del lienzo. */
  activeCameraNdc(ndc: Point2): Point2 {
    if (!this._optics) return ndc;
    const camera2d = this._camera2d;
    camera2d.updateMatrixWorld();
    const seen = new THREE.Vector3(ndc.x, ndc.y, 0).unproject(camera2d);
    const ideal = this._optics.undistort(seen.x, seen.y);
    const point = new THREE.Vector3(ideal.x, ideal.y, 0).project(camera2d);
    return { x: point.x, y: point.y };
  }
  /** Lo inverso de `activeCameraNdc`: dónde se ve (en NDC) lo que la cámara 3D proyecta en ese punto. */
  screenNdc(ndc: Point2): Point2 {
    if (!this._optics) return ndc;
    const camera2d = this._camera2d;
    camera2d.updateMatrixWorld();
    const ideal = new THREE.Vector3(ndc.x, ndc.y, 0).unproject(camera2d);
    const seen = this._optics.distort(ideal.x, ideal.y);
    const point = new THREE.Vector3(seen.x, seen.y, 0).project(camera2d);
    return { x: point.x, y: point.y };
  }
  /**
   * Marca un cuadro sin calibración en un video calibrado (fuera del tramo o en un
   * hueco). Ahí los dibujos 3D se verían con la cámara genérica, flotando en cualquier
   * lugar: se ocultan hasta que vuelva a haber un cuadro calibrado.
   */
  setCalibrationGap(gap: boolean): void {
    if (gap === this._calibrationGap) return;
    this._calibrationGap = gap;
    this.markRenderAsDirty();
  }
  get calibrationGap(): boolean {
    return this._calibrationGap;
  }
  setCalibratedCamera3d(camera: THREE.Camera | null, optics: PitchOptics | null = null): void {
    // La misma cámara (o seguir sin cámara) no cambia nada en pantalla.
    if (camera === this._calibratedCamera3d) return;
    this._calibratedCamera3d = camera;
    this._optics = camera ? optics : null;
    // Los dibujos 3D que siguen jugadores llevan los pies al césped con esta cámara: con
    // otra (ej. al cambiar el zoom en pausa) se recalculan; antes quedaban corridos hasta
    // el siguiente cuadro.
    this.markUpdateAsDirty('calibrated-camera');
    this.markRenderAsDirty();
  }
  getWidth(): number {
    return this._viewport ? this._viewport.z : this._width;
  }
  getHeight(): number {
    return this._viewport ? this._viewport.w : this._height;
  }
  getAspectRatio(): number {
    const height = this.getHeight();
    return height > 0 ? this.getWidth() / height : 1;
  }
  getPixelRatio(): number {
    return this._pixelRatio;
  }
  /**
   * Píxeles de pantalla por píxel de la interfaz (la escala de Windows, ej. 1,5 al 150 %).
   * Como en la referencia, el lienzo ya mide en píxeles de pantalla; esto es para que lo
   * que se mide en píxeles (grosor de las líneas de la cancha, sombras) se vea igual de ancho.
   */
  getDisplayScale(): number {
    return this._displayScale;
  }
  setDisplayScale(scale: number): void {
    const next = Number.isFinite(scale) && scale > 0 ? scale : 1;
    if (next === this._displayScale) {
      return;
    }
    this._displayScale = next;
    // Avisa como un cambio de tamaño: los renderers recalculan sus grosores en píxeles.
    this._sizeIsDirty = true;
    this.markUpdateAsDirty('display-scale');
  }
  getResolutionFactor(): number {
    return this._resolutionFactor;
  }
  /** Al ampliar se usa la textura original a resolución completa del lienzo. */
  getEffectiveResolutionFactor(): number {
    return this._camera.zoom > 1 ? 1 : this._resolutionFactor;
  }
  getCamera2dZoom(): number {
    return this._camera.zoom;
  }
  getCamera2dCenter(): Readonly<Point2> {
    return this._camera.center;
  }
  getCamera2dSize(): Readonly<Point2> {
    return this._cameraSize;
  }
  /** Zoom relativo al tamano con el que arranco el lienzo. */
  getCamera2dCanvasRelativeZoom(): number {
    const height = this.getHeight();
    return height > 0 ? (this._camera.zoom * this._camera.startCanvasSize.height) / height : this._camera.zoom;
  }
  /** Pixeles de pantalla por unidad del lienzo (para tamanos fijos en pantalla). */
  getCamera2dWorldToPixelFactor(): number {
    const worldHeight = Math.abs(this._camera2d.top - this._camera2d.bottom) / this._camera2d.zoom;
    return worldHeight > 0 ? this.getHeight() / worldHeight : 0;
  }
  isDirty(): boolean {
    return this._updateIsDirty || this._renderIsDirty || this._sizeIsDirty || this._orderIsDirty;
  }

  getRendererObject(id: string, type?: VideoComponentType): EngineRenderer | null {
    return this._renderers.find((v) => v.objectId === id && (type === undefined || v.type === type)) ?? null;
  }

  /** La raiz de la jerarquia a la que pertenece ese renderer. */
  getRootRenderer(id: string): EngineRenderer | null {
    let root = this.getRendererObject(id);
    const visited = new Set<string>();
    while (root?.parentId && !visited.has(root.objectId)) {
      visited.add(root.objectId);
      const parent = this.getRendererObject(root.parentId);
      if (!parent) {
        break;
      }
      root = parent;
    }
    return root;
  }

  /** Cuantos ancestros tiene (0 = raiz). */
  getHierarchyLevel(id: string): number {
    let level = 0;
    let current = this.getRendererObject(id);
    const visited = new Set<string>();
    while (current?.parentId && !visited.has(current.objectId)) {
      visited.add(current.objectId);
      current = this.getRendererObject(current.parentId);
      if (!current) {
        break;
      }
      level++;
    }
    return level;
  }

  /** El primer media con imagen (video o slide). */
  getImageMediaRenderer(): EngineRenderer | null {
    return this._renderers.find((v) => v.type === VideoComponentType.Video || v.type === VideoComponentType.Slide) ?? null;
  }

  getChromaKeyRenderer(): EngineRenderer | null {
    return this._renderers.find((v) => v.type === VideoComponentType.ChromaKey) ?? null;
  }

  // -- Marcas de cambio --------------------------------------------------------

  markUpdateAsDirty(_by?: string): void {
    this._updateIsDirty = true;
  }
  markRenderAsDirty(_by?: string): void {
    this._renderIsDirty = true;
  }
  markOrderAsDirty(_by?: string): void {
    this._orderIsDirty = true;
  }

  // -- Objetos ---------------------------------------------------------------

  /**
   * Agrega un objeto de three.js de un renderer. Sin `parent` va a la ultima
   * escena si es compatible (2D/3D, edicion) o a una nueva; el orden real se
   * recalcula en el proximo dibujo.
   */
  addObject(object: THREE.Object3D, renderer: EngineRenderer & { is3d: boolean; isEdition: boolean; storageType: DataStorageType | null }, parent?: THREE.Object3D | null): void {
    if (parent) {
      parent.add(object);
    } else {
      let scene = this._scenes[this._scenes.length - 1];
      const data = scene?.userData as SceneUserData | undefined;
      if (!scene || data!.isExternal || data!.is3d !== renderer.is3d || data!.isEdition !== renderer.isEdition) {
        scene = this.createScene(renderer.is3d, renderer.isEdition, renderer.storageType);
        this._scenes.push(scene);
      }
      scene.add(object);
    }
    const index = this._renderers.findIndex((v) => v.objectId === renderer.objectId && v.type === renderer.type);
    if (index >= 0) {
      this._renderers.splice(index, 1, renderer);
    } else {
      this._renderers.push(renderer);
    }
    this.markOrderAsDirty();
    this.markRenderAsDirty();
  }

  /** Quita un objeto; con `renderer`, tambien lo saca del registro. */
  removeObject(object: THREE.Object3D, renderer: EngineRenderer | null = null): void {
    const parent = object.parent;
    if (parent) {
      parent.remove(object);
      if (parent instanceof THREE.Scene && !(parent.userData as SceneUserData).isExternal && countRenderable(parent) === 0) {
        this._scenes = this._scenes.filter((v) => v !== parent);
      }
    }
    if (renderer) {
      this._renderers = this._renderers.filter((v) => !(v.objectId === renderer.objectId && v.type === renderer.type));
    }
    this.markOrderAsDirty();
    this.markRenderAsDirty();
  }

  /** Escena que maneja otro (ej. un preview): sus objetos no cambian de escena, sólo toman su orden de dibujo. */
  addExternalScene(scene: THREE.Scene): void {
    (scene.userData as SceneUserData).isExternal = true;
    this._scenes.push(scene);
    this.markRenderAsDirty();
  }

  /** Vuelve a registrar una escena que quedo afuera (ej. objetos prestados al radar). */
  ensureScene(scene: THREE.Scene): void {
    if (!this._scenes.includes(scene)) {
      this._scenes.push(scene);
      this.markOrderAsDirty();
      this.markRenderAsDirty();
    }
  }

  removeExternalScene(scene: THREE.Scene): void {
    this._scenes = this._scenes.filter((v) => v !== scene);
    this.markRenderAsDirty();
  }

  /** Cuelga un renderer de otro (o lo devuelve a su escena). */
  setParentId(id: string, type: VideoComponentType, parentId: string | null, parentType: VideoComponentType | null = null): void {
    const object = this.getRendererObject(id, type);
    if (!object) {
      return;
    }
    if (parentId) {
      const parent = this.getRendererObject(parentId, parentType ?? undefined);
      parent?.groupObject.add(object.rootGroupObject);
    } else {
      const scene = this._scenes.find((s) => {
        let found = false;
        s.traverse((v) => {
          if ((v.userData as RendererUserData).rendererId === id) {
            found = true;
          }
        });
        return found;
      });
      (scene ?? this._lastOrNewScene(false))?.add(object.rootGroupObject);
    }
    this.markOrderAsDirty();
    this.markRenderAsDirty();
  }

  createScene(is3d: boolean, isEdition: boolean, storageType: DataStorageType | null, isExternal = false): THREE.Scene {
    const scene = new THREE.Scene();
    scene.name = `scene-${is3d ? '3d' : '2d'}${isExternal ? '|external' : ''}|${generateObjectId()}`;
    const data: SceneUserData = { is3d, isEdition, isExternal, storageType };
    Object.assign(scene.userData, data);
    // La irradiancia se divide por PI: intensidad PI = brillo correcto.
    if (is3d) {
      scene.add(Object.assign(new THREE.AmbientLight(0x555555, Math.PI), { name: `ambient-light-3d|${scene.name}` }));
      const directional = new THREE.DirectionalLight(0xffffff, Math.PI);
      directional.name = `directional-light-3d|${scene.name}`;
      directional.position.set(1.0, 1.0, 10.0).negate();
      scene.add(directional);
    } else {
      scene.add(Object.assign(new THREE.AmbientLight(0xffffff, Math.PI), { name: `ambient-light-2d|${scene.name}` }));
    }
    return scene;
  }

  // -- Tamano, calidad y fondo -------------------------------------------------

  setSize(width: number, height: number): void {
    if (width === this._width && height === this._height) {
      return;
    }
    this._width = width;
    this._height = height;
    this._sizeIsDirty = true;
    this._updateCameras();
  }

  setViewport(viewport: { x: number; y: number; width: number; height: number } | null): void {
    this._viewport = viewport ? new THREE.Vector4(viewport.x, viewport.y, viewport.width, viewport.height) : null;
    this._updateCameras();
  }

  /** Por debajo de 1 dibuja a menos resolucion (salvo las ayudas de edicion). */
  setResolutionFactor(resolutionFactor: number): void {
    if (resolutionFactor === this._resolutionFactor) {
      return;
    }
    this._resolutionFactor = resolutionFactor;
    this._sizeIsDirty = true;
  }

  setBackgroundColor(color: string | null): void {
    this._backgroundColor = color ? new THREE.Color(color) : null;
    this.markRenderAsDirty();
  }

  // -- Camara 2D -------------------------------------------------------------

  zoomIn(screen: Point2 | null = null): void {
    this._setZoom(nextZoomIn(this._camera.zoom), screen);
  }

  zoomOut(screen: Point2 | null = null): void {
    this._setZoom(nextZoomOut(this._camera.zoom), screen);
  }

  /** Zoom de la cámara 2D (1 = lienzo entero), centrado en `screen` o en el centro. */
  setZoom(zoom: number, screen: Point2 | null = null): void {
    this._setZoom(Math.min(MaxCameraZoom, Math.max(MinCameraZoom, zoom)), screen);
  }

  resetZoom(): void {
    this._camera.startCanvasCenter = null;
    this._camera.zoom = 1.0;
    this._updateCamera2d();
  }

  moveCamera2d(xOffset: number, yOffset: number): void {
    this._camera.center.x += xOffset;
    this._camera.center.y += yOffset;
    this._camera.startCanvasCenter = null;
    this._updateCamera2d();
  }

  /** Aplica la camara guardada en el timeline. */
  setCamera2dSettings(center: Point2, zoom: number, lockScale = false): void {
    this._camera.center = { ...center };
    this._camera.zoom = zoom;
    if (lockScale !== this._lockScale) {
      this._lockScale = lockScale;
      this._updateCanvasZoom();
    }
    this._updateCamera2d();
  }

  setLockScaleOnResize(lockScale: boolean): void {
    this._lockScale = lockScale;
    this._camera.startCanvasSize = { width: this.getWidth(), height: this.getHeight() };
    this._camera.startAspectRatio = this.getAspectRatio();
    this._camera.startCanvasCenter = null;
    this._updateCanvasZoom();
    this._updateCamera2d();
  }

  /** Encuadra todo lo dibujado en 2D (sin ayudas de edicion ni tipos excluidos). */
  fitCamera2dToScene(limitToGround = false, exclude: readonly VideoComponentType[] = []): void {
    const box = new THREE.Box3();
    const testing = new THREE.Box3();
    for (const scene of this._scenes) {
      if ((scene.userData as SceneUserData).is3d) {
        continue;
      }
      scene.traverseVisible((object) => {
        const data = object.userData as RendererUserData;
        if (!data.rendererType || exclude.includes(data.rendererType) || data.isEdition || data.excludeFromFit) {
          return;
        }
        // Solo cuentan las mallas, cada una por separado: así una pieza excluida
        // no entra a través del grupo que la contiene.
        const geometry = (object as THREE.Object3D & { geometry?: THREE.BufferGeometry }).geometry;
        if (!geometry?.isBufferGeometry) {
          return;
        }
        geometry.computeBoundingBox();
        if (!geometry.boundingBox || !Number.isFinite(geometry.boundingBox.min.x)) {
          return;
        }
        object.updateWorldMatrix(true, false);
        testing.copy(geometry.boundingBox).applyMatrix4(object.matrixWorld);
        if (Number.isFinite(testing.min.x)) {
          box.union(testing);
        }
      });
    }
    const fit = fitBoxZoom({ minX: box.min.x, minY: box.min.y, maxX: box.max.x, maxY: box.max.y }, this.getAspectRatio(), limitToGround);
    if (!fit) {
      return;
    }
    this._camera.zoom = fit.zoom;
    this._camera.center = fit.center;
    this._updateCamera2d();
  }

  // -- Ciclo de dibujo -------------------------------------------------------

  /** Salto de tiempo: actualiza todo y redibuja. */
  seek(timeCode: ReadonlyTimeCode | null): void {
    this._updateIsDirty = true;
    this.update(timeCode);
    this.markRenderAsDirty();
  }

  /** Actualiza los renderers solo si algo pidio actualizacion. */
  update(timeCode: ReadonlyTimeCode | null): void {
    if (this._resting) return;
    const time = timeCode?.timeCount ?? null;
    if (time !== this._lastUpdateTime) {
      this._lastUpdateTime = time;
      this._updateIsDirty = true;
    }
    if (!this._updateIsDirty) {
      return;
    }
    this._updateIsDirty = false;
    for (const renderer of [...this._renderers]) {
      // Al despertar se pone al día: si el tiempo cambió, se recorren todos otra vez.
      if (time !== null && renderer.isAsleep?.(time)) continue;
      renderer.update(timeCode);
    }
  }

  updateMedias(): void {
    this._renderers.forEach((v) => v.updateMedia());
    this.markUpdateAsDirty();
  }

  /**
   * Pide un dibujo en el proximo cuadro de animacion. Varias llamadas en el
   * mismo cuadro (por ejemplo, un brillo por cada trazo a mano alzada) se
   * juntan en un solo dibujo; si el reproductor ya dibujo, no se repite.
   */
  requestRender(): void {
    if (this._requestedFrame !== null) {
      return;
    }
    if (typeof requestAnimationFrame !== 'function') {
      this.render();
      return;
    }
    this._requestedFrame = requestAnimationFrame(() => {
      this._requestedFrame = null;
      this.render();
    });
  }

  /**
   * En reposo no actualiza ni dibuja nada (el video se está viendo en otra ventana). Al
   * despertar se pone al dia con ese tiempo.
   */
  setResting(resting: boolean, timeCode: ReadonlyTimeCode | null): void {
    if (resting === this._resting) return;
    this._resting = resting;
    if (resting) return;
    this.seek(timeCode);
    this.render();
  }

  /** Exportación por capas: actualizar no dibuja nada; lo pide `drawLayer`. */
  setLayered(layered: boolean): void {
    this._layered = layered;
  }

  /**
   * Dibuja sobre transparente solo lo que va debajo de los jugadores (antes del recorte del
   * césped) o, con `above`, solo lo que va encima. `false` si en ese cuadro no hay nada: el
   * lienzo queda como estaba.
   */
  drawLayer(above: boolean): boolean {
    const gpu = this._gpu;
    if (!gpu) return false;
    this._checkResize();
    this._order();
    const all = this._scenes;
    const typeOf = (object: THREE.Object3D) => (object.userData as RendererUserData).rendererType as VideoComponentType;
    const cut = all.findIndex((scene) => scene.children.some((child) => typeOf(child) === VideoComponentType.ChromaKey));
    const draws = (child: THREE.Object3D) => !LayerBackground.includes(typeOf(child)) && hasVisibleMesh(child);
    const layer = (above ? all.slice(cut + 1) : all.slice(0, Math.max(0, cut))).filter((scene) => scene.children.some(draws));
    if (!layer.length) return false;
    this._setRenderTarget(null);
    gpu.setClearAlpha(0);
    gpu.clear();
    // Sin el color de fondo, que la dejaría opaca.
    const background = this._backgroundColor;
    this._backgroundColor = null;
    this._scenes = layer;
    try {
      this._doRender();
    } finally {
      this._scenes = all;
      this._backgroundColor = background;
    }
    return true;
  }

  /** Dibuja si hace falta (cambio algo o se redimensiono). */
  render(): void {
    if (this._resting || this._layered) return;
    const isResized = this._checkResize();
    if (!this._renderIsDirty && !isResized) {
      return;
    }
    this._renderIsDirty = false;
    this._emit('renderPreStage');
    this._doRender();
  }

  /** Dibuja una escena a una textura (para efectos que leen lo dibujado). */
  renderToTarget(target: THREE.WebGLRenderTarget | null, scene: THREE.Scene, camera: THREE.Camera, afterRender?: () => void): void {
    const gpu = this._gpu;
    if (!gpu) {
      return;
    }
    const previous = gpu.getRenderTarget();
    try {
      this._setRenderTarget(target);
      // Transparente: con el valor por defecto la textura quedaria negra.
      gpu.setClearAlpha(0);
      gpu.clear();
      gpu.render(scene, camera);
      afterRender?.();
    } finally {
      this._setRenderTarget(previous);
    }
  }

  // -- Internos --------------------------------------------------------------

  private _lastOrNewScene(is3d: boolean): THREE.Scene {
    let scene = this._scenes[this._scenes.length - 1];
    if (!scene) {
      scene = this.createScene(is3d, false, null);
      this._scenes.push(scene);
    }
    return scene;
  }

  private _setRenderTarget(target: THREE.WebGLRenderTarget | null): void {
    const gpu = this._gpu!;
    if (target) {
      gpu.setViewport(target.viewport);
    } else if (this._viewport) {
      gpu.setViewport(this._viewport);
    } else {
      gpu.setViewport(0, 0, this._width, this._height);
    }
    gpu.setRenderTarget(target);
  }

  private _setZoom(zoom: number, screen: Point2 | null): void {
    this._camera.center = zoomAroundPoint(this._camera.center, this._cameraSize, this._camera.zoom, zoom, screen);
    this._camera.startCanvasCenter = null;
    this._camera.zoom = zoom;
    this._updateCamera2d();
  }

  private _updateCanvasZoom(): void {
    this._camera.canvasZoom = computeCanvasZoom(this._lockScale, this._camera.startCanvasSize.height, this.getHeight());
  }

  /**
   * Límites de la cámara 2D (ej. el video): con zoom no se puede desplazar
   * más allá de ellos. `null` = sin límites.
   */
  setCamera2dBounds(bounds: CameraBounds | null): void {
    this._cameraBounds = bounds;
    this._updateCamera2d();
  }

  private _updateCamera2d(): void {
    let { frustum, startCanvasCenter } = computeCamera2dFrustum(this._camera, this._lockScale, this.getWidth(), this.getHeight());
    // Con zoom, lo visible no sale de los límites (sin zoom se ve todo el lienzo).
    if (this._cameraBounds && this._camera.zoom > 1) {
      const shift = clampToBounds(frustum, this._cameraBounds);
      if (Math.abs(shift.x) > 1e-12 || Math.abs(shift.y) > 1e-12) {
        this._camera.center.x += shift.x;
        this._camera.center.y += shift.y;
        ({ frustum, startCanvasCenter } = computeCamera2dFrustum(this._camera, this._lockScale, this.getWidth(), this.getHeight()));
      }
    }
    this._camera.startCanvasCenter = startCanvasCenter;
    if (this._camera2d.zoom !== frustum.zoom) {
      this._camera2d.zoom = frustum.zoom;
      this._emit('zoom', frustum.zoom);
      this.markUpdateAsDirty();
    }
    this._camera2d.left = frustum.left;
    this._camera2d.right = frustum.right;
    this._camera2d.top = frustum.top;
    this._camera2d.bottom = frustum.bottom;
    this._cameraSize = { x: Math.abs(frustum.right - frustum.left), y: Math.abs(frustum.top - frustum.bottom) };
    this._camera2d.updateProjectionMatrix();
    this.markRenderAsDirty();
    this._camera2dUpdated$.next();
  }

  private _updateCameras(): void {
    const aspectRatio = this.getAspectRatio();
    if (this._options.centerOnMedia) {
      this._camera.center.x += 0.5 * (aspectRatio - this._camera.startAspectRatio);
    }
    this._camera.startCanvasSize = { width: this.getWidth(), height: this.getHeight() };
    this._camera.startCanvasCenter = null;
    this._camera.startAspectRatio = aspectRatio;
    this._updateCamera2d();
    this._camera3d.aspect = aspectRatio;
    this._camera3d.updateProjectionMatrix();
  }

  private _checkResize(): boolean {
    if (!this._sizeIsDirty) {
      return false;
    }
    this._sizeIsDirty = false;
    this._resize();
    return true;
  }

  private _resize(): void {
    this._disposeLowRes();
    const width = this._width;
    const height = this._height;
    // Con tamano invalido se dibuja directo (un target 0x0 dejaria la pantalla negra).
    if (this._resolutionFactor < 1.0 && width > 0 && height > 0) {
      const target = new THREE.WebGLRenderTarget(width * this._resolutionFactor, height * this._resolutionFactor, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        type: THREE.UnsignedByteType,
        format: THREE.RGBAFormat,
        depthBuffer: true,
        stencilBuffer: false,
        generateMipmaps: false,
      });
      target.texture.colorSpace = THREE.SRGBColorSpace;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ map: target.texture, side: THREE.DoubleSide, depthTest: false, depthWrite: false }));
      const aspectRatio = this.getAspectRatio();
      mesh.position.set(0.5 * aspectRatio, 0.5, 0);
      mesh.scale.set(aspectRatio, -1.0, 1);
      const scene = new THREE.Scene();
      scene.add(mesh);
      this._lowRes = { target, scene, mesh };
    }
    this._gpu?.setSize(width, height, false);
    this._updateCameras();
    this._emit('resize', width, height);
  }

  private _disposeLowRes(): void {
    if (!this._lowRes) {
      return;
    }
    this._lowRes.target.dispose();
    (this._lowRes.mesh.material as THREE.Material).dispose();
    this._lowRes.mesh.geometry.dispose();
    this._lowRes.scene.clear();
    this._lowRes = null;
  }

  /**
   * Reordena los objetos raiz de todas las escenas y los reparte en escenas
   * nuevas (ver `needsNewScene`). Los objetos de las escenas externas se quedan en ellas.
   */
  private _order(): void {
    if (!this._orderIsDirty) {
      return;
    }
    this._emit('orderPreStage');
    // Lo que se mueva en ese aviso queda ordenado aquí mismo. Si siguiera pendiente, un radar
    // «solo en el radar» haría reordenar todas las escenas en cada cuadro.
    this._orderIsDirty = false;

    const roots: THREE.Object3D[] = [];
    for (const scene of this._scenes) {
      for (const child of scene.children) {
        if (!(child instanceof THREE.Light)) {
          roots.push(child);
        }
      }
    }
    roots.sort((a, b) =>
      compareRenderObjects({ userData: a.userData as RendererUserData, renderOrder: a.renderOrder, z: a.position.z }, { userData: b.userData as RendererUserData, renderOrder: b.renderOrder, z: b.position.z }),
    );

    const scenes: THREE.Scene[] = [];
    let previous: RendererUserData | null = null;
    for (const object of roots) {
      const parentScene = object.parent as THREE.Scene | null;
      if (parentScene && (parentScene.userData as SceneUserData).isExternal) {
        if (!scenes.includes(parentScene)) {
          scenes.push(parentScene);
        }
        continue;
      }
      const data = object.userData as RendererUserData;
      let current = scenes[scenes.length - 1] ?? null;
      const currentData = current ? (current.userData as SceneUserData) : null;
      if (needsNewScene(currentData, previous, data)) {
        current = this.createScene(!!data.is3d, !!data.isEdition, data.storageType ?? null);
        scenes.push(current);
      }
      current!.add(object);
      previous = data;
    }

    // Orden de dibujo dentro de cada escena (los hijos siempre despues de su padre). Como la
    // referencia, también en las externas: el radar muestra ahí las piezas de otros dibujos.
    for (const scene of scenes) {
      scene.children
        .filter((child) => !(child instanceof THREE.Light))
        .forEach((root, index) => {
          let lastId = (root.userData as RendererUserData).rendererId;
          let level = lastId ? this.getHierarchyLevel(lastId) : 0;
          root.traverse((object) => {
            if (object instanceof THREE.Light) {
              return;
            }
            const data = object.userData as RendererUserData;
            if (data.originalRenderOrder === undefined) {
              data.originalRenderOrder = object.renderOrder || ((object.parent?.userData as RendererUserData | undefined)?.originalRenderOrder ?? 0);
            }
            if (data.rendererId && data.rendererId !== lastId) {
              lastId = data.rendererId;
              level = this.getHierarchyLevel(lastId);
            }
            object.renderOrder = computeRenderOrder(index, level, data);
          });
        });
    }
    // Las escenas que quedaron vacias se descartan.
    this._scenes = scenes.filter((scene) => (scene.userData as SceneUserData).isExternal || countRenderable(scene) > 0);
  }

  private _doRender(): void {
    this._order();
    const gpu = this._gpu;
    if (!gpu) {
      this._emit('frameReady');
      return;
    }
    if (this._backgroundColor && this._backgroundScene) {
      // Limpia todo el framebuffer por si el cuadro anterior uso otro viewport.
      gpu.setViewport(0, 0, this._width, this._height);
      this._backgroundScene.background = this._backgroundColor;
      gpu.render(this._backgroundScene, this._camera2d);
    }
    const renderTarget = gpu.getRenderTarget();
    this._setRenderTarget(renderTarget);

    const lowRes = this.getEffectiveResolutionFactor() < 1.0 ? this._lowRes : null;
    let lowResHasContent = false;
    let lowResBlitted = false;
    const blitLowRes = () => {
      gpu.setRenderTarget(renderTarget);
      gpu.setViewport(0, 0, this._width, this._height);
      gpu.render(lowRes!.scene, this._camera2d);
      lowResBlitted = true;
    };
    for (const scene of this._scenes) {
      gpu.clearDepth();
      const data = scene.userData as SceneUserData;
      if (data.is3d && !data.camera && this._calibrationGap) {
        continue;
      }
      const camera = data.camera ?? (data.is3d ? this.getActiveCamera3d() : this._camera2d);
      if (!camera.visible) {
        continue;
      }
      if (lowRes) {
        if (data.isEdition) {
          // Las ayudas de edicion van a resolucion completa, encima de lo de baja resolucion.
          if (lowResHasContent && !lowResBlitted) {
            blitLowRes();
          }
          gpu.setRenderTarget(renderTarget);
          gpu.setViewport(0, 0, this._width, this._height);
        } else if (!renderTarget) {
          gpu.setRenderTarget(lowRes.target);
          lowResHasContent = true;
          const f = this._resolutionFactor;
          if (this._viewport) {
            gpu.setViewport(this._viewport.x * f, this._viewport.y * f, this._viewport.z * f, this._viewport.w * f);
          } else {
            gpu.setViewport(0, 0, this._width * f, this._height * f);
          }
        }
      }
      if (this._optics && camera === this._calibratedCamera3d && countRenderable(scene) > 0) {
        const factor = lowRes && !data.isEdition && !renderTarget ? this._resolutionFactor : 1;
        const destination = gpu.getRenderTarget();
        this._lensPass ??= new LensPass();
        this._lensPass.draw(gpu, scene, camera, this._optics, this._camera2d, this.getWidth() * factor, this.getHeight() * factor);
        gpu.setRenderTarget(destination);
        if (destination === lowRes?.target && this._viewport) {
          gpu.setViewport(this._viewport.x * factor, this._viewport.y * factor, this._viewport.z * factor, this._viewport.w * factor);
        } else if (destination === lowRes?.target) {
          gpu.setViewport(0, 0, this._width * factor, this._height * factor);
        } else {
          this._setRenderTarget(destination);
        }
        this._lensPass.blend(gpu);
        continue;
      }
      gpu.render(scene, camera);
    }
    if (lowRes) {
      if (lowResHasContent && !lowResBlitted) {
        blitLowRes();
      }
      gpu.setRenderTarget(null);
    }
    this._emit('frameReady');
  }

  get uniqueId(): string {
    return this._uniqueId;
  }
}

function hasVisibleMesh(object: THREE.Object3D): boolean {
  if (!object.visible) return false;
  const drawn = object as THREE.Object3D & { isMesh?: boolean; isLine?: boolean; isSprite?: boolean; isPoints?: boolean };
  return !!(drawn.isMesh || drawn.isLine || drawn.isSprite || drawn.isPoints) || object.children.some(hasVisibleMesh);
}

function countRenderable(scene: THREE.Scene): number {
  return scene.children.filter((v) => !(v instanceof THREE.Light)).length;
}

/** Si un tipo de componente es el fondo de un timeline. */
export function isMediaComponent(type: VideoComponentType | undefined): boolean {
  return !!type && MediaVideoComponents.includes(type);
}
