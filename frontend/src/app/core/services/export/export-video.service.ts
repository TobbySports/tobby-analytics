import { Injectable, computed, inject, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { filter, take } from 'rxjs';
import { ExportStatus } from '../../models/export/base-export.model';
import { generateObjectId } from '../../utils/object-id.utils';
import { LocalStorageService } from '../local-storage/local-storage.service';
import type { ExportVideoSettings } from '../local-storage/settings-local-storages';
import { MediaSourceService } from '../playback/media-source.service';
import { AnnotationEditorService } from '../rendering/annotation-editor.service';
import { CanvasService } from '../canvas.service';
import { frameCount, layersBlockedBy, layersRequest, renderTimelineFrames } from './export-frame-renderer';
import { linkPoses } from './link-clip';
import { annotationsInRange } from './plain-frames';
import { FixAndExportAgain, requireAnalysis } from './required-analysis';
import { FrameSocketSender, type FrameSocketInfo } from './frame-socket-sender';
import type { ExportFrameFormat } from './export-frame-renderer';

/**
 * Los cuadros con dibujos se convierten a YUV 4:2:0 en la GPU: 2,7 veces menos bytes
 * por la GPU, el socket y FFmpeg. `rgba` es el camino anterior (por si hiciera falta volver).
 */
const ExportFrameFormatUsed: ExportFrameFormat = 'yuv420p';
import { ExportLayers, planExport, timelineRange, type ExportFilePlan, type ExportItem } from './export-video.utils';
import { MediaProcessService } from './media-process.service';
import type { AnnotationDocument } from '../database/annotation-database';
import type { WorkspaceInfo } from '../../utils/workspace.utils';
import { NotificationType } from '../../components/notifications-center/notification-center.model';
import { NotificationsCenterService, classifyDiskError } from '../notifications-center.service';
import { AutomatedTrackingDataService } from '../automated-tracking-data.service';
import { FieldTrackingService } from '../field-tracking.service';
import { FrameSourceClient, type FrameSourceInfo } from './frame-source-client';
import { describeStages, emptyStages, type ExportStages } from './export-stages';

/** Un archivo que se está exportando (o ya se exportó). */
export interface ExportJob {
  id: string;
  name: string;
  outputPath: string;
  status: ExportStatus;
  /** 0..1 */
  progress: number;
  /** Qué está haciendo ahora ("Dibujando 120/500"…). */
  detail: string;
  message: string | null;
  createdAt: number;
  timelines: number;
  /** Secuencias y tramos que produjeron el archivo; opcional para historiales antiguos. */
  origins?: readonly ExportJobOrigin[];
  /** Cuánto tardó (s) y en qué se fue el tiempo («dibujar 45 % · …»). */
  seconds?: number;
  stages?: string;
  transport?: 'shared' | 'socket' | 'ipc' | 'layers' | 'link';
  /** Por qué se usó el motor habitual (o la CPU) aunque se pidió el rápido. */
  fallback?: string;
  gpuProfile?: import('./export-frame-renderer').GpuProfile;
}

export interface ExportJobOrigin {
  workspaceId: string;
  timelineId: string;
  name: string;
  start: number;
  end: number;
}

/** Una forma de hacer la exportación. */
export interface ExportAttempt {
  /** Por capas: Rust pone los dibujos sobre el video. */
  fast: boolean;
  /** Codificar con la tarjeta gráfica. */
  hardware: boolean;
}

/** En qué orden se intenta: lo pedido, el motor habitual y, si la tarjeta no codifica, la CPU. */
export function exportAttempts(fast: boolean, hardware: boolean): ExportAttempt[] {
  return [...(fast ? [{ fast: true, hardware }] : []), { fast: false, hardware },
    ...(hardware ? [{ fast, hardware: false }] : []),
    ...(fast && hardware ? [{ fast: false, hardware: false }] : [])];
}

const EncoderError = /nvenc|qsv|_amf|\bamf\b|mfx|cuda|encoder|codificador/i;

/** Si vale la pena repetir de esa otra forma: con el disco lleno o sin permiso saldría igual. */
export function worthRetrying(error: string, failed: ExportAttempt, next: ExportAttempt): boolean {
  if (error.includes(FixAndExportAgain) || classifyDiskError(error) || /ya existe|no existe el video|no such file|os error 3\b/i.test(error)) return false;
  const encoder = EncoderError.test(error);
  return failed.hardware && !next.hardware ? encoder : !encoder && failed.fast && !next.fast;
}

/** Exportación pedida (un plan por archivo) con los ajustes congelados. */
interface QueuedExport {
  job: ExportJob;
  plan: ExportFilePlan;
  settings: ExportVideoSettings;
}

/** Cuántos trabajos terminados se guardan en el historial. */
const HistoryLimit = 50;

/**
 * Exportar timelines a video. Arma un archivo por timeline (o uno con todos),
 * los pone en cola y los hace de a uno con FFmpeg: "solo video" recorta los
 * archivos originales; "video y dibujos" dibuja cada cuadro como el lienzo.
 */
@Injectable({ providedIn: 'root' })
export class ExportVideoService {
  private readonly _storage = inject(LocalStorageService);
  private readonly _processes = inject(MediaProcessService);
  private readonly _sources = inject(MediaSourceService);
  private readonly _editor = inject(AnnotationEditorService);
  private readonly _playerTracking = inject(AutomatedTrackingDataService);
  private readonly _fieldTracking = inject(FieldTrackingService);
  private readonly _canvas = inject(CanvasService);
  private readonly _notifications = inject(NotificationsCenterService);
  private readonly _jobs = signal<readonly ExportJob[]>([]);
  private readonly _queue: QueuedExport[] = [];
  private readonly _canceled = new Set<string>();
  private _running = false;
  private _historyLoaded = false;

  constructor() {
    // El historial se lee cuando el almacenamiento terminó de cargar.
    this._storage.ready$.pipe(filter(Boolean), take(1)).subscribe(() => this._loadHistory());
  }

  /** Trabajos, del más nuevo al más viejo. */
  readonly jobs = this._jobs.asReadonly();
  /**
   * Secuencias que otro panel pide dejar elegidas en Exportar (el organizador:
   * «Exportar como vídeo»). Exportar las toma y lo vuelve a `null`.
   */
  readonly requestedTimelineIds = signal<readonly string[] | null>(null);
  /**
   * Eventos de codificación pedidos para exportar (como «Exportar como vídeo» de
   * la referencia): tramos de una secuencia que no se guardan en el organizador.
   */
  readonly requestedEventItems = signal<{ title: string; items: readonly ExportItem[] } | null>(null);
  readonly hasActive = computed(() => this.jobs().some((job) => job.status === ExportStatus.Pending || job.status === ExportStatus.Running));

  /** Qué archivos saldrían (para mostrarlo antes de exportar). */
  plan(items: readonly ExportItem[], settings: ExportVideoSettings, singleName?: string): ExportFilePlan[] {
    return planExport(settings, this._withPauses(items), settings.location.path || '.', singleName);
  }

  /** Revisa todas las entradas y destinos antes de ocupar la cola. */
  async validate(items: readonly ExportItem[], settings: ExportVideoSettings, singleName?: string): Promise<string[]> {
    const plans = this.plan(items, settings, singleName);
    if (!plans.length) return ['No hay ninguna secuencia con video exportable.'];
    const issues: string[] = [];
    const inputs = [...new Set(plans.flatMap((plan) => plan.segments.map((segment) => segment.path)))];
    await Promise.all(inputs.map(async (path) => {
      try {
        const probe = await invoke<{ hasVideo?: boolean }>('probe_media', { path });
        if (probe && probe.hasVideo === false) issues.push(`«${path}» no contiene video.`);
      } catch (error) {
        issues.push(`No se puede leer «${path}»: ${String(error)}`);
      }
    }));
    await Promise.all(plans.map(async (plan) => {
      if (await invoke<boolean>('path_exists', { path: plan.outputPath }).catch(() => false)) {
        issues.push(`Ya existe el archivo de salida «${plan.outputPath}». Elige otro nombre o carpeta.`);
      }
    }));
    return issues;
  }

  /** Cada secuencia con sus pausas (el video exportado se congela en ellas). */
  private _withPauses(items: readonly ExportItem[]): ExportItem[] {
    return items.map((item) => ({ ...item, pauses: item.pauses ?? this._editor.sequencePauses({ workspace: item.workspace as WorkspaceInfo, timeline: item.timeline }) }));
  }

  /** Pone en cola la exportación de esos timelines. Devuelve los trabajos creados. */
  export(items: readonly ExportItem[], settings: ExportVideoSettings, singleName?: string): ExportJob[] {
    if (!settings.location.path) throw new Error('Elige la carpeta donde guardar los videos');
    const plans = planExport(settings, this._withPauses(items), settings.location.path, singleName);
    if (!plans.length) throw new Error('Ninguna de las secuencias elegidas tiene video');
    const frozen = structuredClone(settings);
    const jobs = plans.map((plan): ExportJob => ({
      id: generateObjectId(),
      name: plan.name,
      outputPath: plan.outputPath,
      status: ExportStatus.Pending,
      progress: 0,
      detail: 'En cola',
      message: null,
      createdAt: Date.now(),
      timelines: plan.items.length,
      origins: plan.items.map((item) => {
        const range = timelineRange(item.timeline);
        return { workspaceId: item.workspace.id, timelineId: item.sourceTimelineId ?? item.timeline._id, name: item.timeline.name || 'Sin nombre', ...range };
      }),
    }));
    this._jobs.update((list) => [...[...jobs].reverse(), ...list]);
    plans.forEach((plan, i) => this._queue.push({ job: jobs[i], plan, settings: frozen }));
    this._saveHistory();
    void this._run();
    return jobs;
  }

  async cancel(id: string): Promise<void> {
    const queued = this._queue.findIndex((q) => q.job.id === id);
    if (queued >= 0) {
      this._queue.splice(queued, 1);
      this._update(id, { status: ExportStatus.Canceled, detail: 'Cancelado' });
      return;
    }
    this._canceled.add(id);
    await this._processes.cancel(id).catch(() => false);
  }

  /** Quita del historial lo que ya terminó. */
  clearFinished(): void {
    this._jobs.update((list) => list.filter((job) => job.status === ExportStatus.Pending || job.status === ExportStatus.Running));
    this._saveHistory();
  }

  /** Quita un trabajo inactivo concreto del historial. */
  remove(id: string): void {
    if (this._jobs().some((job) => job.id === id && (job.status === ExportStatus.Pending || job.status === ExportStatus.Running))) return;
    this._jobs.update((list) => list.filter((job) => job.id !== id));
    this._saveHistory();
  }

  /** Abre la carpeta del archivo exportado. */
  openFolder(job: Pick<ExportJob, 'outputPath'>): Promise<void> {
    const path = job.outputPath;
    const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
    return invoke('open_folder', { path: cut > 0 ? path.slice(0, cut) : path });
  }

  private async _run(): Promise<void> {
    if (this._running) return;
    this._running = true;
    try {
      while (this._queue.length) {
        const next = this._queue.shift()!;
        await this._exportOne(next);
      }
    } finally {
      this._running = false;
    }
  }

  private async _exportOne({ job, plan, settings }: QueuedExport): Promise<void> {
    const id = job.id;
    const frames = settings.layers.selected !== ExportLayers.Video;
    this._update(id, { status: ExportStatus.Running, detail: frames ? 'Preparando el dibujo' : 'Codificando', progress: 0 });
    const reasons: string[] = [];
    try {
      const tries = exportAttempts(frames && !!settings.nativeClip?.checked, settings.videoHardwareAcceleration.checked);
      const exportStarted = performance.now();
      for (const [i, attempt] of tries.entries()) {
        const stages = emptyStages();
        const result = await this._attempt(job, plan, settings, attempt, stages, (reason) => { if (!reasons.includes(reason)) reasons.push(reason); });
        if (this._canceled.has(id)) {
          this._update(id, { status: ExportStatus.Canceled, detail: 'Cancelado', message: null });
          return;
        }
        if (!result.error) {
          const seconds = (performance.now() - exportStarted) / 1000;
          if (stages.frames) console.info(`Exportación de «${job.name}»: ${seconds.toFixed(1)} s`, stages);
          this._update(id, { status: ExportStatus.Finished, progress: 1, detail: 'Listo', message: null, outputPath: result.outputPath, seconds, stages: describeStages(stages), ...(reasons.length ? { fallback: reasons.join('; ') } : {}) });
          return;
        }
        const next = tries.slice(i + 1).find((candidate) => worthRetrying(result.error!, attempt, candidate));
        if (!next) {
          this._update(id, { status: ExportStatus.Error, detail: 'Error', message: result.error });
          return;
        }
        // Lo que venga entre medio no serviría: se deja solo el elegido.
        tries.splice(i + 1, tries.indexOf(next) - i - 1);
        console.warn('La exportación se repite de otra forma', result.error);
        reasons.push(next.hardware === attempt.hardware ? `el motor rápido falló (${result.error})` : `el codificador de la tarjeta gráfica falló y se usó la CPU (${result.error})`);
        this._update(id, { progress: 0, detail: next.hardware === attempt.hardware ? 'Repitiendo con el motor habitual' : 'Repitiendo con la CPU', message: null });
      }
    } catch (error) {
      await this._processes.cancel(id).catch(() => false);
      const canceled = this._canceled.has(id);
      this._update(id, { status: canceled ? ExportStatus.Canceled : ExportStatus.Error, detail: canceled ? 'Cancelado' : 'Error', message: canceled ? null : String(error) });
    } finally {
      this._canceled.delete(id);
      this._saveHistory();
      this._notifyResult(id);
    }
  }

  /** Una pasada completa. Devuelve el error, si lo hubo, sin darlo por definitivo. */
  private async _attempt(job: ExportJob, plan: ExportFilePlan, settings: ExportVideoSettings, attempt: ExportAttempt, stages: ExportStages, onFullFrames: (reason: string) => void): Promise<{ error?: string; outputPath: string }> {
    const id = job.id;
    if (this._canceled.has(id)) return { outputPath: plan.outputPath };
    const frames = settings.layers.selected !== ExportLayers.Video;
    const request = {
      id,
      outputPath: plan.outputPath,
      segments: plan.segments,
      width: plan.width,
      height: plan.height,
      fps: plan.fps,
      codec: settings.videoCodec.selected,
      quality: settings.videoQualityType.selected,
      bitrate: settings.videoBitrate.value,
      hardwareAcceleration: attempt.hardware,
      pixelFormat: settings.videoPixelFormat.selected,
      audio: settings.hasAudio.checked,
      audioSampleRate: Math.round((Number(settings.audioSampleRate.selected) || 48) * 1000),
      frames,
      frameFormat: ExportFrameFormatUsed,
    };
    let drawn = 0;
    let drawError: string | undefined;
    const totalFrames = plan.items.reduce((sum, item) => sum + Math.max(1, Math.round(((item.timeline.end - item.timeline.endOffset - item.timeline.start - item.timeline.startOffset) / 1000) * plan.fps)), 0);
    const result = await this._processes.run(
      id,
      async () => {
        const socket = await invoke<FrameSocketInfo | null>('export_video_start', { request });
        if (frames) void this._sendFrames(job, plan, settings, totalFrames, (n) => (drawn = n), (error) => (drawError = error), socket ?? null, stages, attempt.fast ? onFullFrames : undefined);
      },
      (event) => {
        // Con dibujos manda el dibujo (FFmpeg va a la par); sin dibujos, FFmpeg.
        if (!frames) this._update(id, { progress: event.progress, detail: `Codificando ${Math.round(event.progress * 100)} %` });
        else this._update(id, { progress: Math.min(drawn / totalFrames, 0.999) });
      },
    );
    if (result.status === 'finished') return { outputPath: result.outputPath };
    // Si lo que falló fue el codificador, su mensaje explica más que el del canal cortado.
    const error = (result.status === 'error' ? result.message : null) || drawError || 'FFmpeg terminó sin explicar el motivo';
    return { error, outputPath: plan.outputPath };
  }

  /** Dibuja los timelines del archivo, uno tras otro, y le pasa los cuadros a FFmpeg. */
  /** Banco de composición de una secuencia. No cambia el exportador predeterminado. */
  async encodeCanvasClip(workspaceTimeline: import('./export-frame-renderer').FrameRenderOptions['workspaceTimeline'],
                         write: (bytes: Uint8Array) => void, signal: AbortSignal) {
    const { encodeClip } = await import('./canvas-encoder');
    const media = workspaceTimeline.timeline.medias[0];
    if (!media || workspaceTimeline.timeline.medias.length !== 1) throw new Error('Se requiere un único vídeo');
    await this._playerTracking.ensure(workspaceTimeline);
    await this._fieldTracking.ensure(workspaceTimeline);
    return encodeClip({
      workspaceTimeline, annotations: this._editor.items(workspaceTimeline),
      playerPositions: this._playerTracking.sourceOf(workspaceTimeline), fieldCalibration: this._fieldTracking.playerOf(workspaceTimeline),
      getUnits: () => ({ speedUnit: this._canvas.speedUnit(), distanceUnit: this._canvas.distanceUnit() }),
      width: media.video.width, height: media.video.height, fps: workspaceTimeline.timeline.fps,
      resolveFileUrl: path => this._sources.getFileUrl(path), isCanceled: () => signal.aborted,
    }, write);
  }

  private async _sendFrames(job: ExportJob, plan: ExportFilePlan, settings: ExportVideoSettings, totalFrames: number, onDrawn: (frames: number) => void, onError: (message: string) => void, socket: FrameSocketInfo | null = null, stages?: ExportStages, onFullFrames?: (reason: string) => void): Promise<void> {
    const id = job.id;
    let drawn = 0;
    let sender: FrameSocketSender | null = null;
    // Lo que cargue esta exportación se suelta al terminar, salvo lo que esté a la vista.
    const releases: (() => void)[] = [];
    try {
      // Canal local de Rust (rápido y sin retener memoria); sin él, el IPC de antes.
      if (socket) {
        sender = await FrameSocketSender.open(socket);
        if (!onFullFrames && sessionStorage.getItem('tobby.export.shared') === '1') await sender.enableShared(socket);
      }
      this._update(id, { transport: sender ? (sender.shared ? 'shared' : 'socket') : 'ipc' });
      const fast = onFullFrames ? sender : null;
      if (onFullFrames && !fast) onFullFrames('no se abrió el canal local');
      const sendFrame = sender ? (frame: Uint8Array<ArrayBuffer>) => sender!.send(frame) : (frame: Uint8Array<ArrayBuffer>) => invoke<void>('export_video_frame', frame, { headers: { 'x-export-id': id } });
      for (const item of plan.items) {
        const workspaceTimeline = { workspace: item.workspace as WorkspaceInfo, timeline: item.timeline };
        // Un evento exportado no es una secuencia guardada: los dibujos son los de su secuencia.
        const drawingsOf = item.sourceTimelineId ? { ...workspaceTimeline, timeline: { ...item.timeline, _id: item.sourceTimelineId } } : workspaceTimeline;
        // Los dibujos que siguen a jugadores necesitan el tracking de ese video.
        const media = item.timeline.medias[0];
        releases.push(this._playerTracking.hold(media?.id), this._fieldTracking.hold(media?.id));
        const annotations = this._editor.items(drawingsOf);
        const { start, end } = timelineRange(item.timeline);
        const shown = annotationsInRange(annotations, start, end, plan.fps);
        await requireAnalysis(() => this._playerTracking.ensure(workspaceTimeline), shown, 'players', item.timeline.name);
        await requireAnalysis(() => this._fieldTracking.ensure(workspaceTimeline), shown, 'field', item.timeline.name);
        const previous = drawn;
        if (fast && !settings.hasClipDescription.checked) {
          const count = await this._drawLink(fast, item, workspaceTimeline, annotations, plan, (done) => {
            drawn = previous + done;
            onDrawn(drawn);
            this._update(id, { progress: Math.min(drawn / totalFrames, 0.999), detail: `Procesando ${drawn}/${totalFrames}` });
          });
          if (this._canceled.has(id)) return;
          if (count) {
            drawn = previous + count;
            onDrawn(drawn);
            this._update(id, { transport: 'link' });
            continue;
          }
        }
        const profileMode = sessionStorage.getItem('tobby.export.pbo');
        const direct = !!sender?.shared && profileMode === 'direct';
        const gpuProfile = profileMode ? { direct, buffers: 0, frames: 0, submitMs: 0, waitMs: 0, copyMs: 0 } : undefined;
        await renderTimelineFrames({
          acquireShared: direct ? bytes => sender!.acquireShared(bytes) : undefined,
          tripleReadback: profileMode === '3',
          doublePrefetch: sessionStorage.getItem('tobby.export.prefetch') !== '1',
          gpuProfile,
          playerPositions: this._playerTracking.sourceOf(workspaceTimeline),
          fieldCalibration: this._fieldTracking.playerOf(workspaceTimeline),
          // Con el tamaño de salida, Rust entrega el video ya achicado (menos datos por el canal y al subir la textura).
          openFrameSource: async (videoPath, fps) => FrameSourceClient.open(await invoke<FrameSourceInfo>('export_frames_open', { request: { videoPath, fps, maxWidth: plan.width, maxHeight: plan.height, format: 'yuv420p' } })),
          getUnits: () => ({ speedUnit: this._canvas.speedUnit(), distanceUnit: this._canvas.distanceUnit() }),
          workspaceTimeline,
          annotations,
          pauses: item.pauses ?? [],
          width: plan.width,
          height: plan.height,
          fps: plan.fps,
          setLayers: fast ? async (request) => {
            await fast.setLayers(request);
            if (request) this._update(id, { transport: 'layers' });
          } : undefined,
          onFullFrames,
          resolveFileUrl: (path) => this._sources.getFileUrl(path),
          clipDescription: settings.hasClipDescription.checked ? this._canvas.clipDescriptionSettings() : null,
          asynchronousGpuReadback: settings.videoDirectGpuRendering.checked,
          frameFormat: ExportFrameFormatUsed,
          isCanceled: () => this._canceled.has(id),
          sendFrame,
          stages,
          // Los tramos sin dibujos no pasan por la interfaz: Rust los lleva del video a FFmpeg.
          copyVideo: sender ? (path, seconds, frames, onCopied) => sender!.copyVideo(path, seconds, frames, onCopied) : undefined,
          onFrame: (done) => {
            const before = drawn;
            drawn = previous + done;
            onDrawn(drawn);
            if (Math.floor(drawn / 5) !== Math.floor(before / 5) || drawn === totalFrames) this._update(id, { progress: Math.min(drawn / totalFrames, 0.999), detail: `Procesando ${drawn}/${totalFrames}` });
          },
        });
        if (gpuProfile) this._update(id, { gpuProfile });
        if (this._canceled.has(id)) return;
      }
      this._update(id, { detail: 'Terminando el archivo' });
      // Con las capas, Rust confirma al recibirlas: aquí se espera a que estén escritas.
      if (fast) await fast.setLayers(null);
      await sender?.flush();
      await invoke('export_video_finish', { id });
    } catch (error) {
      // Cancelado a mitad de un envío: no es un error (lo cierra quien lanzó la exportación).
      if (this._canceled.has(id)) return;
      // FFmpeg no recibe más cuadros: se corta el proceso y queda el error.
      onError(String(error));
      // Si el que se cayó fue FFmpeg, se le da un momento para que diga por qué: cancelarlo lo taparía.
      if (/dejo de recibir cuadros/.test(String(error))) await new Promise((resolve) => setTimeout(resolve, 1500));
      await this._processes.cancel(id).catch(() => false);
    } finally {
      sender?.close();
      releases.forEach((release) => release());
    }
  }

  /** Un enlace de jugadores lo dibuja Rust entero, sin navegador. `0` si esa secuencia no es solo eso. */
  private async _drawLink(sender: FrameSocketSender, item: ExportItem, target: { workspace: WorkspaceInfo; timeline: ExportItem['timeline'] }, annotations: readonly AnnotationDocument[], plan: ExportFilePlan, onDrawn: (frames: number) => void): Promise<number> {
    const media = item.timeline.medias[0];
    const field = this._fieldTracking.playerOf(target);
    const { start, end } = timelineRange(item.timeline);
    // Lo que está en otros momentos de la secuencia no cuenta.
    const inRange = annotationsInRange(annotations, start, end, plan.fps);
    if (item.pauses?.length || !field || layersBlockedBy({ workspaceTimeline: target, width: plan.width, height: plan.height, frameFormat: ExportFrameFormatUsed }, inRange)) return 0;
    const offset = media.video.fromTime ?? 0;
    const frames = frameCount(end - start, plan.fps);
    const poses = linkPoses({ mediaId: media.id, start, end, offset, frames, fps: plan.fps, width: plan.width, height: plan.height }, inRange, field, this._playerTracking.sourceOf(target));
    if (typeof poses === 'string') return 0;
    await sender.setLayers(null);
    await sender.drawLink({ ...layersRequest(target), seconds: (start + offset) / 1000, frames }, poses, onDrawn);
    return frames;
  }

  /** La exportación corre de fondo: su fin o su error llegan como notificación. */
  private _notifyResult(id: string): void {
    const job = this._jobs().find((current) => current.id === id);
    if (job?.status === ExportStatus.Finished) {
      this._notifications.addNotification({
        type: NotificationType.Info,
        title: 'Exportación terminada',
        description: [job.outputPath],
        buttons: [{ label: 'Abrir carpeta', action: () => void this.openFolder(job), onActionFeedback: { durationMs: 1500 } }],
      });
    } else if (job?.status === ExportStatus.Error) {
      const message = job.message ?? '';
      // Como la referencia: carpeta de destino que ya no está, disco lleno o sin permiso tienen su propio aviso.
      if (/os error 3\b|cannot find the path|no such file or directory|no se puede encontrar la ruta/i.test(message)) this._notifications.notify('videoExport', NotificationType.Error, {}, 'invalidLocation', [job.outputPath]);
      else if (classifyDiskError(message)) this._notifications.notifyError(message, 'videoExport', {}, 'error');
      else this._notifications.addNotification({ type: NotificationType.Error, title: `No se pudo exportar «${job.name}»`, description: job.message ? [job.message] : [] });
    }
  }

  private _update(id: string, changes: Partial<ExportJob>): void {
    this._jobs.update((list) => list.map((job) => (job.id === id ? { ...job, ...changes } : job)));
  }

  private _loadHistory(): void {
    if (this._historyLoaded) return;
    const history = this._storage.exportHistory?.data?.processes;
    if (!history) return;
    this._historyLoaded = true;
    const saved = (history as ExportJob[])
      .filter((job) => job && typeof job.id === 'string')
      // Lo que quedó a medias al cerrar la app ya no sigue.
      .map((job) => (job.status === ExportStatus.Running || job.status === ExportStatus.Pending ? { ...job, status: ExportStatus.Canceled, detail: 'Interrumpido' } : job));
    this._jobs.update((list) => [...list, ...saved.filter((job) => !list.some((j) => j.id === job.id))]);
  }

  private _saveHistory(): void {
    this._storage.exportHistory?.updateProcesses(this._jobs().slice(0, HistoryLimit));
  }
}
