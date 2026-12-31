import { BehaviorSubject, Subject } from 'rxjs';
import * as THREE from 'three';
import type { BaseObjectRenderer } from '../base-object.renderer';
import { nextZoomOut } from '../camera.utils';
import { isMediaComponent, type RenderEngine } from '../render-engine';
import type { Point2, RendererUserData, SceneUserData } from '../rendering.model';

export interface CanvasHit {
  rendererId: string;
  object: THREE.Object3D;
  point: THREE.Vector3;
}

export interface CanvasInputEvent {
  kind: 'click' | 'doubleclick' | 'contextmenu' | 'dragstart' | 'drag' | 'dragend' | 'cancel';
  hit: CanvasHit | null;
  world: Point2;
  /** Desplazamiento total desde que comenzó el gesto, en el plano 2D. */
  delta: Point2;
  additive: boolean;
  /** Ctrl/Cmd: la pieza misma, no su grupo (como la referencia). */
  inner?: boolean;
  originalEvent: MouseEvent | PointerEvent | KeyboardEvent | Event;
}

interface Gesture {
  id: number;
  pan: boolean;
  start: Point2;
  last: Point2;
  world: Point2;
  hit: CanvasHit | null;
  dragging: boolean;
  center: Point2;
  /** Desplazamiento con el boton izquierdo (lo decide `panFilter`); sin mover es un clic. */
  leftPan: boolean;
}

/** Cuánto puede fallar un clic junto a un dibujo, en píxeles: muchas líneas miden uno o dos. */
const PickSlop = [1, 2, 3, 4, 5, 6, 7, 8];
const PickDirections = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)] as const);
/** Hasta esta distancia del centro cuenta tocar dentro de un aro: en uno enorme, el medio es el vídeo. */
const InsideRingPixels = 60;

/** Entrada de un solo lienzo. Los consumidores convierten los gestos de edición en comandos. */
export class CanvasInputController {
  private readonly objects = new Set<THREE.Object3D>();
  private readonly events = new Subject<CanvasInputEvent>();
  private readonly selection = new BehaviorSubject<readonly string[]>([]);
  readonly events$ = this.events.asObservable();
  readonly selection$ = this.selection.asObservable();
  private canvas: HTMLCanvasElement | null = null;
  private gesture: Gesture | null = null;
  private space = false;
  private panFilter: ((hit: CanvasHit | null) => boolean) | null = null;
  private previousTabIndex = -1;
  private previousCursor = '';
  private readonly listeners: [string, EventListener][] = [
    ['pointerdown', (e) => this.down(e as PointerEvent)],
    ['pointermove', (e) => this.move(e as PointerEvent)],
    ['pointerup', (e) => this.up(e as PointerEvent)],
    ['pointercancel', (e) => this.cancel(e)],
    ['lostpointercapture', (e) => this.cancel(e)],
    ['wheel', (e) => this.wheel(e as WheelEvent)],
    ['dblclick', (e) => this.doubleClick(e as MouseEvent)],
    ['contextmenu', (e) => this.contextMenu(e as MouseEvent)],
    ['keydown', (e) => this.keyDown(e as KeyboardEvent)],
    ['keyup', (e) => this.keyUp(e as KeyboardEvent)],
    ['blur', (e) => this.cancel(e)],
  ];
  private readonly onWindowBlur = (event: Event) => this.cancel(event);

  /**
   * `minZoom`: hasta donde se puede alejar con la rueda. Al llegar, vuelve al
   * encuadre centrado (en el reproductor, 1 = el video entero; mas lejos solo
   * lo achicaria y lo dejaria corrido hacia el cursor). Sin limite, el del motor.
   */
  constructor(
    private readonly engine: RenderEngine,
    private readonly allowSelection = false,
    private readonly minZoom: number | null = null,
  ) {}

  attach(canvas: HTMLCanvasElement): void {
    if (this.canvas === canvas) return;
    this.detach();
    this.canvas = canvas;
    this.previousTabIndex = canvas.tabIndex;
    this.previousCursor = canvas.style.cursor;
    if (canvas.tabIndex < 0) canvas.tabIndex = 0;
    for (const [name, listener] of this.listeners)
      canvas.addEventListener(name, listener, { passive: false });
    canvas.ownerDocument.defaultView?.addEventListener('blur', this.onWindowBlur);
  }

