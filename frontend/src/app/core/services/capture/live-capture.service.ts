import { DatabaseType } from '../../models/database/database-type.model';
import type { TimelineMedia } from '../../models/database/media.model';
import { NotificationType } from '../../components/notifications-center/notification-center.model';
import { classifyDiskError, NotificationsCenterService } from '../notifications-center.service';
import { DatabaseService } from '../database/database-service/database.service';
import { Injectable, inject, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { createMediaFromParams } from '../../factories/media.factory';
import { createTimeline } from '../../factories/timeline.factory';
import { TimelineType } from '../../models/database/timeline.model';
import { MediaType } from '../../models/database/media.model';
import { framesToMilliseconds, millisecondsToFrames } from '../../utils/time.utils';
import { generateObjectId } from '../../utils/object-id.utils';
import { parsePath } from '../../libs/path-parser';
import type { TimelineDocument } from '../database/timeline-database';
import type { CaptureQuality, CaptureVideoCodec } from '../local-storage/capture-local-storage';
import { LocalStorageService } from '../local-storage/local-storage.service';
import { OrganizerService, OrganizerServiceConstants } from '../organizer/organizer.service';
import { CommunicationService } from '../communication/communication.service';

/** Cada cuánto se consulta a Rust el estado y los cuadros que llegaron (ms). La línea de tiempo sigue esos cuadros. */
export const LiveTickMs = 250;
/** Cada cuánto se pide la vista previa (ms). Rust la produce a 10 cuadros por segundo. */
export const LivePreviewMs = 100;
/** Cada cuánto se guarda la duración en curso, para recuperarla si la app se cierra (ms). */
export const LivePersistMs = 2000;
/** Cuadros por segundo cuando la fuente no informa los suyos. */
export const LiveDefaultFps = 30;
/** Sin señal durante este tiempo mientras se graba, la captura se detiene con aviso. */
export const LiveInactivityMs = 45_000;
/** Identificador de la fuente en Rust: Tobby tiene una captura a la vez. */
const SourceId = 'live';
/** Duración que se toma como referencia para el aviso de espacio (un partido con margen). */
const DiskCheckSeconds = 2 * 60 * 60;
const AudioBitrate = 128_000;

/** Bytes que ocupa una captura de 2 h; con el video compartido, el doble (MP4 + lista HLS). */
export function liveDiskNeeded(bitrate: number, streamVideo: boolean): number {
  return ((bitrate + AudioBitrate) / 8) * DiskCheckSeconds * (streamVideo ? 2 : 1);
}

export type LiveState = 'idle' | 'recording' | 'paused' | 'saving' | 'error';
/** Estado de la fuente: cerrada, abriéndose, esperando señal (p. ej. un servidor sin nadie publicando) o lista. */
export type LiveSourceState = 'closed' | 'opening' | 'waiting' | 'ready' | 'error';

/** De dónde viene la señal: los tres tipos de fuente de Metrica. */
export type LiveSourceInput =
  | { kind: 'device'; videoName: string; inputCodec: string; audioName: string | null }
  | { kind: 'url'; url: string; videoStream: number; audioStream: number | null }
  | { kind: 'server'; port: number; path: string; hasAudio: boolean }
  /** Sin vídeo: solo el reloj, para codificar en vivo sin cámara (como la captura sin fuente de Metrica). */
  | { kind: 'none' };

/** Fuente y formato con el que entrega los cuadros. */
export interface LiveSource {
  input: LiveSourceInput;
  width: number;
  height: number;
  fps: number;
}

/** Lo que el sondeo dice de una transmisión por URL. */
export interface LiveUrlProbe {
  width: number;
  height: number;
  fps: number;
  videoStream: number;
  audioStream: number | null;
}

export interface LiveStartOptions {
  workspaceId: string;
  parentId: string | null;
  /** Archivo final que escribe el codificador (vacío en una captura sin vídeo). */
  outputPath: string;
  /** Nombre de la secuencia en una captura sin vídeo. */
  name?: string;
  /** Bitrate de codificación en bits por segundo. */
  bitrate: number;
  /** H.264 es el valor compatible; H.265 reduce tamaño a costa de compatibilidad. */
  videoCodec?: CaptureVideoCodec;
  /** Intenta NVENC, Quick Sync o AMF; si no están disponibles cae al codificador por CPU. */
  hardwareAcceleration?: boolean;
}

/** Estado que devuelve Rust. */
interface LiveStatusReply {
  running: boolean;
  connected: boolean;
  recording: boolean;
  paused: boolean;
  error: string | null;
  frames: number;
  idleMs: number;
  audioLost: boolean;
}

/** Resultado de terminar: el archivo y su duración real. */
interface LiveStopReply {
  path: string;
  durationMs: number;
  /** FFmpeg terminó con error pero el archivo tiene lo grabado: se conserva y se avisa. */
  warning?: string | null;
}

const QualityFactor: Record<CaptureQuality, number> = { highest: 10, high: 6.5, medium: 4.8, low: 3, lowest: 1.5 };

/** Bitrate estimado en bits por segundo, con la misma fórmula y factores que Metrica. */
export function estimateVideoBitrate(width: number, height: number, fps: number, quality: CaptureQuality): number {
  return Math.round(width * height * (fps || LiveDefaultFps) * QualityFactor[quality] * 0.025);
}

type LiveTimelineLike = TimelineDocument & { medias: { type: MediaType; video: Record<string, any> }[] };

/**
 * Sesión de Live, como la captura de la referencia. La fuente (cámara, URL o servidor) se abre
 * una vez y queda abierta con vista previa; grabar solo conecta el codificador, así que empieza
 * al instante y se pueden hacer varias capturas seguidas. La línea de tiempo crece con los cuadros
 * que llegan (no con el reloj), la pausa no entra en el archivo, y al terminar la duración es la
 * del archivo. Sin señal durante 45 s mientras se graba, la captura se detiene con aviso. Los clips
 * guardados durante la captura apuntan al mismo archivo y se cierran igual. Si la app se cerró a
 * mitad, se recupera al abrir.
 */
@Injectable({ providedIn: 'root' })
export class LiveCaptureService {
  private readonly _organizer = inject(OrganizerService);
  private readonly _storage = inject(LocalStorageService);
  private readonly _notifications = inject(NotificationsCenterService);
  private readonly _databases = inject(DatabaseService);
  private readonly _communication = inject(CommunicationService);
  /** La captura se detiene por un problema (ya avisado): no se avisa además «Captura terminada». */
  private _stopWithoutNotice = false;
  private readonly _state = signal<LiveState>('idle');
  private readonly _sourceState = signal<LiveSourceState>('closed');
  private readonly _source = signal<LiveSource | null>(null);
  private readonly _timelineId = signal<string | null>(null);
  /** Secuencia creada al abrir la fuente (como «01» en la referencia), que la grabación reutiliza. */
  private readonly _preparedTimelineId = signal<string | null>(null);
  private _preparedWorkspaceId: string | null = null;
  private readonly _elapsed = signal(0);
  private readonly _error = signal<string | null>(null);
  private readonly _warning = signal<string | null>(null);
  private readonly _preview = signal<string | null>(null);
  private _workspaceId: string | null = null;
  /** Anuncio del video compartido en curso (ver `start` y `stop`). */
  private _videoStarting: Promise<void> | null = null;
  /** La captura en curso se graba también como lista HLS para los celulares. */
  private _videoStreaming = false;
  private _outputPath: string | null = null;
  private _lastPersist = 0;
  private _fps = LiveDefaultFps;
  private _tick: ReturnType<typeof setInterval> | null = null;
  private _previewTick: ReturnType<typeof setInterval> | null = null;
  private _previewSeq = 0;
  /** Evitan consultas a Rust encimadas si una tarda más que el intervalo. */
  private _polling = false;
  private _previewing = false;
  /** Captura sin vídeo: no hay proceso en Rust y el tiempo lo lleva el reloj. */
  private _virtual = false;
  private _startedAt = 0;
  private _pausedAt = 0;
  private _pausedTotal = 0;

  /** Estado de la grabación. */
  readonly state = this._state.asReadonly();
  /** Estado de la fuente. */
  readonly sourceState = this._sourceState.asReadonly();
  /** Fuente abierta (o `null`). */
  readonly source = this._source.asReadonly();
  /** Secuencia del organizador que se está grabando (o `null`). */
  readonly timelineId = this._timelineId.asReadonly();
  /** Secuencia preparada para la próxima grabación, con la vista previa de la fuente (o `null`). */
  readonly preparedTimelineId = this._preparedTimelineId.asReadonly();
  /** Tiempo grabado en ms: los cuadros que llegaron, sin pausas. */
  readonly elapsed = this._elapsed.asReadonly();
  readonly error = this._error.asReadonly();
  /** Aviso que no detiene la captura (p. ej. se cortó el audio). */
  readonly warning = this._warning.asReadonly();
  /** Dirección de la última imagen de vista previa (o `null`). */
  readonly preview = this._preview.asReadonly();

  /** Abre la fuente y la deja con vista previa. Si había otra abierta, la cierra antes. */
  async openSource(source: LiveSource): Promise<void> {
    if (this.isCapturing()) throw new Error('Termina la captura antes de cambiar de fuente.');
    await this.closeSource();
    this._error.set(null);
    this._warning.set(null);
    this._sourceState.set('opening');
    // Se conserva también si falla la apertura para que «Reconectar» pueda reintentar exactamente
    // la misma fuente sin obligar al usuario a volver a configurar cámara, URL o servidor.
    this._source.set(source);
    // Fps exactos (29,97, 59,94…): Rust cuenta los cuadros que llegan y el codificador usa esa
    // misma frecuencia. Redondear a 30 atrasaba la línea de tiempo unos 5 s a los 90 min, y los
    // eventos marcados en vivo quedaban corridos en la secuencia final.
    this._fps = Number.isFinite(source.fps) ? Math.min(120, Math.max(1, source.fps)) : LiveDefaultFps;
    this._virtual = source.input.kind === 'none';
    if (this._virtual) {
      this._sourceState.set('ready');
      this._tick = setInterval(() => void this.advance(), LiveTickMs);
      void this._communication.publishLiveStart(source, null).catch(() => undefined);
      return;
    }
    try {
      await invoke('live_open', { id: SourceId, spec: source });
    } catch (error) {
      this._sourceState.set('error');
      this._error.set(String(error));
      this._notifySourceError(error);
      throw error;
    }
    this._sourceState.set('waiting');
    this._previewSeq = 0;
    this._tick = setInterval(() => void this.advance(), LiveTickMs);
    this._previewTick = setInterval(() => void this.refreshPreview(), LivePreviewMs);
    // Rust toma la vista previa del grabador directamente: los JPEG no pasan por aquí.
    void this._communication.publishLiveStart(source, SourceId).catch(() => undefined);
  }

  /** Reabre la última fuente después de un corte. Una grabación dañada se cierra antes del error; no se concatena a ciegas. */
  async reconnectSource(): Promise<void> {
    if (this.isCapturing()) throw new Error('Termina la captura antes de reconectar la fuente.');
    const source = this._source();
    if (!source) throw new Error('No hay una fuente anterior para reconectar.');
    await this.openSource(source);
  }

  /** Cierra la fuente (suelta la cámara). Si se estaba grabando, primero termina la captura. */
  async closeSource(): Promise<void> {
    if (this.isCapturing()) await this.stop().catch(() => undefined);
    // La secuencia preparada se queda en el organizador (como la referencia), sin vista previa.
    this._preparedTimelineId.set(null);
    this._preparedWorkspaceId = null;
    if (this._sourceState() === 'closed') return;
    this.stopTicks();
    this._sourceState.set('closed');
    this._source.set(null);
    this.setPreview(null);
    if (this._communication.liveSharing()) void this._communication.publishLiveStop();
    if (this._virtual) {
      this._virtual = false;
      return;
    }
    try {
      await invoke('live_close', { id: SourceId });
    } catch {
      /* Si Rust ya la había cerrado, no hay nada que hacer. */
    }
  }

  /** Sondea una transmisión por URL: tamaño, cuadros y flujos (como `openAsync` de Metrica). */
  probeUrl(url: string): Promise<LiveUrlProbe> {
    return invoke<LiveUrlProbe>('live_probe_url', { url });
  }

  /** Dirección que se le da a quien transmite hacia el servidor de captura. */
  serverAddress(port: number, path: string): Promise<string> {
    return invoke<string>('live_server_address', { port, path });
  }

  /**
   * Como la referencia al aceptar los ajustes de Live: con la fuente abierta crea la secuencia
   * de captura («01», «02»…) para verla y codificar en ella antes de grabar. Grabar la reutiliza
   * (toma el nombre del archivo). Devuelve su id; si ya había una preparada, esa misma.
   */
  prepare(workspaceId: string, parentId: string | null): string {
    const source = this._source();
    if (!source || this._sourceState() === 'closed' || this._sourceState() === 'error') throw new Error('Abre una fuente antes de preparar la captura.');
    const existing = this._preparedTimeline(workspaceId);
    if (existing) return existing._id;
    const used = new Set(this._organizer.getElementsByWorkspaceId(workspaceId).map((element) => (element as { name?: string }).name ?? ''));
    let n = 1;
    while (used.has(String(n).padStart(2, '0'))) n++;
    const name = String(n).padStart(2, '0');
    const id = `${OrganizerServiceConstants.videoPrefix}${OrganizerServiceConstants.separator}${generateObjectId()}`;
    const timeline = this._captureTimeline(name, workspaceId, parentId, id, source, '');
    this._organizer.addTimelines(workspaceId, [timeline]);
    this._preparedTimelineId.set(timeline._id);
    this._preparedWorkspaceId = workspaceId;
    return timeline._id;
  }

  /** La secuencia preparada de ese proyecto, si sigue en el organizador. */
  private _preparedTimeline(workspaceId: string): TimelineDocument | null {
    const id = this._preparedTimelineId();
    if (!id || this._preparedWorkspaceId !== workspaceId) return null;
    return (this._organizer.getElementsByWorkspaceId(workspaceId).find((element) => element._id === id) as TimelineDocument | undefined) ?? null;
  }

  /** Secuencia de captura (vídeo, o codificación si no hay vídeo) con su medio de un cuadro. */
  private _captureTimeline(name: string, workspaceId: string, parentId: string | null, timelineId: string, source: LiveSource, outputPath: string): TimelineDocument {
    const fps = this._fps;
    const media = createMediaFromParams(name, framesToMilliseconds(1, fps), fps, source.width, source.height, 0, MediaType.Video, timelineId, workspaceId);
    media.video.filePath = outputPath;
    media.video.isCapturing = !!outputPath;
    const timeline = createTimeline(name, TimelineType.Video, timelineId, parentId, workspaceId, media);
    timeline.color = '#FFFFFF';
    // Sin vídeo es una secuencia de codificación, como las que se crean vacías en el organizador.
    if (this._virtual) timeline.timelineType = TimelineType.Coding;
    return timeline as TimelineDocument;
  }

  /** Empieza a grabar la fuente abierta: crea la secuencia y conecta el codificador. Devuelve su id. */
  async start(options: LiveStartOptions): Promise<string> {
    if (this.isCapturing() || this._state() === 'saving') throw new Error('Ya hay una captura en curso.');
    const source = this._source();
    if (!source || this._sourceState() === 'closed' || this._sourceState() === 'error') throw new Error('Abre una fuente antes de grabar.');
    // Como la referencia: no se graba encima de un vídeo que ya usa una secuencia del proyecto.
    if (!this._virtual && this._isReferenced(options.workspaceId, options.outputPath)) {
      this._notifications.notify('captureVideoFileReferenced', NotificationType.Error);
      throw new Error('Una secuencia del proyecto ya usa ese archivo de vídeo. Elige otra ruta.');
    }
    // La secuencia preparada (si la hay) se reutiliza y toma el nombre del archivo, como «01» → «record» en la referencia.
    const prepared = this._preparedTimeline(options.workspaceId);
    const name = this._virtual ? (prepared?.name || options.name || 'Codificación en vivo') : parsePath(options.outputPath).name;
    const timelineId = prepared?._id ?? `${OrganizerServiceConstants.videoPrefix}${OrganizerServiceConstants.separator}${generateObjectId()}`;
    const timeline = this._captureTimeline(name, options.workspaceId, prepared ? (prepared.parentId ?? null) : options.parentId, timelineId, source, options.outputPath);
    // Sin vídeo no hay archivo, pero la secuencia está en captura igual.
    if (this._virtual) timeline.medias[0].video.isCapturing = true;
    this._error.set(null);
    this._warning.set(null);
    this._state.set('recording');
    this._workspaceId = options.workspaceId;
    this._outputPath = options.outputPath;
    if (prepared) this._organizer.updateElements([prepared], [{ name: timeline.name, medias: timeline.medias, timelineType: timeline.timelineType }], true, null);
    else this._organizer.addTimelines(options.workspaceId, [timeline]);
    this._preparedTimelineId.set(null);
    this._preparedWorkspaceId = null;
    // Con Live compartido, el mismo codificado sale también como video HLS para los celulares.
    const streamVideo = !this._virtual && this._communication.shouldStreamVideo();
    if (!this._virtual) await this._warnLowDisk(options.outputPath, options.bitrate, streamVideo);
    try {
      if (!this._virtual) await invoke('live_start', {
        id: SourceId,
        outputPath: options.outputPath,
        bitrate: Math.round(options.bitrate),
        codec: options.videoCodec ?? 'h264',
        hardwareAcceleration: options.hardwareAcceleration ?? true,
        hls: streamVideo,
      });
    } catch (error) {
      if (prepared) {
        // Vuelve a quedar como estaba, lista para otro intento.
        this._organizer.updateElements([timeline], [{ name: prepared.name, medias: prepared.medias, timelineType: prepared.timelineType }], true, null);
        this._preparedTimelineId.set(prepared._id);
        this._preparedWorkspaceId = options.workspaceId;
      } else this._organizer.removeElements([timeline as TimelineDocument], null, true);
      this._error.set(String(error));
      this._notifySourceError(error);
      this._state.set('idle');
      this._workspaceId = null;
      this._outputPath = null;
      throw error;
    }
    this._storage.ongoingMetadata.setCaptureTimeline(timelineId, { filePath: options.outputPath, duration: 0 });
    this._timelineId.set(timelineId);
    // Se guarda la promesa: `stop()` la espera para no anunciar el video después de retirarlo.
    this._videoStreaming = streamVideo;
    this._videoStarting = streamVideo ? this._communication.startVideo(timelineId, SourceId).catch(() => undefined) : null;
    this._elapsed.set(0);
    this._lastPersist = 0;
    this._startedAt = performance.now();
    this._pausedAt = 0;
    this._pausedTotal = 0;
    return timelineId;
  }

  /** Termina: el codificador cierra el archivo y la secuencia queda con su duración, o se quita si no hubo nada. La fuente sigue abierta. */
  async stop(): Promise<string | null> {
    if (!this.isCapturing()) return null;
    this._state.set('saving');
    const timelineId = this._timelineId();
    const workspaceId = this._workspaceId;
    const outputPath = this._outputPath;
    const seen = this._elapsed();
    // El video compartido se deja de ofrecer antes de que Rust borre su lista HLS.
    if (this._videoStarting) await this._videoStarting;
    this._videoStarting = null;
    this._videoStreaming = false;
    if (timelineId) await this._communication.stopVideo(timelineId);
    try {
      const result = this._virtual
        // Sin vídeo no hay archivo: la duración es la del reloj y la secuencia se conserva.
        ? { path: 'sin-video', durationMs: this.frameAligned(this.clockMs()) }
        : await invoke<LiveStopReply>('live_stop', { id: SourceId });
      // La duración final es la del archivo: lo que dice el archivo, no lo que se mostró en vivo.
      const finalMs = result.durationMs > 0 ? this.frameAligned(result.durationMs) : seen;
      this._elapsed.set(finalMs);
      if (timelineId && workspaceId && outputPath !== null) this.finalize(workspaceId, timelineId, outputPath, finalMs, !!result.path);
      if (result.warning) this._warning.set(result.warning);
      this._state.set('idle');
      if (!this._stopWithoutNotice) this._notifications.notify('captureFinished', NotificationType.Info);
      return timelineId;
    } catch (error) {
      // Si el archivo existe, la secuencia y sus eventos se conservan aunque el cierre haya
      // fallado: perder el análisis de un partido entero por un error al cerrar sería lo peor.
      const kept = !this._virtual && outputPath !== null && seen > 0
        && await invoke<boolean>('path_exists', { path: outputPath }).catch(() => false);
      if (timelineId && workspaceId && outputPath !== null) this.finalize(workspaceId, timelineId, outputPath, seen, kept);
      if (kept) this._warning.set(`La captura se cerró con un error, pero se conserva lo grabado en «${outputPath}».`);
      this._state.set('error');
      // Si ya había un motivo (cámara desconectada, sin señal), se conserva: es el más útil.
      if (!this._error()) this._error.set(String(error));
      throw error;
    } finally {
      this._timelineId.set(null);
      this._workspaceId = null;
      this._outputPath = null;
    }
  }

  /** Pausa: Rust descarta los datos; la fuente sigue abierta y el tiempo pausado no entra. */
  async pause(): Promise<void> {
    if (this._state() !== 'recording' || !this._timelineId()) return;
    if (this._virtual) this._pausedAt = performance.now();
    else await invoke('live_pause', { id: SourceId });
    this._state.set('paused');
  }

  /** Reanuda: vuelve a entregar cuadros; el tiempo sigue desde donde se quedó. */
  async resume(): Promise<void> {
    if (this._state() !== 'paused' || !this._timelineId()) return;
    if (this._virtual) {
      this._pausedTotal += performance.now() - this._pausedAt;
      this._pausedAt = 0;
    } else await invoke('live_resume', { id: SourceId });
    this._state.set('recording');
  }

  /**
   * Avisa (sin impedir grabar) si el disco de la captura no alcanza para un partido de 2 h. Con el
   * video compartido la lista HLS ocupa lo mismo que el MP4 hasta que la captura termina.
   */
  private async _warnLowDisk(outputPath: string, bitrate: number, streamVideo: boolean): Promise<void> {
    const free = await invoke<number | null>('live_disk_free', { path: outputPath }).catch(() => null);
    if (typeof free !== 'number') return;
    const needed = liveDiskNeeded(bitrate, streamVideo);
    if (free >= needed) return;
    const gb = (bytes: number) => `${(bytes / 1e9).toLocaleString('es', { maximumFractionDigits: 1 })} GB`;
    this._warning.set(`Queda poco espacio en el disco de la grabación: ${gb(free)} libres. Un partido de 2 h ${streamVideo ? 'con el video compartido con los celulares ' : ''}necesita unos ${gb(needed)}.`);
  }

  /**
   * Vuelve a ofrecer el video a los celulares si se reactiva «Compartir Live» durante una
   * captura que se graba con lista HLS (apagarlo lo retira).
   */
  async resumeVideoSharing(): Promise<void> {
    const timelineId = this._timelineId();
    if (!this._videoStreaming || !timelineId || !this.isCapturing()) return;
    await this._communication.startVideo(timelineId, SourceId);
  }

  /** Proyecto de la captura en curso. */
  captureWorkspaceId(): string | null {
    return this._workspaceId;
  }

  /** Id de la fuente en Rust para compartir su vista previa (`null` sin fuente o sin vídeo). */
  sharedSourceId(): string | null {
    return this._sourceState() === 'closed' || this._virtual ? null : SourceId;
  }

  /** Limpia la sesión sin tocar Rust (para pruebas y cierre de la app). */
  dispose(): void {
    this.stopTicks();
    this._timelineId.set(null);
    this._workspaceId = null;
    this._outputPath = null;
    this._state.set('idle');
    this._sourceState.set('closed');
    this._source.set(null);
    this.setPreview(null);
  }

  /**
   * Al abrir un proyecto: las secuencias que quedaron «capturando» de una sesión
   * que se cerró a mitad se cierran con lo que se alcanzó a guardar. Devuelve cuántas.
   */
  async recoverInterrupted(workspaceId: string): Promise<number> {
    if (this._state() !== 'idle') return 0;
    const capturing = this._organizer.getElementsByWorkspaceId(workspaceId).filter((e) => (e as unknown as LiveTimelineLike).medias?.[0]?.video?.isCapturing) as unknown as LiveTimelineLike[];
    const paths = [...new Set(capturing.map((t) => t.medias[0].video.filePath as string).filter(Boolean))];
    let recovered = 0;
    // Capturas sin vídeo: no hay archivo que revisar; se cierran con la duración guardada.
    for (const timeline of capturing.filter((t) => !t.medias[0].video.filePath)) {
      const duration = Math.max(Number(this._storage.ongoingMetadata.getCaptureTimeline(timeline._id)?.['duration']) || 0, this._workEnd(workspaceId, [timeline]));
      if (duration > 0) this.closeTimelines(workspaceId, timeline as unknown as TimelineDocument, '', duration);
      else this._organizer.removeElements([timeline as unknown as TimelineDocument], null, true);
      void this._storage.ongoingMetadata.removeCaptureTimeline(timeline._id);
      recovered += 1;
    }
    for (const path of paths) {
      const sources = Object.entries(this._storage.ongoingMetadata.data.captureByTimelineId).filter(([, data]) => data['filePath'] === path);
      let hasFile = false;
      try {
        hasFile = await invoke<boolean>('recording_recover', { path });
        if (!hasFile) hasFile = await invoke<boolean>('path_exists', { path });
      } catch {
        hasFile = false;
      }
      const group = capturing.filter((t) => t.medias[0].video.filePath === path);
      const duration = sources.reduce((max, [, data]) => Math.max(max, Number(data['duration']) || 0), this._workEnd(workspaceId, group));
      // Que no aparezca el vídeo (un disco externo sin conectar) no borra lo codificado: solo se quita lo que está vacío.
      if (duration <= 0) {
        this._organizer.removeElements(group as unknown as TimelineDocument[], null, true);
      } else {
        const source = group.find((t) => sources.some(([id]) => id === t._id)) ?? group[0];
        this.closeTimelines(workspaceId, source as unknown as TimelineDocument, path, duration);
        if (!hasFile) this._notifications.addNotification({
          type: NotificationType.Warning, title: 'No se encontró el vídeo de una captura',
          description: [`La secuencia y sus eventos se conservan. Conecta el disco donde está o búscalo aquí: ${path}`],
        });
      }
      sources.forEach(([id]) => void this._storage.ongoingMetadata.removeCaptureTimeline(id));
      recovered += 1;
    }
    return recovered;
  }

  /** Hasta dónde llega lo hecho en esas secuencias (eventos y dibujos), por si no se guardó su duración. */
  private _workEnd(workspaceId: string, timelines: readonly { _id: string }[]): number {
    const databases = this._databases.get(workspaceId);
    if (!databases) return 0;
    const ids = new Set(timelines.map((timeline) => timeline._id));
    return [...databases.getAll(DatabaseType.CodingEvent), ...databases.getAll(DatabaseType.Annotation)]
      .reduce((end, item) => (ids.has(item.timelineId) ? Math.max(end, item.endTime) : end), 0);
  }

  /** Tiempo de una captura sin vídeo: el reloj, sin contar las pausas. */
  private clockMs(): number {
    const now = performance.now();
    const paused = this._pausedAt ? now - this._pausedAt : 0;
    return Math.max(0, now - this._startedAt - this._pausedTotal - paused);
  }

  /** Hay una captura grabando o en pausa. */
  isCapturing(): boolean {
    return this._state() === 'recording' || this._state() === 'paused';
  }

  /** Detiene sin el aviso «Captura terminada» (el motivo ya se avisó). */
  private async _stopSilently(): Promise<void> {
    this._stopWithoutNotice = true;
    try {
      await this.stop().catch(() => undefined);
    } finally {
      this._stopWithoutNotice = false;
    }
  }

  /** Si alguna secuencia del proyecto usa ese archivo. */
  private _isReferenced(workspaceId: string, outputPath: string): boolean {
    const folder = this._databases.get(workspaceId)?.folderPath ?? '';
    const normalize = (path: string) => path.replaceAll('\\', '/').toLowerCase();
    const target = normalize(outputPath);
    return this._organizer.getElementsByWorkspaceId(workspaceId).some((element) =>
      'medias' in element && (element.medias as TimelineMedia[]).some((media) => {
        const path = media.video?.filePath;
        if (!path) return false;
        const absolute = /^([a-z]:[\\/]|[\\/])/i.test(path) ? path : `${folder}/${path}`;
        return normalize(absolute) === target;
      }));
  }

  /** Aviso de un error de la fuente o del codificador, como los de la referencia. */
  private _notifySourceError(error: unknown): void {
    const text = String(error instanceof Error ? error.message : error ?? '');
    const denied = /denied|denegad|permission|permiso|not allowed|no autorizad/i.test(text);
    if (denied && /micr[oó]fono|microphone|audio/i.test(text)) this._notifications.notify('microphoneAccessDenied', NotificationType.Error);
    else if (denied) this._notifications.notify('cameraAccessDenied', NotificationType.Error);
    else if (/in use|en uso|being used|otro proceso|os error 32\b/i.test(text)) this._notifications.notify('captureVideoFileInUse', NotificationType.Error, {}, 'description', [text]);
    else if (/connect|conexi[oó]n|refused|rechaz|timed? ?out|unreachable|inalcanzable|rtmp|http/i.test(text)) this._notifications.notify('captureConnectionError', NotificationType.Error, {}, 'description', [text]);
    // El título lleva el mensaje en `{{value}}`: no se repite como descripción.
    else if (classifyDiskError(error)) this._notifications.notifyError(error, 'captureError', { value: '' });
    else this._notifications.notify('captureError', NotificationType.Error, { value: text });
  }

  /** Cada tick: estado de la fuente y cuadros grabados. Si algo se detuvo solo, se cierra y se avisa. */
  private async advance(): Promise<void> {
    if (this._polling || this._sourceState() === 'closed') return;
    this._polling = true;
    try {
      const status: LiveStatusReply = this._virtual
        ? { running: true, connected: true, recording: this.isCapturing(), paused: this._state() === 'paused', error: null, frames: millisecondsToFrames(this.clockMs(), this._fps), idleMs: 0, audioLost: false }
        : await invoke<LiveStatusReply>('live_status', { id: SourceId });
      if (this._sourceState() === 'closed') return;
      if (status.error || !status.running) {
        this._error.set(status.error ?? 'La fuente se detuvo inesperadamente. Revisa que siga conectada.');
        this._notifySourceError(this._error());
        if (this.isCapturing()) await this._stopSilently();
        this.stopTicks();
        this._sourceState.set('error');
        this.setPreview(null);
        if (this._communication.liveSharing()) void this._communication.publishLiveStop();
        void invoke('live_close', { id: SourceId }).catch(() => undefined);
        return;
      }
      this._sourceState.set(status.connected ? 'ready' : 'waiting');
      if (status.audioLost) this._warning.set('Se cortó el audio de la fuente: la captura sigue solo con vídeo.');
      if (!this.isCapturing()) return;
      // Sin señal durante 45 s mientras se graba (la pausa no cuenta), se detiene con aviso.
      if (this._state() === 'recording' && status.idleMs >= LiveInactivityMs) {
        this._error.set('La captura se detuvo: no llegó señal de la fuente durante 45 segundos.');
        this._notifications.notify('captureInactivity', NotificationType.Warning);
        await this._stopSilently();
        return;
      }
      const timelineId = this._timelineId();
      const workspaceId = this._workspaceId;
      if (!timelineId || !workspaceId) return;
      const elapsed = framesToMilliseconds(status.frames, this._fps);
      if (elapsed !== this._elapsed()) {
        this._elapsed.set(elapsed);
        const current = this._organizer.getElementFromMemory(workspaceId, timelineId) as unknown as LiveTimelineLike | null;
        if (current) this._organizer.updateElements([current as unknown as TimelineDocument], [this.lengthPayload(current, elapsed, true)], false, null);
      }
      const now = performance.now();
      if (now - this._lastPersist >= LivePersistMs) {
        this._lastPersist = now;
        this._storage.ongoingMetadata.setCaptureTimeline(timelineId, { duration: elapsed });
      }
    } catch {
      /* Si la consulta falla, se reintenta en el siguiente tick. */
    } finally {
      this._polling = false;
    }
  }

  /** Pide la última imagen de vista previa (8 bytes de número de cuadro y después el JPEG). */
  private async refreshPreview(): Promise<void> {
    if (this._previewing || this._sourceState() === 'closed') return;
    this._previewing = true;
    try {
      const reply = await invoke<ArrayBuffer | number[]>('live_preview', { id: SourceId, after: this._previewSeq });
      const bytes = reply instanceof ArrayBuffer ? new Uint8Array(reply) : Uint8Array.from(reply ?? []);
      if (bytes.byteLength <= 8 || this._sourceState() === 'closed') return;
      this._previewSeq = Number(new DataView(bytes.buffer, bytes.byteOffset, 8).getBigUint64(0, true));
      if (typeof URL.createObjectURL !== 'function') return;
      this.setPreview(URL.createObjectURL(new Blob([bytes.subarray(8)], { type: 'image/jpeg' })));
    } catch {
      /* Se reintenta en el siguiente intervalo. */
    } finally {
      this._previewing = false;
    }
  }

  /** Cambia la imagen de vista previa y libera la anterior. */
  private setPreview(url: string | null): void {
    const previous = this._preview();
    this._preview.set(url);
    if (previous && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(previous);
  }

  /** Cierre de la sesión: la secuencia y sus clips quedan con la duración final. */
  private finalize(workspaceId: string, timelineId: string, outputPath: string, elapsed: number, hasFile: boolean): void {
    const current = this._organizer.getElementFromMemory(workspaceId, timelineId) as unknown as TimelineDocument | null;
    if (!current) return;
    const clips = this.liveClips(workspaceId, outputPath, timelineId);
    if (!hasFile || elapsed <= 0) {
      this._organizer.removeElements([current, ...clips], null, true);
    } else {
      this.closeTimelines(workspaceId, current, outputPath, elapsed);
    }
    this._storage.ongoingMetadata.setCaptureTimeline(timelineId, { duration: elapsed });
    void this._storage.ongoingMetadata.removeCaptureTimeline(timelineId);
    clips.forEach((clip) => void this._storage.ongoingMetadata.removeCaptureTimeline(clip._id));
  }

  /**
   * Fija la duración final de la fuente y de sus clips, con `isCapturing` apagado y
   * guardado una sola vez. Un clip pedido más allá del final se recorta a él.
   */
  private closeTimelines(workspaceId: string, source: TimelineDocument, outputPath: string, elapsed: number): void {
    const fps = ((source as unknown as LiveTimelineLike).medias[0].video['fps'] as number) || this._fps;
    const frames = Math.max(1, millisecondsToFrames(elapsed, fps));
    const finalEnd = framesToMilliseconds(frames - 1, fps);
    const finalize = (timeline: TimelineDocument, end: number, endOffset: number, length: number, extraFrames: number) => {
      const media = (timeline as unknown as LiveTimelineLike).medias[0];
      return {
        length,
        end,
        endOffset,
        medias: [{ ...media, video: { ...media.video, length, frames: extraFrames, isCapturing: false } }],
      } as Partial<TimelineDocument>;
    };
    const updates: TimelineDocument[] = [source];
    const payloads: Partial<TimelineDocument>[] = [finalize(source, finalEnd, 0, elapsed, frames)];
    for (const clip of this.liveClips(workspaceId, outputPath, source._id)) {
      const requested = Number(this._storage.ongoingMetadata.getCaptureTimeline(clip._id)?.['requestedEnd'] ?? finalEnd);
      const endOffset = Math.max(0, finalEnd - Math.min(requested, finalEnd));
      updates.push(clip);
      payloads.push(finalize(clip, finalEnd, endOffset, elapsed, frames));
    }
    this._organizer.updateElements(updates, payloads, true, null);
  }

  /** Clips de esta captura: secuencias que apuntan al mismo archivo y siguen «capturando». */
  private liveClips(workspaceId: string, outputPath: string, sourceId: string): TimelineDocument[] {
    return this._organizer.getElementsByWorkspaceId(workspaceId)
      .filter((e) => {
        const timeline = e as unknown as LiveTimelineLike;
        // Sin archivo (captura sin vídeo) no hay clips que cerrar.
        return !!outputPath && timeline._id !== sourceId && timeline.medias?.[0]?.video?.filePath === outputPath && !!timeline.medias[0].video.isCapturing;
      }) as unknown as TimelineDocument[];
  }

  /** Cambio de duración de la secuencia y de su medio (mientras grabe, `isCapturing` queda activo). */
  private lengthPayload(current: LiveTimelineLike, elapsed: number, capturing: boolean): Partial<TimelineDocument> {
    const frames = Math.max(1, millisecondsToFrames(elapsed, this._fps));
    const fileEnd = framesToMilliseconds(frames - 1, this._fps);
    const media = current.medias[0];
    return {
      length: elapsed,
      end: fileEnd,
      endOffset: 0,
      medias: [{ ...media, video: { ...media.video, length: elapsed, frames, isCapturing: capturing } }],
    } as Partial<TimelineDocument>;
  }

  private frameAligned(ms: number): number {
    return framesToMilliseconds(Math.max(0, millisecondsToFrames(Math.max(0, ms), this._fps)), this._fps);
  }

  private stopTicks(): void {
    if (this._tick) clearInterval(this._tick);
    this._tick = null;
    if (this._previewTick) clearInterval(this._previewTick);
    this._previewTick = null;
  }
}
