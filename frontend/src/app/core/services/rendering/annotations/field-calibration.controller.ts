import { computed, signal } from '@angular/core';
import type {
  FieldCalibrationFrame, FootballLandmark, LandmarkObservation, ManualLandmarkInput,
} from '../binary-data/local-field-calibration.model';
import { FootballLandmarks, oppositeFootballLandmark } from '../binary-data/local-field-calibration.model';

const PreviewPoints = 4;
const ConfirmPoints = 6;

type Points = ReadonlyMap<FootballLandmark, ManualLandmarkInput>;

/** Estado de la herramienta manual. Las coordenadas siempre están en píxeles
 * del video original; el lienzo debe convertirlas antes de llamar setPoint. */
export class FieldCalibrationController {
  /** Vistos en la imagen: los que marca la persona y los que encontró el modelo. */
  private readonly _points = signal<Points>(new Map());
  /** Donde los pone la calibración que se está corrigiendo. */
  private readonly _suggested = signal<Points>(new Map());
  private readonly _selected = signal<FootballLandmark | null>(null);

  /**
   * Los que se ven y se guardan. Con seis propios los sugeridos sobran: tirarían de la cancha
   * hacia la calibración vieja, que es la que está mal.
   */
  readonly points = computed<Points>(() => {
    const own = this._points();
    return own.size >= ConfirmPoints ? own : new Map([...this._suggested(), ...own]);
  });
  readonly selected = this._selected.asReadonly();
  readonly count = computed(() => this.points().size);
  readonly canPreview = computed(() => this.points().size >= PreviewPoints);
  readonly canConfirm = computed(() => this.points().size >= ConfirmPoints);

  begin(frame: FieldCalibrationFrame | null, suggested: readonly ManualLandmarkInput[] = []): void {
    this._points.set(new Map((frame?.observations ?? []).map((observation) => [observation.landmark, toManual(observation)])));
    this._suggested.set(new Map(suggested.map((point) => [point.landmark, point])));
    this._selected.set(null);
  }

  /** La siguiente por marcar: primero las que la calibración actual ve en la imagen. */
  selectNext(): void {
    const current = FootballLandmarks.findIndex((item) => item.id === this._selected());
    const left = FootballLandmarks.slice(current + 1).filter((item) => !this._points().has(item.id));
    const next = left.find((item) => this._suggested().has(item.id)) ?? left[0];
    if (next) this._selected.set(next.id);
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
    for (const store of [this._points, this._suggested]) {
      const points = new Map(store());
      points.delete(landmark);
      store.set(points);
    }
  }

  clear(): void {
    this._points.set(new Map());
    this._suggested.set(new Map());
  }

  /** Invierte izquierda/derecha y arriba/abajo conservando la posición de
   * cada observación en la imagen. */
  rotate180(): void {
    for (const store of [this._points, this._suggested]) {
      const rotated = new Map<FootballLandmark, ManualLandmarkInput>();
      for (const point of store().values()) {
        const landmark = oppositeFootballLandmark(point.landmark);
        rotated.set(landmark, { ...point, landmark });
      }
      store.set(rotated);
    }
    const selected = this._selected();
    if (selected) this._selected.set(oppositeFootballLandmark(selected));
  }

  manualPoints(): ManualLandmarkInput[] {
    return [...this.points().values()];
  }
}

function toManual(observation: LandmarkObservation): ManualLandmarkInput {
  return {
    landmark: observation.landmark,
    x: observation.position_px[0],
    y: observation.position_px[1],
  };
}