  detach(): void {
    const canvas = this.canvas;
    if (!canvas) return;
    this.cancel(new Event('detach'));
    for (const [name, listener] of this.listeners) canvas.removeEventListener(name, listener);
    canvas.ownerDocument.defaultView?.removeEventListener('blur', this.onWindowBlur);
    canvas.tabIndex = this.previousTabIndex;
    canvas.style.cursor = this.previousCursor;
    this.canvas = null;
  }

  destroy(): void {
    this.detach();
    this.objects.clear();
    this.events.complete();
    this.selection.complete();
  }

  addSelectableObject(object: THREE.Object3D): void {
    this.objects.add(object);
  }

  removeSelectableObject(object: THREE.Object3D): void {
    this.objects.delete(object);
  }

  removeSelectableObjects(rendererId: string): void {
    for (const object of this.objects) {
      if ((object.userData as RendererUserData).rendererId === rendererId)
        this.objects.delete(object);
    }
    this.setSelection(this.selection.value.filter((id) => id !== rendererId));
  }

  /**
   * Decide si arrastrar con el boton izquierdo sobre `hit` desplaza la vista
   * (ej. con zoom, sobre el video y sin herramienta de dibujo).
   */
  setPanFilter(filter: ((hit: CanvasHit | null) => boolean) | null): void {
    this.panFilter = filter;
  }

  /** Lleva el teclado al lienzo: los atajos del vídeo valen después de tocar la barra. */
  focus(): void {
    this.canvas?.focus({ preventScroll: true });
  }

  cancelGesture(): void {
    this.cancel(new Event("cancel-tool"));
  }

  clear(): void {
    this.cancel(new Event('clear'));
    this.objects.clear();
    this.setSelection([]);
  }

  /** Usa el tamaño CSS, independientemente de la resolución física o reducida del dibujo. */
  worldPoint(clientX: number, clientY: number): Point2 | null {
    const ndc = this.ndc(clientX, clientY);
    if (!ndc) return null;
    const camera = this.engine.getCamera2d();
    camera.updateMatrixWorld();
    const point = new THREE.Vector3(ndc.x, ndc.y, 0).unproject(camera);
    return { x: point.x, y: point.y };
  }

  /**
   * Lo que se elige al tocar ese punto: lo que hay justo ahí y, si solo está el vídeo, el dibujo
   * que pasa al lado o el aro que lo rodea. `seenOnly`: solo lo que se ve justo ahí (el borrador
   * tiene su propia goma).
   */
  pick(clientX: number, clientY: number, seenOnly = false): CanvasHit | null {
    const exact = this.pickExact(clientX, clientY, seenOnly);
    if (seenOnly || (exact && !this.isBackground(exact))) return exact;
    for (const slop of PickSlop) {
      for (const [x, y] of PickDirections) {
        const near = this.pickExact(clientX + x * slop, clientY + y * slop, true);
        if (near && !this.isBackground(near)) return near;
      }
    }
    return this.pickInsideRing(clientX, clientY) ?? exact;
  }

  private isBackground(hit: CanvasHit): boolean {
    const renderer = this.engine.getRendererObject(hit.rendererId);
    return !renderer || isMediaComponent(renderer.type);
  }

  /** El aro más chico que rodea ese punto. */
  private pickInsideRing(clientX: number, clientY: number): CanvasHit | null {
    const ndc = this.ndc(clientX, clientY);
    const rect = this.canvas?.getBoundingClientRect();
    if (!ndc || !rect) return null;
    const raycaster = new THREE.Raycaster();
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    let best: { hit: CanvasHit; away: number } | null = null;
    for (const { object, camera, rendererId } of this.pickable()) {
      const radius = (object.userData as RendererUserData).pickRadius;
      if (!radius || unseen(object)) continue;
      const active = camera === this.engine.getActiveCamera3d();
      setRayFromCamera(raycaster, active ? this.engine.activeCameraNdc(ndc) : ndc, camera);
      const local = raycaster.ray.clone().applyMatrix4(object.matrixWorld.clone().invert()).intersectPlane(plane, new THREE.Vector3());
      if (!local || Math.hypot(local.x, local.y) > radius) continue;
      const projected = new THREE.Vector3().applyMatrix4(object.matrixWorld).project(camera);
      const center = active ? this.engine.screenNdc(projected) : projected;
      const away = Math.hypot(((center.x - ndc.x) * rect.width) / 2, ((center.y - ndc.y) * rect.height) / 2);
      if (away > InsideRingPixels || (best && best.away <= away)) continue;
      best = { hit: { rendererId, object, point: local.applyMatrix4(object.matrixWorld) }, away };
    }
    return best?.hit ?? null;
  }

