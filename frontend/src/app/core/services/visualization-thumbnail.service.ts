import { Injectable, signal } from '@angular/core';
import type { TimelineMedia } from '../models/database/media.model';
import type { SurfaceFrames } from './rendering/effects/surface.renderer';
import * as THREE from 'three';
import { TimeCode } from '../classes/time-code.class';
import type { BaseRendererOptions } from '../factories/rendering/base-renderer-options.factory';
import { RendererAnimationEngine } from './rendering/animations/renderer-animation-engine';
import type { RenderingContext } from './rendering/base-object.renderer';
import { createDefaultRenderingController } from './rendering/controllers/default-controllers';
import { loadAnimatedFrames, loadStaticTexture } from './rendering/media/image-loading';
import { AppAssetPrefix } from './rendering/playback-canvas.controller';
import { RenderEngine } from './rendering/render-engine';
import { RenderingCanvasType } from './rendering/rendering.model';
import type { TrackingOverlaySource } from './rendering/effects/tracking-overlays.renderers';
import { SamplePitch } from './rendering/media/sample-pitch';
import { createTroikaText, prepareFont } from './rendering/text/text-mesh';
import { builtinItemOptions, type VisualizationPreset } from './visualization.service';
import type { BuiltinPresetItem } from './visualization-catalog';

/** Tamaño de las miniaturas (16:9, como el lienzo). */
export const ThumbnailWidth = 320;
export const ThumbnailHeight = 180;
const Aspect = ThumbnailWidth / ThumbnailHeight;
/** Se dibuja pasado este tiempo, con las animaciones de entrada terminadas. */
const SnapshotTime = 1500;
/** Espera para que carguen textos e imágenes antes de sacar la foto. */
const SettleMs = 350;
/** Focos: cuánto se aleja la cámara y cuánto sube (en altos del aro) para ver la columna. */
const HaloZoomOut = 5;
const HaloLift = 1.5;
/**
 * Inclinacion de las incluidas en la miniatura. En el video se dibujan
 * inclinadas 75° (como la referencia); sus miniaturas son fotos con la camara
 * mas baja, asi que aqui se ven a 64° (anillos, radar, segmentos...).
 */
const PresetTilt = 1.309;
const ThumbnailTilt = 1.12;
/** Lo que va fijo en la cancha se mira mas desde arriba (como las fotos de la referencia). */
const PitchTilt = 0.6;
/** Lo que se dibuja sobre el video: su miniatura lleva la cancha de muestra de fondo. */
const OverVideoTypes = new Set(['magnifier', 'dragger']);
/** Margen alrededor del contenido de las incluidas. */
const ThumbnailMargin = 1.2;

/**
 * Miniaturas de las visualizaciones: cada una se dibuja en un lienzo oculto
 * (un solo contexto WebGL, una por vez) y se guarda como imagen en memoria.
 * Se piden a medida que se ven en el panel.
 */
@Injectable({ providedIn: 'root' })
export class VisualizationThumbnailService {
  private readonly _images = signal<ReadonlyMap<string, string>>(new Map());
  private readonly _queue: VisualizationPreset[] = [];
  private readonly _queued = new Map<string, VisualizationPreset>();
  private _running = false;
  private _canvas: HTMLCanvasElement | null = null;
  private _engine: RenderEngine | null = null;
  private _failed = false;

  /** Miniaturas listas (id del preset → imagen PNG en data URL). */
  readonly images = this._images.asReadonly();

  /** Pide la miniatura (si no está ni está pedida). */
  request(preset: VisualizationPreset): void {
    if (this._failed || this._images().has(preset.id) || this._queued.has(preset.id)) return;
    this._queued.set(preset.id, preset);
    const enqueue = () => {
      if (this._failed || this._queued.get(preset.id) !== preset) return;
      this._queue.push(preset);
      void this._run();
    };
    // No ocupar el único lienzo de miniaturas mientras se prepara una fuente.
    const fonts = preset.items.filter(item => item.options['fontFamily']);
    if (!fonts.length) return enqueue();
    void Promise.all(fonts.map(({ options }) =>
      prepareFont(options['fontFamily'].selected, options['fontTypeface']?.selected).catch(() => undefined)
    )).then(enqueue);
  }

  /** Al cambiar de categoría, terminar antes las miniaturas de la página nueva. */
  prioritize(page: readonly VisualizationPreset[]): void {
    const positions = new Map(page.map((preset, index) => [preset.id, index]));
    for (const preset of page) this.request(preset);
    this._queue.sort((a, b) => (positions.get(a.id) ?? page.length) - (positions.get(b.id) ?? page.length));
  }

