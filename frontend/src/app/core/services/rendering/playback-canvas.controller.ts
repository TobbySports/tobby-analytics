import * as THREE from 'three';
import type { DrawingTool } from './annotation-editor.service';
import { ClickPlacedTypes, placeAt, polygonFromPoints, shapeFromGesture, translateAnnotation } from './drawing-gesture';
import { InputOrder } from './rendering.model';
import { Subscription } from 'rxjs';
import { createCanvasRendererOptions } from '../../factories/rendering/base-renderer-options.factory';
import { createVideoOptions } from '../../factories/rendering/slide-options.factory';
import { MediaType, TimelineMedia } from '../../models/database/media.model';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { AnnotationType } from '../../models/rendering/annotation-type.model';
import type { MediaDataPlayerService } from '../media-data-player.service';
import type { WorkspaceTimeline } from '../organizer/organizer-bridges';
import type { Playback } from '../playback/playback.class';
import type { PlaybackTimelineBridge } from '../playback/playback-timeline-bridge.class';
import { AnimationPlaybackState, RendererAnimationEngine } from './animations/renderer-animation-engine';
import type { BaseObjectRenderer, PlayerFoot, RenderingContext } from './base-object.renderer';
import { CanvasRenderer } from './media/canvas.renderer';
import { loadAnimatedFrames, loadStaticTexture } from './media/image-loading';
import { createAnimationSprite } from './media/image.renderers';
import { VideoRenderer } from './media/video.renderer';
import { GpuRendererFactory, RenderEngine } from './render-engine';
import { RenderingCanvasType } from './rendering.model';
import { createDefaultRenderingController } from './controllers/default-controllers';
import { createTroikaText } from './text/text-mesh';
import { ClipDescriptionRenderer, ClipDescriptionTexts } from './text/clip-description.renderer';
import { ChromaKeyColor, ChromaKeyRenderer } from './effects/chroma-key.renderer';
import { dominantColor } from './effects/video-effects.renderers';
import type { ClipDescriptionSettings } from '../local-storage/settings-local-storages';
import type { AnnotationDocument } from '../database/annotation-database';
import type { BaseRendererOptions } from '../../factories/rendering/base-renderer-options.factory';
import { CanvasInputController, type CanvasInputEvent } from './inputs/canvas-input.controller';
import { PlayerTracksOverlay, type PlayerTrackSource } from './tracking/player-tracks.overlay';
import type { FieldCalibrationPlayer } from './binary-data/field-calibration-player';
import { fieldCalibrationVertices } from './tracking/field-calibration.overlay';
import { fieldCalibrationCamera } from './tracking/field-calibration.camera';
import { TrailRenderer, type TeamBounds, type TrackingOverlaySource, type TrailSample } from './effects/tracking-overlays.renderers';

/**
 * Conecta el reloj de un reproductor con un motor de dibujo: cada salto
 * actualiza todo, cada tick actualiza lo que haga falta y dibuja, y la
 * calidad sigue la preferencia del reproductor.
 */
export function connectPlaybackToEngine(playback: Playback, engine: RenderEngine, animations: RendererAnimationEngine | null = null, beforeRender: () => void = () => {}): Subscription {
  const subscription = new Subscription();
  let accumulated = 0;
  const state = (): AnimationPlaybackState => ({ isPlaying: playback.isPlaying, isSeeking: playback.isSeeking, frameDuration: 1000 / playback.fps });
  subscription.add(
    playback.seek$.subscribe((event) => {
      animations?.seek(event.timeCode.timeCount, accumulated, state());
      engine.seek(event.timeCode);
      beforeRender();
      engine.render();
    }),
  );
  // Último estado con el que se recalcularon las animaciones en el tick.
  let animatedKey = '';
  subscription.add(
    playback.update$.subscribe((event) => {
      accumulated = event.at;
      // Con el tiempo con decimales (reproduciendo) las transiciones van suaves.
      // En pausa y sin animaciones «en vivo» nada cambia: recalcular marcaba como
      // cambiados a todos los renderers animados y se redibujaba 60 veces por segundo.
      if (animations) {
        const current = state();
        const key = `${playback.time}|${current.isPlaying}|${current.isSeeking}|${animations.revision}`;
        if (key !== animatedKey || animations.hasLiveAnimations()) {
          animatedKey = key;
          animations.seek(playback.time, accumulated, current);
        }
      }
      engine.update(event.timeCode);
      beforeRender();
      engine.render();
    }),
  );
  subscription.add(playback.resolutionFactor$.subscribe((factor) => engine.setResolutionFactor(factor)));
  return subscription;
}

/** Imágenes incluidas en la app (catálogo de visualizaciones): `app:visualizations/x.svg`. */
export const AppAssetPrefix = 'app:';

/** URL de una imagen: las incluidas se sirven con la app; las del disco las habilita Rust. */
export async function resolveImageUrl(path: string, options: Pick<PlaybackCanvasOptions, 'resolveFileUrl'>): Promise<string | null> {
  if (path.startsWith(AppAssetPrefix)) return path.slice(AppAssetPrefix.length);
  return (await options.resolveFileUrl?.(path)) ?? null;
}

export interface PlaybackCanvasOptions {
  newAnnotation?(tool: DrawingTool): AnnotationDocument | null;
  /** Aviso de cuantos vertices tiene el poligono en curso (0 = ninguno). */
  onPolygonChange?(points: number): void;
  /** Vuelve a selección después de completar cualquier dibujo. */
  onDrawingFinished?(): void;
  saveAnnotation?(document: AnnotationDocument): void;
  /** Alt + arrastrar (como la referencia): copia el dibujo corrido (dx, dy) en el espacio de su grupo. */
  duplicateAnnotation?(id: string, dx: number, dy: number): void;
  canvasType: RenderingCanvasType;
  allowEdition?: boolean;
  gpuRendererFactory?: GpuRendererFactory;
  /** URL de un archivo del disco (habilitado por Rust); sin esto no se cargan imagenes. */
  resolveFileUrl?(path: string): Promise<string | null>;
  /** Como la referencia: el video pasa directo a la GPU (por defecto) o copiado por la CPU. */
  directGpuRendering?: boolean;
  /** Unidades de velocidad y distancia elegidas en los ajustes. */
  getUnits?: RenderingContext['getUnits'];
}

/** Clic para elegir jugador: sobre la caja de uno, o un punto de la imagen (0..1) donde no hay caja. */
export type PlayerPick = { trackId: number } | { u: number; v: number };

/**
 * El lienzo de un reproductor: un motor de dibujo, la capa de fondo y el
 * video del timeline abierto. Al cambiar de timeline se rearma el video; el
 * `<video>` real lo provee la vista (`setMediaElement`).
 */
export class PlaybackCanvasController {
  private readonly _annotations = new Map<string, AnnotationDocument>();
  /** Todos los tipos de dibujo y efecto que se pueden guardar en un timeline. */
  private readonly _drawing = createDefaultRenderingController();
  private _drag: AnnotationDocument | null = null;
  private _tool: DrawingTool | null = null;
  private _creation: { source: AnnotationDocument; start: { x: number; y: number }; path: { x: number; y: number }[] } | null = null;
  /** Línea de una visualización recién insertada que todavía no se dibujó (largo cero), mientras se arrastra. */
  private _lineDraw: { source: AnnotationDocument; start: THREE.Vector3; parent: THREE.Object3D | null } | null = null;
  private _polygon: { source: AnnotationDocument; points: { x: number; y: number }[] } | null = null;
  private _pointIndex: number | null = null;
  private _resizeCorner: { x: -1 | 1; y: -1 | 1 } | null = null;
  /** Datos del inicio de un cambio de tamaño por esquina (como la referencia: escala desde la esquina opuesta). */
  private _resize: { box: THREE.Box3; inverse: THREE.Matrix4; quaternion: THREE.Quaternion } | null = null;
  private _handles: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>[] = [];
  private _resizeOutline: THREE.LineLoop | null = null;
  private _selected: readonly string[] = [];
  readonly engine: RenderEngine;
  readonly animations = new RendererAnimationEngine();
  readonly input: CanvasInputController;
  private readonly _context: RenderingContext;
  private readonly _subscriptions = new Subscription();
  private readonly _elements = new Map<string, HTMLVideoElement>();
  private _canvasRenderer: CanvasRenderer | null = null;
  private _videoRenderers: VideoRenderer[] = [];
  private _clipDescription: ClipDescriptionRenderer | null = null;
  private _chromaKey: ChromaKeyRenderer | null = null;
  private _chromaColors: readonly ChromaKeyColor[] = [];
  private _anchorMarker: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> | null = null;
  private _showAnchorPoint = false;
  /** Indicación de tracking de jugadores (cajas del tracking de clip completo). */
  private _playerTracks: PlayerTracksOverlay | null = null;
  private _playerPositionSource: PlayerTrackSource | null = null;
  private readonly _trackingOverlaySource: TrackingOverlaySource = {
    getTrail: (rendererId, mediaId, start, end) => this._trackedTrail(rendererId, mediaId, start, end),
    getTeamBounds: (mediaId, team, time) => this._teamBounds(mediaId, team, time),
    getFieldHeight: () => {
      const file = this._fieldCalibrationPlayer?.file;
      return file ? file.fieldWidthM / file.fieldLengthM : null;
    },
    getFieldLength: () => this._fieldCalibrationPlayer?.file.fieldLengthM ?? null,
  };
  private _playerPick: ((pick: PlayerPick) => void) | null = null;
  /** Copias de los dibujos que siguen a varios jugadores (ver `expandTrackCopies`). */
  private readonly _trackCopies = new Map<string, AnnotationDocument>();
  /** Lo que hay dibujado (los dibujos y sus copias por jugador), para saber qué cambió. */
  private readonly _rendered = new Map<string, AnnotationDocument>();
  private _colorPick: ((color: [number, number, number] | null) => void) | null = null;
  private _videoPointPick: ((point: [number, number] | null) => void) | null = null;
  private _fieldCalibrationMarkers: THREE.Group | null = null;
  private _fieldCalibrationPlayer: FieldCalibrationPlayer | null = null;
  private _showFieldCalibrationOverlay = false;
  private _fieldCalibrationOverlay: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> | null = null;
  private _fieldCalibrationFrame = -1;
  /** Con qué datos se armó la cámara calibrada actual (para no rehacerla en cada tick). */
  private _fieldCameraKey = '';
  private _timelineId: string | null = null;

