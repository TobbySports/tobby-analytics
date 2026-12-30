import { BehaviorSubject, Observable } from 'rxjs';
import * as THREE from 'three';
import type { BaseRendererOptions } from '../../factories/rendering/base-renderer-options.factory';
import type { TimelineMedia } from '../../models/database/media.model';
import type { DataStorageType } from '../../models/rendering/component-types.model';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { generateObjectId } from '../../utils/object-id.utils';
import { AnimationType } from '../../models/rendering/animations/animation-type.model';
import type { ReadonlyTimeCode } from '../playback/playback.class';
import type { AnimatableRenderer, RendererAnimation, RendererAnimationEngine } from './animations/renderer-animation-engine';
import type { AwakeRange } from './awake-range';
import type { EngineRenderer, RenderEngine } from './render-engine';
import { InputOrder, RendererUserData, RenderingCanvasType, RenderingType } from './rendering.model';

/** Lo que un renderer necesita del lienzo donde dibuja. */
/** Lo que el video usa de la fuente de cuadros WebCodecs. */
export interface VideoFrameSourceLike {
  frameAt(seconds: number): Promise<VideoFrame>;
  close(): void;
}

export interface RenderingContext {
  readonly renderEngine: RenderEngine;
  readonly canvasType: RenderingCanvasType;
  /** Si en este lienzo se puede editar (mover, seleccionar...). */
  readonly allowEdition: boolean;
  /** Tiempo actual del reproductor del lienzo. */
  readonly timeCode: ReadonlyTimeCode | null;
  getMedia(mediaId: string): TimelineMedia | null;
  /** El `<video>` que reproduce ese media (lo sincroniza el reproductor). */
  getMediaElement?(mediaId: string): HTMLVideoElement | null;
  /** Crea textos (troika; en tests se reemplaza). */
  readonly createTextMesh?: import('./text/text-mesh').TextMeshFactory;
  /** Carga una imagen del disco como textura (`null` si no existe o no se puede leer). */
  loadImageTexture?(path: string): Promise<THREE.Texture | null>;
  /** Cuadros de una imagen animada (GIF, APNG, WebP); vacio o null si es fija. */
  loadImageFrames?(path: string): Promise<THREE.Texture[] | null>;
  /** Datos del timeline para las variables de texto (%title%, %notes%, %tags%). */
  getTimelineInfo?(): { name: string; notes: string; tags: readonly string[] } | null;
  /** Unidades elegidas en los ajustes (los textos con `default-` las usan, como la referencia). */
  getUnits?(): { speedUnit: import('../../models/units.model').SpeedType; distanceUnit: import('../../models/units.model').DistanceType };
  /** Lo que muestra un texto donde falta una medida (por defecto «–»). */
  readonly noMeasureText?: string;
  /** Transiciones de este lienzo (sin motor, los objetos no se animan). */
  readonly animationEngine?: RendererAnimationEngine;
  /**
   * Crea el sprite que una transicion pone sobre una anotacion (efecto
   * animado). Sin esto, esas transiciones no muestran nada.
   */
  createAnimationSprite?(owner: BaseObjectRenderer<any>, spriteId: string, options: Record<string, unknown>): AnimationSprite | null;
  /**
   * Pies de un jugador del tracking en el cuadro que se muestra, en coordenadas del lienzo
   * (`x`, `y` = centro abajo de su caja; `w`, `h` = tamaño de la caja). `null` si en ese
   * cuadro no se lo ve. Con esto los dibujos con «Tracking de Jugadores» lo siguen.
   */
  playerPosition?(trackId: string): PlayerFoot | null;
  /** Tiempo del video (ms, sin `fromTime`) en ese momento de la secuencia: descuenta las pausas. */
  mediaTimeMs?(timelineMs: number): number;
  /**
   * Abre un decodificador WebCodecs para el video de esa URL (`null` si no se puede o si
   * este lienzo no lo usa). Con él, el lienzo muestra el cuadro exacto de cada tiempo.
   */
  openVideoFrameSource?(url: string): Promise<VideoFrameSourceLike | null>;
  /** Nombre o dorsal de un jugador del tracking (para %name%); `null` si no existe. */
  playerName?(trackId: string): string | null;
  /** Velocidad instantánea calibrada del jugador, en m/s. */
  playerSpeed?(mediaId: string | null, trackId: string, timeMs: number): number | null;
  /** Distancia calibrada entre dos jugadores, en metros. */
  playerDistance?(mediaId: string | null, fromTrackId: string, toTrackId: string, timeMs: number): number | null;
  /** Distancia recorrida en el intervalo, en metros. */
  playerDistanceCovered?(mediaId: string | null, trackId: string, startMs: number, endMs: number): number | null;
  /** Posiciones de jugadores y equipos (estelas, fuera de juego...); llega con el tracking. */
  readonly trackingSource?: import('./effects/tracking-overlays.renderers').TrackingOverlaySource;
  /** Jugadores y balón proyectados sobre la cancha para los radares 2D/3D. */
  readonly radarTrackSource?: import('./fields/field-radar.renderer').RadarTrackSource;
  /** Superficies importadas de los medias (mapas de valores sobre la cancha). */
  readonly surfaceSource?: import('./effects/surface.renderer').SurfaceSource;
  /** Dimensiones activas cuando el lienzo usa la cámara calibrada de cancha. */
  getFieldCalibration?(): { lengthM: number; widthM: number } | null;
  /** Objeto que se puede elegir con el raton (lo usa la entrada, fase 5d). */
  addSelectableObject?(object: THREE.Object3D): void;
  removeSelectableObjects?(rendererId: string): void;
}