  /** Vuelve a dibujar (ej. un preset propio que cambió). */
  invalidate(id: string): void {
    const next = new Map(this._images());
    next.delete(id);
    this._images.set(next);
    this._queued.delete(id);
    const index = this._queue.findIndex(preset => preset.id === id);
    if (index >= 0) this._queue.splice(index, 1);
  }

  private async _run(): Promise<void> {
    if (this._running) return;
    this._running = true;
    try {
      while (this._queue.length) {
        const preset = this._queue.shift()!;
        const image = await this._render(preset).catch((error) => {
          console.warn(`No se pudo dibujar la miniatura de '${preset.name}'`, error);
          return null;
        });
        if (this._queued.get(preset.id) === preset) {
          this._queued.delete(preset.id);
          if (image) this._images.set(new Map(this._images()).set(preset.id, image));
        }
        // Deja respirar a la interfaz entre una y otra.
        await new Promise((r) => setTimeout(r, 16));
      }
    } finally {
      this._running = false;
    }
  }

  private _ensureEngine(): RenderEngine | null {
    if (this._engine) return this._engine;
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = ThumbnailWidth;
    canvas.height = ThumbnailHeight;
    const engine = new RenderEngine({
      centerOnMedia: true,
      // Se guarda el dibujo para poder leerlo después de dibujar.
      gpuRendererFactory: (c) => {
        const context = c.getContext('webgl2', { preserveDrawingBuffer: true }) as WebGL2RenderingContext | null;
        return context ? new THREE.WebGLRenderer({ canvas: c, context, antialias: true }) : null;
      },
    });
    if (!engine.setup(canvas)) {
      this._failed = true;
      return null;
    }
    // Fondo negro, como las miniaturas de la referencia.
    engine.setBackgroundColor('#000000');
    this._canvas = canvas;
    this._engine = engine;
    return engine;
  }

