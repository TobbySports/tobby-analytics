import * as THREE from 'three';
import type { ShapePlanarType } from '../../../models/rendering/shape.model';

// Contornos de formas planas en un cuadrado unitario (0..1): la forma se
// escala despues al tamano pedido. Las esquinas se pueden redondear.

/** Vertice de un poligono regular inscripto en el cuadrado (el primero arriba). */
function regularVertex(index: number, sides: number): [number, number] {
  const angle = -Math.PI / 2 + (index * 2 * Math.PI) / sides;
  return [0.5 + 0.5 * Math.cos(angle), 0.5 + 0.5 * Math.sin(angle)];
}

/**
 * Poligono con esquinas redondeadas: cada esquina se reemplaza por una curva
 * que empieza y termina a `radius` (fraccion del lado mas corto, max 0,5).
 */
function roundedPolygon(vertices: [number, number][], radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  if (radius <= 0) {
    vertices.forEach(([x, y], i) => (i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y)));
    shape.closePath();
    return shape;
  }
  const n = vertices.length;
  const toward = (from: [number, number], to: [number, number], t: number): [number, number] => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
  for (let i = 0; i < n; i++) {
    const prev = vertices[(i - 1 + n) % n];
    const corner = vertices[i];
    const next = vertices[(i + 1) % n];
    const t = Math.min(0.5, radius);
    const start = toward(corner, prev, t);
    const end = toward(corner, next, t);
    if (i === 0) {
      shape.moveTo(start[0], start[1]);
    } else {
      shape.lineTo(start[0], start[1]);
    }
    shape.quadraticCurveTo(corner[0], corner[1], end[0], end[1]);
  }
  shape.closePath();
  return shape;
}

/**
 * Forma plana en el cuadrado unitario. `borderRadius` redondea las esquinas
 * (en el rectangulo se ajusta a la proporcion para que la curva sea pareja).
 */
export function createPlanarShape(type: ShapePlanarType, borderRadius: number, width = 1, height = 1): THREE.Shape {
  switch (type) {
    case 'circle': {
      const shape = new THREE.Shape();
      shape.absellipse(0.5, 0.5, 0.5, 0.5, 0, Math.PI * 2, false, 0);
      return shape;
    }
    case 'triangle':
      return roundedPolygon([0, 1, 2].map((i) => regularVertex(i, 3)), borderRadius);
    case 'hexagon':
      return roundedPolygon([0, 1, 2, 3, 4, 5].map((i) => regularVertex(i, 6)), borderRadius);
    case 'rectangle':
    default: {
      if (borderRadius <= 0) {
        return roundedPolygon(
          [
            [0, 0],
            [0, 1],
            [1, 1],
            [1, 0],
          ],
          0,
        );
      }
      // Radio en unidades reales llevado a cada eje (la forma se estira despues).
      const ox = Math.min(0.5, (borderRadius * borderRadius) / Math.max(width, 1e-6));
      const oy = Math.min(0.5, (borderRadius * borderRadius) / Math.max(height, 1e-6));
      const shape = new THREE.Shape();
      shape.moveTo(0, oy);
      shape.lineTo(0, 1 - oy);
      shape.quadraticCurveTo(0, 1, ox, 1);
      shape.lineTo(1 - ox, 1);
      shape.quadraticCurveTo(1, 1, 1, 1 - oy);
      shape.lineTo(1, oy);
      shape.quadraticCurveTo(1, 0, 1 - ox, 0);
      shape.lineTo(ox, 0);
      shape.quadraticCurveTo(0, 0, 0, oy);
      return shape;
    }
  }
}

/** Puntos del contorno cerrado (el ultimo repite el primero) para dibujar el borde. */
export function shapeOutline(shape: THREE.Shape, divisions = 12): [number, number, number][] {
  const points = shape.getPoints(divisions).map((p): [number, number, number] => [p.x, p.y, 0]);
  const first = points[0];
  const last = points[points.length - 1];
  if (first && last && (first[0] !== last[0] || first[1] !== last[1])) {
    points.push([...first]);
  }
  return points;
}