  constructor(
    private readonly _playback: Playback,
    private readonly _bridge: PlaybackTimelineBridge,
    private readonly _medias: MediaDataPlayerService,
    private readonly _options: PlaybackCanvasOptions,
  ) {
    const isAnnotationCanvas = _options.canvasType === RenderingCanvasType.Annotation || _options.canvasType === RenderingCanvasType.Showcase;
    this.engine = new RenderEngine({ lockScaleOnResize: isAnnotationCanvas, centerOnMedia: true, gpuRendererFactory: _options.gpuRendererFactory });
    // Alejar no pasa del video entero: ahi se vuelve a centrar.
    this.input = new CanvasInputController(this.engine, _options.allowEdition ?? false, 1);
    const medias = this._medias;
    const playback = this._playback;
    const elements = this._elements;
    this._context = {
      renderEngine: this.engine,
      animationEngine: this.animations,
      canvasType: _options.canvasType,
      allowEdition: _options.allowEdition ?? false,
      addSelectableObject: object => this.input.addSelectableObject(object),
      removeSelectableObjects: id => this.input.removeSelectableObjects(id),
      get timeCode() {
        return playback.timeCode;
      },
      getMedia: (mediaId) => medias.getMedia(mediaId),
      createTextMesh: createTroikaText,
      getMediaElement: (mediaId) => elements.get(mediaId) ?? null,
      loadImageTexture: async (path) => {
        const url = await resolveImageUrl(path, _options);
        return url ? loadStaticTexture(url) : null;
      },
      loadImageFrames: async (path) => {
        const url = await resolveImageUrl(path, _options);
        return url ? loadAnimatedFrames(url, path) : null;
      },
      createAnimationSprite: (owner, spriteId, options) => createAnimationSprite(owner, spriteId, options),
      playerPosition: (trackId) => this._playerPosition(trackId),
      playerName: (trackId) => this._playerPositionSource?.playerName?.(this._videoRenderers[0]?.media?.id ?? null, Number(trackId)) ?? null,
      trackingSource: this._trackingOverlaySource,
      getUnits: _options.getUnits,
      getTimelineInfo: () => {
        const timeline = _bridge.workspaceTimeline?.timeline;
        return timeline ? { name: timeline.name, notes: timeline.notes, tags: timeline.tags } : null;
      },
      getFieldCalibration: () => {
        const file = this._fieldCalibrationPlayer?.file;
        return file ? { lengthM: file.fieldLengthM, widthM: file.fieldWidthM } : null;
      },
    };
  }

  get context(): RenderingContext {
    return this._context;
  }

  get videoRenderers(): readonly VideoRenderer[] {
    return this._videoRenderers;
  }

  /** Cambia en el momento el renderizado directo en GPU de los videos abiertos y de los que se
   * abran después (antes se leía una sola vez, al crear el controlador). */
  setDirectGpuRendering(enabled: boolean): void {
    if ((this._options.directGpuRendering ?? true) === enabled) return;
    this._options.directGpuRendering = enabled;
    for (const renderer of this._videoRenderers) renderer.setDirectGpuRendering(enabled);
    this.engine.render();
  }

  /** Arranca el motor en ese `<canvas>`; false si no hay WebGL2 (se usa el `<video>` directo). */
  setup(canvas: HTMLCanvasElement | OffscreenCanvas): boolean {
    if (!this.engine.setup(canvas)) {
      return false;
    }
    this._drawing.setup(this._context);
    this._canvasRenderer = new CanvasRenderer(this._context, `canvas|${this._playback.id}`, createCanvasRendererOptions({}, null, null));
    this._canvasRenderer.create();
    this._canvasRenderer.markAsReady();
    this._subscriptions.add(connectPlaybackToEngine(this._playback, this.engine, this.animations, () => {
      this._updateAnnotationVisibility();
      this._updatePlayerTracks();
      this._updateFieldCalibration();
    }));
    this._subscriptions.add(this._bridge.workspaceTimeline$.subscribe((workspaceTimeline) => this._onWorkspaceTimeline(workspaceTimeline)));
    if ('addEventListener' in canvas) this.input.attach(canvas as HTMLCanvasElement);
    // Con zoom, arrastrar el video (no un dibujo) con el boton izquierdo mueve la vista.
    this.input.setPanFilter((hit) => !this._tool && this.engine.getCamera2dZoom() > 1 && (!hit || this.engine.getRendererObject(hit.rendererId)?.type === VideoComponentType.Video));
    this.input.selectionTarget = (id, inner) => this.selectionTarget(id, inner);
    this._subscriptions.add(this.input.selection$.subscribe(ids => {
      this._selected = ids;
      this._refreshHandles();
      this._refreshAnchorMarker();
    }));
    this._subscriptions.add(this.input.events$.subscribe((event) => this._onInput(event)));
    return true;
  }

  setAnnotations(documents: readonly AnnotationDocument[]): void {
    const originals = documents.filter((item) => item.options && this._drawing.hasType(item.innerType));
    // Se dibujan las copias por jugador; el lienzo guarda (y arrastra) los dibujos tal cual.
    const supported = expandTrackCopies(originals, this._trackCopies);
    const byId = new Map(supported.map((item) => [item._id, item]));
    for (const [id, item] of this._rendered) {
      const next = byId.get(id);
      if (!next || next.innerType !== item.innerType) {
        this._drawing.removeRenderer(id, item.innerType);
        this._rendered.delete(id);
      }
    }
    this._annotations.clear();
    for (const item of originals) this._annotations.set(item._id, item);
    // Los padres (grupos) antes que sus hijos.
    const depth = (item: AnnotationDocument): number => {
      let d = 0;
      for (let p = item.parentId ? byId.get(item.parentId) : undefined; p && d < 32; p = p.parentId ? byId.get(p.parentId) : undefined) d++;
      return d;
    };
    for (const item of [...supported].sort((a, b) => depth(a) - depth(b))) {
      const previous = this._rendered.get(item._id);
      if (previous !== item) {
        if (previous) this._drawing.updateRenderer(item._id, item.innerType, previous.options as BaseRendererOptions, item.options as BaseRendererOptions);
        else {
          // Lo guardado se dibuja como guardado aunque sus opciones no lo digan (ej. fondos de diapositiva
          // creados antes): si no, el motor lo pone encima de los dibujos, como a lo automático.
          const options = (item.options?.['dataStorageType'] ? item.options : { ...item.options, dataStorageType: item.storageType ?? null }) as BaseRendererOptions;
          this._drawing.addRenderer(item._id, item.innerType, options);
          this._drawing.markAsReady(item._id, item.innerType);
        }
        this._rendered.set(item._id, item);
      }
      const parent = item.parentId ? (byId.get(item.parentId) ?? null) : null;
      this._drawing.setParentId(item._id, item.innerType, parent?._id ?? null, parent?.innerType ?? null);
      this._drawing.updateHierarchy(item._id, item.innerType);
    }
    this._refreshHandles();
    this._refreshAnchorMarker();
    // Un cambio de ajustes (ej. los jugadores que sigue) se dibuja aunque no cambie el cuadro.
    this.engine.markUpdateAsDirty();
    this.engine.update(this._playback.timeCode);
    this._updateAnnotationVisibility();
    this.engine.render();
  }

  /** Dibujos que se muestran (con los cambios sin guardar, ej. mientras se arrastra). */
  get annotations(): readonly AnnotationDocument[] {
    return [...this._annotations.values()];
  }

