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
import { renderTimelineFrames } from './export-frame-renderer';
import { FrameSocketSender, type FrameSocketInfo } from './frame-socket-sender';
import type { ExportFrameFormat } from './export-frame-renderer';

/**
 * Los cuadros con dibujos se convierten a YUV 4:2:0 en la GPU: 2,7 veces menos bytes
 * por la GPU, el socket y FFmpeg. `rgba` es el camino anterior (por si hiciera falta volver).
 */
const ExportFrameFormatUsed: ExportFrameFormat = 'yuv420p';
import { ExportLayers, planExport, timelineRange, type ExportFilePlan, type ExportItem } from './export-video.utils';
import { MediaProcessService } from './media-process.service';
import type { WorkspaceInfo } from '../../utils/workspace.utils';
import { NotificationType } from '../../components/notifications-center/notification-center.model';
import { NotificationsCenterService, classifyDiskError } from '../notifications-center.service';
import { AutomatedTrackingDataService } from '../automated-tracking-data.service';
import { FieldTrackingService } from '../field-tracking.service';
import { FrameSourceClient, type FrameSourceInfo } from './frame-source-client';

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
}

export interface ExportJobOrigin {
  workspaceId: string;
  timelineId: string;
  name: string;
  start: number;
  end: number;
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
      hardwareAcceleration: settings.videoHardwareAcceleration.checked,
      pixelFormat: settings.videoPixelFormat.selected,
      audio: settings.hasAudio.checked,
      audioSampleRate: Math.round((Number(settings.audioSampleRate.selected) || 48) * 1000),
      frames,
      frameFormat: ExportFrameFormatUsed,
    };
    this._update(id, { status: ExportStatus.Running, detail: frames ? 'Preparando el dibujo' : 'Codificando', progress: 0 });
    try {
      let drawn = 0;
      const totalFrames = plan.items.reduce((sum, item) => sum + Math.max(1, Math.round(((item.timeline.end - item.timeline.endOffset - item.timeline.start - item.timeline.startOffset) / 1000) * plan.fps)), 0);
      const result = await this._processes.run(
        id,
        async () => {
          const socket = await invoke<FrameSocketInfo | null>('export_video_start', { request });
          if (frames) void this._sendFrames(job, plan, settings, totalFrames, (n) => (drawn = n), socket ?? null);
        },
        (event) => {
          // Con dibujos manda el dibujo (FFmpeg va a la par); sin dibujos, FFmpeg.
          if (!frames) this._update(id, { progress: event.progress, detail: `Codificando ${Math.round(event.progress * 100)} %` });
          else this._update(id, { progress: Math.min(drawn / totalFrames, 0.999) });
        },
      );
      // El dibujado puede fallar y cancelar FFmpeg; conservar ese error útil.
      if (this._jobs().find((current) => current.id === id)?.status === ExportStatus.Error) return;
      if (result.status === 'finished') {
        this._update(id, { status: ExportStatus.Finished, progress: 1, detail: 'Listo', outputPath: result.outputPath });
      } else if (result.status === 'canceled' || this._canceled.has(id)) {
        this._update(id, { status: ExportStatus.Canceled, detail: 'Cancelado' });
      } else {
        this._update(id, { status: ExportStatus.Error, detail: 'Error', message: result.message });
      }
    } catch (error) {
      await this._processes.cancel(id).catch(() => false);
      this._update(id, { status: this._canceled.has(id) ? ExportStatus.Canceled : ExportStatus.Error, detail: this._canceled.has(id) ? 'Cancelado' : 'Error', message: this._canceled.has(id) ? null : String(error) });
    } finally {
      this._canceled.delete(id);
      this._saveHistory();
      this._notifyResult(id);
    }
  }

  /** Dibuja los timelines del archivo, uno tras otro, y le pasa los cuadros a FFmpeg. */
  private async _sendFrames(job: ExportJob, plan: ExportFilePlan, settings: ExportVideoSettings, totalFrames: number, onDrawn: (frames: number) => void, socket: FrameSocketInfo | null = null): Promise<void> {
    const id = job.id;
    let drawn = 0;
    let sender: FrameSocketSender | null = null;
    try {
      // Canal local de Rust (rápido y sin retener memoria); sin él, el IPC de antes.
      if (socket) sender = await FrameSocketSender.open(socket);
      const sendFrame = sender ? (frame: Uint8Array<ArrayBuffer>) => sender!.send(frame) : (frame: Uint8Array<ArrayBuffer>) => invoke<void>('export_video_frame', frame, { headers: { 'x-export-id': id } });
      for (const item of plan.items) {
        const workspaceTimeline = { workspace: item.workspace as WorkspaceInfo, timeline: item.timeline };
        // Un evento exportado no es una secuencia guardada: los dibujos son los de su secuencia.
        const drawingsOf = item.sourceTimelineId ? { ...workspaceTimeline, timeline: { ...item.timeline, _id: item.sourceTimelineId } } : workspaceTimeline;
        // Los dibujos que siguen a jugadores necesitan el tracking de ese video.
        const media = item.timeline.medias[0];
        if (media && !this._playerTracking.result(media.id)) await this._playerTracking.load(workspaceTimeline).catch(() => null);
        if (media && !this._fieldTracking.player(media.id)) await this._fieldTracking.load(workspaceTimeline).catch(() => null);
        const previous = drawn;
        await renderTimelineFrames({
          playerPositions: this._playerTracking,
          fieldCalibration: this._fieldTracking.player(media?.id),
          // Con el tamaño de salida, Rust entrega el video ya achicado (menos datos por el canal y al subir la textura).
          openFrameSource: async (videoPath, fps) => FrameSourceClient.open(await invoke<FrameSourceInfo>('export_frames_open', { request: { videoPath, fps, maxWidth: plan.width, maxHeight: plan.height } })),
          getUnits: () => ({ speedUnit: this._canvas.speedUnit(), distanceUnit: this._canvas.distanceUnit() }),
          workspaceTimeline,
          annotations: this._editor.items(drawingsOf),
          pauses: item.pauses ?? [],
          width: plan.width,
          height: plan.height,
          fps: plan.fps,
          resolveFileUrl: (path) => this._sources.getFileUrl(path),
          clipDescription: settings.hasClipDescription.checked ? this._canvas.clipDescriptionSettings() : null,
          asynchronousGpuReadback: settings.videoDirectGpuRendering.checked,
          frameFormat: ExportFrameFormatUsed,
          isCanceled: () => this._canceled.has(id),
          sendFrame,
          // Los tramos sin dibujos no pasan por la interfaz: Rust los lleva del video a FFmpeg.
          copyVideo: sender ? (path, seconds, frames, onCopied) => sender!.copyVideo(path, seconds, frames, onCopied) : undefined,
          onFrame: (done) => {
            const before = drawn;
            drawn = previous + done;
            onDrawn(drawn);
            if (Math.floor(drawn / 5) !== Math.floor(before / 5) || drawn === totalFrames) this._update(id, { progress: Math.min(drawn / totalFrames, 0.999), detail: `Procesando ${drawn}/${totalFrames}` });
          },
        });
        if (this._canceled.has(id)) return;
      }
      this._update(id, { detail: 'Terminando el archivo' });
      await sender?.flush();
      await invoke('export_video_finish', { id });
    } catch (error) {
      // Cancelado a mitad de un envío: no es un error (lo cierra quien lanzó la exportación).
      if (this._canceled.has(id)) return;
      // FFmpeg no recibe más cuadros: se corta el proceso y queda el error.
      this._update(id, { message: String(error) });
      await this._processes.cancel(id).catch(() => false);
      this._update(id, { status: ExportStatus.Error, detail: 'Error', message: String(error) });
    } finally {
      sender?.close();
    }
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
