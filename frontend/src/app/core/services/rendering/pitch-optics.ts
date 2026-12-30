import { Lens, type LensPoint } from './lens';

/** Rectángulo del video en el lienzo. */
interface Rect { x: number; y: number; width: number; height: number }
/** Matriz 3×3 por filas. */
export type Matrix3x3 = readonly number[];

/**
 * El césped baja unos centímetros hacia las bandas y las líneas de meta para que drene. Desde la
 * cámara fija de un plano, un punto más bajo que el centro se ve igual que otro del plano un poco
 * más cerca de ella: el bombeo es una deformación fija de la cancha. Igual que `GroundSurface` en
 * Rust, en metros y con la altura hacia abajo.
 */
export class GroundSurface {
  constructor(
    readonly center: readonly [number, number, number],
    readonly crown: readonly [number, number],
    readonly halfLength: number,
    readonly halfWidth: number,
  ) {}

  private _pull(x: number, y: number): number {
    const unit = (value: number, half: number) => Math.min(1.3, Math.max(-1.3, (value - half) / half));
    const [u, v] = [unit(x, this.halfLength), unit(y, this.halfWidth)];
    const sag = this.crown[0] * u * u + this.crown[1] * v * v;
    return sag / (sag - this.center[2]);
  }

  /** Punto del plano donde se ve el césped que está en (x, y). */
  flatten(x: number, y: number): LensPoint {
    const pull = this._pull(x, y);
    return { x: x - (x - this.center[0]) * pull, y: y - (y - this.center[1]) * pull };
  }

  /** El punto de la cancha que se ve en ese punto del plano (inverso de `flatten`). */
  raise(x: number, y: number): LensPoint {
    let field = { x, y };
    for (let i = 0; i < 5; i++) {
      const pull = this._pull(field.x, field.y);
      field = { x: x + (field.x - this.center[0]) * pull, y: y + (field.y - this.center[1]) * pull };
    }
    return field;
  }
}

/** El césped de un cuadro: su forma y cómo se pasa de metros a la imagen de la cámara perfecta. */
export class PitchGround {
  readonly toImage: Matrix3x3;
  /** Con el signo puesto para que el tercer valor sea positivo delante de la cámara. */
  readonly toField: Matrix3x3;

  private constructor(readonly surface: GroundSurface, toImage: Matrix3x3, toField: Matrix3x3) {
    this.toImage = toImage;
    this.toField = toField;
  }

  /** `below`: un punto de la imagen donde seguro hay césped (abajo, en el centro). */
  static of(surface: GroundSurface, toImage: Matrix3x3, below: LensPoint): PitchGround | null {
    const inverse = invert3x3(toImage);
    if (!inverse) return null;
    const front = inverse[6] * below.x + inverse[7] * below.y + inverse[8];
    if (!Number.isFinite(front) || front === 0) return null;
    return new PitchGround(surface, toImage, front < 0 ? inverse.map((value) => -value) : inverse);
  }

  /** Pasa un punto de la imagen por el césped; sobre el horizonte no hay nada que mover. */
  private _through(point: LensPoint, move: (x: number, y: number) => LensPoint): LensPoint {
    const f = this.toField;
    const depth = f[6] * point.x + f[7] * point.y + f[8];
    if (!(depth > 0)) return point;
    const field = move((f[0] * point.x + f[1] * point.y + f[2]) / depth, (f[3] * point.x + f[4] * point.y + f[5]) / depth);
    const m = this.toImage;
    const w = m[6] * field.x + m[7] * field.y + m[8];
    const moved = { x: (m[0] * field.x + m[1] * field.y + m[2]) / w, y: (m[3] * field.x + m[4] * field.y + m[5]) / w };
    return Number.isFinite(moved.x) && Number.isFinite(moved.y) ? moved : point;
  }

  /** De donde se ve el césped a donde lo dibuja una cancha plana. */
  raise(point: LensPoint): LensPoint {
    return this._through(point, (x, y) => this.surface.raise(x, y));
  }

  /** De la cancha plana a donde se ve el césped. */
  flatten(point: LensPoint): LensPoint {
    return this._through(point, (x, y) => this.surface.flatten(x, y));
  }
}

/**
 * Lo que separa el video de la imagen donde se dibuja la cancha, que es la de una cámara perfecta
 * sobre un césped plano: la curva de la lente y el bombeo. En píxeles del video, o en unidades del
 * lienzo con `on`.
 */
export class PitchOptics {
  constructor(readonly lens: Lens, readonly ground: PitchGround | null) {}

  /** Del video a la imagen donde se dibuja. */
  undistort(x: number, y: number): LensPoint {
    const ideal = this.lens.undistort(x, y);
    return this.ground?.raise(ideal) ?? ideal;
  }

  /** De la imagen donde se dibuja al video. */
  distort(x: number, y: number): LensPoint {
    const ideal = this.ground?.flatten({ x, y }) ?? { x, y };
    return this.lens.distort(ideal.x, ideal.y);
  }

  /** La misma óptica con el video puesto en `rect`. */
  on(rect: Rect, videoHeight: number): PitchOptics {
    const { lens, ground } = this;
    const moved = new Lens(lens.k, rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width / 2, lens.k2);
    if (!ground) return new PitchOptics(moved, null);
    const [sx, sy] = [rect.width / (2 * lens.halfWidth), rect.height / videoHeight];
    const m = ground.toImage;
    const toCanvas = [0, 1, 2].map((i) => sx * m[i] + rect.x * m[6 + i])
      .concat([0, 1, 2].map((i) => sy * m[3 + i] + rect.y * m[6 + i]), m.slice(6));
    return new PitchOptics(moved, PitchGround.of(ground.surface, toCanvas, { x: moved.centerX, y: rect.y + rect.height }));
  }
}

export function invert3x3(m: Matrix3x3): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) return null;
  return [
    e * i - f * h, c * h - b * i, b * f - c * e,
    f * g - d * i, a * i - c * g, c * d - a * f,
    d * h - e * g, b * g - a * h, a * e - b * d,
  ].map((value) => value / determinant);
}