/** Pies de un jugador en el lienzo (ver `RenderingContext.playerPosition`). */
export interface PlayerFoot {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Alto de la caja promediado alrededor del cuadro (sin el sube y baja de cada zancada). */
  bodyHeight?: number;
}

/** Alto de un jugador en el lienzo con el que están hechos los tamaños de los presets. */
export const ReferencePlayerHeight = 0.07;
/** Estatura con la que esos tamaños pasan a metros de cancha. */
export const ReferencePlayerMeters = 1.8;
/** Ancho de un jugador respecto de su alto. */
const PlayerWidthShare = 0.4;

export enum RendererState {
  Born = 'born',
  Created = 'created',
  Ready = 'ready',
  Destroyed = 'destroyed',
}

const DefaultName = 'root';

/**
 * Base de todo lo que se dibuja (video, cancha, linea, texto...). Cada
 * renderer tiene un grupo raiz (posicion, rotacion y escala del objeto) y
 * dentro un grupo de anclaje donde cuelgan sus mallas y los renderers hijos.
 *
 * Ciclo: se construye -> `create()` -> `markAsReady()` (recien ahi se ve) ->
 * `update(tiempo)` cada vez que el motor lo pide -> `destroy()`.
 * La opacidad visible es la propia por la de todos sus ancestros.
 */
/** Sprite creado por una transicion: se ve mientras dura y sus cuadros siguen el progreso. */
export interface AnimationSprite {
  setProgress(progress: number): void;
  setVisible(visible: boolean): void;
  destroy(): void;
}

/** Valor animado de algo que no es la opacidad (lo leen las subclases al actualizar). */
export interface AnimationData {
  progress: number;
  data?: unknown;
  /** La animación es de bucle (giro y escala se aplican distinto, como en la referencia). */
  loop?: boolean;
}

export abstract class BaseObjectRenderer<TOptions extends BaseRendererOptions = BaseRendererOptions> implements EngineRenderer, AnimatableRenderer {
  readonly renderEngine: RenderEngine;
  protected readonly uniqueId: string;
  private _state = RendererState.Born;
  private readonly _rootGroupObject = new THREE.Group();
  private readonly _anchorGroupObject = new THREE.Group();
  /** Escala y giro de las opciones mientras una transición los modifica. */
  private _animationBase: { position: THREE.Vector3; rotation: THREE.Euler; scale: THREE.Vector3 } | null = null;
  private _shown = false;
  private _suppressed = false;
  /** Sigue a un jugador que en este cuadro no se ve. */
  private _trackingHidden = false;
  private _parentId: string | null = null;
  private _parentType: VideoComponentType | null = null;
  private _localOpacity = 1.0;
  private _ancestorsOpacity = 1.0;
  private _updateIsDirty = false;
  private _awakeRange: AwakeRange | null | undefined = undefined;
  private _hierarchyIsDirty = false;
  private _opacityIsDirty = false;
  private _media: TimelineMedia | null;
  private readonly _areResourcesReady$ = new BehaviorSubject(false);
  private _resourcesFailed = false;
  private readonly _animationDatas: Record<string, AnimationData | undefined> = {};
  private readonly _animationSprites = new Map<string, AnimationSprite>();
  private readonly _onResizeListener = (width: number, height: number) => this.onResize(width, height);

  constructor(
    readonly context: RenderingContext,
    private readonly _objectId: string,
    protected options: TOptions,
    private readonly _type: VideoComponentType,
    private readonly _renderingType: RenderingType = RenderingType.Annotation,
  ) {
    this.renderEngine = context.renderEngine;
    this.uniqueId = `${_type}|${_objectId}|${generateObjectId()}`;
    this._media = _renderingType !== RenderingType.CodingPad ? this._lookupMedia() : null;
    // Invisible hasta estar listo.
    this._rootGroupObject.visible = false;
    this._rootGroupObject.position.set(options.position.x.value, options.position.y.value, options.position.z.value);
    const rotation = this.is3d ? options.rotation3d : options.rotation2d;
    this._rootGroupObject.rotation.set(rotation.x.value, rotation.y.value, rotation.z.value);
    this._rootGroupObject.scale.set(options.scale.x.value, options.scale.y.value, options.scale.z.value);
    this.addMesh(this._rootGroupObject, DefaultName, false, false);
    this.addMesh(this._anchorGroupObject, 'anchor', false, false, this._rootGroupObject);
    this.updateAnchorPoint(options.anchorPointVisualization.x.value, options.anchorPointVisualization.y.value, options.anchorPointVisualization.z.value);
    this.renderEngine.on('resize', this._onResizeListener);
  }

  // -- Lectura ---------------------------------------------------------------

