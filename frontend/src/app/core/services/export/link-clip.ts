import { AnimationTimeType, AnimationType } from '../../models/rendering/animations/animation-type.model';
import { cssAlpha, cssToThreeColor } from '../../utils/color.utils';
import type { AnnotationDocument } from '../database/annotation-database';
import { computeAnimationProgress, interpolateTarget, type RendererAnimation } from '../rendering/animations/renderer-animation-engine';
import type { FieldCalibrationPlayer, ProjectedPoint } from '../rendering/binary-data/field-calibration-player';
import { RingHalfWidthUnit } from '../rendering/effects/marker.renderers';
import type { Vec3 } from '../rendering/geometry/curve.utils';
import { LineUnitWidth, ShadowOffset3d } from '../rendering/lines/base-line.renderer';
import { buildPolylineCurve, buildShadowPath, slicePath, type SegmentSettings } from '../rendering/lines/line-path.utils';
import type { PlayerTrackSource } from '../rendering/tracking/player-tracks.overlay';
import { steadyFoot } from '../rendering/tracking/steady-foot';
import * as THREE from 'three';

// El enlace de jugadores con anillos se exporta sin pintar nada en el navegador: aquí se calcula,
// por cuadro, dónde va cada pieza con las mismas funciones que el lienzo, y Rust la pinta con las
// fórmulas de sus materiales (`crates/frame-compose/src/link.rs`). Es lo más rápido que hay. Lo
// que no sabe dibujar igual se rechaza y va por capas (`layer-reader.ts`), que admite casi todo.

/** Valores por cuadro (`POSE` en Rust). */
export const PoseFloats = 144;
/** Partes en que se manda cada tramo de la línea. */
const Pieces = 8;
const Rings = 3;
const At = { softness: 3, inverse: 4 * Rings, ringColor: 8 * Rings, lineColor: 8 * Rings + 4, style: 8 * Rings + 8, path: 8 * Rings + 12, shadow: 8 * Rings + 12 + 8 * (Pieces + 1) } as const;
/** Ancho (px) del borde de los trazos cuando el lienzo repasa la imagen para aplicar la lente (`lens-pass`); medido contra el exportador habitual. */
const LensSoftness = 1.7;
/** Paso (m) para medir cómo se ve el césped alrededor de los pies. */
const GroundStepM = 0.05;

/** Entradas que sabe hacer, por pieza: su id y lo que anima. */
const Entrances: readonly (readonly (readonly [id: string, container: string])[])[] = [
  [],
  [['scale', 'scale']],
  [['fade', 'opacity']],
  [['fade', 'opacity'], ['line-curve', 'curveIn']],
];

export interface LinkStyle {
  ids: number[];
  /** Color lineal y opacidad. */
  ringColor: number[];
  lineColor: number[];
  /** Radio del anillo y medio ancho de la línea, en largos de cancha. */
  radius: number;
  lineHalfWidth: number;
  /** Medio grosor del anillo, en radios. */
  ringHalfWidth: number;
  glow: number;
  edgeOpacity: number;
  shine: boolean;
  segment: SegmentSettings;
  /** Cuánto se ve en ese instante, con las mismas fórmulas que el lienzo. */
  at(time: number): { scale: number; ringFade: number; lineFade: number; curve: number };
}

/** Valor de una entrada: `null` cuando ya terminó (o no dura nada). */
function entranceValue(item: AnnotationDocument, index: number, time: number): number | null {
  const animation = { ...(item.options!['transitionsIn'].values[index] as RendererAnimation), type: AnimationType.In };
  const progress = computeAnimationProgress(animation, time, { start: item.startTime, end: item.endTime });
  return progress === null || progress > 1 ? null : interpolateTarget(animation.targetParams[0], progress, animation.easing);
}

function linearColor(css: string): number[] {
  const color = new THREE.Color(cssToThreeColor(css));
  return [color.r, color.g, color.b, cssAlpha(css)];
}