  /** Termina el polígono en curso (necesita 3 vértices); false si no había uno válido. */
  finishPolygon(): boolean {
    const polygon = this._polygon;
    this._polygon = null;
    this._options.onPolygonChange?.(0);
    if (!polygon) return false;
    const unique = polygon.points.filter((pt, i) => i === 0 || Math.hypot(pt.x - polygon.points[i - 1].x, pt.y - polygon.points[i - 1].y) > 1e-4);
    if (unique.length < 3) {
      this._preview(null, polygon.source._id);
      return false;
    }
    const next = polygonFromPoints(polygon.source, polygon.points);
    this._preview(next);
    this._saveAnnotation(next);
    this.input.setSelection([next._id]);
    this._finishDrawingTool();
    return true;
  }

  private _finishDrawingTool(): void {
    this._tool = null;
    this._options.onDrawingFinished?.();
  }

  private _saveAnnotation(document: AnnotationDocument): void {
    this._options.saveAnnotation?.(this._withFieldPosition(document));
  }

  /** Convierte el punto elegido sobre el video a una posición estable de cancha. */
  private _withFieldPosition(document: AnnotationDocument): AnnotationDocument {
    if (document.innerType !== VideoComponentType.Shape3d || document.parentId) return document;
    const position = document.options?.['position'] as { x?: { value?: number }; y?: { value?: number } } | undefined;
    const x = position?.x?.value;
    const y = position?.y?.value;
    if (typeof x !== 'number' || typeof y !== 'number') return document;
    const field = this._fieldPointAtCanvas(x, y);
    const next = structuredClone(document);
    next.options!['fieldPosition'] = field;
    return next;
  }

  private _fieldPointAtCanvas(x: number, y: number): { x: number; y: number } | null {
    const player = this._fieldCalibrationPlayer;
    const video = this._videoRenderers[0];
    const media = this._bridge.workspaceTimeline?.timeline.medias[0];
    if (!player || !video || !media) return null;
    const uv = video.canvasToUv(x, y);
    const timeMs = this._playback.time + (media.video.fromTime ?? 0);
    const field = uv ? player.unproject(uv[0] * player.file.videoWidth, uv[1] * player.file.videoHeight, timeMs) : null;
    return field ? { x: field.x / player.file.fieldLengthM, y: field.y / player.file.fieldLengthM } : null;
  }

  /** Convierte el radio dibujado en pantalla a metros normalizados de cancha. */
  private _withFieldGestureSize(document: AnnotationDocument, start: { x: number; y: number }, end: { x: number; y: number }): AnnotationDocument {
    if (document.innerType === VideoComponentType.ShapePlanar && document.options?.['is3d']?.checked) return this._withGroundRectangle(document, start, end);
    if (document.innerType !== VideoComponentType.Shape3d) return document;
    const a = this._fieldPointAtCanvas(start.x, start.y);
    const b = this._fieldPointAtCanvas(end.x, end.y);
    if (!a || !b) return document;
    const size = Math.max(0.002, Math.hypot(b.x - a.x, b.y - a.y));
    const next = structuredClone(document);
    next.options!['size'] = { x: { value: size }, y: { value: size }, z: { value: size } };
    return next;
  }

  /**
   * Forma plana 3D (ej. «Forma 3D» del catálogo): vive sobre el césped, con posición y
   * tamaño en unidades de cancha (como «Tercios» o «Zona 14»). Las esquinas del arrastre
   * se llevan al césped con la cámara 3D activa; antes quedaban en unidades de pantalla y
   * la forma caía fuera de la vista.
   */
  private _withGroundRectangle(document: AnnotationDocument, start: { x: number; y: number }, end: { x: number; y: number }): AnnotationDocument {
    const a = this.engine.groundPointAtCanvas(start.x, start.y);
    const b = this.engine.groundPointAtCanvas(end.x, end.y);
    if (!a || !b) return document;
    const next = structuredClone(document);
    const options = next.options!;
    const z = options['position']?.z ?? { value: 0 };
    const centered = !!options['centeredShape']?.checked;
    options['position'] = centered
      ? { x: { value: (a.x + b.x) / 2 }, y: { value: (a.y + b.y) / 2 }, z }
      : { x: { value: Math.min(a.x, b.x) }, y: { value: Math.min(a.y, b.y) }, z };
    options['size'] = { x: { value: Math.max(Math.abs(b.x - a.x), 0.002) }, y: { value: Math.max(Math.abs(b.y - a.y), 0.002) } };
    return next;
  }

  /** Descarta lo que se esté dibujando (polígono o arrastre de creación). */
  cancelDrawing(): void {
    const ids = [this._polygon?.source._id, this._creation?.source._id].filter((v): v is string => !!v);
    const hadPolygon = !!this._polygon;
    this._polygon = null;
    this._creation = null;
    if (hadPolygon) this._options.onPolygonChange?.(0);
    for (const id of ids) this._preview(null, id);
  }

  setDrawingTool(tool: DrawingTool | null): void {
    if (!this._options.allowEdition) return;
    this.input.cancelGesture();
    this.cancelDrawing();
    this._tool = tool;
  }

  /** Muestra (o quita, con `next` null) un dibujo sin guardarlo. */
  private _preview(next: AnnotationDocument | null, removeId = next?._id): void {
    const others = [...this._annotations.values()].filter((item) => item._id !== removeId);
    this.setAnnotations(next ? [...others, next] : others);
  }

  private _onInput(event: CanvasInputEvent): void {
    if (this._videoPointPick) {
      if (event.kind === 'click') this._finishVideoPointPick(event.world);
      else if (event.kind === 'cancel') this._finishVideoPointPick(null);
      return;
    }
    if (this._colorPick) {
      if (event.kind === 'click') this._finishColorPick(event.world);
      else if (event.kind === 'cancel') this._finishColorPick(null);
      return;
    }
    if (this._tool) {
      this._onToolInput(this._tool, event);
      return;
    }
    if (this._onPendingLineInput(event)) return;
    const item = event.hit ? this._annotations.get(trackCopySource(event.hit.rendererId)) : null;
    if (event.kind === 'dragstart' && item && this._options.allowEdition && !item.options?.['isLocked']?.checked) {
      this._playback.pause();
      const index = event.hit?.object?.userData['annotationPointIndex'];
      this._pointIndex = typeof index === 'number' ? index : null;
      this._resizeCorner = (event.hit?.object?.userData['annotationResizeCorner'] as { x: -1 | 1; y: -1 | 1 } | undefined) ?? null;
      this._resize = null;
      if (this._resizeCorner) {
        const renderer = this._drawing.getRenderer(item._id, item.innerType);
        const box = renderer ? (event.hit?.object?.userData['annotationResizeBox'] as THREE.Box3 | undefined) : undefined;
        if (renderer && box) {
          renderer.rootGroupObject.updateWorldMatrix(true, false);
          this._resize = { box: box.clone(), inverse: renderer.rootGroupObject.matrixWorld.clone().invert(), quaternion: renderer.rootGroupObject.quaternion.clone() };
        }
      }
      // Como la referencia: se arrastra lo que se selecciona al tocar (el dibujo de más
      // arriba hasta un grupo estándar; con Ctrl/Cmd o si ya estaba elegida, la pieza misma).
      const inner = !!event.inner || this._selected.includes(item._id);
      const id = this._pointIndex === null && this._resizeCorner === null ? this.selectionTarget(item._id, inner) : item._id;
      this._drag = structuredClone(this._annotations.get(id ?? item._id) ?? item);
    }
    // Un clic sobre el video no reproduce ni pausa: eso queda sólo para los botones del reproductor.
    if (!this._drag) return;
    const original = this._drag;
    if (event.kind === 'cancel') {
      this._drag = null;
      this._pointIndex = null;
      this._resizeCorner = null;
      this._resize = null;
      this._preview(original);
      return;
    }
    if (event.kind !== 'drag' && event.kind !== 'dragend') return;
    let next: AnnotationDocument;
    if (this._resizeCorner && this._resize) {
      next = resizeByCorner(original, this._resizeCorner, this._resize, event);
    } else if (this._pointIndex !== null) {
      next = structuredClone(original);
      const renderer = this._drawing.getRenderer(next._id, next.innerType)!;
      renderer.rootGroupObject.updateWorldMatrix(true, false);
      const worldDelta = new THREE.Vector3(event.delta.x, event.delta.y, 0);
      const localDelta = renderer.rootGroupObject.worldToLocal(worldDelta.clone()).sub(renderer.rootGroupObject.worldToLocal(new THREE.Vector3()));
      const point = next.options!['points'][this._pointIndex];
      point.x.value += localDelta.x;
      point.y.value += localDelta.y;
    } else {
      const delta = this._parentDelta(original, event.delta.x, event.delta.y);
      // Alt (como la referencia): el original no se mueve; al soltar aparece una copia corrida.
      if ((event.originalEvent as MouseEvent | undefined)?.altKey) {
        this.input.setGestureCursor('copy');
        this._preview(original);
        if (event.kind === 'dragend') {
          this._drag = null;
          this.input.setGestureCursor(null);
          if (delta.x || delta.y) this._options.duplicateAnnotation?.(original._id, delta.x, delta.y);
        }
        return;
      }
      this.input.setGestureCursor(null);
      next = translateAnnotation(original, delta.x, delta.y);
    }
    this._preview(this._withFieldPosition(next));
    if (event.kind === 'dragend') {
      this._drag = null;
      this._pointIndex = null;
      this._resizeCorner = null;
      this._resize = null;
      if (event.delta.x || event.delta.y) this._saveAnnotation(next);
    }
  }