  get objectId(): string {
    return this._objectId;
  }
  get type(): VideoComponentType {
    return this._type;
  }
  get renderingType(): RenderingType {
    return this._renderingType;
  }
  get state(): RendererState {
    return this._state;
  }
  get isReady(): boolean {
    return this._state === RendererState.Ready;
  }
  /** Id del dato que dibuja (la anotacion, el code...). */
  get dataId(): string {
    return this.options.dataId ?? this._objectId;
  }
  get timelineId(): string | null {
    return this.options.timelineId;
  }
  get workspaceId(): string | null {
    return this.options.workspaceId;
  }
  get media(): TimelineMedia | null {
    return this._media;
  }
  get mediaId(): string | null {
    return (this.options as unknown as { mediaId?: string | null }).mediaId ?? null;
  }
  get parentId(): string | null {
    return this._parentId;
  }
  get parentType(): VideoComponentType | null {
    return this._parentType;
  }
  get rootGroupObject(): THREE.Group {
    return this._rootGroupObject;
  }
  /** Donde cuelgan las mallas y los hijos (desplazado por el punto de anclaje). */
  get groupObject(): THREE.Group {
    return this._anchorGroupObject;
  }
  get is3d(): boolean {
    return this.options.is3d.checked;
  }
  get isEdition(): boolean {
    return !!(this._anchorGroupObject.userData as RendererUserData).isEdition;
  }
  get storageType(): DataStorageType | null {
    return this.options.dataStorageType;
  }
  /** Opacidad final: la propia por la de sus ancestros. */
  get opacity(): number {
    return this._localOpacity * this._ancestorsOpacity;
  }
  get isUpdateDirty(): boolean {
    return this._updateIsDirty;
  }
  get areResourcesReady(): boolean {
    return this._areResourcesReady$.value;
  }
  get areResourcesReady$(): Observable<boolean> {
    return this._areResourcesReady$.asObservable();
  }
  getOptions(): TOptions {
    return this.options;
  }
  setOptions(options: TOptions): void {
    this.options = options;
  }

  /** Las animaciones cambian la opacidad propia por aca. */
  set opacityAnimation(opacity: number) {
    this.setOpacity(opacity);
  }

  // -- Ciclo de vida ---------------------------------------------------------

  create(): void {
    this.onCreate();
    this._registerAnimations();
    this._state = RendererState.Created;
  }

  /** Ya esta toda la jerarquia: se acomoda, se actualiza una vez y se muestra. */
  markAsReady(): void {
    this._state = RendererState.Ready;
    this.updateHierarchy();
    this._updateIsDirty = true;
    this.update(this.context.timeCode);
    if (this.options.isVisible.checked) {
      this.setVisible(true);
    }
    this.markResourcesAsReady();
    this.onReady();
  }

  destroy(): void {
    if (this._state === RendererState.Destroyed) {
      return;
    }
    // Orden inverso a la creacion.
    this.context.animationEngine?.removeByRenderer(this._objectId);
    this._destroyAnimationSprites();
    this.onDestroy();
    this.renderEngine.off('resize', this._onResizeListener);
    this.removeMesh(this._rootGroupObject, true);
    this._state = RendererState.Destroyed;
    this._areResourcesReady$.complete();
    this.markRenderAsDirty();
  }

  /** Cuándo hay que actualizarlo; `undefined`, siempre; `null`, nunca (no se ve en ningún momento). */
  setAwakeRange(range: AwakeRange | null | undefined): void {
    this._awakeRange = range;
  }

  isAsleep(time: number): boolean {
    const range = this._awakeRange;
    return range === null || (range !== undefined && (time < range.start || time > range.end));
  }

  /** Actualiza al tiempo del reproductor (si esta listo). */
  update(timeCode: ReadonlyTimeCode | null): void {
    if (!this.isReady) {
      return;
    }
    this._updateIsDirty = false;
    this.onUpdate(timeCode);
    this._applyTracking();
    this._applyAnimationTransforms();
    this.onPlaced();
    if (this._opacityIsDirty) {
      this._opacityIsDirty = false;
      this.setOpacity(this._localOpacity, true);
    }
    this.markRenderAsDirty();
  }

  /** El media del renderer pudo cambiar (ej. se reemplazo el video). */
  updateMedia(): void {
    this._media = this._lookupMedia();
    this.onMedia();
  }

  /** Una imagen suya no se pudo cargar: ni está lista ni va a estarlo. */
  get resourcesFailed(): boolean {
    return this._resourcesFailed;
  }

  protected setResourcesFailed(failed: boolean): void {
    this._resourcesFailed = failed;
  }

  markResourcesAsReady(): void {
    if (!this._areResourcesReady$.value && !this._areResourcesReady$.closed) {
      this._areResourcesReady$.next(true);
    }
  }

  // -- Transiciones -----------------------------------------------------------

  /** Valores animados por contenedor ('position', 'scale'...). */
  get animationDatas(): Readonly<Record<string, AnimationData | undefined>> {
    return this._animationDatas;
  }

  /**
   * Como la referencia: lo que suma una transición de un valor (ancho de
   * anillo, fundido de halo, contorno de forma) es su progreso por el valor
   * elegido en su editor (`data.value`, 1 si no tiene).
   */
  animatedValue(container: string): number {
    const animation = this._animationDatas[container];
    if (!animation?.progress) return 0;
    const value = (animation.data as { value?: number } | undefined)?.value;
    return animation.progress * (typeof value === 'number' ? value : 1);
  }