export function linkStyle(items: readonly AnnotationDocument[], start: number, end: number): LinkStyle | string {
  const active = items.filter(a => !(a.endTime < start || a.startTime > end));
  if (active.length !== 4) return 'la secuencia no tiene un único enlace con anillos';
  if (active.some(a => !Number.isFinite(a.startTime) || !Number.isFinite(a.endTime) || a.startTime > start || a.endTime < end + 500))
    return 'el dibujo no cubre toda la secuencia';
  const root = active.find(a => !a.parentId && a.innerType === 'group');
  const group = active.find(a => a.parentId === root?._id && a.innerType === 'group');
  const ring = active.find(a => a.parentId === group?._id && a.innerType === 'ring');
  const line = active.find(a => a.parentId === root?._id && a.innerType === 'line');
  if (!root || !group || !ring || !line) return 'la secuencia no tiene un único enlace con anillos';
  for (const [i, a] of [root, group, ring, line].entries()) {
    const o = a.options;
    if (!o || !o['isVisible']?.checked || !o['is3d']?.checked || !o['isTracking']?.checked || a.startTime !== root.startTime || o['opacity']?.value < 1 ||
        ['x', 'y', 'z'].some(k => o['position']?.[k]?.value || o['rotation3d']?.[k]?.value ||
          (o['scale']?.[k]?.value ?? 1) !== 1 || o['anchorPointTracking']?.[k]?.value || o['anchorPointVisualization']?.[k]?.value))
      return 'alguna pieza tiene opacidad, posición, giro o escala propios';
    // Una pieza con jugadores propios deja de seguir a los del enlace.
    if (i && o['trackIds']?.values?.length) return 'alguna pieza sigue a sus propios jugadores';
    if (o['transitionsLoop']?.values?.length) return 'hay animaciones en bucle';
    const entrances: RendererAnimation[] = o['transitionsIn']?.values ?? [];
    const known = Entrances[i];
    if ((i && !o['hasTransitionIn']?.checked) || entrances.length !== known.length || entrances.some((t, j) =>
      t.id !== known[j][0] || t.targetParams?.length !== 1 || t.targetParams[0].container !== known[j][1] || t.timeType === AnimationTimeType.AccumulatedTime))
      return 'las animaciones de entrada no son las del enlace';
    const exits: RendererAnimation[] = o['hasTransitionOut']?.checked ? (o['transitionsOut']?.values ?? []) : [];
    if (exits.some(t => a.endTime - (t.duration ?? 0) < end)) return 'la animación de salida empieza dentro de la secuencia';
  }
  const ids: number[] = root.options?.['trackIds']?.values?.map(Number) ?? [];
  if (ids.length < 2 || ids.length > Rings || new Set(ids).size !== ids.length || !ids.every(Number.isSafeInteger)) return 'el enlace no une a dos o tres jugadores';
  const r = ring.options!, l = line.options!;
  if ((l['points']?.length ?? 2) > ids.length) return 'la línea tiene puntos fijos';
  // El orden (anillo, línea y encima los jugadores) es el del preset.
  if (!group.options!['isChromaKey']?.checked || !r['isChromaKey']?.checked || !l['isChromaKey']?.checked || (group.options!['order'] ?? 0) >= (l['order'] ?? 0))
    return 'los dibujos no pasan por detrás de los jugadores en el orden del enlace';
  if (r['segments']?.value || r['gap']?.value || r['height']?.value) return 'el anillo es punteado o tiene altura';
  if (l['closed']?.checked || (l['arrowType']?.selected ?? 'static') !== 'static' || l['hasArrow']?.checked || l['arrowMultiplier']?.value >= 1 ||
      l['height']?.value || (l['tMax']?.value ?? 1) !== 1 || (l['thicknessMultiplier']?.value && !l['isPlanar']?.checked))
    return 'la línea lleva flecha, guiones, altura o está cerrada';
  const number = (value: unknown, fallback: number) => value === undefined ? fallback : Number(value);
  const radius = number(r['radius']?.value, Number.NaN), ringHalfWidth = number(r['width']?.value, Number.NaN) * RingHalfWidthUnit;
  const lineHalfWidth = number(l['widthMultiplier']?.value, Number.NaN) * LineUnitWidth / 2;
  const glow = Math.min(1, Math.max(0, number(r['glow']?.value, 0))), edgeOpacity = number(l['edgeOpacity']?.value, 0);
  const curvature = number(l['curvature']?.value, 0);
  const ringColor = linearColor(r['color']?.color ?? ''), lineColor = linearColor(l['color']?.color ?? '');
  if (![radius, ringHalfWidth, lineHalfWidth, glow, edgeOpacity, curvature, ...ringColor, ...lineColor].every(Number.isFinite) ||
      radius <= 0 || ringHalfWidth <= 0 || ringHalfWidth >= 1 || lineHalfWidth <= 0) return 'medidas o colores no admitidos';
  const from = group.options!['transitionsIn'].values[0].targetParams[0].data as Record<string, { value?: number } | undefined> | undefined;
  if (from?.['x']?.value !== from?.['y']?.value) return 'la escala de entrada es distinta en cada eje';
  const least = from?.['x']?.value;
  return {
    ids, ringColor, lineColor, radius, lineHalfWidth, ringHalfWidth, glow, edgeOpacity, shine: l['hasShine']?.checked !== false,
    segment: { curvature, height: 0, heightCenter: 0, is3d: true },
    at: (time) => {
      const scale = entranceValue(group, 0, time);
      return {
        // Como `_applyAnimationTransforms`: con dato va de ese tamaño al suyo; sin dato es el progreso.
        scale: scale === null ? 1 : least === undefined ? Math.max(0.0001, scale) : least + (1 - least) * scale,
        ringFade: entranceValue(ring, 0, time) ?? 1,
        lineFade: entranceValue(line, 0, time) ?? 1,
        curve: Math.min(1, Math.max(0, entranceValue(line, 1, time) ?? 1)),
      };
    },
  };
}