  /**
   * Como la referencia (LineInput sin dibujo): si lo seleccionado tiene una
   * línea de largo cero (enlaces, distancia), arrastrar sobre el video la
   * dibuja; el inicio queda donde se presiona y el fin donde se suelta, en el
   * espacio de su grupo.
   */
  private _onPendingLineInput(event: CanvasInputEvent): boolean {
    if (event.kind === 'dragstart' && this._options.allowEdition && !this._drag) {
      const line = this._pendingLine();
      if (!line) return false;
      this._playback.pause();
      const renderer = this._drawing.getRenderer(line._id, line.innerType);
      const parent = renderer?.rootGroupObject.parent ?? null;
      parent?.updateWorldMatrix(true, false);
      const start = new THREE.Vector3(event.world.x - event.delta.x, event.world.y - event.delta.y, 0);
      this._lineDraw = { source: structuredClone(line), start: parent ? parent.worldToLocal(start) : start, parent };
    }
    const draw = this._lineDraw;
    if (!draw) return false;
    if (event.kind === 'cancel') {
      this._lineDraw = null;
      this._preview(draw.source);
      return true;
    }
    if (event.kind !== 'drag' && event.kind !== 'dragend') return true;
    const end = new THREE.Vector3(event.world.x, event.world.y, 0);
    if (draw.parent) draw.parent.worldToLocal(end);
    const next = structuredClone(draw.source);
    const z = next.options!['position']?.z ?? { value: 0 };
    next.options!['position'] = { x: { value: draw.start.x }, y: { value: draw.start.y }, z };
    next.options!['points'] = [{ x: { value: 0 }, y: { value: 0 } }, { x: { value: end.x - draw.start.x }, y: { value: end.y - draw.start.y } }];
    this._preview(next);
    if (event.kind === 'dragend') {
      this._lineDraw = null;
      if (Math.hypot(end.x - draw.start.x, end.y - draw.start.y) >= 0.01) this._saveAnnotation(next);
      else this._preview(draw.source);
    }
    return true;
  }

  /** Una línea sin dibujar (los dos puntos iguales) entre lo seleccionado y lo que cuelga de ello. */
  private _pendingLine(): AnnotationDocument | null {
    const ids = new Set(this._selected);
    if (!ids.size) return null;
    let grew = true;
    while (grew) {
      grew = false;
      for (const item of this._annotations.values()) {
        if (item.parentId && ids.has(item.parentId) && !ids.has(item._id)) {
          ids.add(item._id);
          grew = true;
        }
      }
    }
    for (const id of ids) {
      const item = this._annotations.get(id);
      const points = item?.innerType === VideoComponentType.Line ? (item.options?.['points'] as { x: { value: number }; y: { value: number } }[] | undefined) : undefined;
      if (item && points?.length === 2 && points[0].x.value === points[1].x.value && points[0].y.value === points[1].y.value && !item.options?.['isLocked']?.checked) return item;
    }
    return null;
  }

  private _onToolInput(tool: DrawingTool, event: CanvasInputEvent): void {
    if (tool === 'polygon') {
      if (event.kind === 'click') {
        if (!this._polygon) {
          const source = this._options.newAnnotation?.(tool);
          if (!source) return;
          this._playback.pause();
          this._polygon = { source, points: [] };
        }
        this._polygon.points.push({ ...event.world });
        this._preview(polygonFromPoints(this._polygon.source, this._polygon.points));
        this._options.onPolygonChange?.(this._polygon.points.length);
      } else if (event.kind === 'doubleclick') {
        this.finishPolygon();
      } else if (event.kind === 'cancel') {
        this.cancelDrawing();
      }
      return;
    }
    if (event.kind === 'cancel' && this._creation) {
      const id = this._creation.source._id;
      this._creation = null;
      this._preview(null, id);
      return;
    }
    if (event.kind === 'click') {
      const source = this._options.newAnnotation?.(tool);
      if (!source || !ClickPlacedTypes.includes(source.innerType)) return;
      this._playback.pause();
      const next = this._withFieldPosition(placeAt(source, event.world));
      this._preview(next);
      this._saveAnnotation(next);
      this.input.setSelection([next._id]);
      this._finishDrawingTool();
      return;
    }
    if (event.kind === 'dragstart') {
      const source = this._options.newAnnotation?.(tool);
      if (!source) return;
      this._playback.pause();
      const start = { x: event.world.x - event.delta.x, y: event.world.y - event.delta.y };
      this._creation = { source, start, path: [start] };
    }
    if ((event.kind === 'drag' || event.kind === 'dragend') && this._creation) {
      this._creation.path.push({ ...event.world });
      const next = this._withFieldPosition(this._withFieldGestureSize(
        shapeFromGesture(this._creation.source, this._creation.start, event.world, this._creation.path, event.kind === 'dragend'),
        this._creation.start,
        event.world,
      ));
      this._preview(next);
      if (event.kind === 'dragend') {
        this._creation = null;
        this._saveAnnotation(next);
        this.input.setSelection([next._id]);
        this._finishDrawingTool();
      }
    }
  }

  // -- Opciones del lienzo ------------------------------------------------------

  /** Muestra el recuadro con título, notas y etiquetas (null lo quita). */
  setClipDescription(settings: ClipDescriptionSettings | null, texts: ClipDescriptionTexts): void {
    if (!settings) {
      this._clipDescription?.destroy();
      this._clipDescription = null;
    } else if (this._clipDescription) {
      this._clipDescription.setSettings(settings);
      this._clipDescription.setTexts(texts);
    } else {
      this._clipDescription = new ClipDescriptionRenderer(this._context, `clip-description|${this._playback.id}`, settings, texts);
      this._clipDescription.create();
      this._clipDescription.markAsReady();
    }
    this.engine.render();
  }

  get clipDescription(): ClipDescriptionRenderer | null {
    return this._clipDescription;
  }

  /** Muestra (con una fuente) u oculta (null) las cajas del tracking de jugadores sobre el video. */
  setPlayerTrackSource(source: PlayerTrackSource | null): void {
    this._playerTracks?.destroy();
    this._playerTracks = source ? new PlayerTracksOverlay(source, this._context.createTextMesh ?? createTroikaText) : null;
    this._updatePlayerTracks();
    this.engine.markRenderAsDirty();
    this.engine.render();
  }

  /**
   * De dónde salen las posiciones de los jugadores para los dibujos con «Tracking de
   * Jugadores» (aunque las cajas no se muestren). `null` deja los dibujos donde están.
   */
  setPlayerPositionSource(source: PlayerTrackSource | null): void {
    this._playerPositionSource = source;
    this._reloadTrackingTrails();
    this.engine.markUpdateAsDirty();
    this.engine.update(this._playback.timeCode);
    this.engine.render();
  }

  /**
   * Con un manejador, un clic sobre la caja de un jugador lo elige (anclar el dibujo
   * seleccionado) y un clic sobre el video donde no hay caja ni dibujo da ese punto de la
   * imagen (0..1) para crear un jugador ahí (como `addTrackByCoords` de la referencia).
   */
  setPlayerPick(handler: ((pick: PlayerPick) => void) | null): void {
    this._playerPick = handler;
    // Como los triángulos de la referencia: el clic sobre la caja de un jugador no cambia la selección.
    this.input.clickInterceptor = handler
      ? (clientX, clientY) => {
          if (!this._playerPick) return false;
          const trackId = this.playerTrackAt(clientX, clientY);
          if (trackId !== null) {
            this._playerPick({ trackId });
            return true;
          }
          // Sobre otro dibujo: se selecciona como siempre.
          if (this.input.pick(clientX, clientY)) return false;
          const uv = this.videoUvAt(clientX, clientY);
          if (!uv) return false;
          this._playerPick({ u: uv[0], v: uv[1] });
          return true;
        }
      : null;
  }

