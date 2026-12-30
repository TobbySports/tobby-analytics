import * as THREE from 'three';
import { cumulativeLengths, removeDuplicatePoints, Vec3 } from './curve.utils';

// Geometria de "cinta": una tira de ancho fijo que sigue una polilinea, con
// grosor opcional (caja) para que en 3D se vea con volumen. Las coordenadas
// UV dicen donde esta cada vertice: U a lo largo (0 al inicio, 1 al final)
// y V a lo ancho (0 un borde, 1 el otro); el material las usa para
// desvanecer bordes, hacer guiones o dibujar de a poco.

export interface RibbonOptions {
  width: number;
  /** Grosor hacia arriba (0 o `planar` = cinta plana). */
  thickness?: number;
  closed?: boolean;
  planar?: boolean;
  /** Ancho en cada punto (reemplaza a `width`; para puntas que se afinan). */
  widths?: readonly number[];
  /** U del primer y del ultimo punto (por defecto 0 y 1): para piezas de una linea mas larga. */
  uFrom?: number;
  uTo?: number;
}

export interface RibbonData {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
  /** Largo de la linea (para que los guiones midan lo mismo en cualquier linea). */
  length: number;
  /** Largo y comienzo de la punta de cada vertice, cuando cada tramo es una linea propia. */
  segmentLengths?: number[];
  segmentDashEnds?: number[];
}

const Empty: RibbonData = { positions: [], normals: [], uvs: [], indices: [], length: 0 };

/** Direccion "a la derecha" en el plano XY en cada punto (promedio en las esquinas). */
function sideDirections(points: readonly Vec3[], closed: boolean): [number, number][] {
  const n = points.length;
  return points.map((_, i) => {
    const prev = closed ? points[(i - 1 + n) % n] : points[Math.max(0, i - 1)];
    const next = closed ? points[(i + 1) % n] : points[Math.min(n - 1, i + 1)];
    let dx = next[0] - prev[0];
    let dy = next[1] - prev[1];
    const length = Math.hypot(dx, dy) || 1;
    dx /= length;
    dy /= length;
    return [-dy, dx];
  });
}