  /** Lo que hay justo bajo ese punto. `seenOnly`: sin contar lo que ahora no pinta nada (una estela que aún no empieza). */
  private pickExact(clientX: number, clientY: number, seenOnly: boolean): CanvasHit | null {
    const ndc = this.ndc(clientX, clientY);
    if (!ndc) return null;
    const raycaster = new THREE.Raycaster();
    const hits: { hit: CanvasHit; priority: number; scene: number; distance: number }[] = [];
    for (const { object, camera, scene, rendererId } of this.pickable()) {
      if (seenOnly && unseen(object)) continue;
      const data = object.userData as RendererUserData;
      setRayFromCamera(raycaster, camera === this.engine.getActiveCamera3d() ? this.engine.activeCameraNdc(ndc) : ndc, camera);
      const intersection = raycaster.intersectObject(object, false)[0];
      if (intersection)
        hits.push({
          hit: { rendererId, object, point: intersection.point },
          priority: data.inputOrder ?? 0,
          scene: this.engine.scenes.indexOf(scene),
          distance: intersection.distance,
        });
    }
    hits.sort(
      (a, b) =>
        b.priority - a.priority ||
        b.scene - a.scene ||
        b.hit.object.renderOrder - a.hit.object.renderOrder ||
        a.distance - b.distance,
    );
    return hits[0]?.hit ?? null;
  }

  /**
   * Los dibujos que quedan dentro de ese contorno de la pantalla (el lazo): los que tienen
   * ahí al menos la mitad de su superficie. Cuentan los mismos que se pueden elegir con un clic.
   */
  inside(loop: readonly Point2[]): string[] {
    const contour = loop.map((point) => this.ndc(point.x, point.y)).filter((point) => point !== null);
    if (contour.length < 3) return [];
    const covered = new Map<string, { inside: number; total: number }>();
    for (const { object, camera, rendererId } of this.pickable()) {
      if (unseen(object)) continue;
      const sum = covered.get(rendererId) ?? { inside: 0, total: 0 };
      for (const { point, area } of surfacePoints(object)) {
        point.applyMatrix4(object.matrixWorld).project(camera);
        if (point.z < -1 || point.z > 1) continue;
        const seen = camera === this.engine.getActiveCamera3d() ? this.engine.screenNdc(point) : point;
        sum.total += area;
        if (contains(contour, seen)) sum.inside += area;
      }
      covered.set(rendererId, sum);
    }
    return [...covered].filter(([, { inside, total }]) => total > 0 && inside * 2 >= total).map(([id]) => id);
  }

  /** Lo que se puede tocar ahora mismo, con la cámara que lo dibuja. */
  private *pickable(): Generator<{ object: THREE.Object3D; camera: THREE.Camera; scene: THREE.Scene; rendererId: string }> {
    for (const object of this.objects) {
      const { rendererId, isSelectable } = object.userData as RendererUserData;
      if (!rendererId || !isSelectable) continue;
      const renderer = this.engine.getRendererObject(rendererId) as BaseObjectRenderer | null;
      if (!renderer?.isReady || !renderer.getOptions().isSelectable.checked || this.locked(renderer)) continue;
      let parent: THREE.Object3D | null = object;
      let visible = true;
      let scene: THREE.Scene | null = null;
      while (parent) {
        visible = visible && parent.visible;
        if (parent instanceof THREE.Scene) scene = parent;
        parent = parent.parent;
      }
      if (!visible || !scene) continue;
      const sceneData = scene.userData as SceneUserData;
      // Oculto por estar en un cuadro sin calibración: tampoco se puede elegir.
      if (sceneData.is3d && !sceneData.camera && this.engine.calibrationGap) continue;
      const camera = sceneData.camera ?? (sceneData.is3d ? this.engine.getActiveCamera3d() : this.engine.getCamera2d());
      if (!camera.visible) continue;
      camera.updateMatrixWorld();
      object.updateWorldMatrix(true, false);
      yield { object, camera, scene, rendererId };
    }
  }