/** El tramo que se exporta: cuadros de salida y qué instante del archivo muestra cada uno. */
export interface LinkRange {
  mediaId: string;
  /** Inicio y fin en la secuencia (ms). */
  start: number;
  end: number;
  /** Del reloj de la secuencia al del archivo (ms). */
  offset: number;
  frames: number;
  fps: number;
  width: number;
  height: number;
}

/** Los datos de todos los cuadros, seguidos, o por qué este tramo no puede ir así. */
export function linkPoses(range: LinkRange, items: readonly AnnotationDocument[], field: FieldCalibrationPlayer, tracks: PlayerTrackSource): Float32Array<ArrayBuffer> | string {
  const style = linkStyle(items, range.start, range.end);
  if (typeof style === 'string') return style;
  if (!tracks.boxOf) return 'no hay seguimiento de jugadores';
  const poses = new Float32Array(range.frames * PoseFloats);
  for (let i = 0; i < range.frames; i++) {
    const row = linkPose(style, field, (id, at) => tracks.boxOf!(range.mediaId, at / 1000, id), range.start + (i * 1000) / range.fps, range);
    if (!row) return 'falta un jugador o la calibración en algún cuadro';
    if (!row.every(Number.isFinite)) return 'la proyección no es válida en algún cuadro';
    poses.set(row, i * PoseFloats);
  }
  return poses;
}

type BoxOf = (id: number, videoTimeMs: number) => { u1: number; u2: number; v2: number } | null;

