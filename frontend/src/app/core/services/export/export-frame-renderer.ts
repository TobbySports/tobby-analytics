import { FrameSlackMs } from '../playback/media-element-sync.class';
import { mediaTimeAt, type SequencePause } from '../playback/pauses';
import * as THREE from 'three';
import { of } from 'rxjs';
import { MediaType } from '../../models/database/media.model';
import { RenderingCanvasType } from '../rendering/rendering.model';
import type { AnnotationDocument } from '../database/annotation-database';
import { MediaDataPlayerService } from '../media-data-player.service';
import { PlaybackKind, type WorkspaceTimeline } from '../organizer/organizer-bridges';
import { Playback } from '../playback/playback.class';
import { PlaybackTimelineBridge } from '../playback/playback-timeline-bridge.class';
import { MaxChromaKeyColors, type ChromaKeyColor } from '../rendering/effects/chroma-key.renderer';
import { PlaybackCanvasController, type PlaybackCanvasOptions } from '../rendering/playback-canvas.controller';
import type { ClipDescriptionSettings } from '../local-storage/settings-local-storages';
import { getAbsolutePath } from '../../utils/workspace.utils';
import { timelineRange } from './export-video.utils';
import { annotationsInRange, plainFrameRuns } from './plain-frames';
import type { ImageLoads } from '../rendering/media/image-loading';
import { PendingTexts } from '../rendering/text/text-mesh';
import { BaseObjectRenderer } from '../rendering/base-object.renderer';
import type { FieldCalibrationPlayer } from '../rendering/binary-data/field-calibration-player';
import { YuvFrameConverter } from './yuv-frame-converter';
import type { ExportStages } from './export-stages';
import { YuvVideoTexture } from './yuv-video-texture';
import { FrameBufferPool } from './frame-buffer-pool';
import { LayerQueue, LayerReader, type LayerFrame } from './layer-reader';
import type { LayersRequest } from './frame-socket-sender';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';

export interface GpuProfile {
  direct: boolean;
  buffers: number;
  frames: number;
  submitMs: number;
  waitMs: number;
  copyMs: number;
  sourceWaitMs?: number;
  sourceDepth?: number;
}