/** Arma la cinta; vacia si hay menos de dos puntos distintos. */
export function buildRibbon(input: readonly Vec3[], options: RibbonOptions): RibbonData {
  const closed = !!options.closed;
  let points = options.widths ? input.map((p) => [...p] as Vec3) : removeDuplicatePoints(input);
  const widthAt = (i: number) => (options.widths ? (options.widths[i % options.widths.length] ?? options.width) : options.width) * 0.5;
  if (closed && points.length > 2) {
    points = [...points, points[0]];
  }
  if (points.length < 2) {
    return Empty;
  }
  const lengths = cumulativeLengths(points);
  const total = lengths[lengths.length - 1];
  const sides = sideDirections(closed ? points.slice(0, -1) : points, closed);
  if (closed) {
    sides.push(sides[0]);
  }
  const uFrom = options.uFrom ?? 0;
  const uTo = options.uTo ?? 1;
  const uAt = (i: number) => uFrom + (total > 0 ? lengths[i] / total : 0) * (uTo - uFrom);
  const thickness = options.planar ? 0 : (options.thickness ?? 0);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Cara de arriba: dos vertices por punto (izquierda, derecha).
  points.forEach((p, i) => {
    const [sx, sy] = sides[i];
    const u = uAt(i);
    const half = widthAt(i);
    positions.push(p[0] - sx * half, p[1] - sy * half, p[2] + thickness, p[0] + sx * half, p[1] + sy * half, p[2] + thickness);
    normals.push(0, 0, 1, 0, 0, 1);
    uvs.push(u, 1, u, 0);
  });
  for (let i = 0; i < points.length - 1; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  if (thickness > 0) {
    // Costados (izquierdo y derecho) bajando hasta Z del punto.
    const base = positions.length / 3;
    points.forEach((p, i) => {
      const [sx, sy] = sides[i];
      const u = uAt(i);
      const half = widthAt(i);
      for (const sign of [-1, 1]) {
        const x = p[0] + sx * half * sign;
        const y = p[1] + sy * half * sign;
        positions.push(x, y, p[2] + thickness, x, y, p[2]);
        normals.push(sx * sign, sy * sign, 0, sx * sign, sy * sign, 0);
        uvs.push(u, sign < 0 ? 1 : 0, u, sign < 0 ? 1 : 0);
      }
    });
    for (let i = 0; i < points.length - 1; i++) {
      const a = base + i * 4;
      const b = base + (i + 1) * 4;
      // Izquierdo (vertices 0,1) y derecho (2,3) de cada punto.
      indices.push(a, b, a + 1, b, b + 1, a + 1);
      indices.push(a + 2, a + 3, b + 2, b + 2, a + 3, b + 3);
    }
    if (!closed) {
      // Tapas al inicio y al final (se ven en 3D en los arcos de un anillo).
      for (const [i, sign] of [[0, -1], [points.length - 1, 1]] as const) {
        const p = points[i];
        const [sx, sy] = sides[i];
        const half = widthAt(i);
        const u = uAt(i);
        // Hacia afuera: la direccion de avance (o la contraria al inicio).
        const nx = sy * sign;
        const ny = -sx * sign;
        const capBase = positions.length / 3;
        for (const [side, up] of [[-1, 1], [1, 1], [-1, 0], [1, 0]] as const) {
          positions.push(p[0] + sx * half * side, p[1] + sy * half * side, p[2] + thickness * up);
          normals.push(nx, ny, 0);
          uvs.push(u, side < 0 ? 1 : 0);
        }
        indices.push(capBase, capBase + 1, capBase + 2, capBase + 1, capBase + 3, capBase + 2);
      }
    }
  }
  return { positions, normals, uvs, indices, length: total };
}

/**
 * Punta de flecha (triangulo) al final de la polilinea, apuntando en la
 * direccion del ultimo tramo. `width` es el ancho de la base.
 */
export function buildArrowHead(points: readonly Vec3[], width: number, length = width, lift = 0, uBase = 1): RibbonData {
  const clean = removeDuplicatePoints(points);
  if (clean.length < 2 || width <= 0) {
    return Empty;
  }
  const tip = clean[clean.length - 1];
  const prev = clean[clean.length - 2];
  let dx = tip[0] - prev[0];
  let dy = tip[1] - prev[1];
  const d = Math.hypot(dx, dy) || 1;
  dx /= d;
  dy /= d;
  const half = width * 0.5;
  // La punta sobresale `length` desde el final de la linea.
  const baseX = tip[0];
  const baseY = tip[1];
  const z = tip[2] + lift;
  return {
    positions: [baseX - dy * half, baseY + dx * half, z, baseX + dy * half, baseY - dx * half, z, tip[0] + dx * length, tip[1] + dy * length, z],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
    uvs: [uBase, 1, uBase, 0, 1, 0.5],
    indices: [0, 1, 2],
    length,
  };
}

/**
 * Flechas "dinamicas" (como la referencia): la linea se reemplaza por
 * `count` chevrones seguidos, del ancho de la linea, cada uno del largo de
 * su tramo y apuntando hacia el final:
 *
 *   - 4: la punta, en el punto;
 *   - 3 y 5: los costados, 40% hacia atras;
 *   - 1: la muesca del centro, al 70%;
 *   - 0 y 2: las patas, al 110% (se solapan con el chevron siguiente).
 */
export function buildChevrons(points: readonly Vec3[], count: number, width: number, lift = 0): RibbonData {
  const clean = removeDuplicatePoints(points);
  if (clean.length < 2 || count < 1 || width <= 0) {
    return Empty;
  }
  const lengths = cumulativeLengths(clean);
  const total = lengths[lengths.length - 1];
  const at = (t: number): Vec3 => {
    const target = t * total;
    let i = 1;
    while (i < lengths.length - 1 && lengths[i] < target) i++;
    const span = lengths[i] - lengths[i - 1] || 1;
    const k = Math.min(1, Math.max(0, (target - lengths[i - 1]) / span));
    const a = clean[i - 1];
    const b = clean[i];
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  };
  const half = width * 0.5;
  const out: RibbonData = { positions: [], normals: [], uvs: [], indices: [], length: total };
  const n = Math.min(200, Math.round(count));
  for (let i = 1; i <= n; i++) {
    const tip = at(i / n);
    const back = at((i - 1) / n);
    let bx = back[0] - tip[0];
    let by = back[1] - tip[1];
    const dist = Math.hypot(bx, by);
    if (!dist) continue;
    bx /= dist;
    by /= dist;
    // Derecha respecto del avance.
    const rx = by;
    const ry = -bx;
    const z = tip[2] + lift;
    const p = (side: number, along: number): number[] => [tip[0] + rx * half * side + bx * dist * along, tip[1] + ry * half * side + by * dist * along, z];
    const base = out.positions.length / 3;
    out.positions.push(...p(-1, 1.1), ...p(0, 0.7), ...p(1, 1.1), ...p(1, 0.4), ...p(0, 0), ...p(-1, 0.4));
    const u = Math.min(1 - 1e-4, Math.max(1e-4, i / n));
    for (let k = 0; k < 6; k++) out.normals.push(0, 0, 1);
    out.uvs.push(u, 1, u, 0.5, u, 0, u, 0, u, 0.5, u, 1);
    out.indices.push(base, base + 1, base + 5, base + 1, base + 4, base + 5, base + 1, base + 3, base + 4, base + 1, base + 2, base + 3);
  }
  return out;
}

/** Une varias geometrias en una (indices desplazados). */
export function mergeRibbons(parts: readonly RibbonData[]): RibbonData {
  const merged: RibbonData = { positions: [], normals: [], uvs: [], indices: [], length: 0 };
  for (const part of parts) {
    const offset = merged.positions.length / 3;
    merged.positions.push(...part.positions);
    merged.normals.push(...part.normals);
    merged.uvs.push(...part.uvs);
    merged.indices.push(...part.indices.map((i) => i + offset));
    merged.length += part.length;
  }
  return merged;
}

// Los enlaces y sus sombras se reconstruyen al moverse los jugadores. Mantener
// el almacenamiento mientras no cambien la topología ni los canales del material.
function updateRibbon(g: THREE.BufferGeometry, data: RibbonData): boolean {
  const index = g.index;
  if (!index || index.array.length !== data.indices.length) return false;
  const wide = data.indices.some(i => i >= 65535);
  if (wide ? !(index.array instanceof Uint32Array) : !(index.array instanceof Uint16Array)) return false;
  const channels: [string, number, number[]][] = [
    ['position', 3, data.positions], ['normal', 3, data.normals], ['uv', 2, data.uvs],
  ];
  if (data.segmentLengths && data.segmentDashEnds) {
    channels.push(['segmentLength', 1, data.segmentLengths], ['segmentDashEnd', 1, data.segmentDashEnds]);
  } else if (g.hasAttribute('segmentLength') || g.hasAttribute('segmentDashEnd')) return false;
  for (const [name, size, values] of channels) {
    const a = g.getAttribute(name);
    if (!(a instanceof THREE.BufferAttribute) || !(a.array instanceof Float32Array) ||
        a.normalized || a.itemSize !== size || a.array.length !== values.length) return false;
  }
  for (const [name, , values] of channels) {
    const a = g.getAttribute(name) as THREE.BufferAttribute;
    if (values.some((v, i) => !Object.is(a.array[i], Math.fround(v)))) {
      a.array.set(values);
      a.needsUpdate = true;
    }
  }
  if (data.indices.some((v, i) => index.array[i] !== v)) {
    index.array.set(data.indices);
    index.needsUpdate = true;
  }
  return true;
}

/** Pasa los datos a una geometria de three.js (reutilizandola si se da). */
export function toBufferGeometry(data: RibbonData, geometry = new THREE.BufferGeometry()): THREE.BufferGeometry {
  if (updateRibbon(geometry, data)) {
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
  // Al reemplazar atributos, three.js no borra de la GPU los buffers de los anteriores
  // (solo libera los que la geometría tiene al hacer `dispose`): cada reconstrucción
  // (arrastrar un punto, curva animada, cambio de tamaño) dejaba buffers huérfanos.
  // `dispose` primero libera los actuales; al dibujar se vuelven a subir los nuevos.
  if (geometry.getAttribute('position')) geometry.dispose();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(data.normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(data.uvs, 2));
  geometry.setIndex(data.indices);
  if (data.segmentLengths && data.segmentDashEnds) {
    geometry.setAttribute('segmentLength', new THREE.Float32BufferAttribute(data.segmentLengths, 1));
    geometry.setAttribute('segmentDashEnd', new THREE.Float32BufferAttribute(data.segmentDashEnds, 1));
  } else {
    geometry.deleteAttribute('segmentLength');
    geometry.deleteAttribute('segmentDashEnd');
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