  /** Pies del jugador en el cuadro que muestra el video, en coordenadas del lienzo. */
  private _playerPosition(trackId: string): PlayerFoot | null {
    const source = this._playerPositionSource;
    const video = this._videoRenderers[0] ?? null;
    const mesh = video?.mesh ?? null;
    const mediaId = video?.media?.id ?? null;
    const element = mediaId ? (this._elements.get(mediaId) ?? null) : null;
    const id = Number(trackId);
    if (!source?.boxOf || !mesh || !mediaId || !element || !Number.isFinite(id)) return null;
    // En el export los cuadros vienen de Rust y el <video> no se mueve: vale el segundo del cuadro.
    const box = source.boxOf(mediaId, video.externalFrameSeconds ?? element.currentTime, id);
    if (!box) return null;
    mesh.updateWorldMatrix(true, false);
    const at = (u: number, v: number) => new THREE.Vector3(u - 0.5, v - 0.5, 0).applyMatrix4(mesh.matrixWorld);
    const cu = (box.u1 + box.u2) / 2;
    const foot = at(cu, box.v2);
    return { x: foot.x, y: foot.y, w: at(box.u1, box.v2).distanceTo(at(box.u2, box.v2)), h: at(cu, box.v1).distanceTo(foot) };
  }

  /** Punto de los pies llevado del tracking de imagen al plano calibrado. */
  private _trackedFieldPoint(mediaId: string, timelineTimeMs: number, trackId: number): { x: number; y: number } | null {
    const source = this._playerPositionSource;
    const player = this._fieldCalibrationPlayer;
    const media = this._bridge.workspaceTimeline?.timeline.medias.find((item) => item.id === mediaId);
    if (!source?.boxOf || !player || !media) return null;
    const videoTimeMs = timelineTimeMs + (media.video.fromTime ?? 0);
    const box = source.boxOf(mediaId, videoTimeMs / 1000, trackId);
    if (!box) return null;
    const point = player.unproject(
      ((box.u1 + box.u2) / 2) * player.file.videoWidth,
      box.v2 * player.file.videoHeight,
      videoTimeMs,
    );
    return point ? { x: point.x / player.file.fieldLengthM, y: point.y / player.file.fieldLengthM } : null;
  }

  /** Recorrido del primer jugador asignado al dibujo, limitado para no crear miles de muestras. */
  private _trackedTrail(rendererId: string, mediaId: string | null, start: number, end: number): readonly TrailSample[] | null {
    if (!mediaId || !(end >= start)) return null;
    const item = this._annotations.get(trackCopySource(rendererId));
    const id = Number(item?.options?.['trackIds']?.values?.[0]);
    if (!Number.isFinite(id)) return null;
    const step = Math.max(40, Math.ceil(Math.max(1, end - start) / 1500));
    const samples: TrailSample[] = [];
    for (let time = start; time <= end; time += step) {
      const point = this._trackedFieldPoint(mediaId, time, id);
      if (point) samples.push({ time, ...point, z: 0 });
    }
    if (!samples.length || samples[samples.length - 1].time < end) {
      const point = this._trackedFieldPoint(mediaId, end, id);
      if (point) samples.push({ time: end, ...point, z: 0 });
    }
    return samples.length ? samples : null;
  }

  /** Extremos de un equipo en el plano calibrado para fuera de juego y tamaño. */
  private _teamBounds(mediaId: string | null, team: 0 | 1, time: number): TeamBounds | null {
    const source = this._playerPositionSource;
    if (!mediaId || !source?.players) return null;
    const role = team === 0 ? 'team0' : 'team1';
    const points = source.players(mediaId)
      .filter((player) => player.role === role)
      .map((player) => this._trackedFieldPoint(mediaId, time, player.id))
      .filter((point): point is { x: number; y: number } => !!point);
    if (!points.length) return null;
    return {
      left: Math.min(...points.map((point) => point.x)),
      right: Math.max(...points.map((point) => point.x)),
      bottom: Math.min(...points.map((point) => point.y)),
      top: Math.max(...points.map((point) => point.y)),
    };
  }

  /** Punto de la imagen del video (0..1) bajo ese punto de la pantalla, o null si cae fuera. */
  videoUvAt(clientX: number, clientY: number): [number, number] | null {
    const world = this.input.worldPoint(clientX, clientY);
    const uv = world ? (this._videoRenderers[0]?.canvasToUv(world.x, world.y) ?? null) : null;
    return uv && uv[0] >= 0 && uv[0] <= 1 && uv[1] >= 0 && uv[1] <= 1 ? uv : null;
  }

  /** El jugador del tracking cuya caja está bajo ese punto de la pantalla (o null). */
  playerTrackAt(clientX: number, clientY: number): number | null {
    if (!this._playerTracks) return null;
    const world = this.input.worldPoint(clientX, clientY);
    const uv = world ? (this._videoRenderers[0]?.canvasToUv(world.x, world.y) ?? null) : null;
    return uv ? this._playerTracks.trackAt(uv[0], uv[1]) : null;
  }

  /** Vuelve a dibujar las cajas (por ejemplo, al cargar un resultado nuevo). */
  refreshPlayerTracks(): void {
    if (this._updatePlayerTracks()) {
      this.engine.markRenderAsDirty();
      this.engine.render();
    }
  }

  private _updatePlayerTracks(): boolean {
    if (!this._playerTracks) return false;
    const video = this._videoRenderers[0] ?? null;
    const mediaId = video?.media?.id ?? null;
    return this._playerTracks.update(video, mediaId, mediaId ? (this._elements.get(mediaId) ?? null) : null);
  }

  /** Marca el punto de anclaje del dibujo seleccionado (donde se ubica y gira). */
  setShowAnchorPoint(show: boolean): void {
    this._showAnchorPoint = show;
    this._refreshAnchorMarker();
  }

  get anchorMarker(): THREE.Object3D | null {
    return this._anchorMarker;
  }

  /** Colores del césped a recortar; sin colores no hay chroma key. */
  setChromaKeyColors(colors: readonly ChromaKeyColor[]): void {
    this._chromaColors = colors;
    this._ensureChromaKey();
    this._chromaKey?.setColors(colors);
    this.engine.render();
  }

  get chromaKey(): ChromaKeyRenderer | null {
    return this._chromaKey;
  }

  /** El próximo clic sobre el video devuelve el color que más se repite alrededor (RGB 0..1). */
  pickVideoColor(): Promise<[number, number, number] | null> {
    this._finishColorPick(null);
    this.input.cancelGesture();
    return new Promise((resolve) => (this._colorPick = resolve));
  }

  cancelColorPick(): void {
    this._finishColorPick(null);
  }

  /** El próximo clic dentro del video, en coordenadas normalizadas de su imagen. */
  pickVideoPoint(): Promise<[number, number] | null> {
    this._finishVideoPointPick(null);
    this.input.cancelGesture();
    return new Promise((resolve) => (this._videoPointPick = resolve));
  }

  cancelVideoPointPick(): void {
    this._finishVideoPointPick(null);
  }

