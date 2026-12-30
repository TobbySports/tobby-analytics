/** Algunos archivos guardan la hora de cada cuadro redondeada al milisegundo (la misma holgura que `frame_source.rs`). */
const ShownSlackMs = 0.8;
/** El seguimiento de jugadores mide el último cuadro que ya empezó, sin holgura: solo cubre el redondeo de la cuenta. */
const MeasuredSlackMs = 0.1;

/**
 * Qué imagen del video se ve en cada instante. Los cuadros se cuentan desde el primero que midió
 * la calibración. Un video de 25 por segundo guardado a 30 o a 50 repite cuadros: ahí la imagen no
 * avanza, y lo que se dibuja encima tampoco debe avanzar.
 */
export class VideoImages {
  private readonly _perMs: number;

  /** `images`: por cada cuadro, `0` imagen nueva, `1` la misma del anterior, `2` la primera de otro plano. */
  constructor(private readonly _startMs: number, rate: readonly [number, number], private readonly _images = '') {
    this._perMs = rate[0] / rate[1] / 1000;
  }

  /** El cuadro que se ve en ese instante: el último que ya empezó. */
  frameAt(videoTimeMs: number, slackMs = ShownSlackMs): number {
    return Math.floor((videoTimeMs - this._startMs + slackMs) * this._perMs);
  }

  /** Cuántas imágenes nuevas aparecen después de `from` y hasta `to`. */
  newBetween(from: number, to: number): number {
    let count = 0;
    for (let frame = from + 1; frame <= to; frame++) if (this._images[frame] !== '1') count++;
    return count;
  }

  /** Si después de `from` y hasta `to` empieza otro plano. */
  cutBetween(from: number, to: number): boolean {
    for (let frame = from + 1; frame <= to; frame++) if (this._images[frame] === '2') return true;
    return false;
  }

  /** Cuánto del camino entre la imagen que se midió en `fromMs` y la de `toMs` lleva la que se ve en `atMs` (0..1). */
  progress(atMs: number, fromMs: number, toMs: number): number {
    const from = this.frameAt(fromMs, MeasuredSlackMs);
    const total = this.newBetween(from, this.frameAt(toMs, MeasuredSlackMs));
    return total > 0 ? Math.min(1, this.newBetween(from, this.frameAt(atMs)) / total) : 0;
  }
}