  /** Transiciones configuradas de un tipo (si estan activadas). */
  getAnimations(type: AnimationType): RendererAnimation[] {
    const o = this.options;
    switch (type) {
      case AnimationType.In:
        return o.hasTransitionIn?.checked ? (o.transitionsIn.values as RendererAnimation[]) : [];
      case AnimationType.Out:
        // En vivo no hay fin conocido: la salida se agrega al destruirlo.
        return o.hasTransitionOut?.checked && this.storageType !== 'live' ? (o.transitionsOut.values as RendererAnimation[]) : [];
      case AnimationType.Loop:
        return o.hasTransitionLoop?.checked ? (o.transitionsLoop.values as RendererAnimation[]) : [];
      default:
        return [];
    }
  }

  /** Vuelve a registrar las transiciones (cambiaron en las opciones). */
  reloadAnimations(): void {
    this.context.animationEngine?.removeByRenderer(this._objectId);
    this._destroyAnimationSprites();
    this._registerAnimations();
    this.context.animationEngine?.refresh();
  }

  /** Inicio y fin en el timeline (las anotaciones los tienen en sus opciones). */
  getAnimationTimeRange(): { start: number; end: number } | null {
    const o = this.options as unknown as { startTime?: number | null; endTime?: number | null };
    return typeof o.startTime === 'number' && typeof o.endTime === 'number' ? { start: o.startTime, end: o.endTime } : null;
  }

  /** La opacidad se aplica directo; el resto queda en `animationDatas` para `onUpdate`. */
  applyAnimationValue(container: string, value: number | null, animation: RendererAnimation): void {
    if (container === 'opacity') {
      this.setOpacity(value ?? 1);
      return;
    }
    if (container === 'sprite') {
      this._applyAnimationSprite(value, animation);
      return;
    }
    const previous = this._animationDatas[container];
    if (value === null) {
      if (previous) {
        this._animationDatas[container] = undefined;
        this.markUpdateAsDirty();
      }
      return;
    }
    if (previous?.progress === value) {
      return;
    }
    const target = animation.targetParams.find((v) => v.container === container);
    this._animationDatas[container] = { progress: value, data: target?.data, loop: animation.type === AnimationType.Loop };
    this.markUpdateAsDirty();
  }

  /** Sprites que ya creo alguna transicion (por id de transicion). */
  get animationSprites(): ReadonlyMap<string, AnimationSprite> {
    return this._animationSprites;
  }

  /**
   * Transicion con contenedor 'sprite': crea (la primera vez) un sprite colgado
   * de este objeto con las opciones de `data.options`, lo muestra mientras la
   * transicion esta activa y avanza sus cuadros con el progreso.
   */
  private _applyAnimationSprite(value: number | null, animation: RendererAnimation): void {
    let sprite = this._animationSprites.get(animation.id) ?? null;
    if (value === null) {
      sprite?.setVisible(false);
      this.markRenderAsDirty();
      return;
    }
    if (!sprite) {
      const target = animation.targetParams.find((v) => v.container === 'sprite');
      const options = ((target?.data as { options?: Record<string, unknown> } | undefined)?.options ?? {}) as Record<string, unknown>;
      sprite = this.context.createAnimationSprite?.(this, `${this._objectId}|sprite|${animation.id}`, options) ?? null;
      if (!sprite) {
        return;
      }
      this._animationSprites.set(animation.id, sprite);
    }
    sprite.setVisible(true);
    sprite.setProgress(value);
    this.markRenderAsDirty();
  }

  private _destroyAnimationSprites(): void {
    this._animationSprites.forEach((sprite) => sprite.destroy());
    this._animationSprites.clear();
  }

  private _registerAnimations(): void {
    const engine = this.context.animationEngine;
    if (!engine) {
      return;
    }
    for (const type of [AnimationType.In, AnimationType.Out, AnimationType.Loop]) {
      for (const animation of this.getAnimations(type)) {
        engine.add(this, { ...animation, type, direction: loopDirection(animation, type) });
      }
    }
  }

  // -- Marcas ----------------------------------------------------------------

  markUpdateAsDirty(): void {
    this._updateIsDirty = true;
    this.renderEngine.markUpdateAsDirty(this.uniqueId);
  }
  markRenderAsDirty(): void {
    this.renderEngine.markRenderAsDirty(this.uniqueId);
  }
  markOrderAsDirty(): void {
    this.renderEngine.markOrderAsDirty(this.uniqueId);
  }
  markOpacityAsDirty(): void {
    this._opacityIsDirty = true;
    this.renderEngine.markUpdateAsDirty(this.uniqueId);
  }

  // -- Transformacion ----------------------------------------------------------

  setPosition(x: number, y: number, z: number): void {
    this._rootGroupObject.position.set(x, y, z);
    if (this._animationBase) {
      this._animationBase.position.set(x, y, z);
      this._applyAnimationTransforms();
    }
    // En 2D la Z decide el orden de dibujo.
    if (!this.is3d) {
      this.markOrderAsDirty();
    }
    this.markRenderAsDirty();
  }

  setRotation(x: number, y: number, z: number): void {
    this._rootGroupObject.rotation.set(x, y, z);
    if (this._animationBase) this._animationBase.rotation.set(x, y, z);
    this._applyAnimationTransforms();
    this.markRenderAsDirty();
  }

  setScale(x: number, y: number, z: number): void {
    this._rootGroupObject.scale.set(x, y, z);
    if (this._animationBase) this._animationBase.scale.set(x, y, z);
    this._applyAnimationTransforms();
    this.markRenderAsDirty();
  }