export interface FrameRenderOptions {
  /** Entrega el lienzo al codificador antes de reutilizarlo, sin leer píxeles en JS. */
  encodeCanvas?(canvas: HTMLCanvasElement, index: number): Promise<void>;
  acquireShared?(bytes: number): Uint8Array<ArrayBuffer>;
  gpuProfile?: GpuProfile;
  tripleReadback?: boolean;
  workspaceTimeline: WorkspaceTimeline;
  annotations: readonly AnnotationDocument[];
  /** Posiciones de los jugadores (dibujos con «Tracking de Jugadores»); sin esto quedan quietos. */
  playerPositions?: import('../rendering/tracking/player-tracks.overlay').PlayerTrackSource | null;
  /** Misma calibración y cámara 3D que utiliza el reproductor. */
  fieldCalibration?: FieldCalibrationPlayer | null;
  width: number;
  height: number;
  fps: number;
  /** URL de un archivo del disco (video, imágenes). */
  resolveFileUrl(path: string): Promise<string | null>;
  clipDescription?: ClipDescriptionSettings | null;
  /** Recibe cada cuadro en `frameFormat` (RGBA de abajo hacia arriba o I420); vacío = igual al anterior. */
  sendFrame(frame: Uint8Array<ArrayBuffer>): Promise<void>;
  /**
   * Pasa cuadros del video directo a FFmpeg (tramos sin ningún dibujo). Sin esto se dibujan todos.
   */
  copyVideo?(path: string, seconds: number, frames: number, onCopied: (frames: number) => void): Promise<void>;
  /**
   * Modo por capas: `sendFrame` lleva solo los dibujos (`LayerReader`) y Rust los pone sobre el
   * video, que no pasa por el navegador. Se llama con el video y su recorte antes del primer
   * cuadro, o con `null` si esta secuencia va con cuadros enteros (`onFullFrames` dice por qué).
   */
  setLayers?(request: LayersRequest | null): Promise<void>;
  onFullFrames?(reason: string): void;
  isCanceled(): boolean;
  onFrame?(index: number, total: number): void;
  /** Se va sumando cuánto toma cada etapa (ms). */
  stages?: ExportStages;
  /** Pausas de la secuencia: ahí se repite el cuadro del video. */
  pauses?: readonly SequencePause[];
  /** Unidades de velocidad y distancia de los ajustes (para los textos con `default-`). */
  getUnits?: PlaybackCanvasOptions['getUnits'];
  /**
   * Abre la fuente de cuadros de Rust para ese video (`export_frames_open`): FFmpeg lo
   * decodifica de corrido y no hace falta mover el `<video>` a cada cuadro (cada salto
   * decodificaba desde el último cuadro clave). Sin esto, o si falla, se usa el `<video>`.
   */
  openFrameSource?(videoPath: string, fps: number): Promise<import('./frame-source-client').FrameSourceClient | null>;
  /**
   * Decodificador WebCodecs del video (por la URL del archivo): si se da y abre, se usa en
   * vez de Rust. No va por defecto: medido el 2026-12-01 (Recording 9, 34 s, Radeon Vega 8)
   * exportó en 115–133 s contra 65–98 s con Rust; subir cada `VideoFrame` del worker
   * ocupaba más el hilo principal que los cuadros RGBA ya achicados de Rust.
   */
  openWebCodecsSource?(url: string): Promise<{ frameAt(seconds: number): Promise<VideoFrame>; close(): void } | null>;
  /** Solo para ensayos. Dos peticiones redujeron la espera de lectura sin mejorar el tiempo total. */
  doublePrefetch?: boolean;
  /** Usa un Pixel Buffer Object y una valla para no bloquear la interfaz mientras la GPU termina. */
  asynchronousGpuReadback?: boolean;
  /**
   * `rgba` (por defecto): filas de abajo hacia arriba, 4 bytes por píxel. `yuv420p`: la GPU
   * convierte a I420 BT.709 (filas de arriba hacia abajo, 1,5 bytes por píxel); debe ser el
   * mismo `frameFormat` que se le pidió a Rust en `export_video_start`.
   */
  frameFormat?: ExportFrameFormat;
}

/** Cómo llegan a FFmpeg los cuadros dibujados (`frame_format` en `export.rs`). */
export type ExportFrameFormat = 'rgba' | 'yuv420p';

/** Espera un evento del elemento (o se rinde pasado `ms`). */
function once(element: HTMLElement, event: string, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      element.removeEventListener(event, done);
      element.removeEventListener('error', failed);
      resolve();
    };
    const failed = () => {
      clearTimeout(timer);
      element.removeEventListener(event, done);
      element.removeEventListener('error', failed);
      reject(new Error(`No se pudo cargar el video durante '${event}'`));
    };
    const timer = setTimeout(() => {
      element.removeEventListener(event, done);
      element.removeEventListener('error', failed);
      reject(new Error(`El video no respondió durante '${event}'`));
    }, ms);
    element.addEventListener(event, done, { once: true });
    element.addEventListener('error', failed, { once: true });
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Con esto empieza el error de una imagen que falta: repetir con otro motor no la encuentra. */
export const MissingImage = 'No se pudo cargar la imagen';

/** Lo que tardan como mucho los textos e imágenes en estar listos antes del primer cuadro. */
const FirstFrameTimeoutMs = 5000;

/** Lo que se espera a una imagen de un dibujo antes de dar la exportación por fallida (como las superficies). */
const ImageTimeoutMs = 15000;

/** Rutas de imagen de los dibujos que se van a ver; los ocultos, o dentro de un grupo oculto, no cuentan. */
export function imagePathsOf(items: readonly AnnotationDocument[]): Set<string> {
  const byId = new Map(items.map((item) => [item._id, item]));
  const hidden = (item: AnnotationDocument): boolean => {
    let current: AnnotationDocument | undefined = item;
    for (let depth = 0; current && depth < 32; depth++) {
      if (current.options?.['isVisible']?.checked === false) return true;
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    return false;
  };
  const paths = new Set<string>();
  const collect = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    for (const [key, inner] of Object.entries(value)) {
      if (key === 'path' && typeof inner === 'string' && inner) paths.add(inner);
      else collect(inner);
    }
  };
  for (const item of items) if (!hidden(item)) collect(item.options);
  return paths;
}