  private locked(renderer: BaseObjectRenderer): boolean {
    const visited = new Set<string>();
    let current: BaseObjectRenderer | null = renderer;
    while (current && !visited.has(current.objectId)) {
      if (current.getOptions().isLocked.checked) return true;
      visited.add(current.objectId);
      current = current.parentId
        ? (this.engine.getRendererObject(current.parentId) as BaseObjectRenderer | null)
        : null;
    }
    return false;
  }

  private ndc(x: number, y: number): THREE.Vector2 | null {
    const rect = this.canvas?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0 || !Number.isFinite(x) || !Number.isFinite(y))
      return null;
    return new THREE.Vector2(
      (2 * (x - rect.left)) / rect.width - 1,
      1 - (2 * (y - rect.top)) / rect.height,
    );
  }

  private down(event: PointerEvent): void {
    if (this.gesture || event.pointerType === 'touch' || (event.button !== 0 && event.button !== 1))
      return;
    const world = this.worldPoint(event.clientX, event.clientY);
    if (!world) return;
    const point = { x: event.clientX, y: event.clientY };
    const forcedPan = event.button === 1 || this.space;
    const hit = forcedPan ? null : this.pick(point.x, point.y);
    const leftPan = !forcedPan && !!this.panFilter?.(hit);
    this.gesture = {
      id: event.pointerId,
      pan: forcedPan || leftPan,
      start: point,
      last: point,
      world,
      hit,
      dragging: false,
      center: { ...this.engine.getCamera2dCenter() },
      leftPan,
    };
    this.canvas!.focus({ preventScroll: true });
    this.canvas!.setPointerCapture?.(event.pointerId);
    if (forcedPan) this.canvas!.style.cursor = 'grabbing';
    event.preventDefault();
  }

  private move(event: PointerEvent): void {
    const gesture = this.gesture;
    if (!gesture || gesture.id !== event.pointerId) return;
    if (gesture.pan) {
      if (gesture.leftPan && !gesture.dragging) {
        if (Math.hypot(event.clientX - gesture.start.x, event.clientY - gesture.start.y) < 4) return;
        gesture.dragging = true;
        this.canvas!.style.cursor = 'grabbing';
      }
      const before = this.worldPoint(gesture.last.x, gesture.last.y);
      const now = this.worldPoint(event.clientX, event.clientY);
      if (before && now) this.engine.moveCamera2d(before.x - now.x, before.y - now.y);
      this.engine.render();
    } else if (
      Math.hypot(event.clientX - gesture.start.x, event.clientY - gesture.start.y) >= 4 ||
      gesture.dragging
    ) {
      if (!gesture.dragging) {
        gesture.dragging = true;
        this.emit('dragstart', event, gesture.hit);
      }
      this.emit('drag', event, gesture.hit);
    }
    gesture.last = { x: event.clientX, y: event.clientY };
    event.preventDefault();
  }

  private up(event: PointerEvent): void {
    const gesture = this.gesture;
    if (!gesture || event.pointerId !== gesture.id) return;
    if (!gesture.pan || (gesture.leftPan && !gesture.dragging)) {
      if (gesture.dragging) this.emit('dragend', event, gesture.hit);
      else if (this.clickInterceptor?.(event.clientX, event.clientY)) {
        // Lo atendió otro (ej. elegir un jugador): sin cambiar la selección.
      } else {
        const hit = this.pick(event.clientX, event.clientY);
        if (hit?.rendererId === gesture.hit?.rendererId) {
          this.select(hit, event);
          this.emit('click', event, hit);
        }
      }
    }
    this.release();
  }

  private release(): void {
    const gesture = this.gesture;
    this.gesture = null;
    if (gesture && this.canvas?.hasPointerCapture?.(gesture.id))
      this.canvas.releasePointerCapture(gesture.id);
    if (this.canvas) this.canvas.style.cursor = this.space ? 'grab' : this.previousCursor;
  }

  private cancel(event: Event): void {
    const gesture = this.gesture;
    if (event.type === 'lostpointercapture' && !gesture) return;
    if (gesture && 'pointerId' in event && (event as PointerEvent).pointerId !== gesture.id) return;
    if (gesture) {
      if (gesture.pan) {
        const center = this.engine.getCamera2dCenter();
        this.engine.moveCamera2d(gesture.center.x - center.x, gesture.center.y - center.y);
        this.engine.render();
      } else if (gesture.dragging) this.emit('cancel', event, gesture.hit);
    }
    this.space = false;
    this.release();
  }

  private wheel(event: WheelEvent): void {
    if (this.gesture || !event.deltaY) return;
    this.engine.render();
    const before = this.worldPoint(event.clientX, event.clientY);
    if (!before) return;
    event.preventDefault();
    if (event.deltaY > 0 && this.minZoom !== null && nextZoomOut(this.engine.getCamera2dZoom()) <= this.minZoom) {
      this.resetView();
      return;
    }
    if (event.deltaY < 0) this.engine.zoomIn();
    else this.engine.zoomOut();
    const after = this.worldPoint(event.clientX, event.clientY)!;
    this.engine.moveCamera2d(before.x - after.x, before.y - after.y);
    this.engine.render();
  }

  private doubleClick(event: MouseEvent): void {
    this.resetView();
    this.emit('doubleclick', event, this.pick(event.clientX, event.clientY));
    event.preventDefault();
  }

  /** Encuadre inicial: zoom 1 y centrado en el lienzo. */
  private resetView(): void {
    this.engine.resetZoom();
    this.engine.setCamera2dSettings(
      { x: this.engine.getAspectRatio() / 2, y: 0.5 },
      1,
      this.engine.lockScaleOnResize,
    );
    this.engine.render();
  }

  private contextMenu(event: MouseEvent): void {
    this.emit('contextmenu', event, this.pick(event.clientX, event.clientY));
    event.preventDefault();
  }

  /** Cursor mientras dura el gesto (ej. «copiar» con Alt, como la referencia); `null` vuelve al normal. */
  setGestureCursor(cursor: string | null): void {
    if (!this.canvas || !this.gesture) return;
    this.canvas.style.cursor = cursor ?? (this.space ? 'grab' : this.previousCursor);
  }

  private keyDown(event: KeyboardEvent): void {
    if (event.code === 'Space') {
      this.space = true;
      if (this.canvas && !this.gesture) this.canvas.style.cursor = 'grab';
      event.preventDefault();
      event.stopPropagation();
    }
    if (event.code === 'Escape') this.cancel(event);
  }

  private keyUp(event: KeyboardEvent): void {
    if (event.code === 'Space') {
      this.space = false;
      if (this.canvas && !this.gesture) this.canvas.style.cursor = this.previousCursor;
      event.preventDefault();
      event.stopPropagation();
    }
  }

  /**
   * Qué se selecciona al tocar un renderer: lo decide quien conoce los dibujos
   * (`inner`: la propia pieza, sin subir a su grupo). Sin esto, el de más arriba.
   */
  selectionTarget: ((rendererId: string, inner: boolean) => string | null) | null = null;

  /** Si devuelve `true`, el clic ya se atendió y no cambia la selección ni se emite. */
  clickInterceptor: ((clientX: number, clientY: number) => boolean) | null = null;

  /**
   * Como la referencia: Mayús agrega o quita de la selección; Ctrl/Cmd (o tocar
   * una pieza que ya está seleccionada) elige la pieza misma en vez de su grupo.
   */
  private select(hit: CanvasHit | null, event: MouseEvent): void {
    if (!this.allowSelection) return;
    const additive = event.shiftKey;
    const renderer = hit ? this.engine.getRendererObject(hit.rendererId) : null;
    const inner = !!renderer && (event.ctrlKey || event.metaKey || this.selection.value.includes(renderer.objectId));
    const id =
      renderer && !isMediaComponent(renderer.type)
        ? (this.selectionTarget ? this.selectionTarget(renderer.objectId, inner) : this.engine.getRootRenderer(renderer.objectId)?.objectId)
        : null;
    if (!id) {
      if (!additive) this.setSelection([]);
      return;
    }
    const selected = new Set(additive ? this.selection.value : []);
    if (additive && selected.has(id)) selected.delete(id);
    else selected.add(id);
    this.setSelection([...selected]);
  }

  setSelection(ids: readonly string[]): void {
    if (
      ids.length === this.selection.value.length &&
      ids.every((id, i) => id === this.selection.value[i])
    )
      return;
    this.selection.next(ids);
  }

  private emit(kind: CanvasInputEvent['kind'], event: Event, hit: CanvasHit | null): void {
    const pointer = event as MouseEvent;
    const gesture = this.gesture;
    const world = this.worldPoint(pointer.clientX, pointer.clientY) ??
      gesture?.world ?? { x: 0, y: 0 };
    this.events.next({
      kind,
      hit,
      world,
      delta: gesture
        ? { x: world.x - gesture.world.x, y: world.y - gesture.world.y }
        : { x: 0, y: 0 },
      additive: !!pointer.shiftKey,
      inner: !!(pointer.ctrlKey || pointer.metaKey),
      originalEvent: event,
    });
  }
}

