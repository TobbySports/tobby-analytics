// Curvas como listas de puntos 3D (x, y, z): suavizar a mano alzada, curvar
// una linea recta, levantarla en arco, recortarla por progreso y cortarla en
// guiones. Todo es calculo puro (se prueba sin GPU).

export type Vec3 = [number, number, number];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const mid = (a: Vec3, b: Vec3): Vec3 => lerp3(a, b, 0.5);

export function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

/** Largo total de la polilinea. */
export function polylineLength(points: readonly Vec3[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += distance(points[i - 1], points[i]);
  }
  return length;
}

/** Distancia acumulada hasta cada punto (la primera es 0). */
export function cumulativeLengths(points: readonly Vec3[]): number[] {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    lengths.push(lengths[i - 1] + distance(points[i - 1], points[i]));
  }
  return lengths;
}

function quadraticBezier(p0: Vec3, control: Vec3, p1: Vec3, t: number): Vec3 {
  const a = lerp3(p0, control, t);
  const b = lerp3(control, p1, t);
  return lerp3(a, b, t);
}

/**
 * Cuanto se puede separar una curva de su aproximacion recta, en unidades
 * del lienzo (alto = 1): 0,0005 es medio pixel en un lienzo de 1000 px.
 */
export const DefaultCurveTolerance = 0.0005;
/** Limite de divisiones por tramo (2^12 puntos como mucho). */
const MaxSubdivisionDepth = 12;

/**
 * Puntos de una Bezier cuadratica con densidad adaptativa: se parte en dos
 * mitades (de Casteljau) hasta que cada parte es casi recta. Asi hay muchos
 * puntos donde la curva se dobla y pocos donde casi no. No incluye `p0`.
 *
 * La distancia maxima entre una cuadratica y su cuerda es la mitad de la
 * distancia del punto de control al punto medio de la cuerda.
 */
export function subdivideQuadratic(p0: Vec3, control: Vec3, p1: Vec3, tolerance = DefaultCurveTolerance, out: Vec3[] = [], depth = 0): Vec3[] {
  const deviation = distance(control, mid(p0, p1)) * 0.5;
  if (deviation <= tolerance || depth >= MaxSubdivisionDepth) {
    out.push([...p1] as Vec3);
    return out;
  }
  const a = mid(p0, control);
  const b = mid(control, p1);
  const center = mid(a, b);
  subdivideQuadratic(p0, a, center, tolerance, out, depth + 1);
  subdivideQuadratic(center, b, p1, tolerance, out, depth + 1);
  return out;
}

/**
 * Curva suave que pasa por el primer y el ultimo punto y usa los del medio
 * como guia (cada tramo es una Bezier cuadratica entre puntos medios), con
 * densidad adaptativa segun `tolerance`.
 */
export function smoothThroughPoints(points: readonly Vec3[], tolerance = DefaultCurveTolerance): Vec3[] {
  if (points.length < 3) {
    return points.map((p) => [...p] as Vec3);
  }
  const result: Vec3[] = [[...points[0]] as Vec3];
  for (let i = 1; i < points.length - 1; i++) {
    const start = i === 1 ? points[0] : mid(points[i - 1], points[i]);
    const end = i === points.length - 2 ? points[points.length - 1] : mid(points[i], points[i + 1]);
    subdivideQuadratic(start, points[i], end, tolerance, result);
  }
  return result;
}

/**
 * Trazo a mano alzada como la referencia: tramos cuadraticos entre los puntos
 * medios, pero con el punto de control en el medio de la curva
 * (¼ inicio + ½ punto + ¼ fin), que la deja mas suave que `smoothThroughPoints`.
 */
export function smoothFreehand(points: readonly Vec3[], tolerance = DefaultCurveTolerance): Vec3[] {
  if (points.length < 3) {
    return points.map((p) => [...p] as Vec3);
  }
  const result: Vec3[] = [[...points[0]] as Vec3];
  for (let i = 1; i < points.length - 1; i++) {
    const start = i === 1 ? points[0] : mid(points[i - 1], points[i]);
    const end = i === points.length - 2 ? points[points.length - 1] : mid(points[i], points[i + 1]);
    const control: Vec3 = [0, 1, 2].map((k) => 0.25 * start[k] + 0.5 * points[i][k] + 0.25 * end[k]) as Vec3;
    subdivideQuadratic(start, control, end, tolerance, result);
  }
  return result;
}