/** Espera las imágenes que hacen falta; si una no carga, lo dice en vez de exportar sin ella. */
export async function requireImages(loads: ImageLoads, paths: ReadonlySet<string>, isCanceled: () => boolean, timeoutMs = ImageTimeoutMs): Promise<void> {
  await waitUntil(() => isCanceled() || !!loads.failed(paths) || !loads.loading(paths), timeoutMs);
  if (isCanceled()) return;
  const path = loads.failed(paths) ?? loads.loading(paths);
  if (path) throw new Error(`${MissingImage} «${path.split(/[\\/]/).pop()}» de un dibujo. Vuelve a elegirla o quita ese dibujo, y exporta otra vez.`);
}

/** Espera hasta que `ready` se cumpla; `false` si se rinde pasado `ms`. */
async function waitUntil(ready: () => boolean, ms: number): Promise<boolean> {
  const deadline = performance.now() + ms;
  while (!ready()) {
    if (performance.now() >= deadline) return false;
    await wait(1);
  }
  return true;
}

/** Espera a que los textos que cambiaron estén armados. */
export class TextWaiter {
  /** Textos que nunca terminaron (fuente rota, otro lienzo): no se vuelven a esperar en cada cuadro. */
  private _stuck = 0;

  get pending(): boolean {
    this._stuck = Math.min(this._stuck, PendingTexts.count);
    return PendingTexts.count > this._stuck;
  }

  async ready(ms: number): Promise<void> {
    if (!(await waitUntil(() => !this.pending, ms))) this._stuck = PendingTexts.count;
  }
}

/**
 * El video, sin girar y con la forma de la salida: lo que FFmpeg entrega al escalarlo es lo
 * mismo que se dibujaría. Si no (bandas negras, video girado), esos cuadros se dibujan.
 */
export function fillsOutput(video: { width: number; height: number; rotation?: number }, width: number, height: number): boolean {
  if (!(video.width > 0 && video.height > 0) || (video.rotation ?? 0) % 360 !== 0) return false;
  const scale = Math.min(width / video.width, height / video.height);
  return Math.abs(video.width * scale - width) < 1 && Math.abs(video.height * scale - height) < 1;
}

/** Dibujos que muestran un trozo del video: necesitan la imagen en el lienzo. */
const VideoReaders: readonly VideoComponentType[] = [VideoComponentType.Magnifier, VideoComponentType.Dragger];

/** El video de la secuencia y su recorte del césped (los mismos límites que `ChromaKeyRenderer`). */
export function layersRequest({ workspace, timeline }: WorkspaceTimeline): LayersRequest {
  const media = timeline.medias[0];
  const chroma = media.chromaKey;
  return {
    path: getAbsolutePath(workspace, media.video),
    grass: ((chroma?.colors?.values ?? []) as ChromaKeyColor[]).slice(0, MaxChromaKeyColors).map((c) => [c.r, c.g, c.b, Math.max(0, c.threshold || 0), Math.max(0.000001, c.smoothing || 0)]),
    blur: chroma?.blurRadius?.value ?? 1,
    resolution: chroma?.resolutionFactor?.value ?? 0.33,
  };
}

/** Por qué una secuencia no puede ir por capas; `null` si puede. */
export function layersBlockedBy(options: Pick<FrameRenderOptions, 'workspaceTimeline' | 'width' | 'height' | 'frameFormat'>, annotations: readonly AnnotationDocument[]): string | null {
  const { medias } = options.workspaceTimeline.timeline;
  const video = medias[0]?.type === MediaType.Video && medias[0].video.filePath ? medias[0].video : null;
  if (medias.length !== 1 || !video) return 'la secuencia no tiene un único video';
  if (options.frameFormat !== 'yuv420p') return 'el formato de los cuadros no es YUV 4:2:0';
  if (!fillsOutput(video, options.width, options.height)) return 'el video lleva bandas o está girado';
  if (annotations.some((item) => VideoReaders.includes(item.innerType))) return 'hay una lupa o un arrastrador, que necesitan la imagen del video';
  return null;
}

/** Una lectura pedida a la GPU que todavía no se copió a la memoria de JS. */
interface PendingRead {
  buffer: WebGLBuffer | null;
  fence: WebGLSync | null;
}

