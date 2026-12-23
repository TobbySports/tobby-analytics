import type { FieldCalibrationFrame, LocalFieldCalibration } from './local-field-calibration.model';
import { isUsableCalibrationFrame } from './local-field-calibration.model';
import { Lens } from '../lens';

export interface ProjectedPoint { x: number; y: number }

/**
 * Matriz (3×3 del suelo o 3×4 con altura) entre dos mediciones seguidas. Una matriz proyectiva
 * vale lo mismo multiplicada por cualquier número: antes de mezclarlas se igualan en el centro de
 * la cancha, que siempre queda delante de la cámara.
 */
function between(a: readonly number[], b: readonly number[], t: number, center: readonly [number, number]): readonly number[] {
  const columns = a.length / 3;
  const depth = (m: readonly number[]) => m[2 * columns] * center[0] + m[2 * columns + 1] * center[1] + m[3 * columns - 1];
  const scale = depth(a) / depth(b);
  if (!Number.isFinite(scale) || scale === 0) return a;
  // La altura puede venir medida hacia el otro lado en una de las dos.
  const flip = columns === 4 && (a[2] * b[2] + a[6] * b[6] + a[10] * b[10]) * scale < 0 ? -1 : 1;
  return a.map((value, i) => value * (1 - t) + b[i] * scale * (columns === 4 && i % 4 === 2 ? flip : 1) * t);
}

/**
 * Consulta O(log n) durante reproducción. Entre dos mediciones seguidas del mismo plano calcula
 * la posición intermedia: la cancha se mide 12,5 veces por segundo y el video muestra más cuadros,
 * así que al mover la cámara los dibujos del césped avanzaban a saltos. Nunca rellena huecos ni
 * cruza cortes.
 */
export class FieldCalibrationPlayer {
  private readonly frames: readonly FieldCalibrationFrame[];
  private readonly toleranceMs: number;
  /** Lente del video en píxeles; `null` si no hay curvatura que corregir. */
  readonly lens: Lens | null;

  constructor(readonly file: LocalFieldCalibration) {
    this.frames = file.frames.filter(isUsableCalibrationFrame);
    // Conserva el cuadro hasta el siguiente instante muestreado, con 10 % de
    // margen por redondeo de milisegundos; un hueco real sigue quedando vacío.
    this.lens = Lens.forVideo(file.lensCurvature, file.videoWidth, file.videoHeight);
    this.toleranceMs = Math.max(1, 1_100 / file.fps);
  }

  /** La medición vigente en ese instante (sin calcular intermedias). */
  frameAt(videoTimeMs: number): FieldCalibrationFrame | null {
    const index = this._indexAt(videoTimeMs);
    return index < 0 ? null : this.frames[index];
  }

  private _indexAt(videoTimeMs: number): number {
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
    return before >= 0 && videoTimeMs - this.frames[before].timestamp_ms <= this.toleranceMs ? before : -1;
  }

  homographyAt(videoTimeMs: number): readonly number[] | null {
    return this._matricesAt(videoTimeMs).homography;
  }

  projectionAt(videoTimeMs: number): readonly number[] | null {
    return this._matricesAt(videoTimeMs).projection;
  }

  /** Dentro de un cuadro se pregunta muchas veces por el mismo instante. */
  private _last: { time: number; homography: readonly number[] | null; projection: readonly number[] | null } = { time: Number.NaN, homography: null, projection: null };

  private _matricesAt(videoTimeMs: number): { homography: readonly number[] | null; projection: readonly number[] | null } {
    if (this._last.time === videoTimeMs) return this._last;
    const index = this._indexAt(videoTimeMs);
    const frame = index < 0 ? null : this.frames[index];
    let homography: readonly number[] | null = frame?.field_to_video_homography ?? null;
    let projection: readonly number[] | null = frame?.camera?.projection_matrix ?? null;
    const next = frame ? this.frames[index + 1] : undefined;
    const gap = frame && next ? next.timestamp_ms - frame.timestamp_ms : 0;
    if (frame && next && next.scene_id === frame.scene_id && gap > 0 && gap <= this.toleranceMs) {
      const t = Math.min(1, (videoTimeMs - frame.timestamp_ms) / gap);
      const nextProjection = next.camera?.projection_matrix;
      // Las dos o ninguna: el suelo y la altura tienen que salir de la misma cámara.
      if (t > 0 && homography && next.field_to_video_homography && !projection === !nextProjection) {
        const center = [this.file.fieldLengthM / 2, this.file.fieldWidthM / 2] as const;
        homography = between(homography, next.field_to_video_homography, t, center);
        if (projection && nextProjection) projection = between(projection, nextProjection, t, center);
      }
    }
    this._last = { time: videoTimeMs, homography, projection };
    return this._last;
  }

  project(fieldXMetres: number, fieldYMetres: number, videoTimeMs: number): ProjectedPoint | null {
    const h = this.homographyAt(videoTimeMs);
    if (!h) return null;
    const denominator = h[6] * fieldXMetres + h[7] * fieldYMetres + h[8];
    if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-9) return null;
    const x = (h[0] * fieldXMetres + h[1] * fieldYMetres + h[2]) / denominator;
    const y = (h[3] * fieldXMetres + h[4] * fieldYMetres + h[5]) / denominator;
    return this._seen(x, y);
  }

  /** Lleva un píxel del video al plano de la cancha en metros. */
  unproject(videoX: number, videoY: number, videoTimeMs: number): ProjectedPoint | null {
    const h = this.homographyAt(videoTimeMs);
    if (!h) return null;
    const ideal = this.lens?.undistort(videoX, videoY) ?? { x: videoX, y: videoY };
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
    const denominator = inverse[6] * ideal.x + inverse[7] * ideal.y + inverse[8];
    if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-9) return null;
    const x = (inverse[0] * ideal.x + inverse[1] * ideal.y + inverse[2]) / denominator;
    const y = (inverse[3] * ideal.x + inverse[4] * ideal.y + inverse[5]) / denominator;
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
    return this._seen(x, y);
  }

  /** De la cámara perfecta al píxel del video. */
  private _seen(x: number, y: number): ProjectedPoint | null {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return this.lens?.distort(x, y) ?? { x, y };
  }
}
