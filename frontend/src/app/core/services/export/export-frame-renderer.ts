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

export interface FrameRenderOptions {
  workspaceTimeline: WorkspaceTimeline;
  annotations: readonly AnnotationDocument[];
  width: number;
  height: number;
  fps: number;
  /** URL de un archivo del disco (video, imágenes). */
  resolveFileUrl(path: string): Promise<string | null>;
  clipDescription?: ClipDescriptionSettings | null;
  /** Recibe cada cuadro RGBA (filas de abajo hacia arriba); vacío = igual al anterior. */
  sendFrame(frame: Uint8Array<ArrayBuffer>): Promise<void>;
  isCanceled(): boolean;
  onFrame?(index: number, total: number): void;
  /** Pausas de la secuencia: ahí se repite el cuadro del video. */
  pauses?: readonly SequencePause[];
  /** Unidades de velocidad y distancia de los ajustes (para los textos con `default-`). */
  getUnits?: PlaybackCanvasOptions['getUnits'];
  /** Usa un Pixel Buffer Object y una valla para no bloquear la interfaz mientras la GPU termina. */
  asynchronousGpuReadback?: boolean;
}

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

/** Lee el framebuffer cuando la GPU terminó, sin esperar bloqueando la interfaz. */
class PixelReader {
  private readonly buffer: WebGLBuffer | null;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly width: number, private readonly height: number, asynchronous = true) {
    this.buffer = asynchronous ? gl.createBuffer() : null;
    if (this.buffer) {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, width * height * 4, gl.STREAM_READ);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    }
  }

  async read(pixels: Uint8Array<ArrayBuffer>): Promise<void> {
    const gl = this.gl;
    if (!this.buffer) {
      gl.readPixels(0, 0, this.width, this.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      await wait(0);
      return;
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    let fence: WebGLSync | null = null;
    try {
      gl.readPixels(0, 0, this.width, this.height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!fence) throw new Error('No se pudo esperar la lectura de la GPU');
      gl.flush();
      const deadline = performance.now() + 10_000;
      while (true) {
        const result = gl.clientWaitSync(fence, 0, 0);
        if (result === gl.ALREADY_SIGNALED || result === gl.CONDITION_SATISFIED) break;
        if (result === gl.WAIT_FAILED || performance.now() > deadline) throw new Error('La GPU no respondió al exportar');
        await wait(1);
      }
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixels);
    } finally {
      if (fence) gl.deleteSync(fence);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    }
  }

  destroy(): void { if (this.buffer) this.gl.deleteBuffer(this.buffer); }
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
  const controller = new PlaybackCanvasController(playback, bridge, medias, {
    canvasType: RenderingCanvasType.Annotation,
    allowEdition: false,
    resolveFileUrl: options.resolveFileUrl,
    getUnits: options.getUnits,
    gpuRendererFactory: (c) => {
      gl = c.getContext('webgl2', { preserveDrawingBuffer: true, antialias: true, alpha: false }) as WebGL2RenderingContext | null;
      return gl ? new THREE.WebGLRenderer({ canvas: c, context: gl, antialias: true }) : null;
    },
  });
  const video = document.createElement('video');
  let reader: PixelReader | null = null;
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
    }
    controller.setAnnotations(options.annotations);
    controller.setChromaKeyColors(((media?.chromaKey?.colors.values ?? []) as ChromaKeyColor[]).slice());
    if (options.clipDescription) {
      controller.setClipDescription(options.clipDescription, { title: timeline.name, notes: timeline.notes, tags: timeline.tags.join(', ') });
    }
    const pixels = new Uint8Array(width * height * 4);
    const context = gl as WebGL2RenderingContext;
    reader = new PixelReader(context, width, height, options.asynchronousGpuReadback !== false);
    for (let i = 0; i < total; i++) {
      if (options.isCanceled()) break;
      const time = start + (i * 1000) / fps;
      if (media) {
        const target = (mediaTimeAt(time, options.pauses ?? []) + from) / 1000;
        if (Math.abs(video.currentTime - target) > 0.0005) {
          video.currentTime = target;
          await once(video, 'seeked', 5000);
        }
        const texture = controller.videoRenderers[0]?.texture;
        if (texture) texture.needsUpdate = true;
      }
      playback.seekTime(time, false, false, true);
      if (i === 0) {
        // Textos e imágenes cargan aparte: se les da tiempo antes del primer cuadro.
        await wait(600);
        playback.seekTime(time, false, false, true);
      }
      controller.engine.render();
      await reader.read(pixels);
      await options.sendFrame(pixels);
      options.onFrame?.(i + 1, total);
    }
    return total;
  } finally {
    reader?.destroy();
    controller.tearDown(true);
    bridge.tearDown();
    playback.tearDown();
    video.removeAttribute('src');
    video.load();
  }
}