/**
 * Lee el cuadro dibujado sin bloquear la interfaz. En modo asíncrono alterna varios Pixel Buffer
 * Objects: `begin` pide la copia del cuadro N y vuelve enseguida, así se dibuja el N+1
 * mientras la GPU termina, y `finish` copia el N cuando su valla ya está lista (casi
 * siempre sin esperar). En `yuv420p` la GPU convierte el cuadro antes de copiarlo.
 */
class PixelReader {
  // Las lecturas se entregan en serie. Reutilizar los puertos mientras
  // esperamos las vallas evita crear un canal por cada sondeo de la GPU.
  private channel?: MessageChannel;

  private turn(): Promise<void> {
    const { port1, port2 } = this.channel ??= new MessageChannel();
    return new Promise<void>(resolve => {
      port1.onmessage = () => resolve();
      port2.postMessage(0);
    });
  }

  private readonly buffers: WebGLBuffer[] = [];
  private next = 0;
  private readonly converter: YuvFrameConverter | null;
  private readonly readWidth: number;
  private readonly readHeight: number;
  private scratch: Uint8Array<ArrayBuffer> | null = null;
  /** Bytes de cada cuadro entregado. */
  readonly frameBytes: number;

  /** `onStateChanged`: tras tocar WebGL directo (three.js debe volver a leer su estado). */
  constructor(private readonly gl: WebGL2RenderingContext, width: number, height: number, asynchronous = true, format: ExportFrameFormat = 'rgba', private readonly onStateChanged: () => void = () => undefined, triple = false, private readonly profile?: GpuProfile) {
    this.converter = format === 'yuv420p' ? new YuvFrameConverter(gl, width, height) : null;
    // El conversor deja otro programa puesto: si three.js no lo sabe, pierde los datos de su primer dibujo.
    if (this.converter) onStateChanged();
    this.readWidth = this.converter?.target.width ?? width;
    this.readHeight = this.converter?.target.height ?? height;
    this.frameBytes = this.converter?.frameBytes ?? width * height * 4;
    if (!asynchronous) return;
    const count = triple && this.frameBytes <= 1920 * 1080 * 1.5 ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const buffer = gl.createBuffer();
      if (!buffer) break;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, this.readWidth * this.readHeight * 4, gl.STREAM_READ);
      if (i === 2 && gl.getBufferParameter(gl.PIXEL_PACK_BUFFER, gl.BUFFER_SIZE) < this.frameBytes) {
        gl.deleteBuffer(buffer);
        break;
      }
      this.buffers.push(buffer);
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    if (this.buffers.length < 2) this.releaseBuffers();
  }

  get depth(): number { return this.buffers.length; }
  get asynchronous(): boolean { return this.depth >= 2; }

  /** Pide a la GPU la copia del cuadro dibujado; sin PBO no hace nada (lo lee `finish`). */
  begin(): PendingRead {
    const gl = this.gl;
    if (!this.asynchronous) return { buffer: null, fence: null };
    const start = this.profile ? performance.now() : 0;
    const buffer = this.buffers[this.next];
    this.next = (this.next + 1) % this.buffers.length;
    this.converter?.convert();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.readPixels(0, 0, this.readWidth, this.readHeight, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.restore();
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) throw new Error('No se pudo esperar la lectura de la GPU');
    gl.flush();
    if (this.profile) this.profile.submitMs += performance.now() - start;
    return { buffer, fence };
  }

  /** Copia en `pixels` una lectura de `begin` (sin PBO, lee el lienzo ahora). */
  async finish(read: PendingRead, pixels: Uint8Array<ArrayBuffer>): Promise<void> {
    const gl = this.gl;
    if (!read.buffer || !read.fence) {
      if (this.converter) {
        this.converter.convert();
        this.scratch ??= new Uint8Array(this.readWidth * this.readHeight * 4);
        gl.readPixels(0, 0, this.readWidth, this.readHeight, gl.RGBA, gl.UNSIGNED_BYTE, this.scratch);
        this.restore();
        pixels.set(this.scratch.subarray(0, this.frameBytes));
      } else {
        gl.readPixels(0, 0, this.readWidth, this.readHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      }
      await wait(0);
      return;
    }
    try {
      const start = performance.now();
      const deadline = start + 10_000;
      while (true) {
        const result = gl.clientWaitSync(read.fence, 0, 0);
        if (result === gl.ALREADY_SIGNALED || result === gl.CONDITION_SATISFIED) break;
        if (result === gl.WAIT_FAILED || performance.now() > deadline) throw new Error('La GPU no respondió al exportar');
        await this.turn();
      }
      const ready = this.profile ? performance.now() : 0;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, read.buffer);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixels, 0, this.frameBytes);
      if (this.profile) {
        this.profile.waitMs += ready - start;
        this.profile.copyMs += performance.now() - ready;
        this.profile.frames++;
      }
    } finally {
      this.discard(read);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    }
  }

  /** Suelta la valla de una lectura que ya no se va a copiar (cancelado o error). */
  discard(read: PendingRead): void {
    if (read.fence) this.gl.deleteSync(read.fence);
    read.fence = null;
  }

  destroy(): void {
    this.channel?.port1.close();
    this.channel?.port2.close();
    this.releaseBuffers();
    this.converter?.destroy();
  }

  private releaseBuffers(): void {
    this.buffers.forEach((buffer) => this.gl.deleteBuffer(buffer));
    this.buffers.length = 0;
  }

  /** Vuelve al lienzo después de convertir y avisa que se tocó WebGL. */
  private restore(): void {
    if (!this.converter) return;
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    this.onStateChanged();
  }
}

