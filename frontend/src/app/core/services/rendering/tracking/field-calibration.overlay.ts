import { FieldCalibrationPlayer } from '../binary-data/field-calibration-player';

interface Point { x: number; y: number }
type Segment = readonly [Point, Point];

/** Vértices locales del plano del video (-.5..+.5), listos para LineSegments. */
export function fieldCalibrationVertices(player: FieldCalibrationPlayer, videoTimeMs: number): Float32Array {
  const { fieldLengthM: length, fieldWidthM: width, videoWidth, videoHeight } = player.file;
  const center = width / 2;
  const segments: Segment[] = [];
  // Con lente, una recta de la cancha se ve curva: se dibuja en tramos de unos 3 m.
  const add = (a: Point, b: Point) => {
    const parts = player.lens ? Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 3)) : 1;
    const at = (t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    for (let i = 0; i < parts; i++) segments.push([at(i / parts), at((i + 1) / parts)]);
  };
  const rectangle = (x: number, y: number, w: number, h: number) => {
    add({ x, y }, { x: x + w, y });
    add({ x: x + w, y }, { x: x + w, y: y + h });
    add({ x: x + w, y: y + h }, { x, y: y + h });
    add({ x, y: y + h }, { x, y });
  };
  rectangle(0, 0, length, width);
  add({ x: length / 2, y: 0 }, { x: length / 2, y: width });
  rectangle(0, center - 20.16, 16.5, 40.32);
  rectangle(0, center - 9.16, 5.5, 18.32);
  rectangle(length - 16.5, center - 20.16, 16.5, 40.32);
  rectangle(length - 5.5, center - 9.16, 5.5, 18.32);
  const circle = (cx: number, cy: number, radius: number, from = 0, to = Math.PI * 2, parts = 48) => {
    for (let index = 0; index < parts; index++) {
      const a = from + (to - from) * index / parts;
      const b = from + (to - from) * (index + 1) / parts;
      add({ x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius }, { x: cx + Math.cos(b) * radius, y: cy + Math.sin(b) * radius });
    }
  };
  circle(length / 2, center, 9.15);
  circle(11, center, 9.15, -0.925, 0.925, 20);
  circle(length - 11, center, 9.15, Math.PI - 0.925, Math.PI + 0.925, 20);

  const vertices: number[] = [];
  for (const [fieldA, fieldB] of segments) {
    const a = player.project(fieldA.x, fieldA.y, videoTimeMs);
    const b = player.project(fieldB.x, fieldB.y, videoTimeMs);
    if (!a || !b) continue;
    const clipped = clipSegment(a.x / videoWidth, a.y / videoHeight, b.x / videoWidth, b.y / videoHeight);
    if (!clipped) continue;
    vertices.push(clipped[0] - 0.5, clipped[1] - 0.5, 0.025, clipped[2] - 0.5, clipped[3] - 0.5, 0.025);
  }
  return new Float32Array(vertices);
}

/** Liang-Barsky sobre el rectángulo normalizado de la imagen. */
function clipSegment(x0: number, y0: number, x1: number, y1: number): [number, number, number, number] | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let enter = 0;
  let leave = 1;
  for (const [p, q] of [[-dx, x0], [dx, 1 - x0], [-dy, y0], [dy, 1 - y0]] as const) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
      continue;
    }
    const ratio = q / p;
    if (p < 0) enter = Math.max(enter, ratio);
    else leave = Math.min(leave, ratio);
    if (enter > leave) return null;
  }
  return [x0 + enter * dx, y0 + enter * dy, x0 + leave * dx, y0 + leave * dy];
}

