import type { CalibrationShot, FieldCalibrationFrame, LocalFieldCalibration, ManualLandmarkInput } from './local-field-calibration.model';
import { footballLandmarkPlan, isUsableCalibrationFrame } from './local-field-calibration.model';
import { Lens } from '../lens';
import { GroundSurface, invert3x3, PitchGround, PitchOptics } from '../pitch-optics';
import { VideoImages } from './video-images';

export interface ProjectedPoint { x: number; y: number }

/** Con qué lente y qué césped se leen las matrices de un cuadro. */
interface View { lens: Lens; surface: GroundSurface | null }

/** Las mediciones de un instante: la vigente, y cuánto se avanzó desde `from` hacia la siguiente. */
interface Place { current: number; from: number; t: number }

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
 * la posición intermedia: la cancha se mide unas 12,5 veces por segundo y el video muestra más
 * cuadros, así que al mover la cámara los dibujos del césped avanzaban a saltos. Nunca rellena
 * huecos ni cruza cortes.
 */
export class FieldCalibrationPlayer {
  private readonly frames: readonly FieldCalibrationFrame[];
  /** Con qué cuadro del video se hizo cada medición. `null` en las calibraciones anteriores: solo se sabe la hora. */
  readonly images: VideoImages | null;
  /** Dónde está cada medición: su cuadro del video o, si no se sabe, su hora. */
  private readonly positions: readonly number[];
  /** Hasta dónde vale una medición, en las mismas unidades. */
  private readonly reach: number;
  /** La del plano de cada cuadro de `frames`; fuera de los planos seguidos, la de todo el clip. */
  private readonly views: readonly View[];

  constructor(readonly file: LocalFieldCalibration) {
    this.frames = file.frames.filter(isUsableCalibrationFrame);
    const rate = file.sourceRate;
    if (rate) {
      this.images = new VideoImages(file.startMs, rate, file.images);
      const step = Math.max(1, Math.round(rate[0] / rate[1] / file.fps));
      this.positions = this.frames.map((frame) => frame.frame_index * step);
      this.reach = step;
    } else {
      this.images = null;
      this.positions = this.frames.map((frame) => frame.timestamp_ms);
      // Conserva el cuadro hasta el siguiente instante muestreado, con 10 % de
      // margen por redondeo de milisegundos; un hueco real sigue quedando vacío.
      this.reach = Math.max(1, 1_100 / file.fps);
    }
    const clip: View = { lens: Lens.forVideo(file.lensCurvature ?? 0, file.videoWidth, file.videoHeight), surface: null };
    const shots = (file.shots ?? []).map((shot) => ({ shot, view: this._viewOf(shot) }));
    let next = 0;
    this.views = this.frames.map(({ frame_index: index }) => {
      while (next < shots.length && shots[next].shot.lastFrame < index) next++;
      return next < shots.length && shots[next].shot.firstFrame <= index ? shots[next].view : clip;
    });
  }

  private _viewOf({ center, curvature, crown }: CalibrationShot): View {
    const { videoWidth, videoHeight, fieldLengthM, fieldWidthM } = this.file;
    return {
      lens: Lens.forVideo(curvature[0], videoWidth, videoHeight, curvature[1]),
      surface: new GroundSurface(center, crown, fieldLengthM / 2, fieldWidthM / 2),
    };
  }

  /** La medición vigente en ese instante (sin calcular intermedias). */
  frameAt(videoTimeMs: number): FieldCalibrationFrame | null {
    const place = this._placeAt(videoTimeMs);
    return place && this.frames[place.current];
  }

  /** La medición más cercana a la imagen de ese instante, sin cruzar un corte: su índice y su hora. */
  nearestSample(videoTimeMs: number): { index: number; timeMs: number } {
    const { startMs, endMs, fps } = this.file;
    const { images, reach } = this;
    let index = Math.round(((videoTimeMs - startMs) * fps) / 1000);
    if (images) {
      const at = images.frameAt(videoTimeMs);
      const before = Math.floor(at / reach);
      if (images.cutBetween(before * reach, at)) index = before + 1;
      else if (images.cutBetween(at, (before + 1) * reach)) index = before;
      else index = Math.round(at / reach);
    }
    const last = Math.ceil(((endMs - startMs) * fps) / 1000 - 1e-6) - 1;
    index = Math.max(0, Math.min(last, index));
    return { index, timeMs: startMs + (index * 1000) / fps };
  }