  /**
   * Transiciones generales sobre la transformación, como la referencia
   * (object-tracking): 'position' suma progreso × desplazamiento por eje;
   * 'rotation' suma progreso × ángulo por eje (en bucle, vueltas completas);
   * 'scale' con datos va de escala × dato a la escala (en bucle, late sumando
   * progreso × dato); sin datos multiplica la escala. 'rotation-z' (vueltas en
   * Z) se mantiene para los dibujos guardados antes. Se aplican sobre los
   * valores de las opciones y se restauran al terminar.
   */
  private _applyAnimationTransforms(): void {
    const datas = this._animationDatas;
    const position = datas['position'];
    const rotation = datas['rotation'];
    const turns = datas['rotation-z'];
    const scale = datas['scale'];
    const root = this._rootGroupObject;
    if (!position && !rotation && !turns && !scale) {
      if (this._animationBase) {
        root.position.copy(this._animationBase.position);
        root.rotation.copy(this._animationBase.rotation);
        root.scale.copy(this._animationBase.scale);
        this._animationBase = null;
      }
      return;
    }
    const base = (this._animationBase ??= { position: root.position.clone(), rotation: root.rotation.clone(), scale: root.scale.clone() });
    const axis = (data: unknown, key: 'x' | 'y' | 'z'): number | undefined => (data as Record<string, { value?: number } | undefined> | undefined)?.[key]?.value;
    root.position.copy(base.position);
    if (position) {
      root.position.x += position.progress * (axis(position.data, 'x') ?? 0);
      root.position.y += position.progress * (axis(position.data, 'y') ?? 0);
      root.position.z += position.progress * (axis(position.data, 'z') ?? 0);
    }
    root.rotation.copy(base.rotation);
    if (rotation) {
      const factor = rotation.loop ? rotation.progress * Math.PI * 2 : rotation.progress;
      root.rotation.x += factor * (axis(rotation.data, 'x') ?? 0);
      root.rotation.y += factor * (axis(rotation.data, 'y') ?? 0);
      root.rotation.z += factor * (axis(rotation.data, 'z') ?? 0);
    }
    if (turns) root.rotation.z += turns.progress * Math.PI * 2;
    root.scale.copy(base.scale);
    if (scale) {
      if (axis(scale.data, 'x') === undefined) {
        const factor = Math.max(0.0001, scale.progress);
        root.scale.x *= factor;
        root.scale.y *= factor;
      } else {
        for (const key of ['x', 'y', 'z'] as const) {
          const value = axis(scale.data, key) ?? 1;
          const current = base.scale[key];
          root.scale[key] = scale.loop ? current + scale.progress * value * current : current * value + (current - current * value) * scale.progress;
        }
      }
    }
    this.markRenderAsDirty();
  }

  setAnchorPoint(x: number, y: number, z: number): void {
    this.updateAnchorPoint(x, y, z);
    this.markRenderAsDirty();
  }

  setVisible(visible: boolean, object?: THREE.Object3D): void {
    if (object && object !== this._rootGroupObject) {
      object.visible = visible;
    } else {
      this._shown = visible;
      this._rootGroupObject.visible = visible && !this._suppressed && !this._trackingHidden;
    }
    this.markRenderAsDirty();
  }

  /** Lo que pide el tiempo o el usuario (aunque el padre lo tenga escondido). */
  get shown(): boolean {
    return this._shown;
  }

  /**
   * El padre lo esconde mientras no tenga con qué dibujarlo (ej. tamaño de
   * equipo sin datos de seguimiento), como la referencia con `isVisible`
   * calculado en cada cuadro.
   */
  setSuppressed(suppressed: boolean): void {
    if (suppressed === this._suppressed) return;
    this._suppressed = suppressed;
    this._rootGroupObject.visible = this._shown && !suppressed && !this._trackingHidden;
    this.markRenderAsDirty();
  }

  /** Jugadores del grupo al que pertenece (las piezas de un grupo anclado se mueven con él). */
  get inheritedTrackIds(): readonly string[] {
    return ((this.options as unknown as { inheritedTrackIds?: string[] }).inheritedTrackIds) ?? [];
  }

  /** Jugadores a los que sigue (vacío si no tiene «Tracking de Jugadores»). */
  get trackIds(): readonly string[] {
    const options = this.options as Partial<BaseRendererOptions>;
    return options.isTracking?.checked ? (options.trackIds?.values ?? []) : [];
  }

  /**
   * Escala de las marcas del suelo (anillo, halo, radar, círculo) para que guarden siempre la
   * misma proporción con el jugador. En 3D es 1: su radio ya está en la cancha y la perspectiva
   * lo achica igual que al jugador. En 2D sigue el alto del jugador. Aquí no se copia a Metrica,
   * que usa el ancho de la caja: cambia con cada zancada y el anillo crecía al acercar el zoom.
   */
  protected getPlayerScale(): number {
    if (this.is3d) return 1;
    const id = this.trackIds[0] ?? this.inheritedTrackIds[0];
    const foot = id === undefined ? null : (this.context.playerPosition?.(id) ?? null);
    const height = foot?.bodyHeight ?? foot?.h ?? 0;
    return height > 0 ? height / ReferencePlayerHeight : 1;
  }