function linkPose(style: LinkStyle, field: FieldCalibrationPlayer, boxOf: BoxOf, sequenceTime: number, range: LinkRange): number[] | null {
  const { videoWidth, videoHeight, fieldLengthM } = field.file;
  const kx = range.width / videoWidth, ky = range.height / videoHeight;
  // Las animaciones van con la secuencia; la cancha y los jugadores, con el archivo.
  const time = sequenceTime + range.offset;
  const { scale, ringFade, lineFade, curve } = style.at(sequenceTime);
  const row = Array<number>(PoseFloats).fill(0);
  /** De metros de cancha a píxeles de la salida, con la lente y la forma del césped. */
  const pixel = (x: number, y: number): ProjectedPoint | null => {
    const p = field.project(x, y, time);
    return p && { x: p.x * kx, y: p.y * ky };
  };
  /** Cuánto se mueve en la imagen al pasar de un lado al otro del punto. */
  const across = (p: ProjectedPoint, dx: number, dy: number): ProjectedPoint | null => {
    const a = pixel(p.x - dx, p.y - dy), b = pixel(p.x + dx, p.y + dy);
    return a && b && { x: (b.x - a.x) / 2, y: (b.y - a.y) / 2 };
  };
  const feet: Vec3[] = [];
  for (const [j, id] of style.ids.entries()) {
    // Los mismos pies que el lienzo: sin el vaivén de cada zancada.
    const foot = steadyFoot(field, (at) => {
      const b = boxOf(id, at);
      return b && { x: (b.u1 + b.u2) / 2 * videoWidth, y: b.v2 * videoHeight };
    }, time);
    const ground = foot && field.unproject(foot.x, foot.y, time);
    const right = ground && across(ground, GroundStepM, 0), up = ground && across(ground, 0, GroundStepM);
    if (!ground || !right || !up) return null;
    feet.push([ground.x / fieldLengthM, ground.y / fieldLengthM, 0]);
    const size = style.radius * fieldLengthM * scale / GroundStepM;
    const det = (right.x * up.y - up.x * right.y) * size;
    row.splice(4 * j, 3, foot.x * kx, foot.y * ky, 1);
    row.splice(At.inverse + 4 * j, 4, up.y / det, -up.x / det, -right.y / det, right.x / det);
  }
  row.splice(At.ringColor, 4, ...style.ringColor.slice(0, 3), style.ringColor[3] * ringFade);
  row.splice(At.lineColor, 4, ...style.lineColor.slice(0, 3), style.lineColor[3] * lineFade);
  // El destello recorre la línea cada 4 s con el reloj de la secuencia (`RibbonLineMaterial`); lejos del 0..1 no se ve.
  row.splice(At.style, 4, style.ringHalfWidth, style.glow, style.edgeOpacity, style.shine ? ((sequenceTime / 1000) % 4 - 2) / 0.75 : 9);
  for (let s = 0; s < feet.length - 1; s++) {
    const ends = [feet[s], feet[s + 1]];
    const line = slicePath(buildPolylineCurve(ends, style.segment), 0, curve);
    const shadow = slicePath(buildShadowPath(ends, style.segment, ShadowOffset3d), 0, curve);
    const at = (path: readonly Vec3[], k: number) => slicePath(path, 0, k / Pieces).at(-1)!;
    for (let k = 0; k <= Pieces; k++) {
      const [x, y] = at(line, k), [sx, sy] = at(shadow, k);
      const before = at(line, Math.max(0, k - 1)), after = at(line, Math.min(Pieces, k + 1));
      const length = Math.hypot(after[0] - before[0], after[1] - before[1]);
      const p = pixel(x * fieldLengthM, y * fieldLengthM), dark = pixel(sx * fieldLengthM, sy * fieldLengthM);
      const half = style.lineHalfWidth * fieldLengthM / Math.max(length, 1e-9);
      const side = length > 1e-9 ? across({ x: x * fieldLengthM, y: y * fieldLengthM }, -(after[1] - before[1]) * half, (after[0] - before[0]) * half) : { x: 0, y: 0 };
      if (!p || !dark || !side) return null;
      const vertex = s * (Pieces + 1) + k;
      row.splice(At.path + 4 * vertex, 4, p.x, p.y, side.x, side.y);
      row.splice(At.shadow + 2 * vertex, 2, dark.x - p.x, dark.y - p.y);
    }
  }
  row[At.softness] = field.opticsAt(time) ? LensSoftness : 1;
  // Con dos jugadores el segundo tramo queda en un punto, sin largo.
  for (let v = (feet.length - 1) * (Pieces + 1); v < 2 * (Pieces + 1); v++) row.splice(At.path + 4 * v, 2, row[0], row[1]);
  return row;
}