/** Cuántos cuadros tiene el rango a esos cuadros por segundo. */
export function frameCount(durationMs: number, fps: number): number {
  return Math.max(1, Math.round((durationMs / 1000) * fps));
}

/**
 * Dibuja un timeline cuadro por cuadro, igual que el lienzo del reproductor
 * (video, dibujos, chroma key, descripción), en un lienzo oculto del tamaño
 * de salida, y entrega los píxeles de cada cuadro.
 */
export async function renderTimelineFrames(options: FrameRenderOptions): Promise<number> {
  const { workspaceTimeline, width, height, fps } = options;
  const timeline = workspaceTimeline.timeline;
  const { start, end } = timelineRange(timeline);
  const total = frameCount(end - start, fps);
  const inRange = options.pauses?.length ? options.annotations : annotationsInRange(options.annotations, start, end, fps);
  // Una lupa en otro momento de la secuencia no obliga a nada.
  const blocked = options.setLayers ? layersBlockedBy(options, annotationsInRange(options.annotations, start, end, fps)) : 'no se pidió';
  const layered = blocked === null;
  if (options.setLayers && blocked !== null) options.onFullFrames?.(blocked);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  // Un reproductor propio (no se mezcla con los de la pantalla).
  const medias = new MediaDataPlayerService();
  const playback = new Playback(`export|${timeline._id}|${Date.now()}`, PlaybackKind.Annotation);
  const bridge = new PlaybackTimelineBridge(playback, medias);
  let gl: WebGL2RenderingContext | null = null;
  let renderer: THREE.WebGLRenderer | null = null;
  const controller = new PlaybackCanvasController(playback, bridge, medias, {
    canvasType: RenderingCanvasType.Annotation,
    allowEdition: false,
    continuousPlayback: true,
    // Como el video exportado: en las pausas, calibración y tracking quedan en el cuadro congelado.
    pauses: () => options.pauses ?? [],
    resolveFileUrl: options.resolveFileUrl,
    getUnits: options.getUnits,
    gpuRendererFactory: (c) => {
      gl = c.getContext('webgl2', { preserveDrawingBuffer: true, antialias: true, alpha: layered }) as WebGL2RenderingContext | null;
      renderer = gl ? new THREE.WebGLRenderer({ canvas: c, context: gl, antialias: true }) : null;
      return renderer;
    },
  });
  const video = document.createElement('video');
  let reader: PixelReader | null = null;
  let yuv: YuvVideoTexture | null = null;
  let layers: LayerReader | null = null;
  /** Ocupa el lugar del video cuando la imagen la pone Rust. */
  let blank: THREE.DataTexture | null = null;
  let frames: import('./frame-source-client').FrameSourceClient | null = null;
  let decoded: { frameAt(seconds: number): Promise<VideoFrame>; close(): void } | null = null;
  const prefetched: { target: number; frame: Promise<Uint8Array<ArrayBuffer>> }[] = [];
  /** Segundo del video que ya está en la textura (para no repetirlo en las pausas). */
  let shownTarget: number | null = null;
  try {
    bridge.setWorkspaceTimeline(of(workspaceTimeline));
    // Se avanza a mano, cuadro por cuadro: sin reloj propio.
    playback.stopAnimation();
    if (!controller.setup(canvas) || !gl) throw new Error('No se pudo iniciar WebGL para exportar');
    controller.resize(width, height);
    const media = timeline.medias.find((m) => m.type === MediaType.Video && m.video.filePath);
    const from = media?.video.fromTime ?? 0;
    if (media) {
      const url = await options.resolveFileUrl(getAbsolutePath(workspaceTimeline.workspace, media.video));
      if (!url) throw new Error(`No se pudo abrir el video de '${timeline.name}'`);
      video.muted = true;
      video.crossOrigin = 'anonymous';
      video.preload = 'auto';
      video.src = url;
      await once(video, 'loadeddata', 15000);
      if (video.readyState < 2) throw new Error(`No se pudo leer el video de '${timeline.name}'`);
      controller.setMediaElement(media.id, video);
      decoded = layered ? null : await (options.openWebCodecsSource?.(url) ?? Promise.resolve(null)).catch((error: unknown) => {
        if (options.encodeCanvas) throw error;
        console.warn('Sin WebCodecs para exportar; se usa la fuente de Rust', error);
        return null;
      });
    }
    if (media && !decoded && !layered) {
      frames = (await options.openFrameSource?.(getAbsolutePath(workspaceTimeline.workspace, media.video), fps).catch((error) => {
        console.warn('Sin fuente de cuadros de Rust; se usa el video del navegador', error);
        return null;
      })) ?? null;
    }
    controller.setPlayerPositionSource(options.playerPositions ?? null);
    controller.setFieldCalibrationPlayer(options.fieldCalibration ?? null, false);
    controller.setAnnotations(inRange);
    controller.setChromaKeyColors(((media?.chromaKey?.colors.values ?? []) as ChromaKeyColor[]).slice());
    if (options.clipDescription) {
      controller.setClipDescription(options.clipDescription, { title: timeline.name, notes: timeline.notes, tags: timeline.tags.join(', ') });
    }
    const context = gl as WebGL2RenderingContext;
    const three = renderer as THREE.WebGLRenderer | null;
    reader = layered ? null : new PixelReader(context, width, height, !options.encodeCanvas && options.asynchronousGpuReadback !== false, options.encodeCanvas ? 'rgba' : options.frameFormat ?? 'rgba', () => three?.resetState(), options.tripleReadback, options.gpuProfile);
    if (options.gpuProfile && reader) options.gpuProfile.buffers = reader.depth;
    // Reutiliza un anillo pequeño en vez de crear un ArrayBuffer por cuadro.
    // `deliver` espera a que termine el transporte antes de reutilizar el slot.
    const pixelPool = !reader || options.acquireShared || options.encodeCanvas ? null : new FrameBufferPool(reader.frameBytes, 3);
    const pixelReader = reader;
    // Entregar en orden antes de que begin pueda reutilizar el PBO más antiguo.
    const pending: { read: PendingRead; index: number }[] = [];
    const stages = options.stages;
    let mark = performance.now();
    /** Suma a esa etapa lo que pasó desde la marca anterior. */
    const lap = (stage: Exclude<keyof ExportStages, 'frames'> | null) => {
      const now = performance.now();
      if (stages && stage) stages[stage] += now - mark;
      mark = now;
    };
    const deliver = async (done: { read: PendingRead; index: number }) => {
      const pixels = options.acquireShared ? options.acquireShared(pixelReader!.frameBytes) : pixelPool!.acquire();
      await pixelReader!.finish(done.read, pixels);
      lap('read');
      await options.sendFrame(pixels);
      lap('send');
      if (stages) stages.frames++;
      options.onFrame?.(done.index + 1, total);
    };
    // Por capas: cuadros con su mapa pedido y cuadros con sus píxeles pedidos, en orden.
    const located: LayerFrame[] = [];
    const locating: LayerFrame[] = [];
    // En 4K cada capa ocupa 33 MB de la GPU: se lleva un cuadro a la vez.
    const layerDepth = width * height > 1920 * 1088 ? 0 : LayerQueue;
    const advanceLayers = async (keep: number) => {
      while (locating.length > keep) {
        const frame = locating[0];
        await layers!.locate(frame);
        located.push(locating.shift()!);
      }
      while (located.length > keep) {
        const frame = located[0];
        const message = await layers!.message(frame);
        located.shift();
        lap('read');
        await options.sendFrame(message);
        lap('send');
        if (stages) stages.frames++;
        options.onFrame?.(frame.index + 1, total);
      }
    };
    if (options.setLayers) {
      await options.setLayers(layered ? layersRequest(workspaceTimeline) : null);
    }
    if (layered) {
      layers = new LayerReader(context, width, height, () => three?.resetState());
      blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      blank.needsUpdate = true;
      controller.setVideoVisible(false);
      controller.engine.setLayered(true);
    }
    // Tramos sin dibujos: FFmpeg pasa el video directo, sin que cada cuadro cruce la GPU.
    const copyVideo = options.encodeCanvas ? undefined : options.copyVideo;
    const canCopy = !!copyVideo && !!media && timeline.medias.length === 1 && !options.clipDescription && options.frameFormat === 'yuv420p' && fillsOutput(media.video, width, height);
    const plain = canCopy ? plainFrameRuns(options.annotations, start, total, fps, options.pauses ?? []) : [];
    let isReady = false;
    let jumped = false;
    const texts = new TextWaiter();
    /** Una imagen que no terminó de cargar no se vuelve a esperar en cada cuadro. */
    let waitImages = true;
    const imagesReady = () => controller.engine.renderers.every((r) => !(r instanceof BaseObjectRenderer) || !r.isReady || r.areResourcesReady || r.resourcesFailed);
    const needed = imagePathsOf(annotationsInRange(options.annotations, start, end, fps));
    try {
      for (let i = 0; i < total; i++) {
        if (options.isCanceled()) break;
        if (plain[0]?.first === i) {
          const run = plain.shift()!;
          while (pending.length) await deliver(pending.shift()!);
          await advanceLayers(0);
          await Promise.allSettled(prefetched.splice(0).map(p => p.frame));
          await copyVideo!(getAbsolutePath(workspaceTimeline.workspace, media!.video), (run.mediaTime + from) / 1000, run.count, (copied) => options.onFrame?.(run.first + copied, total));
          lap('copy');
          i += run.count - 1;
          jumped = true;
          continue;
        }
        const time = start + (i * 1000) / fps;
        if (media) {
          const target = (mediaTimeAt(time, options.pauses ?? []) + from) / 1000;
          // En una pausa de la secuencia el cuadro del video es el mismo: no se vuelve
          // a pedir a Rust (8 MB por cuadro en 1080p) ni a subir a la GPU.
          const sameVideoFrame = target === shownTarget;
          if (blank) {
            if (!sameVideoFrame) controller.videoRenderers[0]?.setExternalTexture(blank, target);
          } else if (decoded && !sameVideoFrame) {
            // WebCodecs decodifica de corrido por delante: el cuadro exacto ya suele estar listo.
            controller.videoRenderers[0]?.setExternalVideoFrame(await decoded.frameAt(target), target);
          } else if (frames && !sameVideoFrame) {
            // El siguiente se pide ya: Rust lo decodifica mientras este se dibuja y se codifica.
            if (prefetched.length && prefetched[0].target !== target) {
              await Promise.allSettled(prefetched.splice(0).map(p => p.frame));
            }
            const beforeSource = options.gpuProfile ? performance.now() : 0;
            const frame = await (prefetched.shift()?.frame ?? frames.frameAt(target));
            if (options.gpuProfile) {
              const profile = options.gpuProfile;
              profile.sourceWaitMs = (profile.sourceWaitMs ?? 0) + (performance.now() - beforeSource);
            }
            lap('video');
            // Un cuadro adicional hasta 1080p I420. No cruzar pausas ni tramos directos.
            const ahead = options.doublePrefetch && frames.format === 'yuv420p' && frames.width * frames.height <= 1920 * 1080 ? 2 : 1;
            if (options.gpuProfile) options.gpuProfile.sourceDepth = ahead;
            for (let j = i + 1 + prefetched.length; j <= i + ahead && j < total && j < (plain[0]?.first ?? total); j++) {
              const next = (mediaTimeAt(start + (j * 1000) / fps, options.pauses ?? []) + from) / 1000;
              if (next === (prefetched.at(-1)?.target ?? target)) break;
              const request = frames.frameAt(next);
              request.catch(() => undefined);
              prefetched.push({ target: next, frame: request });
            }
            if (frames.format === 'yuv420p' && three) {
              yuv ??= new YuvVideoTexture(three, frames.width, frames.height);
              yuv.update(frame);
              controller.videoRenderers[0]?.setExternalTexture(yuv.texture, target);
            } else {
              controller.videoRenderers[0]?.setExternalFrame(frame, frames.width, frames.height, target);
            }
          } else if (!frames && !sameVideoFrame) {
            // Con la hora justa el navegador puede dar el cuadro anterior.
            const instant = target + FrameSlackMs / 1000;
            if (Math.abs(video.currentTime - instant) > 0.0005) {
              video.currentTime = instant;
              await once(video, 'seeked', 5000);
            }
            const texture = controller.videoRenderers[0]?.texture;
            if (texture) texture.needsUpdate = true;
          }
          shownTarget = target;
        }
        playback.seekTime(time, false, false, true);
        if (controller.surfacesPending) {
          await controller.waitForSurfaces();
          playback.seekTime(time, false, false, true);
        }
        if (!isReady) {
          // Textos e imágenes cargan aparte: se les da tiempo antes del primer cuadro.
          await wait(600);
          // En un disco lento o con fuentes del sistema no alcanzaba y faltaban en los primeros cuadros.
          waitImages = await waitUntil(imagesReady, FirstFrameTimeoutMs);
          await texts.ready(FirstFrameTimeoutMs);
          playback.seekTime(time, false, false, true);
          isReady = true;
          lap(null);
        } else if (jumped || texts.pending || (waitImages && !imagesReady())) {
          // Los textos que cambian con el tiempo (velocidad, distancia, reloj) y los destellos de las
          // transiciones se cargan al aparecer: sin esperarlos, el cuadro salía con el valor anterior
          // o sin el destello.
          waitImages = waitImages && await waitUntil(imagesReady, FirstFrameTimeoutMs);
          await texts.ready(600);
          playback.seekTime(time, false, false, true);
        }
        if (!controller.imageLoads.settled) {
          const waited = !!controller.imageLoads.loading(needed);
          await requireImages(controller.imageLoads, needed, options.isCanceled);
          if (waited) playback.seekTime(time, false, false, true);
        }
        jumped = false;
        if (layers) {
          const frame: LayerFrame = { index: i, seconds: shownTarget!, layers: [] };
          locating.push(frame);
          // Primero lo que va debajo de los jugadores y después lo que va encima.
          for (const above of [false, true]) if (controller.engine.drawLayer(above)) frame.layers.push(layers.capture(above));
          lap('draw');
          await advanceLayers(layerDepth);
          continue;
        }
        controller.engine.render();
        lap('draw');
        if (options.encodeCanvas) {
          await options.encodeCanvas(canvas, i);
          lap('send');
          if (stages) stages.frames++;
          options.onFrame?.(i + 1, total);
          continue;
        }
        const read = { read: reader!.begin(), index: i };
        lap('read');
        if (!reader!.asynchronous) {
          await deliver(read);
          continue;
        }
        pending.push(read);
        if (pending.length >= reader!.depth) await deliver(pending.shift()!);
      }
      while (pending.length && !options.isCanceled()) await deliver(pending.shift()!);
      if (!options.isCanceled()) await advanceLayers(0);
    } finally {
      for (const item of pending) reader?.discard(item.read);
      for (const frame of [...located, ...locating]) layers?.release(frame);
    }
    return total;
  } finally {
    frames?.close();
    decoded?.close();
    reader?.destroy();
    yuv?.dispose();
    layers?.destroy();
    blank?.dispose();
    controller.tearDown(true);
    bridge.tearDown();
    playback.tearDown();
    video.removeAttribute('src');
    video.load();
  }
}
