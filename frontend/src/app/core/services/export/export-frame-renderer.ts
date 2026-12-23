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
import type { ChromaKeyColor } from '../rendering/effects/chroma-key.renderer';
import { PlaybackCanvasController, type PlaybackCanvasOptions } from '../rendering/playback-canvas.controller';
import type { ClipDescriptionSettings } from '../local-storage/settings-local-storages';
import { getAbsolutePath } from '../../utils/workspace.utils';
import { timelineRange } from './export-video.utils';
import { plainFrameRuns } from './plain-frames';
import { PendingTexts } from '../rendering/text/text-mesh';
import type { FieldCalibrationPlayer } from '../rendering/binary-data/field-calibration-player';
import { YuvFrameConverter } from './yuv-frame-converter';

export interface FrameRenderOptions {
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
  isCanceled(): boolean;
  onFrame?(index: number, total: number): void;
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

/** Espera a que los textos que cambiaron estén armados (o se rinde pasado `ms`). */
async function textsReady(ms: number): Promise<void> {
  const deadline = performance.now() + ms;
  while (PendingTexts.count > 0 && performance.now() < deadline) await wait(1);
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

/** Una lectura pedida a la GPU que todavía no se copió a la memoria de JS. */
interface PendingRead {
  buffer: WebGLBuffer | null;
  fence: WebGLSync | null;
}

/**
 * Lee el cuadro dibujado sin bloquear la interfaz. En modo asíncrono alterna dos Pixel Buffer
 * Objects: `begin` pide la copia del cuadro N y vuelve enseguida, así se dibuja el N+1
 * mientras la GPU termina, y `finish` copia el N cuando su valla ya está lista (casi
 * siempre sin esperar). En `yuv420p` la GPU convierte el cuadro antes de copiarlo.
 */
class PixelReader {
  private readonly buffers: WebGLBuffer[] = [];
  private next = 0;
  private readonly converter: YuvFrameConverter | null;
  private readonly readWidth: number;
  private readonly readHeight: number;
  private scratch: Uint8Array<ArrayBuffer> | null = null;
  /** Bytes de cada cuadro entregado. */
  readonly frameBytes: number;

  /** `onStateChanged`: tras tocar WebGL directo (three.js debe volver a leer su estado). */
  constructor(private readonly gl: WebGL2RenderingContext, width: number, height: number, asynchronous = true, format: ExportFrameFormat = 'rgba', private readonly onStateChanged: () => void = () => undefined) {
    this.converter = format === 'yuv420p' ? new YuvFrameConverter(gl, width, height) : null;
    this.readWidth = this.converter?.target.width ?? width;
    this.readHeight = this.converter?.target.height ?? height;
    this.frameBytes = this.converter?.frameBytes ?? width * height * 4;
    if (!asynchronous) return;
    for (let i = 0; i < 2; i++) {
      const buffer = gl.createBuffer();
      if (!buffer) break;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, this.readWidth * this.readHeight * 4, gl.STREAM_READ);
      this.buffers.push(buffer);
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    if (this.buffers.length < 2) this.releaseBuffers();
  }

  get asynchronous(): boolean { return this.buffers.length === 2; }

  /** Pide a la GPU la copia del cuadro dibujado; sin PBO no hace nada (lo lee `finish`). */
  begin(): PendingRead {
    const gl = this.gl;
    if (!this.asynchronous) return { buffer: null, fence: null };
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
      const deadline = performance.now() + 10_000;
      while (true) {
        const result = gl.clientWaitSync(read.fence, 0, 0);
        if (result === gl.ALREADY_SIGNALED || result === gl.CONDITION_SATISFIED) break;
        if (result === gl.WAIT_FAILED || performance.now() > deadline) throw new Error('La GPU no respondió al exportar');
        await wait(1);
      }
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, read.buffer);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixels, 0, this.frameBytes);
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
      gl = c.getContext('webgl2', { preserveDrawingBuffer: true, antialias: true, alpha: false }) as WebGL2RenderingContext | null;
      renderer = gl ? new THREE.WebGLRenderer({ canvas: c, context: gl, antialias: true }) : null;
      return renderer;
    },
  });
  const video = document.createElement('video');
  let reader: PixelReader | null = null;
  let frames: import('./frame-source-client').FrameSourceClient | null = null;
  let decoded: { frameAt(seconds: number): Promise<VideoFrame>; close(): void } | null = null;
  let prefetched: { target: number; frame: Promise<Uint8Array<ArrayBuffer>> } | null = null;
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
      decoded = await (options.openWebCodecsSource?.(url) ?? Promise.resolve(null)).catch((error: unknown) => {
        console.warn('Sin WebCodecs para exportar; se usa la fuente de Rust', error);
        return null;
      });
    }
    if (media && !decoded) {
      frames = (await options.openFrameSource?.(getAbsolutePath(workspaceTimeline.workspace, media.video), fps).catch((error) => {
        console.warn('Sin fuente de cuadros de Rust; se usa el video del navegador', error);
        return null;
      })) ?? null;
    }
    controller.setPlayerPositionSource(options.playerPositions ?? null);
    controller.setFieldCalibrationPlayer(options.fieldCalibration ?? null, false);
    controller.setAnnotations(options.annotations);
    controller.setChromaKeyColors(((media?.chromaKey?.colors.values ?? []) as ChromaKeyColor[]).slice());
    if (options.clipDescription) {
      controller.setClipDescription(options.clipDescription, { title: timeline.name, notes: timeline.notes, tags: timeline.tags.join(', ') });
    }
    const context = gl as WebGL2RenderingContext;
    const three = renderer as THREE.WebGLRenderer | null;
    reader = new PixelReader(context, width, height, options.asynchronousGpuReadback !== false, options.frameFormat ?? 'rgba', () => three?.resetState());
    const pixels = new Uint8Array(reader.frameBytes);
    const pixelReader = reader;
    // Con dos PBO, el cuadro N se copia y se envía después de pedir el N+1 a la GPU.
    let pending: { read: PendingRead; index: number } | null = null;
    const deliver = async (done: { read: PendingRead; index: number }) => {
      await pixelReader.finish(done.read, pixels);
      await options.sendFrame(pixels);
      options.onFrame?.(done.index + 1, total);
    };
    // Tramos sin dibujos: FFmpeg pasa el video directo, sin que cada cuadro cruce la GPU.
    const copyVideo = options.copyVideo;
    const canCopy = !!copyVideo && !!media && timeline.medias.length === 1 && !options.clipDescription && options.frameFormat === 'yuv420p' && fillsOutput(media.video, width, height);
    const plain = canCopy ? plainFrameRuns(options.annotations, start, total, fps, options.pauses ?? []) : [];
    let isReady = false;
    let jumped = false;
    try {
      for (let i = 0; i < total; i++) {
        if (options.isCanceled()) break;
        if (plain[0]?.first === i) {
          const run = plain.shift()!;
          if (pending) {
            const last: { read: PendingRead; index: number } = pending;
            pending = null;
            await deliver(last);
          }
          // El cuadro pedido por adelantado ya no se usa; la fuente atiende un pedido a la vez.
          await prefetched?.frame.catch(() => undefined);
          prefetched = null;
          await copyVideo!(getAbsolutePath(workspaceTimeline.workspace, media!.video), (run.mediaTime + from) / 1000, run.count, (copied) => options.onFrame?.(run.first + copied, total));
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
          if (decoded && !sameVideoFrame) {
            // WebCodecs decodifica de corrido por delante: el cuadro exacto ya suele estar listo.
            controller.videoRenderers[0]?.setExternalVideoFrame(await decoded.frameAt(target), target);
          } else if (frames && !sameVideoFrame) {
            // El siguiente se pide ya: Rust lo decodifica mientras este se dibuja y se codifica.
            const frame = await (prefetched?.target === target ? prefetched.frame : frames.frameAt(target));
            prefetched = null;
            if (i + 1 < total && plain[0]?.first !== i + 1) {
              const next = (mediaTimeAt(start + ((i + 1) * 1000) / fps, options.pauses ?? []) + from) / 1000;
              if (next !== target) {
                prefetched = { target: next, frame: frames.frameAt(next) };
                prefetched.frame.catch(() => undefined);
              }
            }
            controller.videoRenderers[0]?.setExternalFrame(frame, frames.width, frames.height, target);
          } else if (!frames && !sameVideoFrame) {
            if (Math.abs(video.currentTime - target) > 0.0005) {
              video.currentTime = target;
              await once(video, 'seeked', 5000);
            }
            const texture = controller.videoRenderers[0]?.texture;
            if (texture) texture.needsUpdate = true;
          }
          shownTarget = target;
        }
        playback.seekTime(time, false, false, true);
        if (!isReady) {
          // Textos e imágenes cargan aparte: se les da tiempo antes del primer cuadro.
          await wait(600);
          playback.seekTime(time, false, false, true);
          isReady = true;
        } else if (jumped) {
          // Tras un tramo pasado directo, los textos que cambian con el tiempo se arman de nuevo.
          await textsReady(600);
          playback.seekTime(time, false, false, true);
        }
        jumped = false;
        controller.engine.render();
        const read = { read: reader.begin(), index: i };
        if (!reader.asynchronous) {
          await deliver(read);
          continue;
        }
        const previous = pending;
        pending = read;
        if (previous) await deliver(previous);
      }
      if (pending && !options.isCanceled()) {
        const last = pending;
        pending = null;
        await deliver(last);
      }
    } finally {
      if (pending) reader.discard(pending.read);
    }
    return total;
  } finally {
    frames?.close();
    decoded?.close();
    reader?.destroy();
    controller.tearDown(true);
    bridge.tearDown();
    playback.tearDown();
    video.removeAttribute('src');
    video.load();
  }
}