  /** Puntos manuales encima de la textura del video; al ser hijos del plano
   * conservan su posición durante zoom, paneo y cambio de tamaño. */
  setFieldCalibrationPoints(
    points: readonly { x: number; y: number }[],
    videoWidth: number,
    videoHeight: number,
    selectedIndex: number,
  ): void {
    this._clearFieldCalibrationPoints();
    const video = this._videoRenderers[0];
    if (!video || !(videoWidth > 0) || !(videoHeight > 0) || !points.length) return;
    const group = new THREE.Group();
    group.name = 'field-calibration-points';
    points.forEach((point, index) => {
      const material = new THREE.MeshBasicMaterial({
        color: index === selectedIndex ? 0xffd43b : 0x19d3c5,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const marker = new THREE.Mesh(new THREE.RingGeometry(0.009, 0.015, 24), material);
      marker.position.set(point.x / videoWidth - 0.5, point.y / videoHeight - 0.5, 0.02);
      marker.renderOrder = 100_000;
      group.add(marker);
    });
    video.mesh.add(group);
    this._fieldCalibrationMarkers = group;
    this.engine.markRenderAsDirty('field-calibration-points');
  }

  clearFieldCalibrationPoints(): void {
    this._clearFieldCalibrationPoints();
    this.engine.markRenderAsDirty('field-calibration-points');
  }

  setFieldCalibrationPlayer(player: FieldCalibrationPlayer | null, showOverlay = true): void {
    this._fieldCalibrationPlayer = player;
    this._showFieldCalibrationOverlay = showOverlay;
    this._fieldCalibrationFrame = -1;
    this._reloadTrackingTrails();
    this._updateFieldCalibration();
    this.engine.markRenderAsDirty('field-calibration');
  }

  private _reloadTrackingTrails(): void {
    for (const renderer of this.engine.renderers) if (renderer instanceof TrailRenderer) renderer.reloadSamples();
  }

  private _updateFieldCalibration(): void {
    const player = this._fieldCalibrationPlayer;
    const video = this._videoRenderers[0];
    const media = this._bridge.workspaceTimeline?.timeline.medias[0];
    if (!player || !video || !media) {
      this._fieldCameraKey = '';
      this.engine.setCalibratedCamera3d(null);
      this._clearFieldCalibrationOverlay();
      return;
    }
    const timeMs = this._playback.time + (media.video.fromTime ?? 0);
    const frame = player.frameAt(timeMs);
    if (!frame) {
      this._fieldCameraKey = '';
      this.engine.setCalibratedCamera3d(null);
      this._clearFieldCalibrationOverlay();
      return;
    }
    const projection = frame.camera?.projection_matrix;
    const rect = video.getVideoRect();
    // La cámara solo depende del cuadro de calibración, del lugar del video y de la
    // vista 2D: armarla en cada tick (y marcar la escena como cambiada) obligaba a
    // redibujar todo 60 veces por segundo aunque el video estuviera en pausa.
    const view = this.engine.getCamera2d();
    const key = projection && rect
      ? [frame.frame_index, projection.join(','), rect.x, rect.y, rect.width, rect.height, view.left, view.right, view.top, view.bottom, view.zoom, view.position.x, view.position.y, view.position.z].join('|')
      : 'none';
    if (key !== this._fieldCameraKey) {
      this._fieldCameraKey = key;
      this.engine.setCalibratedCamera3d(projection && rect
        ? fieldCalibrationCamera(
            projection,
            { width: player.file.videoWidth, height: player.file.videoHeight },
            player.file.fieldLengthM,
            rect,
            view,
          )
        : null);
    }
    if (!this._showFieldCalibrationOverlay) {
      this._clearFieldCalibrationOverlay();
      return;
    }
    if (frame.frame_index === this._fieldCalibrationFrame && this._fieldCalibrationOverlay?.parent === video.mesh) return;
    const vertices = fieldCalibrationVertices(player, timeMs);
    if (!vertices.length) {
      this._clearFieldCalibrationOverlay();
      return;
    }
    let overlay = this._fieldCalibrationOverlay;
    if (!overlay) {
      overlay = new THREE.LineSegments(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ color: 0x24f0d0, depthTest: false, depthWrite: false, transparent: true, opacity: 0.9 }),
      );
      overlay.name = 'field-calibration-overlay';
      overlay.renderOrder = 99_999;
      this._fieldCalibrationOverlay = overlay;
    }
    overlay.geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    overlay.geometry.computeBoundingSphere();
    if (overlay.parent !== video.mesh) video.mesh.add(overlay);
    this._fieldCalibrationFrame = frame.frame_index;
    this.engine.markRenderAsDirty('field-calibration');
  }

  private _clearFieldCalibrationOverlay(): void {
    const overlay = this._fieldCalibrationOverlay;
    if (!overlay) return;
    overlay.removeFromParent();
    overlay.geometry.dispose();
    overlay.material.dispose();
    this._fieldCalibrationOverlay = null;
    this._fieldCalibrationFrame = -1;
  }

