import { Injectable, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  FieldCalibrationEvent, FieldCalibrationFrame, FieldCalibrationJob, FieldCalibrationRequest,
  ImproveCalibrationRequest, LocalFieldCalibration, ManualCalibrationRequest,
} from './local-field-calibration.model';
import { MaxLensCurvature, MaxShotCurvature } from '../lens';

const EventName = 'field-calibration';

/** Rust hace inferencia y seguimiento; la UI conserva progreso, cancelación y lectura. */
@Injectable({ providedIn: 'root' })
export class LocalFieldCalibrationQueue {
  private readonly _jobs = signal<ReadonlyMap<string, FieldCalibrationJob>>(new Map());
  private readonly _finished = new Map<string, (event: FieldCalibrationEvent) => void>();
  private _listening: Promise<UnlistenFn> | null = null;

  readonly jobs = this._jobs.asReadonly();

  job(id: string | null | undefined): FieldCalibrationJob | null {
    return id ? (this._jobs().get(id) ?? null) : null;
  }

  async start(request: FieldCalibrationRequest): Promise<FieldCalibrationEvent> {
    await this._listen();
    if (this.job(request.id)?.status === 'running') throw new Error('La calibración ya está en curso');
    this._setJob(request.id, { status: 'running', progress: 0, message: null });
    const completion = new Promise<FieldCalibrationEvent>((resolve) => this._finished.set(request.id, resolve));
    try {
      await invoke('field_calibration_start', { request });
    } catch (error) {
      this._finished.delete(request.id);
      this._setJob(request.id, { status: 'error', progress: 0, message: String(error) });
      throw error;
    }
    return completion;
  }

  async cancel(id: string): Promise<boolean> {
    return invoke<boolean>('field_calibration_cancel', { id });
  }

  /**
   * Retoma una calibración que sigue corriendo en Rust aunque esta ventana no la
   * empezó (se recargó, o se abrió de nuevo el proyecto): vuelve a escuchar su
   * progreso para que se vea y se pueda cancelar. Devuelve su final, o `null` si
   * no había nada en curso. Un error o cancelación de esta sesión queda visible.
   */
  async resume(id: string): Promise<FieldCalibrationEvent | null> {
    if (this.job(id)?.status === 'running') return null;
    const last = await invoke<FieldCalibrationEvent | null>('field_calibration_status', { id }).catch(() => null);
    if (!last) return null;
    if (last.status !== 'running') {
      if (last.status !== 'finished' && !this.job(id)) this._setJob(id, { status: last.status, progress: last.progress, message: last.message });
      return null;
    }
    await this._listen();
    // Pudo terminar mientras se preparaba la escucha: el aviso final ya llegó.
    if (this.job(id) && this.job(id)!.status !== 'running') return null;
    const completion = new Promise<FieldCalibrationEvent>((resolve) => this._finished.set(id, resolve));
    this._setJob(id, { status: 'running', progress: Math.max(0, Math.min(1, last.progress)), message: last.message });
    return completion;
  }

  async read(path: string): Promise<LocalFieldCalibration> {
    const raw = await invoke<string>('read_text_file', { path });
    const value = JSON.parse(raw) as LocalFieldCalibration;
    validateCalibrationFile(value);
    value.frames.sort((a, b) => a.timestamp_ms - b.timestamp_ms || a.frame_index - b.frame_index);
    return value;
  }

  saveManual(request: ManualCalibrationRequest): Promise<FieldCalibrationFrame> {
    return invoke<FieldCalibrationFrame>('field_calibration_save_manual', { request });
  }

  improveFrame(request: ImproveCalibrationRequest): Promise<FieldCalibrationFrame> {
    return invoke<FieldCalibrationFrame>('field_calibration_improve_frame', { request });
  }

  private _listen(): Promise<UnlistenFn> {
    this._listening ??= listen<FieldCalibrationEvent>(EventName, ({ payload }) => this._onEvent(payload));
    return this._listening;
  }

  private _onEvent(event: FieldCalibrationEvent): void {
    this._setJob(event.id, {
      status: event.status,
      progress: Math.max(0, Math.min(1, event.progress)),
      message: event.message,
    });
    if (event.status === 'running') return;
    const complete = this._finished.get(event.id);
    this._finished.delete(event.id);
    complete?.(event);
  }

  private _setJob(id: string, job: FieldCalibrationJob): void {
    const jobs = new Map(this._jobs());
    jobs.set(id, job);
    this._jobs.set(jobs);
  }
}
export function validateCalibrationFile(value: LocalFieldCalibration): void {
  if (![1, 2, 3, 4].includes(value.version) || !Array.isArray(value.frames)) throw new Error('Archivo de calibración incompatible');
  if (!(value.fps > 0) || !(value.videoWidth > 0) || !(value.videoHeight > 0)) throw new Error('Metadatos de calibración inválidos');
  if (!(Math.abs(value.lensCurvature ?? 0) <= MaxLensCurvature)) throw new Error('Curvatura de la lente inválida');
  if (value.sourceRate && !(value.sourceRate[0] > 0 && value.sourceRate[1] > 0)) throw new Error('Cuadros por segundo del video inválidos');
  let end = -1;
  for (const shot of value.shots ?? []) {
    const numbers = [shot.firstFrame, shot.lastFrame, ...(shot.center ?? []), ...(shot.curvature ?? []), ...(shot.crown ?? [])];
    const valid = numbers.length === 9 && numbers.every(Number.isFinite) && shot.firstFrame > end && shot.lastFrame >= shot.firstFrame;
    // La cámara está sobre el césped, y la altura se mide hacia abajo.
    if (!valid || !(shot.center[2] < 0) || shot.curvature.some((term) => Math.abs(term) > MaxShotCurvature)) throw new Error('Plano de calibración inválido');
    end = shot.lastFrame;
  }
  let previous = -1;
  for (const frame of value.frames) {
    if (!Number.isFinite(frame.timestamp_ms) || frame.timestamp_ms < previous) throw new Error('Cuadros de calibración desordenados');
    previous = frame.timestamp_ms;
    const matrix = frame.field_to_video_homography;
    if (matrix && (matrix.length !== 9 || matrix.some((item) => !Number.isFinite(item)))) throw new Error('Homografía inválida');
    const projection = frame.camera?.projection_matrix;
    if (projection && (projection.length !== 12 || projection.some((item) => !Number.isFinite(item)))) throw new Error('Matriz de cámara inválida');
  }
}