/**
 * Linea de `a` a `b` curvada hacia un costado: `curvature` es cuanto se
 * aleja el centro, como fraccion del largo (negativo = al otro lado). Los
 * puntos salen con densidad adaptativa segun `tolerance`.
 */
export function curvedLine(a: Vec3, b: Vec3, curvature: number, tolerance = DefaultCurveTolerance): Vec3[] {
  if (curvature === 0) {
    return [[...a] as Vec3, [...b] as Vec3];
  }
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const m = mid(a, b);
  // Perpendicular en el plano XY.
  const nx = length > 0 ? -(b[1] - a[1]) / length : 0;
  const ny = length > 0 ? (b[0] - a[0]) / length : 0;
  // El punto de control a doble distancia: la curva pasa por `curvature` en el medio.
  const control: Vec3 = [m[0] + nx * curvature * length * 2, m[1] + ny * curvature * length * 2, m[2]];
  return subdivideQuadratic(a, control, b, tolerance, [[...a] as Vec3]);
}

/** Punto de una Bezier cuadratica en `t` (para medir y probar). */
export function quadraticPoint(p0: Vec3, control: Vec3, p1: Vec3, t: number): Vec3 {
  return quadraticBezier(p0, control, p1, t);
}

/**
 * Levanta la curva en arco (Z): 0 en los extremos y `height` en el punto
 * `center` (0..1, por defecto el medio del largo).
 */
export function liftArc(points: readonly Vec3[], height: number, center = 0.5): Vec3[] {
  if (height === 0 || points.length < 2) {
    return points.map((p) => [...p] as Vec3);
  }
  const lengths = cumulativeLengths(points);
  const total = lengths[lengths.length - 1] || 1;
  const c = Math.min(0.999, Math.max(0.001, center));
  return points.map((p, i) => {
    const t = lengths[i] / total;
    // Dos parabolas que se juntan en el pico: crece hasta `c` y baja despues.
    const k = t <= c ? t / c : (1 - t) / (1 - c);
    const z = height * (1 - (1 - k) * (1 - k));
    return [p[0], p[1], p[2] + z];
  });
}

/** Parte de la polilinea hasta la fraccion `t` de su largo (dibujar de a poco). */
export function truncatePolyline(points: readonly Vec3[], t: number): Vec3[] {
  if (points.length < 2 || t >= 1) {
    return points.map((p) => [...p] as Vec3);
  }
  if (t <= 0) {
    return [[...points[0]] as Vec3];
  }
  const lengths = cumulativeLengths(points);
  const target = lengths[lengths.length - 1] * t;
  const result: Vec3[] = [[...points[0]] as Vec3];
  for (let i = 1; i < points.length; i++) {
    if (lengths[i] >= target) {
      const segment = lengths[i] - lengths[i - 1];
      result.push(lerp3(points[i - 1], points[i], segment > 0 ? (target - lengths[i - 1]) / segment : 0));
      return result;
    }
    result.push([...points[i]] as Vec3);
  }
  return result;
}

/** Corta la polilinea en guiones de `dash` con huecos de `gap` (mismas unidades). */
export function dashPolyline(points: readonly Vec3[], dash: number, gap: number): Vec3[][] {
  if (points.length < 2 || dash <= 0) {
    return [points.map((p) => [...p] as Vec3)];
  }
  const lengths = cumulativeLengths(points);
  const total = lengths[lengths.length - 1];
  const at = (d: number): Vec3 => {
    let i = 1;
    while (i < lengths.length - 1 && lengths[i] < d) {
      i++;
    }
    const segment = lengths[i] - lengths[i - 1];
    return lerp3(points[i - 1], points[i], segment > 0 ? (d - lengths[i - 1]) / segment : 0);
  };
  const dashes: Vec3[][] = [];
  for (let start = 0; start < total; start += dash + gap) {
    const end = Math.min(total, start + dash);
    const piece: Vec3[] = [at(start)];
    for (let i = 1; i < points.length; i++) {
      if (lengths[i] > start && lengths[i] < end) {
        piece.push([...points[i]] as Vec3);
      }
    }
    piece.push(at(end));
    dashes.push(piece);
  }
  return dashes;
}

/** Quita puntos repetidos seguidos (rompen las normales). */
export function removeDuplicatePoints(points: readonly Vec3[], epsilon = 1e-9): Vec3[] {
  const result: Vec3[] = [];
  for (const p of points) {
    const last = result[result.length - 1];
    if (!last || distance(last, p) > epsilon) {
      result.push([...p] as Vec3);
    }
  }
  return result;
}