  private _clearFieldCalibrationPoints(): void {
    const group = this._fieldCalibrationMarkers;
    if (!group) return;
    group.removeFromParent();
    group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      materials.forEach((material) => material.dispose());
    });
    this._fieldCalibrationMarkers = null;
  }

  private _finishVideoPointPick(point: { x: number; y: number } | null): void {
    const resolve = this._videoPointPick;
    this._videoPointPick = null;
    if (!resolve) return;
    const video = this._videoRenderers[0];
    const uv = point && video ? video.canvasToUv(point.x, point.y) : null;
    resolve(uv && uv[0] >= 0 && uv[0] <= 1 && uv[1] >= 0 && uv[1] <= 1 ? uv : null);
  }

  private _finishColorPick(point: { x: number; y: number } | null): void {
    const resolve = this._colorPick;
    this._colorPick = null;
    if (!resolve) return;
    const video = this._videoRenderers[0];
    const uv = point && video ? video.canvasToUv(point.x, point.y) : null;
    const region = uv ? video.readRegion(uv[0] - 0.02, uv[1] - 0.02, uv[0] + 0.02, uv[1] + 0.02, 32) : null;
    resolve(region ? dominantColor(region.data) : null);
  }

  private _ensureChromaKey(): void {
    const media = this._bridge.workspaceTimeline?.timeline.medias[0] ?? null;
    if (!this._chromaColors.length || !media || !this._videoRenderers.length) {
      this._chromaKey?.destroy();
      this._chromaKey = null;
      return;
    }
    if (this._chromaKey) return;
    const options = createVideoOptions({}, { id: media.id, timelineId: media.timelineId, workspaceId: media.workspaceId, width: media.video.width || 16, height: media.video.height || 9 }, `chroma|${media.id}`, 'db');
    this._chromaKey = new ChromaKeyRenderer(this._context, `chroma|${media.id}`, options);
    this._chromaKey.create();
    this._chromaKey.markAsReady();
  }

  private _refreshAnchorMarker(): void {
    const item = this._selected.length === 1 ? this._annotations.get(this._selected[0]) : null;
    const renderer = item && !this._followsPlayer(item) ? this._drawing.getRenderer(item._id, item.innerType) : null;
    if (!this._showAnchorPoint || !renderer) {
      if (this._anchorMarker) {
        this._anchorMarker.removeFromParent();
        this._anchorMarker.geometry.dispose();
        this._anchorMarker.material.dispose();
        this._anchorMarker = null;
        this.engine.render();
      }
      return;
    }
    if (!this._anchorMarker) {
      this._anchorMarker = new THREE.Mesh(new THREE.RingGeometry(0.006, 0.01, 24), new THREE.MeshBasicMaterial({ color: '#ff3d71', side: THREE.DoubleSide, depthTest: false }));
      this._anchorMarker.renderOrder = 1000;
    }
    // El anclaje es el origen del grupo raíz del dibujo.
    this._anchorMarker.removeFromParent();
    this._anchorMarker.position.set(0, 0, 0.002);
    renderer.rootGroupObject.add(this._anchorMarker);
    this.engine.markRenderAsDirty();
    this.engine.render();
  }

  /**
   * Como la referencia (ObjectInput): cuatro esquinas sobre la caja del dibujo,
   * unidas por un recuadro, que giran y se inclinan con él.
   */
  private _addCornerHandles(renderer: BaseObjectRenderer<any>): void {
    const root = renderer.rootGroupObject;
    const box = localContentBox(root, this._anchorMarker);
    if (box.isEmpty()) return;
    const z = (box.min.z + box.max.z) / 2;
    const corners: { x: -1 | 1; y: -1 | 1; at: THREE.Vector3 }[] = [
      { x: -1, y: -1, at: new THREE.Vector3(box.min.x, box.min.y, z) },
      { x: 1, y: -1, at: new THREE.Vector3(box.max.x, box.min.y, z) },
      { x: 1, y: 1, at: new THREE.Vector3(box.max.x, box.max.y, z) },
      { x: -1, y: 1, at: new THREE.Vector3(box.min.x, box.max.y, z) },
    ];
    this._resizeOutline = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(corners.map((c) => c.at)),
      new THREE.LineBasicMaterial({ color: '#00d4ff', depthTest: false, depthWrite: false }),
    );
    this._resizeOutline.renderOrder = 1000;
    renderer.addMesh(this._resizeOutline, 'resize-outline', false, true, root);
    // Las manijas no se deforman con la escala del dibujo.
    const sx = 1 / Math.max(Math.abs(root.scale.x), 1e-6);
    const sy = 1 / Math.max(Math.abs(root.scale.y), 1e-6);
    for (const corner of corners) {
      const handle = new THREE.Mesh(new THREE.CircleGeometry(0.012, 16), new THREE.MeshBasicMaterial({ color: '#00d4ff', side: THREE.DoubleSide, depthTest: false }));
      handle.position.copy(corner.at).setZ(z + 0.002);
      handle.scale.set(sx, sy, 1);
      handle.userData['annotationResizeCorner'] = { x: corner.x, y: corner.y };
      handle.userData['annotationResizeBox'] = box;
      renderer.addMesh(handle, 'resize-handle', true, true, root, InputOrder.EditionPoint);
      this._handles.push(handle);
    }
    this.engine.markRenderAsDirty();
    this.engine.render();
  }

  private _clearHandles(): void {
    for (const handle of this._handles) {
      this.input.removeSelectableObject(handle);
      handle.removeFromParent();
      handle.geometry.dispose();
      handle.material.dispose();
    }
    this._handles = [];
    if (this._resizeOutline) {
      this._resizeOutline.removeFromParent();
      this._resizeOutline.geometry.dispose();
      (this._resizeOutline.material as THREE.Material).dispose();
      this._resizeOutline = null;
    }
  }

  /**
   * Qué se selecciona al tocar un dibujo, como la referencia (ObjectInputController):
   * se sube por los padres hasta el de más arriba, pero no se entra a un grupo
   * estándar (sus piezas se eligen y mueven solas). Con `inner`, la pieza misma.
   */
  selectionTarget(id: string, inner: boolean): string | null {
    id = trackCopySource(id);
    let item = this._annotations.get(id);
    if (!item) return id;
    if (inner) return item._id;
    const visited = new Set<string>();
    while (item.parentId && !visited.has(item._id)) {
      visited.add(item._id);
      const parent = this._annotations.get(item.parentId);
      if (!parent || parent.type === AnnotationType.Group) break;
      item = parent;
    }
    return item._id;
  }

  /** Desplazamiento del lienzo llevado al espacio del grupo del dibujo (una pieza de un grupo girado o escalado). */
  private _parentDelta(item: AnnotationDocument, dx: number, dy: number): { x: number; y: number } {
    const parent = item.parentId ? this._drawing.getRenderer(item._id, item.innerType)?.rootGroupObject.parent : null;
    if (!parent) return { x: dx, y: dy };
    parent.updateWorldMatrix(true, false);
    const local = parent.worldToLocal(new THREE.Vector3(dx, dy, 0)).sub(parent.worldToLocal(new THREE.Vector3()));
    return { x: local.x, y: local.y };
  }

  /** El dibujo (o el grupo al que pertenece) sigue a jugadores del tracking. */
  private _followsPlayer(item: AnnotationDocument): boolean {
    for (let current: AnnotationDocument | undefined = item, depth = 0; current && depth < 32; current = current.parentId ? this._annotations.get(current.parentId) : undefined, depth++) {
      const options = current.options as Record<string, any> | undefined;
      if (options?.['isTracking']?.checked && (options['trackIds']?.values?.length ?? 0) > 0) return true;
    }
    return false;
  }

  private _refreshHandles(): void {
    this._clearHandles();
    if (!this._options.allowEdition || this._selected.length !== 1) return;
    const item = this._annotations.get(this._selected[0]);
    if (!item || item.options?.['isLocked']?.checked) return;
    // Anclado a jugadores, su lugar lo decide el tracking: sin puntos ni esquinas que mover.
    if (this._followsPlayer(item)) return;
    const renderer = this._drawing.getRenderer(item._id, item.innerType);
    if (!renderer) return;
    // Un grupo estándar no tiene transformación propia (como la referencia): sin esquinas.
    // Como la referencia, también una pieza elegida dentro de un grupo (Ctrl+clic o grupo estándar).
    if (!NoCornerTypes.has(item.innerType) && item.type !== AnnotationType.Group) {
      this._addCornerHandles(renderer);
      return;
    }
    // Como la referencia: la línea y el polígono se editan por sus puntos (la mano alzada sólo se mueve).
    if (![VideoComponentType.Line, VideoComponentType.Polygon].includes(item.innerType)) return;
    for (const [index, point] of item.options!['points'].entries()) {
      const handle = new THREE.Mesh(new THREE.CircleGeometry(0.012, 16), new THREE.MeshBasicMaterial({ color: '#00d4ff', side: THREE.DoubleSide, depthTest: false }));
      handle.position.set(point.x.value, point.y.value, 0.001);
      handle.userData['annotationPointIndex'] = index;
      renderer.addMesh(handle, 'point-handle', true, true, renderer.rootGroupObject, InputOrder.EditionPoint);
      this._handles.push(handle);
    }
    this.engine.markRenderAsDirty();
    this.engine.render();
  }

  private _updateAnnotationVisibility(): void {
    for (const item of this._rendered.values()) {
      const renderer = this._drawing.getRenderer(item._id, item.innerType);
      const visible = item.options?.['isVisible']?.checked !== false && this._playback.time >= item.startTime && this._playback.time <= item.endTime;
      if (renderer && renderer.shown !== visible) renderer.setVisible(visible);
    }
  }

  tearDown(forceContextLoss = false): void {
    this.input.clear();
    this.input.detach();
    this._subscriptions.unsubscribe();
    this._clearHandles();
    this._drawing.tearDown();
    this._annotations.clear();
    this._rendered.clear();
    this._trackCopies.clear();
    this._destroyVideos();
    this._canvasRenderer?.destroy();
    this._canvasRenderer = null;
    this._clipDescription?.destroy();
    this._clipDescription = null;
    this._playerTracks?.destroy();
    this._playerTracks = null;
    this._finishColorPick(null);
    this._finishVideoPointPick(null);
    this._clearFieldCalibrationPoints();
    this._clearFieldCalibrationOverlay();
    this._fieldCalibrationPlayer = null;
    this._showAnchorPoint = false;
    this._refreshAnchorMarker();
    this.animations.clear();
    this.engine.tearDown(forceContextLoss);
    this.input.destroy();
  }

  resize(width: number, height: number): void {
    this.engine.setSize(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
    // El video se reacomoda al dibujar con el tamaño nuevo: recién ahí se sabe dónde quedó.
    this.engine.render();
    this._updateCameraBounds();
    this.engine.render();
  }

  /** Con zoom, la vista no sale del video (sin video, del lienzo). */
  private _updateCameraBounds(): void {
    const rect = this._videoRenderers[0]?.getVideoRect() ?? null;
    this.engine.setCamera2dBounds(rect ?? { x: 0, y: 0, width: this.engine.getAspectRatio(), height: 1 });
  }

  /** La vista avisa que `<video>` reproduce ese media (o que ya no hay). */
  setMediaElement(mediaId: string, element: HTMLVideoElement | null): void {
    if (element) {
      this._elements.set(mediaId, element);
    } else {
      this._elements.delete(mediaId);
    }
    this.engine.updateMedias();
    this._updateCameraBounds();
    this.engine.render();
  }

  private _onWorkspaceTimeline(workspaceTimeline: WorkspaceTimeline | null): void {
    const timeline = workspaceTimeline?.timeline ?? null;
    const key = workspaceTimeline ? `${workspaceTimeline.workspace.id}|${timeline?._id}` : null;
    this.engine.setBackgroundColor(timeline?.backgroundColor ?? '#000000');
    if (key === this._timelineId) {
      this.engine.updateMedias();
      this.engine.render();
      return;
    }
    this._timelineId = key;
    this._creation = null;
    this._polygon = null;
    this._tool = null;
    this._options.onPolygonChange?.(0);
    this.input.clear();
    this._drag = null;
    this.setAnnotations([]);
    this.engine.resetZoom();
    this.engine.setCamera2dSettings({ x: this.engine.getAspectRatio() / 2, y: 0.5 }, 1, this.engine.lockScaleOnResize);
    this._destroyVideos();
    for (const media of timeline?.medias ?? []) {
      if (media.type === MediaType.Video && media.video.hasVideo !== false) {
        this._videoRenderers.push(this._createVideoRenderer(media));
      }
    }
    this._ensureChromaKey();
    this._updateCameraBounds();
    this.engine.seek(this._playback.timeCode);
    this.engine.render();
  }

  private _createVideoRenderer(media: TimelineMedia): VideoRenderer {
    const options = createVideoOptions({}, { id: media.id, timelineId: media.timelineId, workspaceId: media.workspaceId, width: media.video.width || 16, height: media.video.height || 9 }, `video|${media.id}`, 'db');
    const renderer = new VideoRenderer(this._context, `video|${media.id}`, options);
    renderer.setDirectGpuRendering(this._options.directGpuRendering ?? true);
    renderer.create();
    renderer.markAsReady();
    return renderer;
  }

  private _destroyVideos(): void {
    this._chromaKey?.destroy();
    this._chromaKey = null;
    this._videoRenderers.forEach((v) => v.destroy());
    this._videoRenderers = [];
  }
}

/** Los que no llevan esquinas (como la referencia): tienen su propia edición o no se escalan. */
const NoCornerTypes: ReadonlySet<VideoComponentType> = new Set([
  VideoComponentType.Line, VideoComponentType.Polygon, VideoComponentType.Freehand, VideoComponentType.Trace, VideoComponentType.FutureTrail,
  VideoComponentType.Dragger, VideoComponentType.TeamSize, VideoComponentType.Offside, VideoComponentType.FieldRadar, VideoComponentType.ChromaKey,
  VideoComponentType.Video, VideoComponentType.Slide, VideoComponentType.TacticalBoard, VideoComponentType.Field3d,
]);

/** Caja de lo que dibuja un renderer (y lo que cuelga de él) en su propio espacio, sin las ayudas de edición. */
export function localContentBox(root: THREE.Object3D, skip: THREE.Object3D | null = null): THREE.Box3 {
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  const visit = (object: THREE.Object3D) => {
    if (object === skip || !object.visible || (object.userData as { isEdition?: boolean }).isEdition) return;
    const geometry = (object as THREE.Object3D & { geometry?: THREE.BufferGeometry }).geometry;
    if (geometry?.isBufferGeometry && object !== root) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const own = geometry.boundingBox;
      if (own && !own.isEmpty() && Number.isFinite(own.min.x)) box.union(own.clone().applyMatrix4(inverse.clone().multiply(object.matrixWorld)));
    }
    for (const child of object.children) visit(child);
  };
  visit(root);
  return box;
}