  /**
   * Tamaño relativo al ancho del jugador, con la misma regla de Metrica:
   * se usa un cuarto de la caja y se suaviza el crecimiento respecto del
   * ancho de referencia (2 % del lienzo). En 3D el margen se mide en unidades de
   * cancha, a los pies del jugador, y el tamaño lo da la perspectiva.
   */
  protected getTrackWidthData(index = 0): { base: number; factor: number } {
    const ids = this.trackIds.length ? this.trackIds : this.inheritedTrackIds;
    const foot = ids[index] ? this.context.playerPosition?.(ids[index]) ?? null : null;
    const trackOffset = 0.25;
    if (this.is3d) {
      // La perspectiva ya agranda la etiqueta igual que al jugador. Con el ancho de la caja se
      // hinchaba en cada zancada, y crecía más que él al acercar el zoom.
      const width = foot ? (foot.bodyHeight ? foot.bodyHeight * PlayerWidthShare : foot.w) : 0;
      const left = foot && width > 1e-9 ? this.renderEngine.groundPointAtCanvas(foot.x - width / 2, foot.y) : null;
      const right = foot && width > 1e-9 ? this.renderEngine.groundPointAtCanvas(foot.x + width / 2, foot.y) : null;
      const fieldWidth = left && right ? Math.hypot(left.x - right.x, left.y - right.y) : 0;
      return { base: Number.isFinite(fieldWidth) ? fieldWidth * trackOffset : 0, factor: 1 };
    }
    const defaultWidth = 0.02 * trackOffset;
    const base = (foot?.w ?? 0) * trackOffset;
    return { base, factor: 1 + (Math.max(base, defaultWidth) / defaultWidth - 1) * trackOffset };
  }

  /**
   * Como la referencia (object-tracking): el dibujo va a los pies del jugador más su
   * posición (que pasa a ser un desplazamiento) y el anclaje de tracking (X en anchos de
   * la caja, Y en altos). Si en el cuadro no se ve al jugador, el dibujo se esconde.
   */
  private _applyTracking(): void {
    const ids = this.trackIds;
    const source = this.context.playerPosition;
    if (!ids.length || !source) {
      this._setTrackingHidden(false);
      this._applyInheritedAnchor();
      return;
    }
    const feet = ids.map((id) => source.call(this.context, id));
    if (this.applyTrackPositions(feet)) return;
    const foot = feet[0];
    const world = foot ? this.trackedWorldPoint(foot) : null;
    this._setTrackingHidden(!world);
    if (!world) return;
    const root = this._rootGroupObject;
    const parent = root.parent;
    if (parent) {
      parent.updateWorldMatrix(true, false);
      parent.worldToLocal(world);
    }
    const position = this.options.position;
    const base = this._animationBase?.position ?? root.position;
    // En 2D la Z sólo ordena el dibujo; en 3D es altura sobre el césped (anclaje Y).
    base.set(world.x + position.x.value, world.y + position.y.value, (this.is3d ? world.z : 0) + position.z.value);
    if (this._animationBase) root.position.copy(base);
  }

  /**
   * Pieza de un grupo anclado: se mueve con el grupo, pero su propio anclaje de tracking
   * también cuenta (como la referencia, que ancla cada pieza). Sin esto la etiqueta de
   * «ID + Anillo», que va sobre la cabeza, tapaba al jugador.
   */
  private _applyInheritedAnchor(): void {
    const id = this.inheritedTrackIds[0];
    const anchor = this.options.anchorPointTracking;
    if (id === undefined || !(anchor?.x.value || anchor?.y.value) || (this.options as Partial<BaseRendererOptions>).detachTrackPosition?.checked) return;
    const foot = this.context.playerPosition?.(id) ?? null;
    const base = foot && (this.is3d ? this.renderEngine.groundPointAtCanvas(foot.x, foot.y) : foot);
    const world = foot && base ? this.trackedWorldPoint(foot) : null;
    if (!base || !world) return;
    const position = this.options.position;
    const target = this._animationBase?.position ?? this._rootGroupObject.position;
    target.set(world.x - base.x + position.x.value, world.y - base.y + position.y.value, world.z + position.z.value);
    if (this._animationBase) this._rootGroupObject.position.copy(target);
  }

  /**
   * Punto del mundo donde va un dibujo que sigue a ese jugador (con el anclaje de tracking:
   * X en anchos de la caja, Y en altos). En 2D es el punto del lienzo. En 3D, como la
   * referencia (getFieldNormalizedArray + transform2dTo3dHeight), es el punto del césped
   * bajo los pies y el anclaje Y pasa a ser altura; antes se usaban las coordenadas del
   * lienzo como si fueran de la cancha y el dibujo caía fuera de ella. `null` si en 3D
   * el punto no llega al césped.
   */
  protected trackedWorldPoint(foot: PlayerFoot): THREE.Vector3 | null {
    const anchor = this.options.anchorPointTracking;
    const ax = anchor?.x.value ?? 0;
    const ay = anchor?.y.value ?? 0;
    // Como la referencia: en el lienzo (Y hacia abajo) se suma el anclaje por el alto de la
    // caja; los presets usan valores negativos para ir sobre la cabeza (ID -1,05, Velocidad
    // -1,1, lupa -0,5). Antes se restaba y quedaban debajo de los pies.
    if (!this.is3d) return new THREE.Vector3(foot.x + ax * foot.w, foot.y + ay * (foot.bodyHeight ?? foot.h), 0);
    const ground = this.renderEngine.groundPointAtCanvas(foot.x + ax * foot.w, foot.y);
    if (!ground || !Number.isFinite(ground.x) || !Number.isFinite(ground.y)) return null;
    let height = 0;
    if (ay && foot.w > 1e-9) {
      // Unidades de cancha por unidad de lienzo a la altura de los pies.
      const left = this.renderEngine.groundPointAtCanvas(foot.x - foot.w / 2, foot.y);
      const right = this.renderEngine.groundPointAtCanvas(foot.x + foot.w / 2, foot.y);
      const scale = left && right ? Math.hypot(left.x - right.x, left.y - right.y) / foot.w : 0;
      // La referencia mide la altura como distancia (transform2dTo3dHeight): siempre hacia arriba.
      if (Number.isFinite(scale)) height = Math.abs(ay) * (foot.bodyHeight ?? foot.h) * scale;
    }
    return new THREE.Vector3(ground.x, ground.y, height);
  }