  /** Dentro de un cuadro se pregunta muchas veces por el mismo instante. */
  private _lastPlace: { time: number; place: Place | null } = { time: Number.NaN, place: null };

  private _placeAt(videoTimeMs: number): Place | null {
    if (this._lastPlace.time !== videoTimeMs) this._lastPlace = { time: videoTimeMs, place: this._findPlace(videoTimeMs) };
    return this._lastPlace.place;
  }

  private _findPlace(videoTimeMs: number): Place | null {
    const { images, positions, reach } = this;
    const at = images ? images.frameAt(videoTimeMs) : videoTimeMs;
    const before = this._lastUntil(at);
    if (!images) {
      if (before < 0 || at - positions[before] > reach) return null;
      const t = this._joined(before) ? Math.min(1, (at - positions[before]) / (positions[before + 1] - positions[before])) : 0;
      return { current: before, from: before, t };
    }
    const measured = Math.floor(at / reach) * reach;
    if (!images.cutBetween(measured, at)) {
      if (positions[before] !== measured) return null;
      if (at === measured) return { current: before, from: before, t: 0 };
      // Tras la última medición de un plano la cámara se sigue moviendo hasta el corte.
      const from = this._joined(before) ? before : before - 1;
      return { current: before, from: this._joined(from) ? from : before, t: this._advance(from, at) };
    }
    // Ya es otro plano, aunque todavía no se haya medido.
    const next = before + 1;
    if (positions[next] !== measured + reach || images.cutBetween(at, positions[next])) return null;
    return { current: next, from: next, t: this._advance(next, at) };
  }

  /** La última medición hasta esa posición. */
  private _lastUntil(position: number): number {
    let low = 0;
    let high = this.positions.length - 1;
    let last = -1;
    while (low <= high) {
      const middle = (low + high) >>> 1;
      if (this.positions[middle] <= position) {
        last = middle;
        low = middle + 1;
      } else high = middle - 1;
    }
    return last;
  }

  /** Si una medición y la siguiente son seguidas y del mismo plano. */
  private _joined(index: number): boolean {
    const [frame, next] = [this.frames[index], this.frames[index + 1]];
    const gap = this.positions[index + 1] - this.positions[index];
    return !!frame && !!next && frame.scene_id === next.scene_id && this.views[index] === this.views[index + 1] && gap > 0 && gap <= this.reach;
  }

  /** Cuántas veces cabe lo avanzado desde una medición en lo que hay hasta la siguiente, en imágenes distintas. */
  private _advance(from: number, at: number): number {
    if (!this._joined(from)) return 0;
    const [start, end] = [this.positions[from], this.positions[from + 1]];
    const total = this.images!.newBetween(start, end);
    if (!total) return 0;
    return (at < start ? -this.images!.newBetween(at, start) : this.images!.newBetween(start, at)) / total;
  }

  homographyAt(videoTimeMs: number): readonly number[] | null {
    return this._matricesAt(videoTimeMs).homography;
  }

  projectionAt(videoTimeMs: number): readonly number[] | null {
    return this._matricesAt(videoTimeMs).projection;
  }

  /** Lo que separa el video de la imagen donde se dibuja; `null` si son la misma. */
  opticsAt(videoTimeMs: number): PitchOptics | null {
    if (this._lastOptics.time === videoTimeMs) return this._lastOptics.optics;
    const view = this._viewAt(videoTimeMs);
    const homography = view?.surface && this.homographyAt(videoTimeMs);
    const bottom = { x: this.file.videoWidth / 2, y: this.file.videoHeight };
    const ground = homography ? PitchGround.of(view!.surface!, homography, bottom) : null;
    const optics = view && (view.lens.k || view.lens.k2 || ground) ? new PitchOptics(view.lens, ground) : null;
    this._lastOptics = { time: videoTimeMs, optics };
    return optics;
  }
  private _lastOptics: { time: number; optics: PitchOptics | null } = { time: Number.NaN, optics: null };

  private _viewAt(videoTimeMs: number): View | null {
    const place = this._placeAt(videoTimeMs);
    return place && this.views[place.current];
  }

  private _last: { time: number; homography: readonly number[] | null; projection: readonly number[] | null } = { time: Number.NaN, homography: null, projection: null };

