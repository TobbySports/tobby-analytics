import { computed, signal } from '@angular/core';
import type {
  FieldCalibrationFrame, FootballLandmark, LandmarkObservation, ManualLandmarkInput,
} from '../binary-data/local-field-calibration.model';
import { oppositeFootballLandmark } from '../binary-data/local-field-calibration.model';

/** Estado de la herramienta manual. Las coordenadas siempre están en píxeles
 * del video original; el lienzo debe convertirlas antes de llamar setPoint. */
export class FieldCalibrationController {
  private readonly _points = signal<ReadonlyMap<FootballLandmark, ManualLandmarkInput>>(new Map());
  private readonly _selected = signal<FootballLandmark | null>(null);

  readonly points = this._points.asReadonly();
  readonly selected = this._selected.asReadonly();
  readonly count = computed(() => this._points().size);
  readonly canPreview = computed(() => this._points().size >= 4);
  readonly canConfirm = computed(() => this._points().size >= 6);

  begin(frame: FieldCalibrationFrame | null): void {
    const points = new Map<FootballLandmark, ManualLandmarkInput>();
    for (const observation of frame?.observations ?? []) points.set(observation.landmark, toManual(observation));
    this._points.set(points);
    this._selected.set(null);
  }

  select(landmark: FootballLandmark | null): void {
    this._selected.set(landmark);
  }

  setPoint(landmark: FootballLandmark, x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('La posición del punto no es válida');
    const points = new Map(this._points());
    points.set(landmark, { landmark, x, y });
    this._points.set(points);
  }

  setSelectedPoint(x: number, y: number): boolean {
    const landmark = this._selected();
    if (!landmark) return false;
    this.setPoint(landmark, x, y);
    return true;
  }

  remove(landmark: FootballLandmark): void {
    const points = new Map(this._points());
    points.delete(landmark);
    this._points.set(points);
  }

  clear(): void {
    this._points.set(new Map());
  }

  /** Invierte izquierda/derecha y arriba/abajo conservando la posición de
   * cada observación en la imagen. */
  rotate180(): void {
    const rotated = new Map<FootballLandmark, ManualLandmarkInput>();
    for (const point of this._points().values()) {
      const landmark = oppositeFootballLandmark(point.landmark);
      rotated.set(landmark, { ...point, landmark });
    }
    const selected = this._selected();
    this._points.set(rotated);
    if (selected) this._selected.set(oppositeFootballLandmark(selected));
  }

  manualPoints(): ManualLandmarkInput[] {
    return [...this._points().values()];
  }
}

function toManual(observation: LandmarkObservation): ManualLandmarkInput {
  return {
    landmark: observation.landmark,
    x: observation.position_px[0],
    y: observation.position_px[1],
  };
}