  /**
   * Dibujos que unen a varios jugadores (líneas y polígonos) ponen aquí sus puntos;
   * devuelven `true` si se encargaron. El resto sigue al primero.
   */
  protected applyTrackPositions(_feet: readonly (PlayerFoot | null)[]): boolean {
    return false;
  }

  protected setTrackingHidden(hidden: boolean): void {
    this._setTrackingHidden(hidden);
  }

  private _setTrackingHidden(hidden: boolean): void {
    if (hidden === this._trackingHidden) return;
    this._trackingHidden = hidden;
    this._rootGroupObject.visible = this._shown && !this._suppressed && !hidden;
    this.markRenderAsDirty();
  }

  // -- Jerarquia y opacidad ----------------------------------------------------

  /** Cambia el padre; se aplica en `updateHierarchy` (al estar listo o en el proximo update). */
  setParentId(parentId: string | null, parentType: VideoComponentType | null): void {
    if (this._parentId === parentId) {
      return;
    }
    this._parentId = parentId;
    this._parentType = parentType;
    this._traverseOwn((data) => {
      data.parentId = parentId;
      data.parentType = parentType;
    });
    this._hierarchyIsDirty = true;
    this._opacityIsDirty = true;
    if (this.isReady) {
      this.updateHierarchy();
    }
  }

  updateHierarchy(): void {
    if (!this._hierarchyIsDirty) {
      return;
    }
    this._hierarchyIsDirty = false;
    const parent = this._parentId ? (this.renderEngine.getRendererObject(this._parentId, this._parentType ?? undefined) as BaseObjectRenderer | null) : null;
    if (parent) {
      parent.updateHierarchy();
      this.renderEngine.setParentId(this._objectId, this._type, this._parentId, this._parentType);
      this._ancestorsOpacity = parent.opacity;
    } else {
      this.renderEngine.setParentId(this._objectId, this._type, null);
      this._ancestorsOpacity = 1.0;
    }
    this.propagateOpacity();
    this.markUpdateAsDirty();
    this.markOrderAsDirty();
    this.markRenderAsDirty();
  }

  setOpacity(opacity: number, force = false): void {
    if (this._localOpacity === opacity && !force) {
      return;
    }
    this._localOpacity = opacity;
    this.propagateOpacity();
    this.onOpacity(this.opacity);
    this.markRenderAsDirty();
  }

  /** Vuelve a aplicar la opacidad actual (ej. cambió un factor propio del renderer). */
  protected refreshOpacity(): void {
    this.setOpacity(this._localOpacity, true);
  }

  /** Lo llama el padre cuando cambia su opacidad. */
  updateAncestorsOpacity(opacity: number): void {
    this._ancestorsOpacity = opacity;
    this.propagateOpacity();
    this.onOpacity(this.opacity);
  }

  // -- Banderas de dibujo -------------------------------------------------------

  setOrder(order: number): void {
    this._traverseOwn((data) => (data.groupOrder = order));
    this.markOrderAsDirty();
    this.markRenderAsDirty();
  }

  setChromaKey(useChromaKey: boolean): void {
    this._traverseOwn((data) => (data.useChromaKey = useChromaKey));
    this.markOrderAsDirty();
    this.markRenderAsDirty();
  }

  setIsEdition(isEdition: boolean): void {
    this._traverseOwn((data) => (data.isEdition = isEdition));
    this.markOrderAsDirty();
    this.markRenderAsDirty();
  }

  set3dPerspective(is3d: boolean): void {
    this._traverseOwn((data) => (data.is3d = is3d));
    this.updateGeometry();
    this.on3dPerspective(is3d);
    this.markOrderAsDirty();
    this.markRenderAsDirty();
  }

