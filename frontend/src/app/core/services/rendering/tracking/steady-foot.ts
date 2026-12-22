import type { FieldCalibrationPlayer, ProjectedPoint } from '../binary-data/field-calibration-player';

/** Pies de un jugador en un cuadro: centro abajo de su caja, en píxeles del video. */
export type FootAt = (videoTimeMs: number) => ProjectedPoint | null;

/** Peso de cada muestra según su distancia al cuadro (la propia, la vecina y la siguiente). */
const Weights = [3, 2, 1];
/** Un jugador no pasa de 12 m/s; con medio metro de margen por el error de la caja. */
const MaxSpeed = 12;
const Margin = 0.5;

/**
 * Pies estabilizados de un jugador, en píxeles del video. El centro de la caja va y viene con
 * cada zancada aunque el jugador corra recto, y el anillo temblaba con él. Se promedia sobre el
 * césped (así no cuenta el movimiento de la cámara) con el mismo número de muestras a cada lado,
 * de modo que no se atrasa ni se adelanta. Medido en un clip real: el temblor baja de 5,9 a
 * 2,3 cm y el dibujo se aparta de los pies un 0,6 % de la estatura. `null` sin cancha calibrada.
 */
export function steadyFoot(player: FieldCalibrationPlayer, footAt: FootAt, videoTimeMs: number): ProjectedPoint | null {
  const foot = footAt(videoTimeMs);
  const frame = player.frameAt(videoTimeMs);
  const here = foot && frame ? player.unproject(foot.x, foot.y, videoTimeMs) : null;
  if (!frame || !here) return null;
  const step = 1000 / player.file.fps;
  // Se promedia en los instantes en que se midió la cancha.
  const cache = new Map<number, ProjectedPoint | null>();
  const sample = (k: number): ProjectedPoint | null => {
    if (!cache.has(k)) {
      // Un margen mínimo: las marcas de tiempo vienen redondeadas.
      const time = frame.timestamp_ms + (k + 0.02) * step;
      const at = footAt(time);
      const point = at ? player.unproject(at.x, at.y, time) : null;
      cache.set(k, point);
    }
    return cache.get(k)!;
  };
  /** Cuánto hay que mover la muestra `k` para quitarle el vaivén. */
  const shift = (k: number): ProjectedPoint | null => {
    const own = sample(k);
    if (!own) return null;
    let [x, y, total] = [own.x * Weights[0], own.y * Weights[0], Weights[0]];
    for (let i = 1; i < Weights.length; i++) {
      const [before, after] = [sample(k - i), sample(k + i)];
      const reach = Margin + (MaxSpeed * i * step) / 1000;
      // Sin las dos vecinas (o con un salto a otro jugador o a otro plano) se deja de promediar.
      if (!before || !after || [before, after].some((p) => Math.hypot(p.x - own.x, p.y - own.y) > reach)) break;
      x += Weights[i] * (before.x + after.x);
      y += Weights[i] * (before.y + after.y);
      total += 2 * Weights[i];
    }
    return { x: x / total - own.x, y: y / total - own.y };
  };
  const from = shift(0);
  if (!from) return foot;
  const to = shift(1) ?? from;
  const t = Math.min(1, Math.max(0, (videoTimeMs - frame.timestamp_ms) / step));
  return player.project(here.x + from.x + (to.x - from.x) * t, here.y + from.y + (to.y - from.y) * t, videoTimeMs) ?? foot;
}