  private async _render(preset: VisualizationPreset): Promise<string | null> {
    const engine = this._ensureEngine();
    if (!engine || !this._canvas) return null;
    const animations = new RendererAnimationEngine();
    const builtin = 'builtin' in preset;
    // Un preset propio puede acabar antes de 1,5 s. Muestrear dentro de su primer dibujo visible.
    const first = builtin ? undefined : preset.items.filter(item => item.innerType !== 'group' && item.duration > 0)
      .sort((a, b) => a.offset - b.offset)[0];
    const sample = first ? Math.floor(first.offset + Math.min(SnapshotTime, first.duration / 2)) : SnapshotTime;
    const timeCode = new TimeCode({ timeCode: new Date(sample), frameRate: 25 });
    const context: RenderingContext = {
      renderEngine: engine,
      animationEngine: animations,
      canvasType: RenderingCanvasType.Annotation,
      allowEdition: false,
      timeCode,
      // Una «Superficie» sale de los datos del usuario: se muestra con unos de ejemplo.
      getMedia: (id) => (id === SampleSurfaceMedia.id ? SampleSurfaceMedia : null),
      surfaceSource: { getSurface: () => SampleSurface },
      createTextMesh: createTroikaText,
      loadImageTexture: async (path) => (path.startsWith(AppAssetPrefix) ? loadStaticTexture(path.slice(AppAssetPrefix.length)) : null),
      loadImageFrames: async (path) => (path.startsWith(AppAssetPrefix) ? loadAnimatedFrames(path.slice(AppAssetPrefix.length), path) : null),
      // Las que necesitan seguimiento (tamaño de equipo, fuera de juego, rastro) se muestran con datos de muestra.
      trackingSource: SampleTracking,
      // «Distancia» y «Velocidad» se muestran con un número de ejemplo.
      noMeasureText: '0.0',
    };
    const rendering = createDefaultRenderingController();
    rendering.setup(context);
    const keys = new Map(preset.items.map((item, i) => [item.key, `thumb|${i}`]));
    // La lupa y el arrastrador trabajan sobre el video: se les da la cancha de muestra.
    const pitch = builtin && preset.items.some((item) => OverVideoTypes.has(item.innerType)) ? new SamplePitch(Aspect) : null;
    if (pitch) (engine as { getImageMediaRenderer: unknown }).getImageMediaRenderer = () => pitch;
    // Con un radar que muestra las anotaciones 3D sólo adentro («radar-only»), esas piezas
    // necesitan la cancha calibrada: la miniatura (2D, sin cancha) muestra sólo el radar.
    const radarOnly = builtin && preset.items.some((item) => item.innerType === 'field-radar' && item.options['visibility3dAnnotations']?.selected === 'radar-only');
    try {
      for (const item of preset.items) {
        if (!rendering.hasType(item.innerType)) continue;
        if (radarOnly && item.options['is3dLocked']?.checked) continue;
        // Las incluidas se arman igual que al insertarlas (centradas y en 2D, sin cancha calibrada).
        const parent = item.parentKey ? (preset.items.find((p) => p.key === item.parentKey) as BuiltinPresetItem | undefined) : undefined;
        const options = (builtin
          ? builtinItemOptions(item as BuiltinPresetItem, parent, false, { x: Aspect / 2, y: 0.5 }, true)!
          : structuredClone(item.options)) as BaseRendererOptions & Record<string, any>;
        if (builtin) withSampleShape(item.innerType, options);
        if (item.innerType === 'surface') options['mediaId'] = SampleSurfaceMedia.id;
        const isSpotlight = (preset as { categories?: readonly string[] }).categories?.includes('spotlight-vizs');
        if (builtin && item.options['is3d']?.checked && item.options['is3dLocked']?.checked && options['rotation3d']) {
          // Lo que va fijo en la cancha (tamaño de equipo, fuera de juego, rastro) se gira como en 3D
          // y sólo la raíz se inclina, como si la cámara mirara la cancha.
          options['rotation2d'] = structuredClone(options['rotation3d']);
          if (!item.parentKey) options['rotation2d'].x.value = PitchTilt;
        } else if (builtin && !isSpotlight && Math.abs((options['rotation2d']?.x?.value ?? 0) - PresetTilt) < 1e-3) {
          options['rotation2d'].x.value = ThumbnailTilt;
        }
        // Las incluidas duran 1 s al insertarse: en la miniatura se estiran para que la foto
        // caiga con la entrada terminada y antes de la salida.
        Object.assign(options, builtin ? { startTime: 0, endTime: SnapshotTime * 2 } : { startTime: item.offset, endTime: item.offset + item.duration });
        const id = keys.get(item.key)!;
        rendering.addRenderer(id, item.innerType, options);
        rendering.markAsReady(id, item.innerType);
      }
      for (const item of preset.items) {
        const parent = item.parentKey ? preset.items.find((p) => p.key === item.parentKey) : null;
        const skipped = (i: typeof item) => radarOnly && !!i.options['is3dLocked']?.checked;
        if (parent && !skipped(item) && !skipped(parent) && rendering.hasType(item.innerType) && rendering.hasType(parent.innerType)) {
          rendering.setParentId(keys.get(item.key)!, item.innerType, keys.get(parent.key)!, parent.innerType);
          rendering.updateHierarchy(keys.get(item.key)!, item.innerType);
        }
      }
      if (pitch) engine.scenes[0]?.add(pitch.mesh);
      animations.seek(sample, 0, { isPlaying: false, isSeeking: false, frameDuration: 40 });
      engine.seek(timeCode);
      if (preset.items.some(({ innerType, options }) => innerType === 'text' || innerType === 'sprite' || options['image']?.path)) {
        await new Promise(r => setTimeout(r, SettleMs));
      }
      engine.update(timeCode);
      // Encuadre sobre el contenido (un anillo chico se ve grande, una zona de cancha entera).
      engine.fitCamera2dToScene();
      // Los focos se ven como en la referencia: el aro abajo y la columna de luz subiendo.
      // (Sólo la categoría Focos: los anillos con resplandor se encuadran normal.)
      if (builtin && (preset as { categories?: readonly string[] }).categories?.includes('spotlight-vizs')) {
        const zoom = engine.getCamera2dZoom();
        const center = engine.getCamera2dCenter();
        const height = engine.getCamera2dSize().y / zoom;
        engine.setCamera2dSettings({ x: center.x, y: center.y - height * HaloLift }, zoom / HaloZoomOut, engine.lockScaleOnResize);
      } else if (builtin) {
        // Un poco de margen alrededor, como las miniaturas de la referencia.
        engine.setCamera2dSettings({ ...engine.getCamera2dCenter() }, engine.getCamera2dZoom() / ThumbnailMargin, engine.lockScaleOnResize);
      }
      engine.markRenderAsDirty();
      engine.render();
      return this._canvas.toDataURL('image/png');
    } finally {
      if (pitch) {
        pitch.dispose();
        delete (engine as { getImageMediaRenderer?: unknown }).getImageMediaRenderer;
      }
      rendering.tearDown();
      animations.clear();
      engine.resetZoom();
      engine.setCamera2dSettings({ x: Aspect / 2, y: 0.5 }, 1, engine.lockScaleOnResize);
    }
  }
}

