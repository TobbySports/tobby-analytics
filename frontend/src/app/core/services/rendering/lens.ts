export interface LensPoint { x: number; y: number }

/** Más curvatura que esto no es de una lente de fútbol: el archivo está dañado. */
export const MaxLensCurvature = 0.2;

/**
 * Curvatura de la lente con la que se grabó, igual que `Lens` en Rust: el punto que daría una
 * cámara perfecta es `centro + v·(1 + k·|v|²)`, con `v` la posición en el video respecto al
 * centro, medida en medios anchos del video. Sirve en píxeles o en unidades del lienzo.
 */
export class Lens {
  /** Desde esta distancia (al cuadrado) la curva dejaría de crecer: se sigue en proporción. */
  readonly limit: number;

  constructor(readonly k: number, readonly centerX: number, readonly centerY: number, readonly halfWidth: number) {
    this.limit = k < 0 ? (-0.9025 / (3 * k)) : Number.MAX_VALUE;
  }

  /** Lente de un video, en píxeles; `null` si no hay curvatura que corregir. */
  static forVideo(k: number | undefined, width: number, height: number): Lens | null {
    return k ? new Lens(k, width / 2, height / 2, width / 2) : null;
  }

  /** De donde se ve en el video a donde lo pondría una cámara perfecta. */
  undistort(x: number, y: number): LensPoint {
    const [vx, vy] = [(x - this.centerX) / this.halfWidth, (y - this.centerY) / this.halfWidth];
    const factor = 1 + this.k * Math.min(vx * vx + vy * vy, this.limit);
    return { x: this.centerX + vx * factor * this.halfWidth, y: this.centerY + vy * factor * this.halfWidth };
  }

  /** De la cámara perfecta a donde se ve en el video. */
  distort(x: number, y: number): LensPoint {
    const [vx, vy] = [(x - this.centerX) / this.halfWidth, (y - this.centerY) / this.halfWidth];
    const factor = this._seenRatio(Math.hypot(vx, vy));
    return { x: this.centerX + vx * factor * this.halfWidth, y: this.centerY + vy * factor * this.halfWidth };
  }

  private _seenRatio(ideal: number): number {
    if (ideal < 1e-12) return 1;
    const turn = Math.sqrt(this.limit);
    if (this.k < 0 && ideal >= turn * (1 + this.k * this.limit)) return 1 / (1 + this.k * this.limit);
    let radius = ideal;
    for (let i = 0; i < 20; i++) {
      const step = (radius * (1 + this.k * radius * radius) - ideal) / (1 + 3 * this.k * radius * radius);
      radius -= step;
      if (Math.abs(step) < 1e-12) break;
    }
    return radius / ideal;
  }
}