/**
 * Rayo del ratón para cualquier cámara. `Raycaster.setFromCamera` sólo conoce las
 * cámaras de perspectiva y ortográficas: con la cámara de la cancha calibrada (una
 * proyección propia) escribía un error y dejaba el rayo anterior, así que nada 3D
 * (cubos, Tercios...) se podía elegir ni mover sobre el video calibrado. Para las
 * demás se arma desplegando el punto en los planos cercano y lejano.
 */
export function setRayFromCamera(raycaster: THREE.Raycaster, ndc: { x: number; y: number }, camera: THREE.Camera): void {
  if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera || (camera as THREE.OrthographicCamera).isOrthographicCamera) {
    raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);
    return;
  }
  const near = new THREE.Vector3(ndc.x, ndc.y, -1).unproject(camera);
  const far = new THREE.Vector3(ndc.x, ndc.y, 1).unproject(camera);
  raycaster.ray.origin.copy(near);
  raycaster.ray.direction.copy(far.sub(near).normalize());
  raycaster.camera = camera;
}

/** No pinta nada en este momento: transparente del todo, o una estela con su recorrido aún escondido. */
function unseen(object: THREE.Object3D): boolean {
  const material = (object as THREE.Mesh).material as THREE.ShaderMaterial | THREE.ShaderMaterial[] | undefined;
  if (!material || Array.isArray(material)) return false;
  const uniforms = material.uniforms as Record<string, { value: unknown }> | undefined;
  const opacity = uniforms?.['opacity']?.value ?? material.opacity;
  return (typeof opacity === 'number' && opacity <= 0.01) || Number(uniforms?.['fadeStart']?.value ?? 0) >= 0.98;
}