  private _matricesAt(videoTimeMs: number): { homography: readonly number[] | null; projection: readonly number[] | null } {
    if (this._last.time === videoTimeMs) return this._last;
    const place = this._placeAt(videoTimeMs);
    const matrices = (frame: FieldCalibrationFrame | null) => ({
      homography: frame?.field_to_video_homography ?? null,
      projection: frame?.camera?.projection_matrix ?? null,
    });
    let { homography, projection }: { homography: readonly number[] | null; projection: readonly number[] | null } = matrices(place && this.frames[place.current]);
    if (place?.t) {
      const [from, to] = [matrices(this.frames[place.from]), matrices(this.frames[place.from + 1])];
      // Las dos o ninguna: el suelo y la altura tienen que salir de la misma cámara.
      if (from.homography && to.homography && !from.projection === !to.projection) {
        const center = [this.file.fieldLengthM / 2, this.file.fieldWidthM / 2] as const;
        homography = between(from.homography, to.homography, place.t, center);
        projection = from.projection && to.projection && between(from.projection, to.projection, place.t, center);
      }
    }
    this._last = { time: videoTimeMs, homography, projection };
    return this._last;
  }

  project(fieldXMetres: number, fieldYMetres: number, videoTimeMs: number): ProjectedPoint | null {
    const [h, view] = [this.homographyAt(videoTimeMs), this._viewAt(videoTimeMs)];
    if (!h || !view) return null;
    const flat = view.surface?.flatten(fieldXMetres, fieldYMetres) ?? { x: fieldXMetres, y: fieldYMetres };
    const ideal = applyMatrix(h, flat);
    return ideal && view.lens.distort(ideal.x, ideal.y);
  }

  /** Lleva un píxel del video a la cancha en metros. */
  unproject(videoX: number, videoY: number, videoTimeMs: number): ProjectedPoint | null {
    const [h, view] = [this.homographyAt(videoTimeMs), this._viewAt(videoTimeMs)];
    if (!h || !view) return null;
    const inverse = invert3x3(h);
    const flat = inverse && applyMatrix(inverse, view.lens.undistort(videoX, videoY));
    return flat && (view.surface?.raise(flat.x, flat.y) ?? flat);
  }

  /** Dónde cae en la imagen de `toMs` un punto del césped marcado en la de `fromMs`. */
  carry(point: ProjectedPoint, fromMs: number, toMs: number): ProjectedPoint {
    if (this.frameAt(fromMs)?.scene_id !== this.frameAt(toMs)?.scene_id) return point;
    const field = this.unproject(point.x, point.y, fromMs);
    return (field && this.project(field.x, field.y, toMs)) ?? point;
  }

  /** Las referencias de la cancha que se ven en ese instante, en píxeles del video. */
  visibleLandmarks(videoTimeMs: number): ManualLandmarkInput[] {
    const h = this.homographyAt(videoTimeMs);
    if (!h) return [];
    const { videoWidth, videoHeight, fieldLengthM, fieldWidthM } = this.file;
    const depth = (x: number, y: number) => h[6] * x + h[7] * y + h[8];
    const front = Math.sign(depth(fieldLengthM / 2, fieldWidthM / 2));
    return footballLandmarkPlan(fieldLengthM, fieldWidthM).flatMap(({ id, x, y }) => {
      const seen = depth(x, y) * front > 0 ? this.project(x, y, videoTimeMs) : null;
      const inside = seen && seen.x >= 0 && seen.x <= videoWidth && seen.y >= 0 && seen.y <= videoHeight;
      return inside ? [{ landmark: id, x: seen.x, y: seen.y }] : [];
    });
  }

  /** Proyecta un punto 3D de la cancha. z=0 coincide con project(). */
  project3d(fieldXMetres: number, fieldYMetres: number, heightMetres: number, videoTimeMs: number): ProjectedPoint | null {
    const p = this.projectionAt(videoTimeMs);
    if (!p) return null;
    const denominator = p[8] * fieldXMetres + p[9] * fieldYMetres + p[10] * heightMetres + p[11];
    if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-9) return null;
    const x = (p[0] * fieldXMetres + p[1] * fieldYMetres + p[2] * heightMetres + p[3]) / denominator;
    const y = (p[4] * fieldXMetres + p[5] * fieldYMetres + p[6] * heightMetres + p[7]) / denominator;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return this.opticsAt(videoTimeMs)?.distort(x, y) ?? { x, y };
  }
}

function applyMatrix(m: readonly number[], point: ProjectedPoint): ProjectedPoint | null {
  const denominator = m[6] * point.x + m[7] * point.y + m[8];
  if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-9) return null;
  const x = (m[0] * point.x + m[1] * point.y + m[2]) / denominator;
  const y = (m[3] * point.x + m[4] * point.y + m[5]) / denominator;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}
