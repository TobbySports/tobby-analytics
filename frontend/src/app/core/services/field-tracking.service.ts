import { Injectable, computed, inject, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { joinPath } from '../libs/path';
import type { TimelineMedia } from '../models/database/media.model';
import { getAbsolutePath } from '../utils/workspace.utils';
import type { WorkspaceTimeline } from './organizer/organizer-bridges';
import { FieldCalibrationPlayer } from './rendering/binary-data/field-calibration-player';
import { LocalFieldCalibrationQueue } from './rendering/binary-data/local-field-calibration-queue.class';
import type {
  FieldCalibrationFrame, FieldCalibrationJob, LocalFieldCalibration, ManualLandmarkInput,
} from './rendering/binary-data/local-field-calibration.model';

interface LoadedFieldCalibration {
  file: LocalFieldCalibration;
  player: FieldCalibrationPlayer;
}
export interface FieldManualEdit {
  target: WorkspaceTimeline;
  timelineTimeMs: number;
}

const LinesVisibleKey = 'tobby.fieldCalibration.linesVisible';

function readLinesVisible(): boolean {
  try { return localStorage.getItem(LinesVisibleKey) === '1'; } catch { return false; }
}

const DefaultLengthM = 105;
const DefaultWidthM = 68;

/** Orquesta la calibración de una secuencia sin duplicar matemáticas de Rust. */
@Injectable({ providedIn: 'root' })
export class FieldTrackingService {
  private readonly queue = inject(LocalFieldCalibrationQueue);
  private readonly _results = signal<ReadonlyMap<string, LoadedFieldCalibration>>(new Map());
  private readonly _manualEdit = signal<FieldManualEdit | null>(null);
  private readonly _linesVisible = signal(readLinesVisible());

  readonly results = computed(() => this._results());
  readonly manualEdit = this._manualEdit.asReadonly();
  /** Preferencia del usuario: las líneas de calibración están ocultas salvo que las pida. */
  readonly linesVisible = this._linesVisible.asReadonly();

  setLinesVisible(visible: boolean): void {
    this._linesVisible.set(visible);
    try { localStorage.setItem(LinesVisibleKey, visible ? '1' : '0'); } catch { /* sin almacenamiento: dura la sesión */ }
  }

  /**
   * Si el reproductor debe dibujar las líneas: solo en el reproductor de edición, nunca en
   * presentación, segunda pantalla, ventana de Showcase ni vista previa (la exportación usa
   * su propio lienzo y no las dibuja). Al corregir un cuadro a mano se ven siempre.
   */
  shouldDrawLines(context: { editingPlayer: boolean; presenting: boolean }): boolean {
    if (!context.editingPlayer || context.presenting) return false;
    return this._linesVisible() || this._manualEdit() !== null;
  }

  requestManual(target: WorkspaceTimeline, timelineTimeMs: number): void {
    this._manualEdit.set({ target, timelineTimeMs });
  }

  closeManual(): void {
    this._manualEdit.set(null);
  }

  job(mediaId: string | null | undefined): FieldCalibrationJob | null {
    return mediaId ? this.queue.job(this.jobId(mediaId)) : null;
  }

  result(mediaId: string | null | undefined): LocalFieldCalibration | null {
    return mediaId ? (this._results().get(mediaId)?.file ?? null) : null;
  }

  player(mediaId: string | null | undefined): FieldCalibrationPlayer | null {
    return mediaId ? (this._results().get(mediaId)?.player ?? null) : null;
  }

  isRunning(mediaId: string | null | undefined): boolean {
    return this.job(mediaId)?.status === 'running';
  }

  calibrationPath(target: WorkspaceTimeline, media: TimelineMedia): string {
    return joinPath(joinPath(target.workspace.folderPath, 'tracking'), `${media.id}.cancha.json`);
  }

  async start(target: WorkspaceTimeline): Promise<LocalFieldCalibration | null> {
    const media = target.timeline.medias[0];
    if (!media) throw new Error('La secuencia no tiene video');
    const { startMs, endMs } = fieldCalibrationRange(target);
    const dimensions = fieldDimensions(media);
    const outputPath = this.calibrationPath(target, media);
    const interruptedCache = await invoke<boolean>('path_exists', { path: `${outputPath}.cache.json` }).catch(() => false);
    const event = await this.queue.start({
      id: this.jobId(media.id),
      videoPath: getAbsolutePath(target.workspace, media.video),
      startMs,
      endMs,
      fieldLengthM: dimensions.length,
      fieldWidthM: dimensions.width,
      outputPath,
      force: !!this.result(media.id) && !interruptedCache,
    });
    if (event.status !== 'finished') return null;
    return this.load(target);
  }

  async cancel(target: WorkspaceTimeline): Promise<boolean> {
    const media = target.timeline.medias[0];
    return media ? this.queue.cancel(this.jobId(media.id)) : false;
  }

  async load(target: WorkspaceTimeline): Promise<LocalFieldCalibration | null> {
    const media = target.timeline.medias[0];
    if (!media) return null;
    const path = this.calibrationPath(target, media);
    void this._resume(target, media.id);
    const exists = await invoke<boolean>('path_exists', { path }).catch(() => false);
    if (!exists) {
      this._setResult(media.id, null);
      return null;
    }
    const file = await this.queue.read(path);
    this._setResult(media.id, { file, player: new FieldCalibrationPlayer(file) });
    return file;
  }

  /** Si la calibración sigue corriendo en Rust, vuelve a seguirla y carga el resultado al terminar. */
  private async _resume(target: WorkspaceTimeline, mediaId: string): Promise<void> {
    const event = await this.queue.resume(this.jobId(mediaId));
    if (event?.status === 'finished') await this.load(target).catch(() => null);
  }

  async remove(target: WorkspaceTimeline): Promise<void> {
    const media = target.timeline.medias[0];
    if (!media) return;
    const path = this.calibrationPath(target, media);
    await invoke('remove_path', { path }).catch(() => undefined);
    await invoke('remove_path', { path: `${path}.cache.json` }).catch(() => undefined);
    this._setResult(media.id, null);
  }

  async saveManual(
    target: WorkspaceTimeline,
    frameIndex: number,
    timestampMs: number,
    sceneId: number,
    points: ManualLandmarkInput[],
  ): Promise<FieldCalibrationFrame> {
    const media = target.timeline.medias[0];
    if (!media) throw new Error('La secuencia no tiene video');
    const frame = await this.queue.saveManual({
      outputPath: this.calibrationPath(target, media), frameIndex, timestampMs, sceneId, points,
    });
    await this.load(target);
    return frame;
  }

  async saveManualAt(
    target: WorkspaceTimeline,
    timelineTimeMs: number,
    points: ManualLandmarkInput[],
  ): Promise<FieldCalibrationFrame> {
    const media = target.timeline.medias[0];
    const file = this.result(media?.id);
    if (!media || !file) throw new Error('Primero procesa la calibración del clip');
    const timestampMs = fieldCalibrationTimestamp(file, timelineTimeMs, media.video.fromTime ?? 0);
    const frameIndex = Math.max(0, Math.round((timestampMs - file.startMs) * file.fps / 1_000));
    const frame = nearestFrame(file.frames, timestampMs);
    const saved = await this.saveManual(target, frameIndex, timestampMs, frame?.scene_id ?? 0, points);
    // Una ancla confirmada debe afectar el clip, no quedarse aislada en un
    // solo cuadro: se vuelve a propagar entre sus anclas vecinas.
    if (saved.state === 'confirmed') {
      void this._propagateCorrection(target, media, frameIndex).catch((error) => console.warn('No se pudo propagar la corrección manual', error));
    }
    return saved;
  }

  async improveAt(target: WorkspaceTimeline, timelineTimeMs: number): Promise<FieldCalibrationFrame> {
    const media = target.timeline.medias[0];
    const file = this.result(media?.id);
    if (!media || !file) throw new Error('Primero procesa la calibración del clip');
    const timestampMs = fieldCalibrationTimestamp(file, timelineTimeMs, media.video.fromTime ?? 0);
    const frameIndex = Math.max(0, Math.round((timestampMs - file.startMs) * file.fps / 1_000));
    const sceneId = this.player(media.id)?.frameAt(timestampMs)?.scene_id ?? 0;
    const frame = await this.queue.improveFrame({
      outputPath: this.calibrationPath(target, media),
      videoPath: getAbsolutePath(target.workspace, media.video),
      frameIndex,
      timestampMs,
      sceneId,
    });
    await this.load(target);
    if (frame.state === 'confirmed') {
      void this._propagateCorrection(target, media, frameIndex).catch((error) => console.warn('No se pudo propagar la mejora W18', error));
    }
    return frame;
  }

  /**
   * Rehace la calibración solo entre las anclas vecinas del cuadro corregido (Rust usa
   * los movimientos de cámara guardados: menos de un segundo, sin decodificar ni usar
   * los modelos). Antes cada corrección recalibraba el clip entero. Si no hay
   * movimientos guardados (calibraciones anteriores) se recalibra todo como antes.
   */
  private async _propagateCorrection(target: WorkspaceTimeline, media: TimelineMedia, frameIndex: number): Promise<void> {
    try {
      await invoke('field_calibration_repropagate', { outputPath: this.calibrationPath(target, media), frameIndex });
    } catch (error) {
      console.info('Sin propagación local; se recalibra el clip entero', error);
      await this.start(target);
      return;
    }
    await this.load(target);
  }

  private jobId(mediaId: string): string {
    return `field-${mediaId}`;
  }

  private _setResult(mediaId: string, value: LoadedFieldCalibration | null): void {
    const results = new Map(this._results());
    if (value) results.set(mediaId, value); else results.delete(mediaId);
    this._results.set(results);
  }
}

/** Margen antes y después de la secuencia, como la referencia (`DefaultOffset`): 10 s. */
export const FieldCalibrationMarginMs = 10_000;
/** Como la referencia: una secuencia de más de 3 minutos se confirma antes de calibrar. */
export const LongFieldCalibrationMs = 3 * 60 * 1000;
/**
 * Segundos de cálculo por segundo de video, para el aviso. Medido en una laptop sin GPU
 * dedicada (Ryzen 3500U, DirectML) con el build final: 20 s de video en unos 13 s.
 */
export const FieldCalibrationSecondsPerVideoSecond = 0.65;

/** Duración de la secuencia sin el margen (lo que la referencia compara con 3 minutos). */
export function fieldCalibrationSequenceMs(target: Pick<WorkspaceTimeline, 'timeline'>): number {
  const timeline = target.timeline;
  return Math.max(0, timeline.end - (timeline.endOffset ?? 0) - timeline.start - (timeline.startOffset ?? 0));
}

/** Tramo del video que se calibra: la secuencia más 10 s a cada lado, sin salirse del archivo. */
export function fieldCalibrationRange(target: Pick<WorkspaceTimeline, 'timeline'>): { startMs: number; endMs: number } {
  const timeline = target.timeline;
  const video = timeline.medias[0]?.video;
  const from = video?.fromTime ?? 0;
  const sequenceStart = timeline.start + (timeline.startOffset ?? 0) + from;
  const sequenceEnd = timeline.end - (timeline.endOffset ?? 0) + from;
  const videoEnd = video && video.length > 0 ? video.length : Number.POSITIVE_INFINITY;
  const startMs = Math.max(0, sequenceStart - FieldCalibrationMarginMs);
  const endMs = Math.max(startMs + 1, Math.min(videoEnd, sequenceEnd + FieldCalibrationMarginMs));
  return { startMs, endMs };
}

export function fieldCalibrationTimestamp(
  file: Pick<LocalFieldCalibration, 'startMs' | 'endMs'>,
  timelineTimeMs: number,
  mediaFromTimeMs = 0,
): number {
  // La línea de tiempo de medios comunica tiempo absoluto del archivo, mientras
  // algunos reproductores embebidos comunican tiempo relativo al recorte. No se
  // debe sumar `fromTime` dos veces cuando el cursor ya está dentro del intervalo.
  const direct = Math.round(timelineTimeMs);
  const timestamp = direct >= file.startMs && direct <= file.endMs
    ? direct
    : direct + mediaFromTimeMs;
  return Math.round(Math.max(file.startMs, Math.min(file.endMs, timestamp)));
}

export function nearestEditableFieldFrame(file: LocalFieldCalibration, timestampMs: number): FieldCalibrationFrame | null {
  const observed = file.frames.filter((frame) => frame.observations.length > 0);
  return nearestFrame(observed.length > 0 ? observed : file.frames, timestampMs);
}

function nearestFrame(frames: readonly FieldCalibrationFrame[], timestampMs: number): FieldCalibrationFrame | null {
  let nearest: FieldCalibrationFrame | null = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const frame of frames) {
    const candidate = Math.abs(frame.timestamp_ms - timestampMs);
    if (candidate < distance) {
      nearest = frame;
      distance = candidate;
    }
  }
  return nearest;
}

function fieldDimensions(media: TimelineMedia): { length: number; width: number } {
  const length = Number(media.field['lengthM'] ?? DefaultLengthM);
  const width = Number(media.field['widthM'] ?? DefaultWidthM);
  return {
    length: Number.isFinite(length) ? length : DefaultLengthM,
    width: Number.isFinite(width) ? width : DefaultWidthM,
  };
}