/** Hasta cuántos triángulos de cada pieza se miran para saber si el lazo la rodea. */
const SurfaceSamples = 60;

/** Puntos repartidos por la figura, en su propio espacio, y la superficie que representa cada uno. */
function* surfacePoints(object: THREE.Object3D): Generator<{ point: THREE.Vector3; area: number }> {
  const geometry = (object as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
  const position = geometry?.getAttribute('position');
  if (!geometry || !position) return;
  // De los textos (letras instanciadas) vale su caja.
  if ((geometry as THREE.InstancedBufferGeometry).isInstancedBufferGeometry) {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (!box || box.isEmpty()) return;
    for (const x of [0.1, 0.5, 0.9]) for (const y of [0.1, 0.9]) {
      yield { point: new THREE.Vector3(THREE.MathUtils.lerp(box.min.x, box.max.x, x), THREE.MathUtils.lerp(box.min.y, box.max.y, y), box.min.z), area: 1 };
    }
    return;
  }
  const index = geometry.getIndex();
  const { start, count } = geometry.drawRange;
  const triangles = Math.floor(Math.min(count, (index?.count ?? position.count) - start) / 3);
  for (let i = 0; i < triangles; i += Math.ceil(triangles / SurfaceSamples)) {
    const [a, b, c] = [0, 1, 2].map((k) => {
      const at = start + i * 3 + k;
      return new THREE.Vector3().fromBufferAttribute(position, index ? index.getX(at) : at);
    });
    const area = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).length();
    if (!(area > 0)) continue;
    const middle = a.clone().add(b).add(c).divideScalar(3);
    for (const corner of [a, b, c]) yield { point: corner.lerp(middle, 0.4), area };
    yield { point: middle, area };
  }
}

/** El punto está dentro del contorno (regla par-impar). */
function contains(contour: readonly Point2[], { x, y }: Point2): boolean {
  let inside = false;
  for (let i = 0, j = contour.length - 1; i < contour.length; j = i++) {
    const [a, b] = [contour[i], contour[j]];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