/**
 * Cambio de tamaño por una esquina, como la referencia: cambia la escala del
 * dibujo y deja fija la esquina opuesta (con Alt, el centro). Sin Shift se
 * mantiene la proporción. `delta` es el desplazamiento desde el inicio.
 */
export function resizeByCorner(
  original: AnnotationDocument,
  corner: { x: -1 | 1; y: -1 | 1 },
  start: { box: THREE.Box3; inverse: THREE.Matrix4; quaternion: THREE.Quaternion },
  event: Pick<CanvasInputEvent, 'delta' | 'originalEvent'>,
): AnnotationDocument {
  const next = structuredClone(original);
  const options = next.options!;
  const keys = event.originalEvent as { shiftKey?: boolean; altKey?: boolean };
  // Desplazamiento llevado al espacio del dibujo al empezar (sin su escala).
  const toLocal = (v: THREE.Vector3) => v.applyMatrix4(start.inverse);
  const local = toLocal(new THREE.Vector3(event.delta.x, event.delta.y, 0)).sub(toLocal(new THREE.Vector3()));
  const width = Math.max(start.box.max.x - start.box.min.x, 1e-6);
  const height = Math.max(start.box.max.y - start.box.min.y, 1e-6);
  const fromCenter = !!keys.altKey;
  const grow = fromCenter ? 2 : 1;
  let fx = 1 + (grow * corner.x * local.x) / width;
  let fy = 1 + (grow * corner.y * local.y) / height;
  if (!keys.shiftKey) {
    // Mantiene la proporción con el eje que más se movió.
    const f = Math.abs(fx - 1) >= Math.abs(fy - 1) ? fx : fy;
    fx = f;
    fy = f;
  }
  fx = Math.max(fx, 0.02);
  fy = Math.max(fy, 0.02);
  const scale0 = new THREE.Vector3(options['scale'].x.value, options['scale'].y.value, options['scale'].z?.value ?? 1);
  const scale1 = new THREE.Vector3(scale0.x * fx, scale0.y * fy, scale0.z);
  // Punto que queda quieto: la esquina opuesta (o el centro con Alt), en el espacio del dibujo.
  const fixed = fromCenter
    ? start.box.getCenter(new THREE.Vector3())
    : new THREE.Vector3(corner.x > 0 ? start.box.min.x : start.box.max.x, corner.y > 0 ? start.box.min.y : start.box.max.y, (start.box.min.z + start.box.max.z) / 2);
  const before = fixed.clone().multiply(scale0).applyQuaternion(start.quaternion);
  const after = fixed.clone().multiply(scale1).applyQuaternion(start.quaternion);
  options['scale'] = { ...options['scale'], x: { value: scale1.x }, y: { value: scale1.y } };
  options['position'] = { ...options['position'], x: { value: options['position'].x.value + before.x - after.x }, y: { value: options['position'].y.value + before.y - after.y } };
  return next;
}

// -- Copias por jugador ----------------------------------------------------------------

/** Separador del id de la copia de un dibujo para su jugador número k (k ≥ 1). */
const TrackCopySeparator = '~jugador~';

/** Dibujos de un solo punto: con varios jugadores, uno por jugador (los que unen jugadores no se copian). */
const SinglePointTypes: ReadonlySet<string> = new Set([
  VideoComponentType.Ring, VideoComponentType.Halo, VideoComponentType.Radar, VideoComponentType.Shape3d,
  VideoComponentType.ShapePlanar, VideoComponentType.Circle, VideoComponentType.Magnifier, VideoComponentType.Text,
  VideoComponentType.Sprite,
]);

/** El dibujo del que salió una copia (o el mismo id). */
export function trackCopySource(id: string): string {
  const at = id.indexOf(TrackCopySeparator);
  return at < 0 ? id : id.slice(0, at);
}

/** Dibujos que unen a los jugadores que siguen (no se copian: pasan por todos). */
const JoinerTypes: ReadonlySet<string> = new Set([VideoComponentType.Line, VideoComponentType.Polygon]);

type TrackCopy = AnnotationDocument & { _from?: AnnotationDocument; _track?: string };

const optionsOf = (item: AnnotationDocument) => (item.options ?? {}) as Record<string, any>;
const ownTracks = (item: AnnotationDocument): string[] => (optionsOf(item)['isTracking']?.checked ? (optionsOf(item)['trackIds']?.values ?? []) : []);

/**
 * Como la referencia (object-tracking: un objeto por jugador, y los jugadores de un grupo
 * pasan a sus piezas):
 * - un dibujo de un punto con varios jugadores sigue al primero y se copia, con los mismos
 *   ajustes, para cada jugador más;
 * - un grupo con jugadores se copia entero (con sus piezas) por cada jugador; sus líneas y
 *   polígonos no se copian: unen a todos los jugadores del grupo;
 * - las piezas de un grupo reciben sus jugadores en `inheritedTrackIds` (el texto los usa
 *   para %name%) sin moverse por su cuenta: se mueven con el grupo.
 * Las copias se reutilizan mientras el dibujo no cambie, para no rehacerlas en cada llamada.
 */
export function expandTrackCopies(documents: readonly AnnotationDocument[], cache: Map<string, AnnotationDocument>): AnnotationDocument[] {
  const used = new Set<string>();
  const children = new Map<string, AnnotationDocument[]>();
  for (const item of documents) {
    if (!item.parentId) continue;
    const list = children.get(item.parentId) ?? [];
    list.push(item);
    children.set(item.parentId, list);
  }
  const subtree = (root: AnnotationDocument): AnnotationDocument[] => {
    const out: AnnotationDocument[] = [];
    const visit = (id: string, depth: number) => {
      if (depth > 32) return;
      for (const child of children.get(id) ?? []) {
        out.push(child);
        visit(child._id, depth + 1);
      }
    };
    visit(root._id, 0);
    return out;
  };
  /** Una versión del dibujo para dibujar (con otro id, padre o jugadores), reutilizada si no cambió. */
  const variant = (item: AnnotationDocument, key: string, id: string, parentId: string | null | undefined, patch: Record<string, unknown>): AnnotationDocument => {
    used.add(key);
    const marker = JSON.stringify([id, parentId ?? null, patch]);
    const previous = cache.get(key) as TrackCopy | undefined;
    if (previous && previous._from === item && previous._track === marker) return previous;
    const options = optionsOf(item);
    const copy = { ...item, _id: id, parentId: parentId ?? item.parentId, options: { ...options, ...(id !== item._id ? { dataId: id } : {}), ...patch }, _from: item, _track: marker } as TrackCopy;
    cache.set(key, copy);
    return copy;
  };

  const replaced = new Map<string, AnnotationDocument>();
  const extra: AnnotationDocument[] = [];
  for (const item of documents) {
    const ids = ownTracks(item);
    if (!ids.length) continue;
    const options = optionsOf(item);
    if (item.innerType === VideoComponentType.Group) {
      const members = subtree(item);
      // Las piezas reciben los jugadores; líneas y polígonos, todos (y no se copian).
      ids.forEach((trackId, k) => {
        const suffix = k === 0 ? '' : `${TrackCopySeparator}${k}`;
        const mapId = (id: string) => `${id}${suffix}`;
        if (k > 0) extra.push(variant(item, mapId(item._id), mapId(item._id), item.parentId, { trackIds: { ...options['trackIds'], values: [trackId] } }));
        else replaced.set(item._id, variant(item, `${item._id}${TrackCopySeparator}0`, item._id, item.parentId, { trackIds: { ...options['trackIds'], values: [trackId] } }));
        for (const member of members) {
          const joiner = JoinerTypes.has(member.innerType) && optionsOf(member)['isTracking']?.checked && ownTracks(member).length === 0;
          if (joiner && k > 0) continue;
          const parentId = member.parentId ? mapId(member.parentId) : member.parentId;
          const patch: Record<string, unknown> = joiner
            ? { trackIds: { ...(optionsOf(member)['trackIds'] ?? {}), values: [...ids] } }
            : { inheritedTrackIds: [trackId] };
          const doc = variant(member, k === 0 ? `${member._id}${TrackCopySeparator}0` : mapId(member._id), k === 0 ? member._id : mapId(member._id), parentId, patch);
          if (k === 0) replaced.set(member._id, doc);
          else extra.push(doc);
        }
      });
      continue;
    }
    if (ids.length < 2 || !SinglePointTypes.has(item.innerType)) continue;
    ids.forEach((trackId, k) => {
      const id = k === 0 ? item._id : `${item._id}${TrackCopySeparator}${k}`;
      const doc = variant(item, k === 0 ? `${id}${TrackCopySeparator}0` : id, id, item.parentId, { trackIds: { ...options['trackIds'], values: [trackId] } });
      if (k === 0) replaced.set(item._id, doc);
      else extra.push(doc);
    });
  }
  const out = documents.map((item) => replaced.get(item._id) ?? item);
  out.push(...extra);
  for (const id of [...cache.keys()]) if (!used.has(id)) cache.delete(id);
  return out;
}
