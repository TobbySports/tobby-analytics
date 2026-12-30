import { Injectable, computed, inject, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { writeInOrder } from '../utils/ordered-writes';
import { joinPath } from '../libs/path';
import { NotificationType } from '../components/notifications-center/notification-center.model';
import type { TimelineMedia } from '../models/database/media.model';
import { messageOf } from '../utils/describe-error';
import { LatestRead } from '../utils/latest-read';
import { OpenCopies, mediaIdOf } from '../utils/open-copies';
import { ResultHolds } from '../utils/result-holds';
import { getAbsolutePath } from '../utils/workspace.utils';
import { NotificationsCenterService } from './notifications-center.service';
import type { WorkspaceTimeline } from './organizer/organizer-bridges';
import { UsualPitch, parsePitchSize, pitchSizeFileName, type PitchDimensions, type PitchSize } from './pitch-size';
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

/** Un cuadro medido por la calibración: su índice y la hora de su imagen en el archivo. */
export interface FieldSample { index: number; timeMs: number }

/** Con qué puntos empieza a corregirse un cuadro: los medidos en él o, si no hay, los de la cancha que se ve ahora. */
export interface FieldEditStart {
  sample: FieldSample;
  frame: FieldCalibrationFrame | null;
  suggested: ManualLandmarkInput[];
}

const LinesVisibleKey = 'tobby.fieldCalibration.linesVisible';

function readLinesVisible(): boolean {
  try { return localStorage.getItem(LinesVisibleKey) === '1'; } catch { return false; }
}

/** Orquesta la calibración de una secuencia sin duplicar matemáticas de Rust. */
@Injectable({ providedIn: 'root' })
export class FieldTrackingService {
  private readonly queue = inject(LocalFieldCalibrationQueue);
  private readonly notifications = inject(NotificationsCenterService);
  private readonly _results = signal<ReadonlyMap<string, LoadedFieldCalibration>>(new Map());
  /** Medidas de la cancha de cada video, por el archivo donde se guardan. */
  private readonly _pitchSizes = signal<ReadonlyMap<string, PitchSize>>(new Map());
  private readonly _copies = new OpenCopies();
  private readonly _reads = new LatestRead<LocalFieldCalibration>((key) => this.result(key));
  private readonly _holds = new ResultHolds((id) => this._dropResults(id), (id) => this.isRunning(id) || this._manualEdit()?.target.timeline.medias[0]?.id === id);
  private readonly _manualEdit = signal<FieldManualEdit | null>(null);
  private readonly _linesVisible = signal(readLinesVisible());

  readonly results = computed(() => this._results());
  readonly manualEdit = this._manualEdit.asReadonly();
  /** Preferencia del usuario: las líneas de calibración están ocultas salvo que las pida. */
  readonly linesVisible = this._linesVisible.asReadonly();

  /** Mantiene cargada la calibración de ese media hasta llamar a lo que devuelve. */
  hold(mediaId: string | null | undefined): () => void {
    return this._holds.hold(mediaId);
  }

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
    return mediaId ? (this._results().get(this._copies.resolve(mediaId))?.file ?? null) : null;
  }

  player(mediaId: string | null | undefined): FieldCalibrationPlayer | null {
    return mediaId ? (this._results().get(this._copies.resolve(mediaId))?.player ?? null) : null;
  }

  isRunning(mediaId: string | null | undefined): boolean {
    return this.job(mediaId)?.status === 'running';
  }

  calibrationPath(target: WorkspaceTimeline, media: TimelineMedia): string {
    return joinPath(joinPath(target.workspace.folderPath, 'tracking'), `${media.id}.cancha.json`);
  }

  private pitchSizePath(target: WorkspaceTimeline, media: TimelineMedia): string {
    return joinPath(joinPath(target.workspace.folderPath, 'tracking'), pitchSizeFileName(media.video.filePath));
  }

  /** Lo que mide la cancha del video, si ya se midió o la puso el usuario. */
  pitchSize(target: WorkspaceTimeline | null | undefined): PitchSize | null {
    const media = target?.timeline.medias[0];
    return target && media ? (this._pitchSizes().get(this.pitchSizePath(target, media)) ?? null) : null;
  }

  /** Las medidas con las que se calibra este video. */
  pitchDimensions(target: WorkspaceTimeline | null | undefined): PitchDimensions {
    const media = target?.timeline.medias[0];
    return this.pitchSize(target) ?? (media ? fieldDimensions(media) : UsualPitch);
  }

  /** Guarda las medidas que puso el usuario, para todos los clips del video. Dice si este se calibró con otras. */
  async savePitchSize(target: WorkspaceTimeline, { lengthM, widthM }: PitchDimensions): Promise<boolean> {
    const media = target.timeline.medias[0];
    if (!media) throw new Error('La secuencia no tiene video');
    const size: PitchSize = { version: 1, lengthM, widthM, source: 'manual' };
    const path = this.pitchSizePath(target, media);
    await writeInOrder('write_text_file', { path, content: JSON.stringify(size) });
    this._setPitchSize(path, size);
    const file = this.result(this._key(target, media));
    if (!file) return false;
    const [length, width] = file.requestedSize ?? [file.fieldLengthM, file.fieldWidthM];
    return length !== lengthM || width !== widthM;
  }

  private async _loadPitchSize(target: WorkspaceTimeline, media: TimelineMedia): Promise<void> {
    const path = this.pitchSizePath(target, media);
    const exists = await invoke<boolean>('path_exists', { path }).catch(() => false);
    const text = exists ? await invoke<string>('read_text_file', { path }).catch(() => '') : '';
    this._setPitchSize(path, parsePitchSize(text));
  }

  private _setPitchSize(path: string, size: PitchSize | null): void {
    const sizes = new Map(this._pitchSizes());
    if (size) sizes.set(path, size); else sizes.delete(path);
    this._pitchSizes.set(sizes);
  }

  /** Calibra el clip. Si la cancha del video todavía no se midió (o con `remeasure`), primero recorre el partido para medirla. */
  async start(target: WorkspaceTimeline, remeasure = false): Promise<LocalFieldCalibration | null> {
    const media = target.timeline.medias[0];
    if (!media) throw new Error('La secuencia no tiene video');
    this._copies.openFirst(target.workspace.folderPath, media.id);
    const { startMs, endMs } = fieldCalibrationRange(target);
    const dimensions = fieldDimensions(media);
    const outputPath = this.calibrationPath(target, media);
    const interruptedCache = await invoke<boolean>('path_exists', { path: `${outputPath}.cache.json` }).catch(() => false);
    const event = await this.queue.start({
      id: this.jobId(this._key(target, media)),
      videoPath: getAbsolutePath(target.workspace, media.video),
      startMs,
      endMs,
      fieldLengthM: dimensions.lengthM,
      fieldWidthM: dimensions.widthM,
      outputPath,
      force: !!this.result(this._key(target, media)) && !interruptedCache,
      pitchSizePath: this.pitchSizePath(target, media),
      remeasure,
    });
    // Aunque se cancele la calibración, la cancha pudo quedar medida.
    await this._loadPitchSize(target, media);
    if (event.status !== 'finished') return null;
    return this._load(target);
  }

  async cancel(target: WorkspaceTimeline): Promise<boolean> {
    const media = target.timeline.medias[0];
    return media ? this.queue.cancel(this.jobId(this._key(target, media))) : false;
  }

  /** Carga la calibración guardada (si existe). Es la de la copia que se está usando. */
  async load(target: WorkspaceTimeline): Promise<LocalFieldCalibration | null> {
    const media = target.timeline.medias[0];
    if (media) this._copies.open(target.workspace.folderPath, media.id);
    return this._load(target);
  }

  private async _load(target: WorkspaceTimeline): Promise<LocalFieldCalibration | null> {
    const media = target.timeline.medias[0];
    if (!media) return null;
    const path = this.calibrationPath(target, media);
    const key = this._key(target, media);
    void this._resume(target, key);
    return this._reads.run(key, async () => {
      await this._loadPitchSize(target, media);
      const exists = await invoke<boolean>('path_exists', { path }).catch(() => false);
      return exists ? this.queue.read(path) : null;
    }, (file) => this._setResult(key, file && { file, player: new FieldCalibrationPlayer(file) }));
  }

  /** Si la calibración sigue corriendo en Rust, vuelve a seguirla y carga el resultado al terminar. */
  private async _resume(target: WorkspaceTimeline, mediaId: string): Promise<void> {
    const event = await this.queue.resume(this.jobId(mediaId));
    if (event?.status === 'finished') await this._load(target).catch(() => null);
  }

  async remove(target: WorkspaceTimeline): Promise<void> {
    const media = target.timeline.medias[0];
    if (!media) return;
    const path = this.calibrationPath(target, media);
    const key = this._key(target, media);
    if (this.queue.job(this.jobId(key))?.status === 'running') throw new Error('No se pudo borrar la calibración: todavía se está calibrando. Cancélala antes');
    this._reads.discard(key);
    // La calibración va al final: si algo falla, sigue entera en pantalla y en el disco.
    for (const file of [`${path}.cache.json`, path]) {
      await invoke('remove_path', { path: file }).catch((error) => { throw new Error(`No se pudo borrar la calibración: ${messageOf(error)}`); });
    }
    // Otra pudo empezar mientras se borraba.
    this._reads.discard(key);
    this._setResult(key, null);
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
    await this._load(target);
    return frame;
  }

  /** El cuadro medido más cercano a ese instante del video, listo para corregirlo a mano. */
  editAt(target: WorkspaceTimeline, videoTimeMs: number): FieldEditStart | null {
    const player = this.player(target.timeline.medias[0]?.id);
    if (!player) return null;
    const sample = player.nearestSample(videoTimeMs);
    const frame = player.file.frames.find((item) => item.frame_index === sample.index) ?? null;
    return { sample, frame, suggested: frame?.observations.length ? [] : player.visibleLandmarks(sample.timeMs) };
  }

  /** Guarda los puntos marcados en la imagen de ese cuadro. */
  async saveManualAt(target: WorkspaceTimeline, sample: FieldSample, points: ManualLandmarkInput[]): Promise<FieldCalibrationFrame> {
    const media = target.timeline.medias[0];
    const file = this.result(media?.id);
    if (!media || !file) throw new Error('Primero procesa la calibración del clip');
    const saved = await this.saveManual(target, sample.index, Math.round(sample.timeMs), sceneOf(file, sample), points);
    // Una ancla confirmada debe afectar el clip, no quedarse aislada en un
    // solo cuadro: se vuelve a propagar entre sus anclas vecinas.
    if (saved.state === 'confirmed') {
      void this._propagateCorrection(target, media, sample.index).catch((error) => this._reportNotExtended(error));
    }
    return saved;
  }

  async improveAt(target: WorkspaceTimeline, timelineTimeMs: number): Promise<FieldCalibrationFrame> {
    const media = target.timeline.medias[0];
    const player = this.player(media?.id);
    if (!media || !player) throw new Error('Primero procesa la calibración del clip');
    const { file } = player;
    const sample = player.nearestSample(fieldCalibrationTimestamp(file, timelineTimeMs, media.video.fromTime ?? 0));
    const frame = await this.queue.improveFrame({
      outputPath: this.calibrationPath(target, media),
      videoPath: getAbsolutePath(target.workspace, media.video),
      frameIndex: sample.index,
      timestampMs: Math.round(sample.timeMs),
      sceneId: sceneOf(file, sample),
    });
    await this._load(target);
    if (frame.state === 'confirmed') {
      void this._propagateCorrection(target, media, sample.index).catch((error) => this._reportNotExtended(error));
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
      const job = this.queue.job(this.jobId(this._key(target, media)));
      if (job?.status === 'error') throw new Error(job.message ?? 'no se pudo recalibrar el clip');
      return;
    }
    await this._load(target);
  }

  /** La corrección está guardada, pero solo en su cuadro: sin decirlo, parecía aplicada a todo el clip. */
  private _reportNotExtended(error: unknown): void {
    this.notifications.addNotification({
      type: NotificationType.Warning, title: 'La corrección quedó solo en ese cuadro',
      description: [`Está guardada, pero no se pudo extender al resto del clip: ${messageOf(error)}`],
    });
  }

  private jobId(mediaId: string): string {
    return `field-${this._copies.resolve(mediaId)}`;
  }

  private _key(target: WorkspaceTimeline, media: TimelineMedia): string {
    return this._copies.key(target.workspace.folderPath, media.id);
  }

  private _dropResults(mediaId: string): void {
    for (const key of this._results().keys()) if (mediaIdOf(key) === mediaId) this._setResult(key, null);
  }

  /** La cancha de esa copia del proyecto, aunque la abierta sea otra (para exportar). */
  playerOf(target: WorkspaceTimeline): FieldCalibrationPlayer | null {
    const media = target.timeline.medias[0];
    return media ? this.player(this._key(target, media)) : null;
  }

  /** Carga la cancha de esa copia si falta, sin cambiar cuál es la abierta. */
  async ensure(target: WorkspaceTimeline): Promise<void> {
    if (!this.playerOf(target)) await this._load(target);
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
 * dedicada (Ryzen 3500U, DirectML) con el build final: 0,5 con una cámara táctica y casi 1 en
 * una transmisión con repeticiones y primeros planos.
 */
export const FieldCalibrationSecondsPerVideoSecond = 0.75;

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

/** El plano de un cuadro medido; si ahí no quedó nada, el del más cercano. */
function sceneOf(file: LocalFieldCalibration, sample: FieldSample): number {
  let scene = 0;
  let distance = Number.POSITIVE_INFINITY;
  for (const frame of file.frames) {
    const candidate = Math.abs(frame.frame_index - sample.index);
    if (candidate < distance) {
      scene = frame.scene_id;
      distance = candidate;
    }
  }
  return scene;
}

function fieldDimensions(media: TimelineMedia): PitchDimensions {
  const lengthM = Number(media.field['lengthM'] ?? UsualPitch.lengthM);
  const widthM = Number(media.field['widthM'] ?? UsualPitch.widthM);
  return {
    lengthM: Number.isFinite(lengthM) ? lengthM : UsualPitch.lengthM,
    widthM: Number.isFinite(widthM) ? widthM : UsualPitch.widthM,
  };
}
