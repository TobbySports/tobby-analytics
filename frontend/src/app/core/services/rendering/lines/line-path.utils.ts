import { cumulativeLengths, DefaultCurveTolerance, subdivideQuadratic, truncatePolyline, Vec3 } from '../geometry/curve.utils';
import { buildArrowHead, mergeRibbons, RibbonData } from '../geometry/ribbon-geometry';

// Calculo puro de las lineas dibujadas (flechas de pase, recorridos...):
// cada tramo entre dos puntos es una curva cuadratica que se puede curvar y
// levantar. Sin GPU: se prueba directo.

export interface SegmentSettings {
  /** Curvatura (-1..1 aprox.). En 2D corre el vertice a lo largo; en 3D hacia un costado. */
  curvature: number;
  /** En 2D: cuanto se arquea hacia un costado; en 3D: altura del arco (Z). */
  height: number;
  /** Solo 3D: -1..1 = en que punta arranca/termina mas alto. */
  heightCenter: number;
  is3d: boolean;
  tolerance?: number;
  /** Solo 3D: la altura del punto de control se multiplica por la proporción de la cancha (como la referencia). */
  fieldAspectRatio?: number;
}

/**
 * Curva de un tramo de `a` a `b`.
 *   - 2D: el vertice se corre a lo largo (`curvature`) y se arquea hacia el
 *     costado (`height`), siempre hacia el mismo lado en pantalla.
 *   - 3D: el vertice sube a `height` y se corre al costado (`curvature`);
 *     `heightCenter` levanta una punta (pase alto que sale o llega arriba).
 */
export function buildSegmentCurve(a: Vec3, b: Vec3, settings: SegmentSettings): Vec3[] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const distance = Math.hypot(dx, dy);
  if (distance <= 1e-9) {
    return [[...a] as Vec3];
  }
  const dir = [dx / distance, dy / distance];
  const normal = [-dir[1], dir[0]];
  let start: Vec3 = [...a] as Vec3;
  let end: Vec3 = [...b] as Vec3;
  let control: Vec3;
  if (settings.is3d) {
    const startHeight = settings.height * Math.max(0, -settings.heightCenter);
    const endHeight = settings.height * Math.max(0, settings.heightCenter);
    start = [a[0], a[1], a[2] + startHeight];
    end = [b[0], b[1], b[2] + endHeight];
    const lateral = settings.curvature * 0.25;
    control = [a[0] + dir[0] * distance * 0.5 + normal[0] * lateral, a[1] + dir[1] * distance * 0.5 + normal[1] * lateral, (a[2] + b[2]) * 0.5 + settings.height * (settings.fieldAspectRatio ?? 1)];
  } else {
    const along = distance * 0.5 + settings.curvature * distance * 0.5;
    // Arqueo siempre hacia el mismo lado de la pantalla, vaya la linea hacia donde vaya.
    const side = Math.sign(-dir[0]) || 1;
    const lateral = side * settings.height * 4.0;
    control = [a[0] + dir[0] * along + normal[0] * lateral, a[1] + dir[1] * along + normal[1] * lateral, (a[2] + b[2]) * 0.5];
  }
  return subdivideQuadratic(start, control, end, settings.tolerance ?? DefaultCurveTolerance, [start]);
}

/** Une los tramos de todos los puntos (y vuelve al primero si es cerrada). */
export function buildPolylineCurve(points: readonly Vec3[], settings: SegmentSettings, closed = false): Vec3[] {
  if (points.length < 2) {
    return points.map((p) => [...p] as Vec3);
  }
  const path: Vec3[] = [];
  const count = closed && points.length > 2 ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const segment = buildSegmentCurve(points[i], points[(i + 1) % points.length], settings);
    path.push(...(i === 0 ? segment : segment.slice(1)));
  }
  return path;
}

/**
 * Sombra de la linea: la misma recorrida aplastada al suelo (Z = 0). Si la
 * linea no se levanta, se corre un poco hacia abajo en pantalla (`offset`).
 */
export function buildShadowPath(points: readonly Vec3[], settings: SegmentSettings, offset: number, closed = false): Vec3[] {
  const flat = settings.is3d ? buildPolylineCurve(points, settings, closed) : buildPolylineCurve(points, { ...settings, height: 0 }, closed);
  const lifted = settings.height > 0;
  if (lifted || points.length < 2) {
    return flat.map(([x, y]) => [x, y, 0]);
  }
  // Corrimiento perpendicular al primer tramo, hacia abajo en pantalla.
  const dx = points[1][0] - points[0][0];
  const dy = points[1][1] - points[0][1];
  const length = Math.hypot(dx, dy) || 1;
  let nx = -dy / length;
  let ny = dx / length;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  return flat.map(([x, y]) => [x + nx * offset, y + ny * offset, 0]);
}

/**
 * Parte visible de la linea entre las fracciones `from` y `to` de su largo:
 * para dibujarla de a poco (to crece) o borrarla desde el inicio (from crece).
 */
export function slicePath(points: readonly Vec3[], from: number, to: number): Vec3[] {
  if (points.length < 2) {
    return points.map((p) => [...p] as Vec3);
  }
  const end = Math.min(1, Math.max(0, to));
  const start = Math.min(end, Math.max(0, from));
  const head = truncatePolyline(points, end);
  if (start <= 0) {
    return head;
  }
  const reversed = [...head].reverse();
  const total = cumulativeLengths(points)[points.length - 1] * end;
  const fullTotal = cumulativeLengths(points)[points.length - 1];
  const keep = total > 0 ? (fullTotal * (end - start)) / total : 0;
  return truncatePolyline(reversed, keep).reverse();
}

/**
 * Flechas "dinamicas": cabezas repetidas a lo largo de la linea, una cada
 * `spacing` de largo, apuntando en el sentido de avance.
 */
export function buildRepeatedArrowHeads(points: readonly Vec3[], spacing: number, width: number, length: number): RibbonData {
  if (points.length < 2 || spacing <= 0) {
    return mergeRibbons([]);
  }
  const lengths = cumulativeLengths(points);
  const total = lengths[lengths.length - 1];
  const heads: RibbonData[] = [];
  for (let d = spacing; d <= total + 1e-9; d += spacing) {
    const piece = truncatePolyline(points, d / total);
    heads.push(buildArrowHead(piece.slice(-2), width, length));
  }
  return mergeRibbons(heads);
}
