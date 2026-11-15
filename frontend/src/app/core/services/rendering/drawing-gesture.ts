import type { AnnotationDocument } from '../database/annotation-database';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import type { Point2 } from './rendering.model';
import { simplifyPolyline } from './effects/tracking-overlays.renderers';

/** Al soltar la mano alzada se quitan los puntos que no cambian la forma (temblor de la mano). */
export const FreehandSimplifyTolerance = 0.01;

const vec3 = (x: number, y: number) => ({ x: { value: x }, y: { value: y }, z: { value: 0 } });
const vec2 = (x: number, y: number) => ({ x: { value: x }, y: { value: y } });

/** Tipos que se crean con un clic (sin arrastrar) en el punto del clic. */
export const ClickPlacedTypes: readonly VideoComponentType[] = [
  VideoComponentType.Text,
  VideoComponentType.Sprite,
  VideoComponentType.Ring,
  VideoComponentType.Halo,
  VideoComponentType.Radar,
  VideoComponentType.Shape3d,
  VideoComponentType.Magnifier,
];

/**
 * Recalcula desde el origen del gesto: no acumula errores al mover el raton.
 * `path` son los puntos recorridos (solo los usa la mano alzada); con `final`
 * (al soltar) el trazo se simplifica.
 */
export function shapeFromGesture(source: AnnotationDocument, start: Point2, end: Point2, path: readonly Point2[] = [], final = false): AnnotationDocument {
  const next = structuredClone(source);
  const options = next.options!;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const distance = Math.hypot(dx, dy);
  options['position'] = vec3((start.x + end.x) / 2, (start.y + end.y) / 2);
  switch (next.innerType) {
    case VideoComponentType.Line:
      options['points'] = [vec2(-dx / 2, -dy / 2), vec2(dx / 2, dy / 2)];
      break;
    case VideoComponentType.Circle:
      options['radius'] = vec2(Math.max(Math.abs(dx) / 2, 0.001), Math.max(Math.abs(dy) / 2, 0.001));
      break;
    case VideoComponentType.ShapePlanar:
      // Centrada (como la referencia) queda en el medio del gesto; las viejas, en su esquina superior izquierda.
      if (!options['centeredShape']?.checked) options['position'] = vec3(Math.min(start.x, end.x), Math.min(start.y, end.y));
      options['size'] = vec2(Math.max(Math.abs(dx), 0.002), Math.max(Math.abs(dy), 0.002));
      break;
    case VideoComponentType.Freehand: {
      // Los puntos son relativos al inicio del trazo.
      options['position'] = vec3(start.x, start.y);
      let relative = (path.length ? path : [start, end]).map((p): [number, number, number] => [p.x - start.x, p.y - start.y, 0]);
      if (final && relative.length > 2) relative = simplifyPolyline(relative, FreehandSimplifyTolerance);
      options['points'] = relative.map(([x, y]) => vec2(x, y));
      break;
    }
    case VideoComponentType.Text:
      options['position'] = vec3(start.x, start.y);
      if (distance > 0.02) options['maxWidth'] = { value: Math.max(Math.abs(dx), 0.05) };
      break;
    case VideoComponentType.Sprite:
      options['sizeAll'] = { value: Math.max(Math.abs(dx), Math.abs(dy), 0.02) };
      break;
    case VideoComponentType.Ring:
    case VideoComponentType.Halo:
    case VideoComponentType.Radar:
    case VideoComponentType.Magnifier:
      // Centro en el inicio y radio hasta donde se suelta.
      options['position'] = vec3(start.x, start.y);
      if (distance > 0.005) options['radius'] = { ...(options['radius'] ?? {}), value: distance };
      break;
    case VideoComponentType.Shape3d:
      options['position'] = vec3(start.x, start.y);
      if (distance > 0.005) options['size'] = { x: { value: distance }, y: { value: distance }, z: { value: distance } };
      break;
    case VideoComponentType.Dragger:
      // Toma al jugador en el inicio y lo lleva al final.
      options['position'] = vec3(start.x, start.y);
      options['startPoint'] = vec3(start.x, start.y);
      options['endPoint'] = vec3(end.x, end.y);
      break;
  }
  return next;
}

/** Dibujo puesto con un clic: queda centrado en el punto, con su tamaño por defecto. */
export function placeAt(source: AnnotationDocument, point: Point2): AnnotationDocument {
  const next = structuredClone(source);
  next.options!['position'] = vec3(point.x, point.y);
  return next;
}

/** Polígono con los vértices dados (posición en el primero, puntos relativos). */
export function polygonFromPoints(source: AnnotationDocument, input: readonly Point2[]): AnnotationDocument {
  // El doble clic que termina el polígono también suma clics en el mismo lugar.
  const points = input.filter((p, i) => i === 0 || Math.hypot(p.x - input[i - 1].x, p.y - input[i - 1].y) > 1e-4);
  const next = structuredClone(source);
  const origin = points[0] ?? { x: 0, y: 0 };
  next.options!['position'] = vec3(origin.x, origin.y);
  next.options!['points'] = points.map((p) => vec2(p.x - origin.x, p.y - origin.y));
  return next;
}

/** Mueve un dibujo; el arrastrador además lleva sus puntos de inicio y fin (son absolutos). */
export function translateAnnotation(source: AnnotationDocument, dx: number, dy: number): AnnotationDocument {
  const next = structuredClone(source);
  const options = next.options!;
  const shift = (key: string) => {
    const p = options[key];
    if (p) options[key] = { ...p, x: { value: p.x.value + dx }, y: { value: p.y.value + dy } };
  };
  shift('position');
  if (next.innerType === VideoComponentType.Dragger) {
    shift('startPoint');
    shift('endPoint');
  }
  return next;
}