/**
 * Las visualizaciones de dibujo vienen sin forma (se dibujan con el ratón):
 * en la miniatura se les da una de muestra, del tamaño en que la referencia
 * las muestra (líneas horizontales hacia la derecha, desde el anillo si lo hay).
 */
function withSampleShape(type: string, options: Record<string, any>): void {
  const v2 = (x: number, y: number) => ({ x: { value: x }, y: { value: y } });
  const points = (options['points'] ?? []) as { x: { value: number }; y: { value: number } }[];
  // Las piezas de tamaño de equipo y fuera de juego toman su forma de los datos.
  if (options['metadata']?.type) return;
  if (type === 'line' && points.length === 2 && points[0].x.value === points[1].x.value && points[0].y.value === points[1].y.value) {
    options['points'] = [v2(0, 0), v2(SampleLineLength, 0)];
  } else if (type === 'polygon' && points.length < 3) {
    // La referencia lo muestra cerrado (al dibujarlo se cierra tocando el primer punto).
    const r = SampleLineLength * 0.7;
    options['points'] = [v2(0, -r), v2(r, 0), v2(0, r), v2(-r, 0)];
    options['closed'] = { checked: true };
  } else if (type === 'dragger' && options['startPoint']?.x.value === options['endPoint']?.x.value && options['startPoint']?.y.value === options['endPoint']?.y.value) {
    // Lleva al jugador del centro de la cancha de muestra un poco a la derecha.
    const v3 = (x: number, y: number) => ({ x: { value: x }, y: { value: y }, z: { value: 0 } });
    options['startPoint'] = v3(Aspect / 2, 0.5);
    options['endPoint'] = v3(Aspect / 2 + 0.3, 0.5);
  } else if (type === 'shape-planar' && !options['size']?.x?.value && !options['size']?.y?.value) {
    // Rectángulo dibujado con el ratón: uno de muestra, apaisado.
    options['size'] = { x: { value: SampleLineLength * 2 }, y: { value: SampleLineLength } };
  } else if (type === 'circle' && !options['radius']?.x?.value && !options['radius']?.y?.value) {
    options['radius'] = { x: { value: SampleLineLength * 0.6 }, y: { value: SampleLineLength * 0.6 } };
  } else if (type === 'freehand' && points.length < 2) {
    options['points'] = Array.from({ length: 24 }, (_, i) => v2((i / 23) * SampleLineLength * 1.4, Math.sin((i / 23) * Math.PI * 2) * SampleLineLength * 0.2));
  }
}

/** Largo de las líneas de muestra (la punta de flecha y los guiones miden lo mismo que en la referencia). */
const SampleLineLength = 0.16;

/** Zonas de dos equipos, como un control del campo. */
const SampleSurface: SurfaceFrames = (() => {
  const [width, height] = [42, 27];
  const bump = (x: number, y: number, cx: number, cy: number, size: number) => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / size);
  const data = Float32Array.from({ length: width * height }, (_, i) => {
    const [x, y] = [(i % width) / (width - 1), Math.floor(i / width) / (height - 1)];
    return Math.min(1, Math.max(0, 0.5 + 0.5 * (bump(x, y, 0.72, 0.35, 0.05) + bump(x, y, 0.55, 0.8, 0.02) - bump(x, y, 0.28, 0.55, 0.06) - bump(x, y, 0.45, 0.15, 0.02))));
  });
  return { header: { width, height }, isValid: () => true, getFrameData: () => data };
})();
const SampleSurfaceMedia = { id: 'surface-sample', video: { fps: 25, fromTime: 0 } } as TimelineMedia;

/**
 * Datos de seguimiento de muestra para las miniaturas (las de la referencia son
 * fotos de un partido con seguimiento): dos equipos de unos 25 × 13 m y un
 * jugador que avanza en curva.
 */
const SampleTracking: TrackingOverlaySource = {
  getTeamBounds: (_mediaId, team) =>
    team === 0 ? { left: -0.175, right: 0.175, bottom: -0.084, top: 0.084 } : { left: -0.126, right: 0.21, bottom: -0.088, top: 0.094 },
  getFieldHeight: () => 0.6,
  // Cada unidad de la cancha de muestra mide 71,4 m: los equipos miden unos 25 × 13 m.
  getFieldLength: () => 100 / 1.4,
  getTrail: (_rendererId, _mediaId, start, end) =>
    Array.from({ length: 31 }, (_, i) => {
      const t = i / 30;
      return { time: start + t * (end - start), x: -0.1 + 0.2 * t, y: 0.035 * Math.sin(Math.PI * 1.5 * t) };
    }),
};
