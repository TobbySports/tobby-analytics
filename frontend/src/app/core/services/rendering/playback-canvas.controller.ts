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
import { BaseObjectRenderer, type PlayerFoot, type RenderingContext, type VideoFrameSourceLike } from './base-object.renderer';
import { CanvasRenderer } from './media/canvas.renderer';
import { ImageLoads, loadAnimatedFrames, loadStaticTexture } from './media/image-loading';
import { createAnimationSprite } from './media/image.renderers';
import { FieldRadarRenderer, type RadarTrackSource } from './fields/field-radar.renderer';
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
import { steadyFoot } from './tracking/steady-foot';
import type { FieldCalibrationPlayer } from './binary-data/field-calibration-player';
import { fieldCalibrationVertices } from './tracking/field-calibration.overlay';
import { fieldCalibrationCamera } from './tracking/field-calibration.camera';
import { placeVideoGuide } from './tracking/video-guide';
import { TrailRenderer, type TeamBounds, type TrackingOverlaySource, type TrailSample, teamBoundsOf } from './effects/tracking-overlays.renderers';
import { SurfaceRenderer, type SurfaceFrames, type SurfaceSource } from './effects/surface.renderer';
import { readSurfaceFile, SurfaceHandler, SurfaceLibrary } from './binary-data/surface-player';
import { getAbsolutePath } from '../../utils/workspace.utils';
import { awakeRanges, isShownAt } from './awake-range';
import { mediaTimeAt, type SequencePause } from '../playback/pauses';

/**
 * Conecta el reloj de un reproductor con un motor de dibujo: cada salto
 * actualiza todo, cada tick actualiza lo que haga falta y dibuja, y la
 * calidad sigue la preferencia del reproductor.
 */
/** Espera antes de volver a leer una superficie que falló (el archivo podía estar ocupado). */
const SurfaceRetryMs = 5000;

/** Dibujos de línea que en 3D guardan sus puntos en coordenadas de cancha. */
const FieldLineTypes: readonly VideoComponentType[] = [VideoComponentType.Line, VideoComponentType.Polygon, VideoComponentType.Freehand];

