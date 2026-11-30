import type { CameraCalibration, FieldCalibrationFrame, LocalFieldCalibration } from './local-field-calibration.model';
import { isUsableCalibrationFrame } from './local-field-calibration.model';

export interface ProjectedPoint { x: number; y: number }

/** Consulta O(log n) durante reproducción. Nunca rellena huecos ni cruza cortes. */
export class FieldCalibrationPlayer {
  private readonly frames: readonly FieldCalibrationFrame[];
  private readonly toleranceMs: number;

  constructor(readonly file: LocalFieldCalibration) {
    this.frames = file.frames.filter(isUsableCalibrationFrame);
    // Conserva el cuadro hasta el siguiente instante muestreado, con 10 % de
    // margen por redondeo de milisegundos; un hueco real sigue quedando vacío.
    this.toleranceMs = Math.max(1, 1_100 / file.fps);
  }

  frameAt(videoTimeMs: number): FieldCalibrationFrame | null {
    let low = 0;
    let high = this.frames.length - 1;
    let before = -1;
    while (low <= high) {
      const middle = (low + high) >>> 1;
      if (this.frames[middle].timestamp_ms <= videoTimeMs) {
        before = middle;
        low = middle + 1;
      } else high = middle - 1;
    }
    if (before < 0) return null;
    const frame = this.frames[before];
    return videoTimeMs - frame.timestamp_ms <= this.toleranceMs ? frame : null;
  }

  homographyAt(videoTimeMs: number): readonly number[] | null {
    return this.frameAt(videoTimeMs)?.field_to_video_homography ?? null;
  }

  cameraAt(videoTimeMs: number): CameraCalibration | null {
    return this.frameAt(videoTimeMs)?.camera ?? null;
  }

  projectionAt(videoTimeMs: number): readonly number[] | null {
    return this.cameraAt(videoTimeMs)?.projection_matrix ?? null;
  }

  project(fieldXMetres: number, fieldYMetres: number, videoTimeMs: number): ProjectedPoint | null {
    const h = this.homographyAt(videoTimeMs);
    if (!h) return null;
    const denominator = h[6] * fieldXMetres + h[7] * fieldYMetres + h[8];
    if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-9) return null;
    const x = (h[0] * fieldXMetres + h[1] * fieldYMetres + h[2]) / denominator;
    const y = (h[3] * fieldXMetres + h[4] * fieldYMetres + h[5]) / denominator;
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }

  /** Lleva un píxel del video al plano de la cancha en metros. */
  unproject(videoX: number, videoY: number, videoTimeMs: number): ProjectedPoint | null {
    const h = this.homographyAt(videoTimeMs);
    if (!h) return null;
    const a = h[0], b = h[1], c = h[2];
    const d = h[3], e = h[4], f = h[5];
    const g = h[6], i = h[7], j = h[8];
    const determinant = a * (e * j - f * i) - b * (d * j - f * g) + c * (d * i - e * g);
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) return null;
    const inverse = [
      (e * j - f * i) / determinant, (c * i - b * j) / determinant, (b * f - c * e) / determinant,
      (f * g - d * j) / determinant, (a * j - c * g) / determinant, (c * d - a * f) / determinant,
      (d * i - e * g) / determinant, (b * g - a * i) / determinant, (a * e - b * d) / determinant,
    ];
    const denominator = inverse[6] * videoX + inverse[7] * videoY + inverse[8];
    if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-9) return null;
    const x = (inverse[0] * videoX + inverse[1] * videoY + inverse[2]) / denominator;
    const y = (inverse[3] * videoX + inverse[4] * videoY + inverse[5]) / denominator;
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }

  /** Proyecta un punto 3D de la cancha. z=0 coincide exactamente con project(). */
  project3d(fieldXMetres: number, fieldYMetres: number, heightMetres: number, videoTimeMs: number): ProjectedPoint | null {
    const p = this.projectionAt(videoTimeMs);
    if (!p) return null;
    const denominator = p[8] * fieldXMetres + p[9] * fieldYMetres + p[10] * heightMetres + p[11];
    if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-9) return null;
    const x = (p[0] * fieldXMetres + p[1] * fieldYMetres + p[2] * heightMetres + p[3]) / denominator;
    const y = (p[4] * fieldXMetres + p[5] * fieldYMetres + p[6] * heightMetres + p[7]) / denominator;
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }
}
