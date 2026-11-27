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
import type { BaseObjectRenderer, RenderingContext } from './base-object.renderer';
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
  subscription.add(
    playback.update$.subscribe((event) => {
      accumulated = event.at;
      // Con el tiempo con decimales (reproduciendo) las transiciones van suaves.
      animations?.seek(playback.time, accumulated, state());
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
  private _colorPick: ((color: [number, number, number] | null) => void) | null = null;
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
      getUnits: _options.getUnits,
      getTimelineInfo: () => {
        const timeline = _bridge.workspaceTimeline?.timeline;
        return timeline ? { name: timeline.name, notes: timeline.notes, tags: timeline.tags } : null;
      },
    };
  }

  get context(): RenderingContext {
    return this._context;
  }

  get videoRenderers(): readonly VideoRenderer[] {
    return this._videoRenderers;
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
    this._subscriptions.add(connectPlaybackToEngine(this._playback, this.engine, this.animations, () => this._updateAnnotationVisibility()));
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
    const supported = documents.filter((item) => item.options && this._drawing.hasType(item.innerType));
    const byId = new Map(supported.map((item) => [item._id, item]));
    for (const [id, item] of this._annotations) {
      const next = byId.get(id);
      if (!next || next.innerType !== item.innerType) {
        this._drawing.removeRenderer(id, item.innerType);
        this._annotations.delete(id);
      }
    }
    // Los padres (grupos) antes que sus hijos.
    const depth = (item: AnnotationDocument): number => {
      let d = 0;
      for (let p = item.parentId ? byId.get(item.parentId) : undefined; p && d < 32; p = p.parentId ? byId.get(p.parentId) : undefined) d++;
      return d;
    };
    for (const item of [...supported].sort((a, b) => depth(a) - depth(b))) {
      const previous = this._annotations.get(item._id);
      if (previous !== item) {
        if (previous) this._drawing.updateRenderer(item._id, item.innerType, previous.options as BaseRendererOptions, item.options as BaseRendererOptions);
        else {
          // Lo guardado se dibuja como guardado aunque sus opciones no lo digan (ej. fondos de diapositiva
          // creados antes): si no, el motor lo pone encima de los dibujos, como a lo automático.
          const options = (item.options?.['dataStorageType'] ? item.options : { ...item.options, dataStorageType: item.storageType ?? null }) as BaseRendererOptions;
          this._drawing.addRenderer(item._id, item.innerType, options);
          this._drawing.markAsReady(item._id, item.innerType);
        }
        this._annotations.set(item._id, item);
      }
      const parent = item.parentId ? (byId.get(item.parentId) ?? null) : null;
      this._drawing.setParentId(item._id, item.innerType, parent?._id ?? null, parent?.innerType ?? null);
      this._drawing.updateHierarchy(item._id, item.innerType);
    }
    this._refreshHandles();
    this._refreshAnchorMarker();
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
    this._options.saveAnnotation?.(next);
    this.input.setSelection([next._id]);
    this._finishDrawingTool();
    return true;
  }

  private _finishDrawingTool(): void {
    this._tool = null;
    this._options.onDrawingFinished?.();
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
    const item = event.hit ? this._annotations.get(event.hit.rendererId) : null;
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
    this._preview(next);
    if (event.kind === 'dragend') {
      this._drag = null;
      this._pointIndex = null;
      this._resizeCorner = null;
      this._resize = null;
      if (event.delta.x || event.delta.y) this._options.saveAnnotation?.(next);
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
      if (Math.hypot(end.x - draw.start.x, end.y - draw.start.y) >= 0.01) this._options.saveAnnotation?.(next);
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
      const next = placeAt(source, event.world);
      this._preview(next);
      this._options.saveAnnotation?.(next);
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
      const next = shapeFromGesture(this._creation.source, this._creation.start, event.world, this._creation.path, event.kind === 'dragend');
      this._preview(next);
      if (event.kind === 'dragend') {
        this._creation = null;
        this._options.saveAnnotation?.(next);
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
    const renderer = item ? this._drawing.getRenderer(item._id, item.innerType) : null;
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

  private _refreshHandles(): void {
    this._clearHandles();
    if (!this._options.allowEdition || this._selected.length !== 1) return;
    const item = this._annotations.get(this._selected[0]);
    if (!item || item.options?.['isLocked']?.checked) return;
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
    for (const item of this._annotations.values()) {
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
    this._destroyVideos();
    this._canvasRenderer?.destroy();
    this._canvasRenderer = null;
    this._clipDescription?.destroy();
    this._clipDescription = null;
    this._finishColorPick(null);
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