export function connectPlaybackToEngine(
  playback: Playback,
  engine: RenderEngine,
  animations: RendererAnimationEngine | null = null,
  beforeRender: () => void = () => {},
  beforeUpdate: () => void = () => {},
  continuous = false,
): Subscription {
  const subscription = new Subscription();
  let accumulated = 0;
  const state = (): AnimationPlaybackState => ({ isPlaying: continuous || playback.isPlaying, isSeeking: playback.isSeeking, frameDuration: 1000 / playback.fps });
  subscription.add(
    playback.seek$.subscribe((event) => {
      animations?.seek(event.timeCode.timeCount, accumulated, state());
      beforeUpdate();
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
      beforeUpdate();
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
  /** Vuelve a selección después de completar cualquier dibujo; si devuelve una herramienta, sigue con esa. */
  onDrawingFinished?(): DrawingTool | null | void;
  /** Explica por qué un dibujo dependiente de la cancha no pudo guardarse. */
  onDrawingRejected?(reason: 'field-calibration-required'): void;
  /** Una imagen de un dibujo no se pudo cargar. */
  onImageFailed?(path: string): void;
  saveAnnotation?(document: AnnotationDocument): void;
  /** Alt + arrastrar (como la referencia): copia el dibujo corrido (dx, dy) en el espacio de su grupo. */
  duplicateAnnotation?(id: string, dx: number, dy: number): void;
  canvasType: RenderingCanvasType;
  allowEdition?: boolean;
  /**
   * Exportación: aunque se avance cuadro a cuadro con el reproductor quieto, las transiciones
   * se ven como al reproducir. En pausa el dibujo se muestra completo justo en su borde (para
   * editarlo), y en el video exportado eso era un destello de un cuadro al entrar y al salir.
   */
  continuousPlayback?: boolean;
  /**
   * Pausas de la secuencia (en ellas el video queda quieto y el reloj sigue). La calibración,
   * el tracking y los rastros se leen en el tiempo del video, como la referencia: sin esto,
   * después de una pausa los dibujos quedaban corridos tanto como durara la pausa.
   */
  pauses?(): readonly SequencePause[];
  gpuRendererFactory?: GpuRendererFactory;
  /** URL de un archivo del disco (habilitado por Rust); sin esto no se cargan imagenes. */
  resolveFileUrl?(path: string): Promise<string | null>;
  /** Como la referencia: el video pasa directo a la GPU (por defecto) o copiado por la CPU. */
  directGpuRendering?: boolean;
  /**
   * El video del lienzo se decodifica con WebCodecs en un worker (cuadro exacto, igual a los
   * dibujos) en vez de tomarlo del `<video>`, que queda para el audio. Apagado por defecto:
   * medido el 2026-12-01 en la PC de referencia (Radeon Vega 8), mostraba 27–29 cuadros
   * distintos por segundo contra 39–44 del `<video>` (subir cada `VideoFrame` y decodificar
   * dos veces le pesa a la GPU). La exportación usa WebCodecs por su cuenta.
   */
  webCodecsVideo?: boolean;
  /** Unidades de velocidad y distancia elegidas en los ajustes. */
  getUnits?: RenderingContext['getUnits'];
}

/** Clic para elegir jugador: sobre la caja de uno, o un punto de la imagen (0..1) donde no hay caja. */
/** Al poner algo a un jugador, a cuántos píxeles de su recuadro sigue contando el clic. */
const PlayerReachPixels = 16;

export type PlayerPick = { trackId: number } | { u: number; v: number };

/** Segundos alrededor del cuadro con los que se promedia el alto de un jugador. */
const BodyHeightOffsets = [-0.4, -0.2, 0.2, 0.4];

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
  private _lineDraw: { source: AnnotationDocument; start: THREE.Vector3; parent: THREE.Object3D | null; is3d: boolean } | null = null;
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
  private readonly _timedCopies = new WeakMap<AnnotationDocument, AnnotationDocument>();
  private readonly _loosePieces: LoosePieceCache = new WeakMap();
  private _chromaColors: readonly ChromaKeyColor[] = [];
  private _anchorMarker: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> | null = null;
  private _showAnchorPoint = false;
  /** Indicación de tracking de jugadores (cajas del tracking de clip completo). */
  private _playerTracks: PlayerTracksOverlay | null = null;
  private _playerPositionSource: PlayerTrackSource | null = null;
  /** Segundo del cuadro con el que se colocaron por última vez los dibujos. */
  private _shownSeconds: number | null = null;
  private readonly _trackingMetricCache = new Map<string, number | null>();
  private readonly _radarTrackSource: RadarTrackSource = {
    tracks: () => this._radarTracks(),
    position: (trackId) => {
      const mediaId = this._videoRenderers[0]?.media?.id ?? null;
      const id = Number(trackId);
      if (!mediaId || !Number.isFinite(id)) return null;
      const point = this._trackedFieldPoint(mediaId, this._playback.time, id);
      return point ? [point.x, point.y] : null;
    },
    ball: () => {
      const mediaId = this._videoRenderers[0]?.media?.id ?? null;
      const point = mediaId ? this._trackedBallPoint(mediaId, this._playback.time) : null;
      return point ? [point.x, point.y] : null;
    },
  };
  private readonly _trackingOverlaySource: TrackingOverlaySource = {
    getTrail: (rendererId, mediaId, start, end) => this._trackedTrail(rendererId, mediaId, start, end),
    getTeamBounds: (mediaId, team, time) => this._teamBounds(mediaId, team, time),
    getFieldHeight: () => {
      const file = this._fieldCalibrationPlayer?.file;
      return file ? file.fieldWidthM / file.fieldLengthM : null;
    },
    getFieldLength: () => this._fieldCalibrationPlayer?.file.fieldLengthM ?? null,
  };
  /** Superficies de los medias: se leen la primera vez que una anotación las pide. */
  private readonly _surfaceLibrary = new SurfaceLibrary(readSurfaceFile);
  /** Las superficies de la secuencia abierta; `null` mientras se leen. */
  private readonly _surfaceHandlers = new Map<string, SurfaceHandler | null>();
  /** Desde cuándo se puede volver a intentar con las que no se pudieron leer. */
  private readonly _surfaceRetries = new Map<string, number>();
  private readonly _surfaceLoads = new Set<Promise<void>>();
  readonly imageLoads = new ImageLoads((path) => this._options.onImageFailed?.(path));

  get surfacesPending(): boolean { return this._surfaceLoads.size > 0; }

  /** Exportación debe esperar datos reales, también cuando la superficie aparece a mitad del clip. */
  async waitForSurfaces(timeoutMs = 15000): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all([...this._surfaceLoads]),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('La lectura de superficies no terminó a tiempo')), timeoutMs);
        }),
      ]);
      if (this._surfaceRetries.size) throw new Error('No se pudo leer una superficie. Revisa su archivo antes de exportar.');
    } finally {
      clearTimeout(timer);
    }
  }
  private readonly _surfaceSource: SurfaceSource = {
    getSurface: (mediaId, surfaceId, index) => this._surface(mediaId, surfaceId, index),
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
  private _fieldCalibrationTime = -1;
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
        return this.imageLoads.track(path, async () => {
          const url = await resolveImageUrl(path, _options);
          return url ? loadStaticTexture(url) : null;
        });
      },
      loadImageFrames: async (path) => {
        return this.imageLoads.track(path, async () => {
          const url = await resolveImageUrl(path, _options);
          return url ? loadAnimatedFrames(url, path) : null;
        });
      },
      createAnimationSprite: (owner, spriteId, options) => createAnimationSprite(owner, spriteId, options),
      playerPosition: (trackId) => this._playerPosition(trackId),
      playerName: (trackId) => this._playerPositionSource?.playerName?.(this._videoRenderers[0]?.media?.id ?? null, Number(trackId)) ?? null,
      playerSpeed: (mediaId, trackId, timeMs) => this._playerSpeed(mediaId, trackId, timeMs),
      playerDistance: (mediaId, fromTrackId, toTrackId, timeMs) => this._playerDistance(mediaId, fromTrackId, toTrackId, timeMs),
      playerDistanceCovered: (mediaId, trackId, startMs, endMs) => this._playerDistanceCovered(mediaId, trackId, startMs, endMs),
      trackingSource: this._trackingOverlaySource,
      radarTrackSource: this._radarTrackSource,
      surfaceSource: this._surfaceSource,
      mediaTimeMs: (timelineMs) => mediaTimeAt(timelineMs, this._options.pauses?.() ?? []),
      openVideoFrameSource: async (url) => {
        if (_options.webCodecsVideo !== true || _options.directGpuRendering === false) return null;
        // En un worker: con el hilo principal ocupado dibujando, la decodificación no avanzaba.
        const { WorkerVideoFrameSource } = await import('./media/webcodecs/worker-frame-source');
        return (await WorkerVideoFrameSource.open(url)) as VideoFrameSourceLike | null;
      },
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
    this._subscriptions.add(connectPlaybackToEngine(
      this._playback,
      this.engine,
      this.animations,
      () => {
        this._updateAnnotationVisibility();
        this._updatePlayerTracks();
        this._placeFieldGuides();
      },
      // La cámara calibrada (que sigue al zoom y al desplazamiento) va antes de actualizar
      // los dibujos: los que siguen jugadores la usan para llevar los pies al césped.
      () => {
        this._updateFieldCalibration();
        this._followShownFrame();
      },
      this._options.continuousPlayback === true,
    ));
    this._subscriptions.add(this._bridge.workspaceTimeline$.subscribe((workspaceTimeline) => this._onWorkspaceTimeline(workspaceTimeline)));
    if ('addEventListener' in canvas) this.input.attach(canvas as HTMLCanvasElement);
    // Con zoom, arrastrar el video (no un dibujo) con el boton izquierdo mueve la vista.
    this.input.setPanFilter((hit) => !this._tool && this.engine.getCamera2dZoom() > 1 && (!hit || this.engine.getRendererObject(hit.rendererId)?.type === VideoComponentType.Video));
    this.input.selectionTarget = (id, inner) => this.selectionTarget(id, inner);
    this._subscriptions.add(this.input.selection$.subscribe(ids => {
      const changed = this._selected.length > 0 || ids.length > 0;
      this._selected = ids;
      this._refreshHandles();
      this._refreshAnchorMarker();
      // Quitar las esquinas y la marca también se tiene que ver, aunque no quede nada elegido.
      if (!changed) return;
      this.engine.markRenderAsDirty();
      this.engine.render();
    }));
    this._subscriptions.add(this.input.events$.subscribe((event) => this._onInput(event)));
    return true;
  }

  setAnnotations(documents: readonly AnnotationDocument[]): void {
    const originals = documents.filter((item) => item.options && this._drawing.hasType(item.innerType)).map((item) => withOwnTimes(item, this._timedCopies));
    // Se dibujan las copias por jugador; el lienzo guarda (y arrastra) los dibujos tal cual.
    const { documents: gathered, loose } = looseRadarGroups(expandTrackCopies(originals, this._trackCopies));
    const supported = detachPieces(gathered, this._loosePieces);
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
      // Las piezas sueltas conservan el id de su grupo: el radar reconoce así a sus hermanas.
      const parentId = parent?._id ?? (item.parentId && loose.has(item.parentId) ? item.parentId : null);
      this._drawing.setParentId(item._id, item.innerType, parentId, parent?.innerType ?? null);
      this._drawing.updateHierarchy(item._id, item.innerType);
    }
    for (const [id, range] of awakeRanges(supported)) this._drawing.getRenderer(id, byId.get(id)!.innerType)?.setAwakeRange(range);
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
    const next = this._withFieldPoints(polygonFromPoints(polygon.source, polygon.points));
    if (!next) {
      this._rejectFieldDrawing(polygon.source._id);
      return false;
    }
    this._preview(next);
    this._saveAnnotation(next);
    this.input.setSelection([next._id]);
    this._finishDrawingTool();
    return true;
  }

  private _finishDrawingTool(): void {
    this._tool = this._options.onDrawingFinished?.() || null;
  }

  /**
   * Guarda un dibujo. `creating`: es nuevo (recién dibujado o puesto con un clic); solo
   * entonces se rechaza si necesita la cancha y el cuadro no está calibrado. Al editar
   * uno existente (moverlo, cambiar un punto) nunca se descarta ni se quita de pantalla.
   */
  private _saveAnnotation(document: AnnotationDocument, creating = false): void {
    const next = this._withFieldPosition(document, creating);
    if (!next) {
      this._rejectFieldDrawing(document._id);
      return;
    }
    this._options.saveAnnotation?.(next);
  }

  private _rejectFieldDrawing(id: string): void {
    this._preview(null, id);
    this._options.onDrawingRejected?.('field-calibration-required');
    this._finishDrawingTool();
  }

  /**
   * Convierte el punto elegido sobre el video a una posición estable de cancha.
   * Con `creating`, devuelve null si el dibujo necesita la cancha y el cuadro actual
   * no tiene calibración (se guardaría invisible). Al editar, sin calibración queda
   * como estaba (no se descarta).
   */
  private _withFieldPosition(document: AnnotationDocument, creating = false): AnnotationDocument | null {
    if (!this._onlyInGroups(document, true)) return document;
    // Las formas planas 3D también viven en coordenadas del césped. Sin una cámara
    // calibrada su gesto usa la cámara genérica y termina guardado fuera del vídeo.
    if (document.innerType === VideoComponentType.ShapePlanar && document.options?.['is3d']?.checked) {
      return !creating || this._hasActiveFieldCalibration() ? document : null;
    }
    if (document.innerType !== VideoComponentType.Shape3d) return document;
    const position = document.options?.['position'] as { x?: { value?: number }; y?: { value?: number } } | undefined;
    const x = position?.x?.value;
    const y = position?.y?.value;
    if (typeof x !== 'number' || typeof y !== 'number') return creating ? null : document;
    // Siempre desde la posición actual: al moverlo, el punto de la cancha cambia con él.
    const field = this._fieldPointAtCanvas(x, y);
    if (!field) return creating ? null : document;
    const next = structuredClone(document);
    next.options!['fieldPosition'] = field;
    return next;
  }

  /**
   * Mueve un dibujo como lo arrastra el ratón. Un dibujo 3D (forma plana, línea, polígono,
   * mano alzada...) tiene posición en unidades de cancha: el desplazamiento de pantalla se
   * lleva al césped desde donde se ve el dibujo (antes se sumaba tal cual y saltaba; en una
   * línea con jugador, unos 35 m por un arrastre corto). Si sigue a un jugador, su posición
   * es un desplazamiento desde los pies y se le suma lo mismo. Sin cámara calibrada, se
   * mueve en pantalla. La pieza de un grupo se mueve igual que un dibujo suelto; la que cuelga
   * de otro dibujo (el texto de un rótulo), en el espacio de ese dibujo.
   */
  private _translateForDrag(original: AnnotationDocument, dx: number, dy: number): AnnotationDocument {
    const delta = this._dragDelta(original, dx, dy);
    if (!this._dragsOnGround(original)) return translateAnnotation(original, delta.x, delta.y);
    const position = original.options!['position'] as { x: { value: number }; y: { value: number }; z?: { value: number } } | undefined;
    if (!position) return original;
    const next = structuredClone(original);
    next.options!['position'] = { ...position, x: { value: position.x.value + delta.x }, y: { value: position.y.value + delta.y } };
    return next;
  }

  /** Se arrastra sobre el césped: es de cancha, no cuelga de otro dibujo y hay cancha calibrada. */
  private _dragsOnGround(item: AnnotationDocument): boolean {
    return this._onlyInGroups(item) && item.innerType !== VideoComponentType.Shape3d && !!item.options?.['is3d']?.checked && this._hasActiveFieldCalibration();
  }

  /** Lo que se mueve un dibujo, en el espacio donde está guardada su posición, al correr el ratón `dx`, `dy` del lienzo. */
  private _dragDelta(original: AnnotationDocument, dx: number, dy: number): { x: number; y: number } {
    if (!this._dragsOnGround(original)) return this._parentDelta(original, dx, dy);
    const position = original.options!['position'] as { x: { value: number }; y: { value: number } } | undefined;
    const anchor = this._dragAnchor ?? new THREE.Vector3(position?.x.value ?? 0, position?.y.value ?? 0, 0);
    const moved = this._movedOnGround(anchor, dx, dy);
    return moved ? this._parentDelta(original, moved.x - anchor.x, moved.y - anchor.y) : { x: 0, y: 0 };
  }

  /** Punto del césped que queda bajo el ratón al correr `from` esa distancia en el lienzo. */
  private _movedOnGround(from: { x: number; y: number }, dx: number, dy: number): { x: number; y: number } | null {
    const onScreen = this.engine.canvasPointOfGround(from.x, from.y);
    return onScreen ? this.engine.groundPointAtCanvas(onScreen.x + dx, onScreen.y + dy) : null;
  }

  /** No cuelga de otro dibujo: está suelto o sólo dentro de grupos (con `standard`, de los que no mueven a sus piezas). */
  private _onlyInGroups(item: AnnotationDocument, standard = false): boolean {
    let current: AnnotationDocument | undefined = item;
    for (let depth = 0; current?.parentId && depth < 32; depth++) {
      current = this._annotations.get(current.parentId);
      if (current && (standard ? current.type !== AnnotationType.Group : current.innerType !== VideoComponentType.Group)) return false;
    }
    return true;
  }

  /** Lugar del mundo del dibujo que se arrastra, al empezar el arrastre. */
  private _dragAnchor: THREE.Vector3 | null = null;

  /** Tiempo del archivo de video (ms) que se ve en ese momento de la secuencia (descuenta las pausas). */
  private _videoTimeMs(timelineMs: number, media: TimelineMedia): number {
    return mediaTimeAt(timelineMs, this._options.pauses?.() ?? []) + (media.video.fromTime ?? 0);
  }

  /**
   * Instante (ms del archivo) del cuadro que se ve, para la cancha: el mismo que usan las cajas de
   * los jugadores. Reproduciendo, el reloj de la secuencia va por delante de la imagen. Si el video
   * todavía no está en su sitio (cargando), vale el de la secuencia.
   */
  private _fieldTimeMs(media: TimelineMedia): number {
    const expected = this._videoTimeMs(this._playback.time, media);
    const shown = this._videoRenderers[0]?.displayedSeconds;
    return typeof shown === 'number' && Number.isFinite(shown) ? Math.round(shown * 1e6) / 1000 : expected;
  }

  /** Milisegundo del archivo de la imagen que se ve (null sin video). */
  get shownVideoMs(): number | null {
    const media = this._bridge.workspaceTimeline?.timeline.medias[0];
    return media ? this._fieldTimeMs(media) : null;
  }

  private _hasActiveFieldCalibration(): boolean {
    const player = this._fieldCalibrationPlayer;
    const media = this._bridge.workspaceTimeline?.timeline.medias[0];
    return !!player && !!media && !!player.frameAt(this._videoTimeMs(this._playback.time, media));
  }

  private _fieldPointAtCanvas(x: number, y: number): { x: number; y: number } | null {
    const player = this._fieldCalibrationPlayer;
    const video = this._videoRenderers[0];
    const media = this._bridge.workspaceTimeline?.timeline.medias[0];
    if (!player || !video || !media) return null;
    const uv = video.canvasToUv(x, y);
    const timeMs = this._fieldTimeMs(media);
    const field = uv ? player.unproject(uv[0] * player.file.videoWidth, uv[1] * player.file.videoHeight, timeMs) : null;
    return field ? { x: field.x / player.file.fieldLengthM, y: field.y / player.file.fieldLengthM } : null;
  }

  /**
   * Líneas 3D (línea, polígono, mano alzada, como la «Distancia»): el gesto da puntos del
   * lienzo y en 3D se guardan en coordenadas de cancha (como la referencia). Cada punto se
   * lleva al césped que se ve ahí. Antes se guardaban tal cual y se leían como de cancha:
   * la línea aparecía en otro lugar, a veces fuera de la cancha. `null` si un punto no cae
   * sobre el césped.
   */
  private _withFieldPoints(document: AnnotationDocument): AnnotationDocument | null {
    const options = document.options;
    if (document.parentId || !options?.['is3d']?.checked || !FieldLineTypes.includes(document.innerType)) return document;
    const position = options['position'] as { x?: { value?: number }; y?: { value?: number } } | undefined;
    const points = (options['points'] ?? []) as { x: { value: number }; y: { value: number } }[];
    const px = position?.x?.value ?? 0;
    const py = position?.y?.value ?? 0;
    const origin = this.engine.groundPointAtCanvas(px, py);
    const ground = points.map((p) => this.engine.groundPointAtCanvas(px + p.x.value, py + p.y.value));
    if (!origin || ground.some((g) => !g)) return null;
    const next = structuredClone(document);
    next.options!['position'] = { ...(options['position'] ?? {}), x: { value: origin.x }, y: { value: origin.y } };
    next.options!['points'] = ground.map((g, i) => ({ ...points[i], x: { value: g!.x - origin.x }, y: { value: g!.y - origin.y } }));
    return next;
  }

  /** Convierte el radio dibujado en pantalla a metros normalizados de cancha. */
  private _withFieldGestureSize(document: AnnotationDocument, start: { x: number; y: number }, end: { x: number; y: number }): AnnotationDocument {
    if (document.innerType === VideoComponentType.ShapePlanar && document.options?.['is3d']?.checked) return this._withGroundRectangle(document, start, end);
    if (document.innerType === VideoComponentType.Circle && document.options?.['is3d']?.checked && this._hasActiveFieldCalibration()) return this._withGroundCircle(document, start, end);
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

  /** Círculo 3D (el del catálogo): el que cabe en el rectángulo que el arrastre marca sobre el césped. */
  private _withGroundCircle(document: AnnotationDocument, start: { x: number; y: number }, end: { x: number; y: number }): AnnotationDocument {
    const a = this.engine.groundPointAtCanvas(start.x, start.y);
    const b = this.engine.groundPointAtCanvas(end.x, end.y);
    if (!a || !b) return document;
    const next = structuredClone(document);
    const options = next.options!;
    options['position'] = { ...options['position'], x: { value: (a.x + b.x) / 2 }, y: { value: (a.y + b.y) / 2 } };
    options['radius'] = { x: { value: Math.max(Math.abs(b.x - a.x) / 2, 0.001) }, y: { value: Math.max(Math.abs(b.y - a.y) / 2, 0.001) } };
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
      // Dónde está el dibujo en el mundo al empezar (en 3D, sobre el césped; si sigue a un
      // jugador, sus pies más el desplazamiento): desde ahí se mide lo que se mueve.
      const dragged = this._drawing.getRenderer(this._drag._id, this._drag.innerType);
      this._dragAnchor = dragged ? dragged.rootGroupObject.getWorldPosition(new THREE.Vector3()) : null;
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
      const point = next.options!['points'][this._pointIndex];
      const from = renderer.rootGroupObject.localToWorld(new THREE.Vector3(point.x.value, point.y.value, point.z?.value ?? 0));
      const onField = !!next.options!['is3d']?.checked && this._hasActiveFieldCalibration();
      const moved = onField ? this._movedOnGround(from, event.delta.x, event.delta.y) : { x: from.x + event.delta.x, y: from.y + event.delta.y };
      if (moved) {
        const local = renderer.rootGroupObject.worldToLocal(new THREE.Vector3(moved.x, moved.y, from.z));
        point.x.value = local.x;
        point.y.value = local.y;
      }
    } else {
      const delta = this._dragDelta(original, event.delta.x, event.delta.y);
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
      next = this._translateForDrag(original, event.delta.x, event.delta.y);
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
      const is3d = !!line.options?.['is3d']?.checked;
      const start = this._gesturePoint(event.world.x - event.delta.x, event.world.y - event.delta.y, is3d);
      if (!start) return true;
      this._lineDraw = { source: structuredClone(line), start: parent ? parent.worldToLocal(start) : start, parent, is3d };
    }
    const draw = this._lineDraw;
    if (!draw) return false;
    if (event.kind === 'cancel') {
      this._lineDraw = null;
      this._preview(draw.source);
      return true;
    }
    if (event.kind !== 'drag' && event.kind !== 'dragend') return true;
    const end = this._gesturePoint(event.world.x, event.world.y, draw.is3d);
    if (!end) return true;
    if (draw.parent) draw.parent.worldToLocal(end);
    const next = structuredClone(draw.source);
    const z = next.options!['position']?.z ?? { value: 0 };
    next.options!['position'] = { x: { value: draw.start.x }, y: { value: draw.start.y }, z };
    next.options!['points'] = [{ x: { value: 0 }, y: { value: 0 } }, { x: { value: end.x - draw.start.x }, y: { value: end.y - draw.start.y } }];
    this._preview(next);
    if (event.kind === 'dragend') {
      this._lineDraw = null;
      // El largo mínimo se mide en pantalla (en 3D las unidades son de cancha).
      const moved = Math.hypot(event.delta.x, event.delta.y) >= 0.01 || Math.hypot(end.x - draw.start.x, end.y - draw.start.y) >= (draw.is3d ? 0.002 : 0.01);
      if (moved) this._saveAnnotation(next);
      else this._preview(draw.source);
    }
    return true;
  }

  /**
   * Punto del gesto en el mundo del dibujo: en 2D, el del lienzo; en 3D, el punto del
   * césped que se ve ahí (como la referencia, las líneas 3D guardan coordenadas de
   * cancha). `null` si en 3D el punto no cae sobre el césped.
   */
  private _gesturePoint(x: number, y: number, is3d: boolean): THREE.Vector3 | null {
    if (!is3d) return new THREE.Vector3(x, y, 0);
    const ground = this.engine.groundPointAtCanvas(x, y);
    return ground ? new THREE.Vector3(ground.x, ground.y, 0) : null;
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
        this._preview(this._withFieldPoints(polygonFromPoints(this._polygon.source, this._polygon.points)), this._polygon.source._id);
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
      const next = this._withFieldPosition(placeAt(source, event.world), true);
      if (!next) {
        this._rejectFieldDrawing(source._id);
        return;
      }
      this._preview(next);
      this._saveAnnotation(next, true);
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
      const shaped = this._withFieldPoints(this._withFieldGestureSize(
        shapeFromGesture(this._creation.source, this._creation.start, event.world, this._creation.path, event.kind === 'dragend'),
        this._creation.start,
        event.world,
      ));
      const next = shaped ? this._withFieldPosition(shaped, true) : null;
      this._preview(next, this._creation.source._id);
      if (event.kind === 'dragend') {
        const id = this._creation.source._id;
        this._creation = null;
        if (!next) {
          this._rejectFieldDrawing(id);
          return;
        }
        this._saveAnnotation(next, true);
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
    this._playerTracks = source ? new PlayerTracksOverlay(source, this._context.createTextMesh ?? createTroikaText, () => {
      this.engine.markRenderAsDirty();
      this.engine.render();
    }) : null;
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
    this._trackingMetricCache.clear();
    this._reloadTrackingTrails();
    this._reloadRadarTracks();
    this.engine.markUpdateAsDirty();
    this.engine.update(this._playback.timeCode);
    this.engine.render();
  }

  /** Jugadores disponibles para el radar, conservando equipo, dorsal y orden estable. */
  private _radarTracks(): readonly import('./fields/field-radar.renderer').RadarTrack[] {
    const mediaId = this._videoRenderers[0]?.media?.id ?? null;
    const source = this._playerPositionSource;
    if (!mediaId || !source?.players) return [];
    return source.players(mediaId).map((player, order) => {
      const name = source.playerName?.(mediaId, player.id) ?? '';
      const number = Number(name.match(/\d+/)?.[0] ?? player.id);
      return {
        trackId: String(player.id),
        teamIndex: player.role === 'team0' ? 0 : player.role === 'team1' ? 1 : 2,
        number: Number.isFinite(number) ? number : player.id,
        order,
      };
    });
  }

  /**
   * Con un manejador, un clic sobre la caja de un jugador lo elige (anclar el dibujo
   * seleccionado) y un clic sobre el video donde no hay caja ni dibujo da ese punto de la
   * imagen (0..1) para crear un jugador ahí (como `addTrackByCoords` de la referencia).
   */
  setPlayerPick(handler: ((pick: PlayerPick) => void) | null, keepSelection = false): void {
    this._playerPick = handler;
    // Como los triángulos de la referencia: el clic sobre la caja de un jugador no cambia la selección.
    this.input.clickInterceptor = handler
      ? (clientX, clientY) => {
          if (!this._playerPick) return false;
          // Uniendo jugadores, tocar al lado también vale; si no, ese clic sirve para crear a uno sin detectar.
          const trackId = this.playerTrackAt(clientX, clientY, keepSelection);
          if (trackId !== null) {
            this._playerPick({ trackId });
            return true;
          }
          // Sobre otro dibujo: se selecciona como siempre, salvo que se estén uniendo jugadores (sería un clic fallado).
          if (!keepSelection && this.input.pick(clientX, clientY)) return false;
          const uv = this.videoUvAt(clientX, clientY);
          if (!uv) return false;
          this._playerPick({ u: uv[0], v: uv[1] });
          return true;
        }
      : null;
  }

  /**
   * El cuadro llega un poco después de saltar en el tiempo. Los dibujos que siguen a un jugador ya
   * se habían colocado con el cuadro anterior y, en pausa, se quedaban corridos hasta mover la aguja.
   */
  private _followShownFrame(): void {
    const shown = this._videoRenderers[0]?.displayedSeconds ?? null;
    if (shown === this._shownSeconds) return;
    this._shownSeconds = shown;
    this.engine.markUpdateAsDirty();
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
    const seconds = video.displayedSeconds ?? element.currentTime;
    const box = source.boxOf(mediaId, seconds, id);
    if (!box) return null;
    const near = BodyHeightOffsets.map((offset) => source.boxOf!(mediaId, seconds + offset, id)).filter((b) => b !== null);
    const share = [box, ...near].reduce((sum, b) => sum + (b.v2 - b.v1), 0) / (near.length + 1) / Math.max(box.v2 - box.v1, 1e-9);
    mesh.updateWorldMatrix(true, false);
    const at = (u: number, v: number) => new THREE.Vector3(u - 0.5, v - 0.5, 0).applyMatrix4(mesh.matrixWorld);
    const cu = (box.u1 + box.u2) / 2;
    const foot = at(cu, box.v2);
    const field = this._fieldCalibrationPlayer;
    const steady = field && steadyFoot(field, (timeMs) => {
      const b = source.boxOf!(mediaId, timeMs / 1000, id);
      return b && { x: ((b.u1 + b.u2) / 2) * field.file.videoWidth, y: b.v2 * field.file.videoHeight };
    }, seconds * 1000);
    const ground = steady ? at(steady.x / field.file.videoWidth, steady.y / field.file.videoHeight) : foot;
    const h = at(cu, box.v1).distanceTo(foot);
    return { x: ground.x, y: ground.y, w: at(box.u1, box.v2).distanceTo(at(box.u2, box.v2)), h, bodyHeight: h * share };
  }

  /** Punto de los pies llevado del tracking de imagen al plano calibrado. */
  private _trackedFieldPoint(mediaId: string, timelineTimeMs: number, trackId: number): { x: number; y: number } | null {
    const source = this._playerPositionSource;
    const player = this._fieldCalibrationPlayer;
    const media = this._bridge.workspaceTimeline?.timeline.medias.find((item) => item.id === mediaId);
    if (!source?.boxOf || !player || !media) return null;
    const videoTimeMs = this._videoTimeMs(timelineTimeMs, media);
    const box = source.boxOf(mediaId, videoTimeMs / 1000, trackId);
    if (!box) return null;
    const point = player.unproject(
      ((box.u1 + box.u2) / 2) * player.file.videoWidth,
      box.v2 * player.file.videoHeight,
      videoTimeMs,
    );
    return point ? { x: point.x / player.file.fieldLengthM, y: point.y / player.file.fieldLengthM } : null;
  }

  private _trackedBallPoint(mediaId: string, timelineTimeMs: number): { x: number; y: number } | null {
    const source = this._playerPositionSource;
    const player = this._fieldCalibrationPlayer;
    const media = this._bridge.workspaceTimeline?.timeline.medias.find((item) => item.id === mediaId);
    if (!source?.ballAt || !player || !media) return null;
    const videoTimeMs = this._videoTimeMs(timelineTimeMs, media);
    const ball = source.ballAt(mediaId, videoTimeMs / 1000);
    if (!ball) return null;
    const point = player.unproject(ball.u * player.file.videoWidth, ball.v * player.file.videoHeight, videoTimeMs);
    return point ? { x: point.x / player.file.fieldLengthM, y: point.y / player.file.fieldLengthM } : null;
  }

  private _fieldDistanceMeters(a: { x: number; y: number }, b: { x: number; y: number }): number | null {
    const length = this._fieldCalibrationPlayer?.file.fieldLengthM;
    if (!length) return null;
    return Math.hypot(a.x - b.x, a.y - b.y) * length;
  }

  /**
   * Velocidad (m/s) como la referencia (TrackHandler.getSpeed): promedio de lo recorrido
   * cuadro a cuadro en ±1 s alrededor del momento, contando sólo pares de cuadros en los
   * que se ve al jugador (no se unen huecos). Se memoriza por cuadro.
   */
  private _playerSpeed(mediaId: string | null, trackId: string, timeMs: number): number | null {
    const id = Number(trackId);
    if (!mediaId || !Number.isFinite(id)) return null;
    const frameMs = 1000 / Math.max(1, this._playback.fps || 25);
    const frame = Math.round(timeMs / frameMs);
    const key = `speed|${mediaId}|${id}|${frame}`;
    if (this._trackingMetricCache.has(key)) return this._trackingMetricCache.get(key) ?? null;
    const window = Math.round(1000 / frameMs);
    let total = 0;
    let steps = 0;
    let previous: { x: number; y: number } | null = null;
    for (let f = frame - window; f <= frame + window; f++) {
      const point = this._trackedFieldPoint(mediaId, f * frameMs, id);
      if (point && previous) {
        total += this._fieldDistanceMeters(previous, point) ?? 0;
        steps += 1;
      }
      previous = point;
    }
    const value = steps ? total / steps / (frameMs / 1000) : null;
    if (this._trackingMetricCache.size > 2000) this._trackingMetricCache.clear();
    this._trackingMetricCache.set(key, value);
    return value;
  }

  private _playerDistance(mediaId: string | null, fromTrackId: string, toTrackId: string, timeMs: number): number | null {
    const fromId = Number(fromTrackId);
    const toId = Number(toTrackId);
    if (!mediaId || !Number.isFinite(fromId) || !Number.isFinite(toId)) return null;
    const from = this._trackedFieldPoint(mediaId, timeMs, fromId);
    const to = this._trackedFieldPoint(mediaId, timeMs, toId);
    return from && to ? this._fieldDistanceMeters(from, to) : null;
  }

  /** Integra la trayectoria sin atravesar pérdidas; se memoriza por décimas de segundo. */
  private _playerDistanceCovered(mediaId: string | null, trackId: string, startMs: number, endMs: number): number | null {
    const id = Number(trackId);
    if (!mediaId || !Number.isFinite(id) || endMs < startMs) return null;
    const bucketEnd = Math.max(startMs, Math.floor(endMs / 100) * 100);
    const key = `${mediaId}|${id}|${Math.round(startMs)}|${bucketEnd}`;
    if (this._trackingMetricCache.has(key)) return this._trackingMetricCache.get(key) ?? null;
    const step = Math.max(40, Math.ceil(Math.max(1, bucketEnd - startMs) / 1500));
    let previous: { x: number; y: number } | null = null;
    let total = 0;
    let samples = 0;
    for (let at = startMs; at <= bucketEnd; at += step) {
      const point = this._trackedFieldPoint(mediaId, at, id);
      if (!point) {
        previous = null;
        continue;
      }
      if (previous) total += this._fieldDistanceMeters(previous, point) ?? 0;
      previous = point;
      samples += 1;
    }
    const value = samples ? total : null;
    if (this._trackingMetricCache.size > 2000) this._trackingMetricCache.clear();
    this._trackingMetricCache.set(key, value);
    return value;
  }

  /** Recorrido del primer jugador asignado al dibujo, con una muestra por cada cuadro. */
  private _trackedTrail(rendererId: string, mediaId: string | null, start: number, end: number): readonly TrailSample[] | null {
    if (!mediaId || !(end >= start)) return null;
    const item = this._annotations.get(trackCopySource(rendererId));
    const ids = item?.options?.['trackIds']?.values;
    // Cada copia dibuja el recorrido de su jugador.
    const id = Number(ids?.[trackCopyIndex(rendererId)] ?? ids?.[0]);
    if (!Number.isFinite(id)) return null;
    // Como la referencia (BaseTrailRenderer + getAverageFieldPosition): un punto por cuadro,
    // promedio de 200 ms alrededor, y sólo cuadros en los que se detectó al jugador (los
    // rellenados por el seguimiento no cuentan).
    const frameMs = 1000 / Math.max(1, this._playback.fps || 25);
    const half = Math.max(1, Math.round(TrailAverageMs / 2 / frameMs));
    const samples: TrailSample[] = [];
    // Alinear al reloj de cuadros evita acumular error flotante. Antes se aumentaba el paso
    // para no superar unas 1.500 muestras: en clips largos se saltaban cuadros y la estela
    // podía cortar curvas o avanzar a destiempo.
    const firstFrame = Math.ceil((start - 1e-6) / frameMs);
    const lastFrame = Math.floor((end + 1e-6) / frameMs);
    const pointCache = new Map<number, { x: number; y: number } | null>();
    const pointAtFrame = (frame: number): { x: number; y: number } | null => {
      if (!pointCache.has(frame)) pointCache.set(frame, this._detectedFieldPoint(mediaId, frame * frameMs, id));
      return pointCache.get(frame) ?? null;
    };
    for (let frame = firstFrame; frame <= lastFrame; frame++) {
      const center = pointAtFrame(frame);
      if (!center) continue;
      let sx = 0;
      let sy = 0;
      let n = 0;
      for (let k = -half; k <= half; k++) {
        const p = k === 0 ? center : pointAtFrame(frame + k);
        if (!p) continue;
        sx += p.x;
        sy += p.y;
        n += 1;
      }
      samples.push({ time: frame * frameMs, x: sx / n, y: sy / n, z: 0 });
    }
    return samples.length ? samples : null;
  }

  /** Punto de la cancha del jugador sólo si en ese cuadro fue detectado (no relleno). */
  private _detectedFieldPoint(mediaId: string, timelineTimeMs: number, trackId: number): { x: number; y: number } | null {
    const source = this._playerPositionSource;
    const media = this._bridge.workspaceTimeline?.timeline.medias.find((m) => m.id === mediaId);
    if (!source?.boxOf || !media) return null;
    const box = source.boxOf(mediaId, this._videoTimeMs(timelineTimeMs, media) / 1000, trackId);
    if (!box || box.interpolated) return null;
    return this._trackedFieldPoint(mediaId, timelineTimeMs, trackId);
  }

  /** Extremos de un equipo en el plano calibrado para fuera de juego y tamaño. */
  private _teamBounds(mediaId: string | null, team: 0 | 1, time: number): TeamBounds | null {
    return teamBoundsOf(this._teamPlayers(mediaId, team, time) ?? []);
  }

  private _teamPlayers(mediaId: string | null, team: 0 | 1, time: number): readonly { id: number; x: number; y: number }[] | null {
    const source = this._playerPositionSource;
    if (!mediaId || !source?.players) return null;
    const role = team === 0 ? 'team0' : 'team1';
    return source.players(mediaId)
      .filter((player) => player.role === role)
      .map((player) => {
        const point = this._trackedFieldPoint(mediaId, time, player.id);
        return point ? { id: player.id, ...point } : null;
      })
      .filter((point): point is { id: number; x: number; y: number } => !!point);
  }

  /** Punto de la imagen del video (0..1) bajo ese punto de la pantalla, o null si cae fuera. */
  videoUvAt(clientX: number, clientY: number): [number, number] | null {
    const world = this.input.worldPoint(clientX, clientY);
    const uv = world ? (this._videoRenderers[0]?.canvasToUv(world.x, world.y) ?? null) : null;
    return uv && uv[0] >= 0 && uv[0] <= 1 && uv[1] >= 0 && uv[1] <= 1 ? uv : null;
  }

  /** El jugador del tracking cuya caja está bajo ese punto de la pantalla (o null). */
  playerTrackAt(clientX: number, clientY: number, near = false): number | null {
    if (!this._playerTracks) return null;
    const uvAt = (x: number, y: number) => {
      const world = this.input.worldPoint(x, y);
      return world ? (this._videoRenderers[0]?.canvasToUv(world.x, world.y) ?? null) : null;
    };
    const uv = uvAt(clientX, clientY);
    if (!uv) return null;
    // El margen se mide en la pantalla: con zoom, la misma puntería abarca menos vídeo.
    const beside = near ? (uvAt(clientX + PlayerReachPixels, clientY + PlayerReachPixels) ?? uvAt(clientX - PlayerReachPixels, clientY - PlayerReachPixels)) : null;
    return this._playerTracks.trackAt(uv[0], uv[1], beside && { u: Math.abs(beside[0] - uv[0]), v: Math.abs(beside[1] - uv[1]) });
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
    return this._playerTracks.update(video, mediaId, mediaId ? (this._elements.get(mediaId) ?? null) : null, this._chromaKey?.rootGroupObject ?? null);
  }

  /** Marca el punto de anclaje del dibujo seleccionado (donde se ubica y gira). */
  setShowAnchorPoint(show: boolean): void {
    const shown = !!this._anchorMarker;
    this._showAnchorPoint = show;
    this._refreshAnchorMarker();
    if (!shown || this._anchorMarker) return;
    this.engine.markRenderAsDirty();
    this.engine.render();
  }

  get anchorMarker(): THREE.Object3D | null {
    return this._anchorMarker;
  }

  /** Colores del césped a recortar; sin colores no hay chroma key. */
  setChromaKeyColors(colors: readonly ChromaKeyColor[]): void {
    this._chromaColors = colors;
    this._ensureChromaKey();
    this._chromaKey?.setColors(colors);
    this._updatePlayerTracks();
    this._placeFieldGuides();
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

  /** Puntos manuales encima de la imagen del video; van pegados a ella, así que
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
    this._fieldCalibrationMarkers = group;
    this._placeFieldGuides();
    this.engine.markRenderAsDirty('field-calibration-points');
  }

  clearFieldCalibrationPoints(): void {
    this._clearFieldCalibrationPoints();
    this.engine.markRenderAsDirty('field-calibration-points');
  }

  /** Esas imágenes cambiaron en el disco: los dibujos que las usan las cargan otra vez. */
  reloadImages(changed: ReadonlySet<string>): void {
    for (const renderer of this.engine.renderers) if (renderer instanceof BaseObjectRenderer) renderer.reloadImages(changed);
    this.engine.markRenderAsDirty();
  }

  setFieldCalibrationPlayer(player: FieldCalibrationPlayer | null, showOverlay = true): void {
    this._fieldCalibrationPlayer = player;
    this._trackingMetricCache.clear();
    this._showFieldCalibrationOverlay = showOverlay;
    this._fieldCalibrationTime = -1;
    this._reloadTrackingTrails();
    this._updateFieldCalibration();
    this.engine.markRenderAsDirty('field-calibration');
  }

  /**
   * Superficie del media (por id; si no está, por índice como la referencia).
   * La primera vez devuelve null y la lee: al terminar, las superficies se
   * vuelven a dibujar.
   */
  private _surface(mediaId: string, surfaceId: string, index: number): SurfaceFrames | null {
    const media = this._medias.getMedia(mediaId);
    const workspace = this._bridge.workspaceTimeline?.workspace;
    const surfaces = media?.surfaces ?? [];
    if (!media || !workspace || surfaces.length === 0) return null;
    const surface = surfaces.find((s) => s.id === surfaceId) ?? surfaces[index >= 0 && index < surfaces.length ? index : 0];
    if (!surface?.filePath) return null;
    const frameOffset = media.video.videoFirstFrame || 0;
    const identity = `${mediaId}|${surface.id}|`;
    const key = identity + [surface.filePath, surface.dateUpdate, frameOffset].join('|');
    if (this._surfaceHandlers.has(key)) return this._surfaceHandlers.get(key) ?? null;
    if (performance.now() < (this._surfaceRetries.get(key) ?? 0)) return null;
    // Si se volvió a importar, la versión anterior ya no se usa.
    for (const old of this._surfaceHandlers.keys()) if (old.startsWith(identity)) this._surfaceHandlers.delete(old);
    this._surfaceHandlers.set(key, null);
    const loading = this._surfaceLibrary.load(getAbsolutePath(workspace, surface), String(surface.dateUpdate)).then((file) => {
      if (!this._surfaceHandlers.has(key)) return;
      if (!file) {
        this._surfaceHandlers.delete(key);
        this._surfaceRetries.set(key, performance.now() + SurfaceRetryMs);
        return;
      }
      this._surfaceRetries.delete(key);
      this._surfaceHandlers.set(key, new SurfaceHandler(file.header, file.data, frameOffset));
      for (const renderer of this.engine.renderers) if (renderer instanceof SurfaceRenderer) renderer.markUpdateAsDirty();
      this.engine.markRenderAsDirty('surface');
    }).finally(() => this._surfaceLoads.delete(loading));
    this._surfaceLoads.add(loading);
    return null;
  }

  /** Cada superficie puede pesar decenas de MB: solo quedan las de la secuencia abierta. */
  private _clearSurfaces(): void {
    this._surfaceHandlers.clear();
    this._surfaceRetries.clear();
    this._surfaceLoads.clear();
  }

  private _reloadTrackingTrails(): void {
    for (const renderer of this.engine.renderers) if (renderer instanceof TrailRenderer) renderer.reloadSamples();
  }

  /** Reconstruye los iconos cuando cambia el resultado o la identidad de los jugadores. */
  private _reloadRadarTracks(): void {
    for (const renderer of this.engine.renderers) {
      if (renderer instanceof FieldRadarRenderer) renderer.setTrackSource(this._radarTrackSource);
    }
  }

  private _updateFieldCalibration(): void {
    const player = this._fieldCalibrationPlayer;
    const video = this._videoRenderers[0];
    const media = this._bridge.workspaceTimeline?.timeline.medias[0];
    if (!player || !video || !media) {
      this._fieldCameraKey = '';
      this.engine.setCalibrationGap(false);
      this.engine.setCalibratedCamera3d(null);
      this._clearFieldCalibrationOverlay();
      return;
    }
    const timeMs = this._fieldTimeMs(media);
    const frame = player.frameAt(timeMs);
    if (!frame) {
      this._fieldCameraKey = '';
      // Video calibrado, cuadro sin calibración: lo 3D no se dibuja (ver setCalibrationGap).
      this.engine.setCalibrationGap(true);
      this.engine.setCalibratedCamera3d(null);
      this._clearFieldCalibrationOverlay();
      return;
    }
    this.engine.setCalibrationGap(false);
    const projection = player.projectionAt(timeMs);
    const rect = video.getVideoRect();
    // La cámara solo depende del cuadro de calibración, del lugar del video y de la
    // vista 2D: armarla en cada tick (y marcar la escena como cambiada) obligaba a
    // redibujar todo 60 veces por segundo aunque el video estuviera en pausa.
    const view = this.engine.getCamera2d();
    const key = projection && rect
      ? [projection.join(','), rect.x, rect.y, rect.width, rect.height, view.left, view.right, view.top, view.bottom, view.zoom, view.position.x, view.position.y, view.position.z].join('|')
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
        : null,
      (rect && player.opticsAt(timeMs)?.on(rect, player.file.videoHeight)) ?? null);
    }
    if (!this._showFieldCalibrationOverlay) {
      this._clearFieldCalibrationOverlay();
      return;
    }
    if (timeMs === this._fieldCalibrationTime && this._fieldCalibrationOverlay) return;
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
    this._placeFieldGuides();
    this._fieldCalibrationTime = timeMs;
    this.engine.markRenderAsDirty('field-calibration');
  }

  /** Deja las líneas y los puntos de la cancha sobre la imagen, por encima del croma si hay. */
  private _placeFieldGuides(): void {
    const video = this._videoRenderers[0];
    if (!video) return;
    for (const guide of [this._fieldCalibrationOverlay, this._fieldCalibrationMarkers]) {
      if (guide && placeVideoGuide(guide, video.mesh, this._chromaKey?.rootGroupObject ?? null)) this.engine.markRenderAsDirty('field-guides');
    }
  }

  private _clearFieldCalibrationOverlay(): void {
    const overlay = this._fieldCalibrationOverlay;
    if (!overlay) return;
    overlay.removeFromParent();
    overlay.geometry.dispose();
    overlay.material.dispose();
    this._fieldCalibrationOverlay = null;
    this._fieldCalibrationTime = -1;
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
    this._applyVideoVisibility();
  }

  private _refreshAnchorMarker(): void {
    const item = this._selected.length === 1 ? this._annotations.get(this._selected[0]) : null;
    const renderer = item && !this._followsPlayer(item) ? this._drawing.getRenderer(item._id, item.innerType) : null;
    // Un grupo estándar no tiene lugar propio: sus piezas se ubican solas.
    if (!this._showAnchorPoint || !renderer || item?.type === AnnotationType.Group) {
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
   * estándar (sus piezas se eligen y mueven solas) ni a uno de la otra escena, que no
   * la mueve (`detachPieces`). Con `inner`, la pieza misma.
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
      if (!parent || parent.type === AnnotationType.Group || (parent.innerType === VideoComponentType.Group && isOnField(parent) !== isOnField(item))) break;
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
    // Las esquinas calculan en el plano 2D del lienzo. En un dibujo 3D (cubo, Tercios...)
    // quedaban en unidades de cancha: manijas de 1,26 m que tapaban el dibujo, el clic
    // tomaba una y lo redimensionaba con cuentas 2D hasta dejarlo invisible. En 3D se
    // mueve arrastrándolo y el tamaño se cambia en sus ajustes.
    if (!NoCornerTypes.has(item.innerType) && item.type !== AnnotationType.Group && !item.options?.['is3d']?.checked) {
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
      const visible = item.options?.['isVisible']?.checked !== false && isShownAt(item, this._playback.time);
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
    this._clearSurfaces();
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

  /** Muestra u oculta la imagen del vídeo; los dibujos siguen ahí. */
  setVideoVisible(visible: boolean): void {
    if (this._videoVisible === visible) return;
    this._videoVisible = visible;
    this._applyVideoVisibility();
    this.engine.render();
  }
  private _videoVisible = true;

  /** El croma vuelve a pintar trozos del vídeo por encima de los dibujos: va con él. */
  private _applyVideoVisibility(): void {
    for (const renderer of [...this._videoRenderers, this._chromaKey]) if (renderer && renderer.shown !== this._videoVisible) renderer.setVisible(this._videoVisible);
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
    // Al recortar el video, la misma secuencia pasa a otro medio: también se rehace.
    const key = workspaceTimeline ? [workspaceTimeline.workspace.id, timeline?._id, ...(timeline?.medias ?? []).map((media) => media.id)].join('|') : null;
    this.engine.setBackgroundColor(timeline?.backgroundColor ?? '#000000');
    if (key === this._timelineId) {
      this.engine.updateMedias();
      this.engine.render();
      return;
    }
    this._timelineId = key;
    this._clearSurfaces();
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
    this._reloadRadarTracks();
    this._ensureChromaKey();
    this._applyVideoVisibility();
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
    // Son de este video: sin esto pasarían al siguiente.
    this._clearFieldCalibrationPoints();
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
/** Ventana con la que se promedia cada punto de una estela (como la referencia: TimeToCollectOnPlay). */
const TrailAverageMs = 200;

/** Dibujos de un solo punto: con varios jugadores, uno por jugador (los que unen jugadores no se copian). */
const SinglePointTypes: ReadonlySet<string> = new Set([
  VideoComponentType.Ring, VideoComponentType.Halo, VideoComponentType.Radar, VideoComponentType.Shape3d,
  VideoComponentType.ShapePlanar, VideoComponentType.Circle, VideoComponentType.Magnifier, VideoComponentType.Text,
  VideoComponentType.Sprite, VideoComponentType.Trace, VideoComponentType.FutureTrail,
]);

/** El dibujo del que salió una copia (o el mismo id). */
export function trackCopySource(id: string): string {
  const at = id.indexOf(TrackCopySeparator);
  return at < 0 ? id : id.slice(0, at);
}

/** Qué jugador de la lista del dibujo le toca a esa copia (0 = el propio dibujo). */
export function trackCopyIndex(id: string): number {
  const at = id.indexOf(TrackCopySeparator);
  return at < 0 ? 0 : Number(id.slice(at + TrackCopySeparator.length)) || 0;
}

/**
 * Grupos simples con un radar dentro (Radar de Tamaño de Equipo). Como la referencia, el
 * grupo no se dibuja y sus piezas quedan sueltas en la escena: como contenedor 3D arrastraba
 * al radar (que es un panel 2D) al césped, y el radar no encontraba las piezas que muestra
 * adentro. Un grupo oculto se quita con todo lo que cuelga de él.
 */
export function looseRadarGroups(documents: readonly AnnotationDocument[]): { documents: AnnotationDocument[]; loose: ReadonlySet<string> } {
  const withRadar = new Set(documents.filter((item) => item.innerType === VideoComponentType.FieldRadar && item.parentId).map((item) => item.parentId!));
  const groups = documents.filter((item) => withRadar.has(item._id) && item.type === AnnotationType.Group && ownTracks(item).length === 0);
  if (!groups.length) return { documents: [...documents], loose: new Set() };
  const removed = new Set(groups.map((item) => item._id));
  const loose = new Set(groups.filter((item) => optionsOf(item)['isVisible']?.checked !== false).map((item) => item._id));
  const byId = new Map(documents.map((item) => [item._id, item]));
  const inHiddenGroup = (item: AnnotationDocument): boolean => {
    let parentId = item.parentId;
    for (let depth = 0; parentId && depth < 32; depth++) {
      if (removed.has(parentId) && !loose.has(parentId)) return true;
      parentId = byId.get(parentId)?.parentId ?? null;
    }
    return false;
  };
  return { documents: documents.filter((item) => !removed.has(item._id) && !inHiddenGroup(item)), loose };
}

/**
 * El dibujo con sus opciones en el tiempo de su barra. Hay dibujos guardados cuyas opciones se
 * quedaron con la duración de fábrica (1 s): su transición de salida los borraba antes de tiempo.
 */
function withOwnTimes(item: AnnotationDocument, cache: WeakMap<AnnotationDocument, AnnotationDocument>): AnnotationDocument {
  const { startTime, endTime } = optionsOf(item);
  const stale = (typeof startTime === 'number' && startTime !== item.startTime) || (typeof endTime === 'number' && endTime !== item.endTime);
  if (!stale) return item;
  let copy = cache.get(item);
  if (!copy) cache.set(item, copy = { ...item, options: { ...item.options, startTime: item.startTime, endTime: item.endTime } } as AnnotationDocument);
  return copy;
}

type LoosePieceCache = WeakMap<AnnotationDocument, { groups: readonly AnnotationDocument[]; piece: AnnotationDocument }>;

/** Un grupo que sólo reúne piezas: sin giro, escala, transparencia ni transiciones propias. */
function onlyGathers(group: AnnotationDocument): boolean {
  const o = optionsOf(group);
  const zero = (v: any) => ['x', 'y', 'z'].every((axis) => !v?.[axis]?.value);
  return zero(o['is3d']?.checked ? o['rotation3d'] : o['rotation2d'])
    && ['x', 'y', 'z'].every((axis) => (o['scale']?.[axis]?.value ?? 1) === 1)
    && (o['opacity']?.value ?? 1) === 1
    && !['transitionsIn', 'transitionsOut', 'transitionsLoop'].some((key) => o[key]?.values?.length);
}

/** No puede ir dentro del dibujo de más arriba: usa chroma key y ese grupo no, o es de la otra escena. */
function needsOwnRoot(item: AnnotationDocument, root: AnnotationDocument): boolean {
  if (root.type === AnnotationType.Group && optionsOf(item)['isChromaKey']?.checked && !optionsOf(root)['isChromaKey']?.checked) return true;
  const is3d = optionsOf(item)['is3d']?.checked;
  return is3d !== undefined && is3d !== isOnField(root);
}

/** La pieza como raíz: con la posición y el jugador de sus grupos, y sin verse fuera del tiempo de ellos. */
function loosePiece(item: AnnotationDocument, groups: readonly AnnotationDocument[], cache: LoosePieceCache): AnnotationDocument {
  const cached = cache.get(item);
  if (cached && cached.groups.length === groups.length && cached.groups.every((group, i) => group === groups[i])) return cached.piece;
  const { inheritedTrackIds, ...options } = optionsOf(item);
  // Con jugadores propios su lugar ya no dependía del grupo. La posición de un grupo de la otra
  // escena está en otras unidades (pantalla o cancha) y no le sirve.
  const movers = ownTracks(item).length ? [] : groups.filter((group) => isOnField(group) === isOnField(item));
  const position = { ...options['position'] };
  for (const axis of ['x', 'y', 'z']) {
    const value = movers.reduce((sum, group) => sum + (optionsOf(group)['position']?.[axis]?.value ?? 0), position[axis]?.value ?? 0);
    position[axis] = { ...position[axis], value };
  }
  const tracking = inheritedTrackIds?.length ? { isTracking: { ...options['isTracking'], checked: true }, trackIds: { ...options['trackIds'], values: [...inheritedTrackIds] } } : {};
  const startTime = Math.max(item.startTime, ...groups.map((group) => group.startTime));
  const endTime = Math.min(item.endTime, ...groups.map((group) => group.endTime));
  const parentId = groups[groups.length - 1].parentId ?? null;
  const piece = { ...item, parentId, startTime, endTime, options: { ...options, position, ...tracking, startTime, endTime } } as AnnotationDocument;
  cache.set(item, { groups, piece });
  return piece;
}

/**
 * Piezas que no pueden dibujarse dentro de su grupo, porque el motor toma la escena (plana o de
 * cancha) y el orden del dibujo de más arriba:
 * - con chroma key en un grupo que no lo usa (el anillo de «ID + Anillo», las franjas de
 *   «Tercios»): quedaban encima del recorte y tapaban a los jugadores;
 * - de la otra escena (una Zona 14 en un grupo plano): sus metros se leían como pantalla y salía
 *   del césped, encogida en una esquina.
 * Como la referencia, donde los grupos estándar no se dibujan, la pieza pasa a ser raíz en su
 * mismo lugar. También las de un grupo que está dentro de otro.
 */
export function detachPieces(documents: readonly AnnotationDocument[], cache: LoosePieceCache = new WeakMap()): AnnotationDocument[] {
  /** Un dibujo ya resuelto, el que le da la escena y los grupos que hay entre ambos (null si alguno lo transforma). */
  type Place = { item: AnnotationDocument; root: AnnotationDocument; groups: AnnotationDocument[] | null };
  const byId = new Map(documents.map((item) => [item._id, item]));
  const withRadar = new Set(documents.filter((item) => item.innerType === VideoComponentType.FieldRadar).map((item) => item.parentId));
  const opens = (group: AnnotationDocument) => group.innerType === VideoComponentType.Group && !withRadar.has(group._id)
    && optionsOf(group)['isVisible']?.checked !== false && onlyGathers(group);
  const places = new Map<string, Place>();
  const placeOf = (item: AnnotationDocument, depth = 0): Place => {
    const known = places.get(item._id);
    if (known) return known;
    const parent = item.parentId && depth < 32 ? byId.get(item.parentId) : undefined;
    let place: Place = { item, root: item, groups: [] };
    if (parent) {
      const above = placeOf(parent, depth + 1);
      const groups = above.groups && opens(parent) ? [above.item, ...above.groups] : null;
      if (groups && needsOwnRoot(item, above.root)) {
        const piece = loosePiece(item, groups, cache);
        place = { item: piece, root: piece, groups: [] };
      } else place = { item, root: above.root, groups };
    }
    places.set(item._id, place);
    return place;
  };
  return documents.map((item) => placeOf(item).item);
}

/** Dibujos que unen a los jugadores que siguen (no se copian: pasan por todos). */
const JoinerTypes: ReadonlySet<string> = new Set([VideoComponentType.Line, VideoComponentType.Polygon]);

type TrackCopy = AnnotationDocument & { _from?: AnnotationDocument; _track?: string };

const optionsOf = (item: AnnotationDocument) => (item.options ?? {}) as Record<string, any>;
/** De cancha (3D): su posición y sus medidas van en unidades del campo, no de la pantalla. */
const isOnField = (item: AnnotationDocument) => !!optionsOf(item)['is3d']?.checked;
const ownTracks = (item: AnnotationDocument): string[] => (optionsOf(item)['isTracking']?.checked ? (optionsOf(item)['trackIds']?.values ?? []) : []);

/**
 * Como la referencia (object-tracking: un objeto por jugador, y los jugadores de un grupo
 * pasan a sus piezas):
 * - un dibujo de un punto (o una estela) con varios jugadores sigue al primero y se copia, con
 *   los mismos ajustes y lo que cuelga de él (el texto de un rótulo), para cada jugador más;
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
    const pieces = subtree(item);
    ids.forEach((trackId, k) => {
      const id = k === 0 ? item._id : `${item._id}${TrackCopySeparator}${k}`;
      const doc = variant(item, k === 0 ? `${id}${TrackCopySeparator}0` : id, id, item.parentId, { trackIds: { ...options['trackIds'], values: [trackId] } });
      if (k === 0) {
        replaced.set(item._id, doc);
        return;
      }
      extra.push(doc);
      // Lo que cuelga va con su copia: sin esto los rótulos de los demás jugadores salían sin texto.
      for (const piece of pieces) {
        const pieceId = `${piece._id}${TrackCopySeparator}${k}`;
        extra.push(variant(piece, pieceId, pieceId, `${piece.parentId}${TrackCopySeparator}${k}`, {}));
      }
    });
  }
  const out = documents.map((item) => replaced.get(item._id) ?? item);
  out.push(...extra);
  for (const id of [...cache.keys()]) if (!used.has(id)) cache.delete(id);
  return out;
}
