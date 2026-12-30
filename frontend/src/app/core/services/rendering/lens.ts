export interface LensPoint { x: number; y: number }

/** Más curvatura que esto no es de una lente de fútbol: el archivo está dañado. */
export const MaxLensCurvature = 0.2;
/** En un plano seguido por su pintura los dos términos se compensan y pueden ser mayores. */
export const MaxShotCurvature = 1;

/**
 * Curvatura de la lente con la que se grabó, igual que `Lens` en Rust: el punto que daría una
 * cámara perfecta es `centro + v·(1 + k·|v|² + k2·|v|⁴)`, con `v` la posición en el video respecto
 * al centro, medida en medios anchos del video. Sirve en píxeles o en unidades del lienzo.
 */
export class Lens {
  /** Desde esta distancia (al cuadrado) la curva dejaría de crecer: se sigue en proporción. */
  readonly limit: number;

  constructor(readonly k: number, readonly centerX: number, readonly centerY: number, readonly halfWidth: number, readonly k2 = 0) {
    this.limit = growthLimit(k, k2);
  }

  /** Lente de un video, en píxeles. */
  static forVideo(k: number, width: number, height: number, k2 = 0): Lens {
    return new Lens(k, width / 2, height / 2, width / 2, k2);
  }

  private _factor(squared: number): number {
    const r = Math.min(squared, this.limit);
    return 1 + r * (this.k + r * this.k2);
  }

  /** De donde se ve en el video a donde lo pondría una cámara perfecta. */
  undistort(x: number, y: number): LensPoint {
    const [vx, vy] = [(x - this.centerX) / this.halfWidth, (y - this.centerY) / this.halfWidth];
    const factor = this._factor(vx * vx + vy * vy);
    return { x: this.centerX + vx * factor * this.halfWidth, y: this.centerY + vy * factor * this.halfWidth };
  }

  /** De la cámara perfecta a donde se ve en el video. */
  distort(x: number, y: number): LensPoint {
    const [vx, vy] = [(x - this.centerX) / this.halfWidth, (y - this.centerY) / this.halfWidth];
    const factor = this._seenRatio(Math.hypot(vx, vy));
    return { x: this.centerX + vx * factor * this.halfWidth, y: this.centerY + vy * factor * this.halfWidth };
  }

  private _seenRatio(ideal: number): number {
    if ((!this.k && !this.k2) || ideal < 1e-12) return 1;
    const edge = Math.sqrt(this.limit);
    const farthest = edge * this._factor(this.limit);
    if (ideal >= farthest) return edge / farthest;
    let radius = Math.min(ideal, edge);
    for (let i = 0; i < 20; i++) {
      const r = radius * radius;
      const step = (radius * (1 + r * (this.k + r * this.k2)) - ideal) / Math.max(0.05, 1 + r * (3 * this.k + 5 * r * this.k2));
      radius = Math.min(edge, Math.max(0, radius - step));
      if (Math.abs(step) < 1e-13) break;
    }
    return radius / ideal;
  }
}

/** Distancia al centro (al cuadrado) donde a la curva le queda un 10 % de crecimiento. */
function growthLimit(k: number, k2: number): number {
  const left = 0.9025;
  // 1 + 3·k·r + 5·k2·r² = 1 - left
  const [a, b] = [5 * k2, 3 * k];
  const root = Math.sqrt(b * b - 4 * a * left);
  const roots = Math.abs(a) < 1e-12 ? [-left / b] : [(-b - root) / (2 * a), (-b + root) / (2 * a)];
  return Math.min(Number.MAX_VALUE, ...roots.filter((r) => Number.isFinite(r) && r > 0));
}