  setDepthTest(depthTest: boolean): void {
    this._rootGroupObject.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) {
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          material.depthTest = depthTest;
          material.needsUpdate = true;
        }
      }
    });
    this.markRenderAsDirty();
  }

  // -- Mallas ----------------------------------------------------------------

  /**
   * Registra un objeto de three.js de este renderer: le pone los datos de
   * orden y seleccion y lo agrega al motor (o a `parent`). Un objeto clonado
   * conserva sus datos.
   */
  addMesh(object: THREE.Object3D, name: string, isSelectable: boolean, isEdition: boolean, parent?: THREE.Object3D | null, inputOrder: InputOrder = InputOrder.Default): void {
    object.name = `${name}|${this._type}|${this._objectId}|${generateObjectId()}`;
    const data = object.userData as RendererUserData;
    if (data.rendererId === undefined) {
      const values: RendererUserData = {
        rendererId: this._objectId,
        rendererType: this._type,
        parentId: this._parentId,
        parentType: this._parentType,
        renderingType: this._renderingType,
        storageType: this.options.dataStorageType,
        is3d: this.is3d && !isEdition,
        // Capacidad de esta malla. La entrada consulta también la opción del renderer.
        isSelectable,
        isGroupObject: object === this._rootGroupObject,
        isEdition,
        useChromaKey: this.options.isChromaKey.checked && !isEdition,
        groupOrder: this.options.order,
        inputOrder,
        date: this.options.date,
      };
      Object.assign(data, values);
    }
    if (this.context.addSelectableObject) {
      object.traverse((child) => {
        const childData = child.userData as RendererUserData;
        if ((childData.isGroupObject || childData.rendererId === data.rendererId) && childData.isSelectable) {
          this.context.addSelectableObject!(child);
        }
      });
    }
    this.renderEngine.addObject(object, this, parent ?? null);
  }

  removeMesh(object: THREE.Object3D, isRoot = object === this._rootGroupObject): void {
    if (isRoot) {
      this.context.removeSelectableObjects?.(this._objectId);
    }
    this.renderEngine.removeObject(object, isRoot ? this : null);
  }

  // -- Para las subclases --------------------------------------------------------

  /** Mueve el grupo de anclaje (por defecto, igual al punto de anclaje). */
  protected updateAnchorPoint(x: number, y: number, z: number): void {
    this._anchorGroupObject.position.set(x, y, z);
  }

  protected updateGeometry(): void {}
  protected updateMaterial(): void {}
  protected onCreate(): void {}
  protected onReady(): void {}
  /** Vuelve a cargar su imagen si está entre las que cambiaron en el disco. */
  reloadImages(_changed: ReadonlySet<string>): void {}

  protected onDestroy(): void {}
  protected onResize(_width: number, _height: number): void {}
  protected onUpdate(_timeCode: ReadonlyTimeCode | null): void {}
  /** El objeto ya está en su sitio de este cuadro (con el jugador que sigue y sus animaciones). */
  protected onPlaced(): void {}
  protected onOpacity(_opacity: number): void {}
  protected on3dPerspective(_is3d: boolean): void {}
  protected onMedia(): void {}

  // -- Internos --------------------------------------------------------------

  private _lookupMedia(): TimelineMedia | null {
    const mediaId = this.mediaId;
    return mediaId ? this.context.getMedia(mediaId) : null;
  }

  /** Recorre los objetos propios (no entra en los renderers hijos). */
  private _traverseOwn(apply: (data: RendererUserData) => void): void {
    this._rootGroupObject.traverse((object) => {
      const data = object.userData as RendererUserData;
      if (data.rendererId === this._objectId) {
        apply(data);
      }
    });
  }

  /** Pasa la opacidad final a los renderers hijos directos (y ellos a los suyos). */
  protected propagateOpacity(): void {
    const opacity = this.opacity;
    for (const child of this._anchorGroupObject.children) {
      const data = child.userData as RendererUserData;
      if (!data.isGroupObject || data.rendererId === this._objectId || !data.rendererId) {
        continue;
      }
      const renderer = this.renderEngine.getRendererObject(data.rendererId, data.rendererType) as BaseObjectRenderer | null;
      renderer?.updateAncestorsOpacity(opacity);
    }
  }
}

/** Coordenadas UV de una grilla de `xSegments` x `ySegments`. */
export function computeGridUVs(xSegments: number, ySegments: number): number[] {
  const uvs: number[] = [];
  for (let j = 0; j <= xSegments; j += 1) {
    for (let i = 0; i <= ySegments; i += 1) {
      uvs.push(j / xSegments, i / ySegments);
    }
  }
  return uvs;
}

/**
 * Reemplaza los atributos de una malla y recalcula sus limites. Si la malla
 * todavia no esta en la escena no hace nada.
 */
export function updateMeshGeometry(mesh: THREE.Mesh, geometry: { positions?: number[]; normals?: number[]; uvs?: number[] } | null, center = false): void {
  if (!mesh.parent) {
    return;
  }
  if (geometry?.positions) {
    mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(geometry.positions, 3));
  }
  if (geometry?.normals) {
    mesh.geometry.setAttribute('normal', new THREE.Float32BufferAttribute(geometry.normals, 3));
  }
  if (geometry?.uvs) {
    mesh.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(geometry.uvs, 2));
  }
  if (center) {
    mesh.geometry.center();
  }
  mesh.geometry.computeBoundingSphere();
  mesh.geometry.computeBoundingBox();
  if (!mesh.geometry.attributes['normal']) {
    mesh.geometry.computeVertexNormals();
  }
}

/**
 * Como la referencia: un giro en bucle con vueltas no enteras va y vuelve
 * ('alternate') para no saltar al empezar de nuevo.
 */
export function loopDirection(animation: RendererAnimation, type: AnimationType): RendererAnimation['direction'] {
  if (type !== AnimationType.Loop) return animation.direction;
  for (const target of animation.targetParams) {
    if (target.container !== 'rotation') continue;
    const data = target.data as Record<string, { value?: number } | undefined> | undefined;
    if (['x', 'y', 'z'].some((axis) => (data?.[axis]?.value ?? 0) % 1 !== 0)) return 'alternate';
  }
  return animation.direction;
}
