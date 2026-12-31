import { AnnotationType } from '../../../models/rendering/annotation-type.model';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import type { AnnotationDocument } from '../../database/annotation-database';
import type { RendererAnimation } from '../animations/renderer-animation-engine';
import { ReferencePlayerHeight, ReferencePlayerMeters } from '../base-object.renderer';
import { settingsHierarchy } from './element-settings';
import { newTransition, transitionChoices, transitionName } from './transition-settings';

// Propiedades rápidas: lo que más se toca de una visualización (color, opacidad,
// grosor, radio, jugadores y entrada), sobre los mismos datos que «Avanzadas».
// Una visualización puede llevar varias piezas: aquí se ajusta como un todo y cada
// pieza conserva su proporción con las demás.

/** Un ajuste que hay que escribir en un dibujo (como los de `AnnotationEditorService.buildOptions`). */
export interface QuickChange {
  id: string;
  path: string;
  value: unknown;
}

interface QuickDefinition {
  colors: readonly { path: string; label: string }[];
  /** Opacidad propia (0..1), fuera del color. */
  opacity?: string;
  thickness?: { path: string; min: number; max: number };
  radius?: string;
  /** Sin radio: su tamaño es la escala. */
  size?: boolean;
  /** Controles de «Avanzadas» que también van aquí. */
  extra?: readonly string[];
}

const single = [{ path: 'color', label: 'Color' }] as const;
const stroke = { path: 'widthMultiplier', min: 0, max: 4 } as const;

const Definitions: Readonly<Partial<Record<string, QuickDefinition>>> = {
  [VideoComponentType.Ring]: { colors: single, thickness: { path: 'width', min: 0.001, max: 5 }, radius: 'radius' },
  [VideoComponentType.Halo]: { colors: [{ path: 'haloColor', label: 'Luz' }, { path: 'ringColor', label: 'Aro' }], radius: 'radius' },
  [VideoComponentType.Radar]: { colors: single, radius: 'radius' },
  [VideoComponentType.Circle]: { colors: [{ path: 'fillColor', label: 'Relleno' }, { path: 'borderColor', label: 'Borde' }], thickness: { path: 'borderWidth', min: 0, max: 4 }, radius: 'radius' },
  [VideoComponentType.ShapePlanar]: { colors: [{ path: 'color', label: 'Relleno' }, { path: 'strokeColor', label: 'Borde' }], thickness: { path: 'strokeWidth', min: 0, max: 1 }, size: true, extra: ['image'] },
  [VideoComponentType.Shape3d]: { colors: single, size: true, extra: ['type'] },
  [VideoComponentType.Line]: { colors: single, thickness: stroke, extra: ['arrowType'] },
  [VideoComponentType.Polygon]: { colors: [{ path: 'color', label: 'Borde' }, { path: 'fillColor', label: 'Relleno' }], thickness: stroke },
  [VideoComponentType.Freehand]: { colors: single, thickness: stroke },
  [VideoComponentType.Trace]: { colors: single, thickness: stroke },
  [VideoComponentType.FutureTrail]: { colors: single, thickness: stroke },
  [VideoComponentType.Text]: { colors: single, size: true, extra: ['text'] },
  [VideoComponentType.Sprite]: { colors: single, size: true, extra: ['sprite'] },
  [VideoComponentType.Magnifier]: { colors: [{ path: 'color', label: 'Borde' }], thickness: { path: 'strokeWidth', min: 0.005, max: 0.1 }, radius: 'radius', extra: ['zoom'] },
  [VideoComponentType.Dragger]: { colors: [], opacity: 'sourceOpacity', extra: ['sizeFactor', 'smoothing'] },
  [VideoComponentType.TeamSize]: { colors: [], extra: ['team'] },
  [VideoComponentType.Offside]: { colors: [], extra: ['team', 'automaticColor'] },
  [VideoComponentType.FieldRadar]: { colors: [{ path: 'lineColor', label: 'Líneas' }, { path: 'backgroundColor', label: 'Fondo' }], size: true, extra: ['teamAColor', 'teamBColor', 'showNumbers'] },
  [VideoComponentType.Surface]: { colors: [{ path: 'startColor', label: 'Color inicial' }, { path: 'endColor', label: 'Color final' }], opacity: 'surfaceOpacity', extra: ['surfaceIndex'] },
  [VideoComponentType.Slide]: { colors: single },
  [VideoComponentType.TacticalBoard]: { colors: [{ path: 'fieldColor', label: 'Césped' }, { path: 'fieldLineColor', label: 'Líneas' }] },
};

export function quickDefinition(type: string): QuickDefinition | null {
  return Definitions[type] ?? null;
}

const optionsOf = (item: AnnotationDocument): Record<string, any> => item.options ?? {};
const originalsOf = (item: AnnotationDocument): Record<string, any> => (item.originalOptions as Record<string, any> | null | undefined) ?? optionsOf(item);
/** Grupo que mueve y anima a sus piezas; los estándar sólo las reúnen. */
const isLinkedGroup = (item: AnnotationDocument) => item.innerType === VideoComponentType.Group && item.type !== AnnotationType.Group;
const isStandard = (item: AnnotationDocument) => item.innerType === VideoComponentType.Group && item.type === AnnotationType.Group;

/** Lo que se dibuja de una visualización (sin los grupos). */
export function quickPieces(items: readonly AnnotationDocument[], item: AnnotationDocument): AnnotationDocument[] {
  return settingsHierarchy(items, item).filter((v) => v.options && v.innerType !== VideoComponentType.Group);
}

/** Lo que se mueve y se anima como un todo: el dibujo, o cada parte de un grupo estándar. */
export function quickUnits(items: readonly AnnotationDocument[], item: AnnotationDocument): AnnotationDocument[] {
  if (!isStandard(item)) return item.options ? [item] : [];
  return items.filter((v) => v.parentId === item._id).flatMap((child) => quickUnits(items, child));
}

// -- Colores ----------------------------------------------------------------------

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** `#rgb`, `#rrggbb` o `rgba(...)` (también con los colores guardados en 0..1). */
export function parseColor(css: unknown): Rgba | null {
  if (typeof css !== 'string') return null;
  const short = css.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  const hex = short ? short.slice(1).map((c) => c + c).join('') : css.match(/^#([0-9a-f]{6})$/i)?.[1];
  if (hex) return { r: Number.parseInt(hex.slice(0, 2), 16), g: Number.parseInt(hex.slice(2, 4), 16), b: Number.parseInt(hex.slice(4, 6), 16), a: 1 };
  const m = css.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?/i);
  if (!m) return null;
  const values = [m[1], m[2], m[3]].map(Number);
  const scale = values.every((v) => v <= 1) ? 255 : 1;
  const [r, g, b] = values.map((v) => Math.round(Math.min(255, v * scale)));
  return { r, g, b, a: m[4] === undefined ? 1 : Number(m[4]) };
}

const toHex = ({ r, g, b }: Rgba) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
const chroma = ({ r, g, b }: Rgba) => Math.max(r, g, b) - Math.min(r, g, b);
const distance = (a: Rgba, b: Rgba) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);

/** Hexadecimal si es opaco, como los dibujos nuevos. */
function toCss(color: Rgba, alpha: number): string {
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 1000) / 1000;
  return a >= 1 ? toHex(color) : `rgba(${color.r}, ${color.g}, ${color.b}, ${a})`;
}

interface ColorSlot {
  item: AnnotationDocument;
  path: string;
  label: string;
  now: Rgba;
  /** El color con que se creó: dice qué piezas comparten color aunque luego se pinten igual. */
  born: Rgba;
}

function colorSlots(item: AnnotationDocument): ColorSlot[] {
  return (quickDefinition(item.innerType)?.colors ?? []).flatMap(({ path, label }) => {
    const now = parseColor(optionsOf(item)[path]?.color ?? optionsOf(item)[path]);
    if (!now) return [];
    return [{ item, path, label, now, born: parseColor(originalsOf(item)[path]?.color ?? originalsOf(item)[path]) ?? now }];
  });
}

/** Grosor del borde que lleva ese color; `null` si no es de un borde. */
function borderWidth(item: AnnotationDocument, path: string): number | null {
  const width = path === 'strokeColor' ? 'strokeWidth' : path === 'borderColor' ? 'borderWidth' : null;
  return width && (optionsOf(item)[width]?.value ?? null);
}

/** Se nota en la imagen, ahora o cuando se creó: no es transparente ni un borde sin grosor. */
function shows({ item, path, now, born }: ColorSlot): boolean {
  if (Math.max(now.a, born.a) <= 0.02) return false;
  const width = path === 'strokeColor' ? 'strokeWidth' : path === 'borderColor' ? 'borderWidth' : null;
  return !width || Math.max(optionsOf(item)[width]?.value ?? 0, originalsOf(item)[width]?.value ?? 0) > 0;
}

/** Un color que se elige en el panel y dónde se escribe. */
export interface QuickColor {
  label: string;
  /** `#rrggbb`. */
  color: string;
  /** 0..100. */
  opacity: number;
  slots: { id: string; path: string }[];
}

const SameColor = 48;
/** Desde aquí un color tiñe el dibujo; por debajo es blanco, gris o negro. */
const Tinted = 40;

/**
 * Los colores de una pieza (relleno y borde) o los de toda la visualización: el que la
 * identifica (el más vivo; si todo es blanco o negro, el de su primera pieza) y el siguiente.
 */
export function quickColors(pieces: readonly AnnotationDocument[]): QuickColor[] {
  const describe = (label: string, slots: ColorSlot[]): QuickColor => ({
    label,
    color: toHex(slots[0].now),
    opacity: Math.round(Math.max(...slots.map((v) => v.now.a)) * 100),
    slots: slots.map((v) => ({ id: v.item._id, path: v.path })),
  });
  if (pieces.length === 1) {
    // Un borde sin grosor no se ve de ningún color: aparece al darle grosor.
    const slots = colorSlots(pieces[0]);
    const seen = slots.filter((slot) => borderWidth(slot.item, slot.path) !== 0);
    return (seen.length ? seen : slots).map((slot) => describe(slot.label, [slot]));
  }
  let left = pieces.flatMap(colorSlots).filter(shows);
  const colors: QuickColor[] = [];
  while (left.length && colors.length < 2) {
    // Lo escrito acompaña al color de lo dibujado, no al revés.
    const drawn = left.filter((v) => v.item.innerType !== VideoComponentType.Text);
    const pool = drawn.length ? drawn : left;
    const vivid = pool.reduce((best, v) => (chroma(v.born) > chroma(best.born) ? v : best), pool[0]);
    const main = chroma(vivid.born) >= Tinted ? vivid : pool[0];
    const same = left.filter((v) => distance(v.born, main.born) <= SameColor);
    colors.push(describe(colors.length ? 'Color 2' : 'Color', [main, ...same.filter((v) => v !== main)]));
    left = left.filter((v) => v !== main && !same.includes(v));
  }
  return colors;
}

/** Pinta esos sitios de un color; cada uno conserva su transparencia salvo que se pida otra. */
export function recolor(items: readonly AnnotationDocument[], target: QuickColor, hex: string, opacity: number | null = null): QuickChange[] {
  const color = parseColor(hex);
  if (!color) return [];
  const current = Math.max(...target.slots.map((slot) => slotAlpha(items, slot)));
  const original = Math.max(0, ...target.slots.map(slot => slotAlpha(items, slot, true)));
  return target.slots.flatMap((slot) => {
    const item = items.find((v) => v._id === slot.id);
    if (!item) return [];
    const alpha = slotAlpha(items, slot);
    const next = opacity === null ? alpha : opacityRatio(alpha, current, slotAlpha(items, slot, true), original) * opacity / 100;
    return [colorChange(item, slot.path, toCss(color, next))];
  });
}

function slotAlpha(items: readonly AnnotationDocument[], slot: { id: string; path: string }, born = false): number {
  const item = items.find((v) => v._id === slot.id);
  if (!item) return 0;
  const options = born ? originalsOf(item) : optionsOf(item);
  return parseColor(options[slot.path]?.color ?? options[slot.path])?.a ?? 1;
}

function colorChange(item: AnnotationDocument, path: string, css: string): QuickChange {
  const raw = optionsOf(item)[path];
  return { id: item._id, path, value: raw !== null && typeof raw === 'object' ? { ...raw, color: css } : raw === undefined ? { color: css } : css };
}

/** Reparte un cambio del conjunto: si todo estaba en cero, según como se creó. */
function proportional(value: number, reference: number, next: number, born: number): number {
  if (reference > 1e-6) return (value / reference) * next;
  return born > 0 ? born * next : next;
}

// -- Forma de la línea del anillo ---------------------------------------------------

export type RingShape = 'solid' | 'dashed' | 'glow';

/** Los mismos trazos que «Anillo» y «Anillo punteado» de la barra de dibujo. */
const RingLines: Readonly<Record<RingShape, { segments: number; gap: number; glow: number }>> = {
  solid: { segments: 0, gap: 0, glow: 0 },
  dashed: { segments: 14, gap: 0.6, glow: 0 },
  glow: { segments: 0, gap: 0, glow: 1 },
};

function ringShape(options: Record<string, any>): RingShape {
  if ((options['glow']?.value ?? 0) > 0) return 'glow';
  // Con huecos de menos del 3 % los arcos se tocan: se ve una línea.
  return (options['segments']?.value ?? 0) > 1 && (options['gap']?.value ?? 0) > 0.03 ? 'dashed' : 'solid';
}

/** Cómo es la línea de los anillos del conjunto (`value` nulo si son distintas); `null` sin anillos. */
export function quickShape(pieces: readonly AnnotationDocument[]): { value: RingShape | null; choose: (next: RingShape) => QuickChange[] } | null {
  const rings = pieces.filter((v) => v.innerType === VideoComponentType.Ring);
  if (!rings.length) return null;
  const shapes = new Set(rings.map((v) => ringShape(optionsOf(v))));
  return {
    value: shapes.size === 1 ? [...shapes][0] : null,
    choose: (next) => rings.filter((v) => ringShape(optionsOf(v)) !== next).flatMap((item) => {
      // Si el anillo nació con esa forma, vuelve a sus propios arcos.
      const born = originalsOf(item);
      const own = ringShape(born) === next;
      return (['segments', 'gap', 'glow'] as const).flatMap((path): QuickChange[] => {
        const value = own ? born[path]?.value ?? 0 : RingLines[next][path];
        return (optionsOf(item)[path]?.value ?? 0) === value ? [] : [{ id: item._id, path, value: { ...(optionsOf(item)[path] ?? {}), value } }];
      });
    }),
  };
}

// -- Opacidad ---------------------------------------------------------------------

// Al volver desde cero, el máximo del conjunto debe coincidir con el porcentaje
// elegido, aunque el color original ya tuviera transparencia.
function opacityRatio(value: number, max: number, original: number, originalMax: number): number {
  if (max > 0) return value / max;
  return originalMax > 0 ? original / originalMax : 1;
}

interface OpacitySlot {
  item: AnnotationDocument;
  path: string;
  kind: 'value' | 'color';
  now: number;
  born: number;
}

function opacitySlots(item: AnnotationDocument, whole: boolean): OpacitySlot[] {
  const own = isLinkedGroup(item) && whole ? 'opacity' : quickDefinition(item.innerType)?.opacity;
  if (own) return [{ item, path: own, kind: 'value', now: optionsOf(item)[own]?.value ?? 1, born: originalsOf(item)[own]?.value ?? 1 }];
  const slots = colorSlots(item);
  const seen = slots.filter(shows);
  return (seen.length ? seen : slots.slice(0, 1)).map((v) => ({ item, path: v.path, kind: 'color', now: v.now.a, born: v.born.a }));
}

/** Opacidad del conjunto (0..100) y cómo se reparte al cambiarla; `null` si nada la tiene. */
export function quickOpacity(targets: readonly AnnotationDocument[], whole: boolean): { value: number; change: (next: number) => QuickChange[] } | null {
  const slots = targets.flatMap((item) => opacitySlots(item, whole));
  if (!slots.length) return null;
  const current = Math.max(...slots.map((v) => v.now));
  const original = Math.max(...slots.map(v => v.born));
  return {
    value: Math.round(current * 100),
    change: (next) => slots.map((slot) => {
      const value = Math.min(1, Math.max(0, opacityRatio(slot.now, current, slot.born, original) * next / 100));
      if (slot.kind === 'value') return { id: slot.item._id, path: slot.path, value: { ...(optionsOf(slot.item)[slot.path] ?? {}), value: Math.round(value * 1000) / 1000 } };
      const color = parseColor(optionsOf(slot.item)[slot.path]?.color ?? optionsOf(slot.item)[slot.path])!;
      return colorChange(slot.item, slot.path, toCss(color, value));
    }),
  };
}

// -- Medidas ----------------------------------------------------------------------

/** Lo que hace falta para enseñar una medida en lo que se ve. */
export interface QuickScale {
  /** Largo de la cancha calibrada (m); `null` sin calibrar. */
  fieldLengthM: number | null;
  /** Alto del vídeo en píxeles. */
  videoHeight: number;
}

/** Una medida del conjunto: la mayor de sus piezas; al cambiarla, las demás la siguen en proporción. */
export interface QuickMeasure {
  value: number;
  unit: 'm' | 'px' | '%';
  min: number;
  max: number;
  step: number;
  decimals: number;
  change: (next: number) => QuickChange[];
}

/** Lo que agranda a una pieza la escala propia y la de los grupos que la mueven. */
function scaleOf(items: readonly AnnotationDocument[], item: AnnotationDocument): number {
  let factor = 1;
  const visited = new Set<string>();
  for (let current: AnnotationDocument | undefined = item; current && !visited.has(current._id); current = current.parentId ? items.find((v) => v._id === current!.parentId) : undefined) {
    visited.add(current._id);
    if (!isStandard(current)) factor *= Math.abs(optionsOf(current)['scale']?.x?.value ?? 1);
  }
  return factor || 1;
}

const onField = (item: AnnotationDocument) => !!optionsOf(item)['is3d']?.checked;

/** El dibujo (o un grupo suyo) sigue a un jugador: en pantalla crece y se achica con él. */
function follows(items: readonly AnnotationDocument[], item: AnnotationDocument): boolean {
  const visited = new Set<string>();
  for (let current: AnnotationDocument | undefined = item; current && !visited.has(current._id); current = current.parentId ? items.find((v) => v._id === current!.parentId) : undefined) {
    visited.add(current._id);
    const options = optionsOf(current);
    if (options['isTracking']?.checked && options['trackIds']?.values?.length) return true;
  }
  return false;
}

interface MeasureSlot {
  item: AnnotationDocument;
  path: string;
  raw: number;
  born: number;
  /** Lo guardado × `factor` = alto del vídeo (o largo de la cancha) = 1. */
  factor: number;
  min: number;
  max: number;
  /** Se mide en píxeles de la pantalla, no del vídeo ni de la cancha. */
  screen: boolean;
}

function radiusOf(options: Record<string, any>): number {
  return Math.abs(options['radius']?.value ?? options['radius']?.x?.value ?? 0);
}

function thicknessSlot(items: readonly AnnotationDocument[], item: AnnotationDocument): MeasureSlot[] {
  const def = quickDefinition(item.innerType)?.thickness;
  const raw = def ? optionsOf(item)[def.path]?.value : undefined;
  if (!def || typeof raw !== 'number') return [];
  const scale = scaleOf(items, item);
  const factors: Record<string, number> = {
    // Las mismas cuentas que hace cada dibujo (ver `marker.renderers` y `shape.renderers`).
    [VideoComponentType.Ring]: 0.1 * radiusOf(optionsOf(item)) * scale,
    [VideoComponentType.Circle]: 0.05 * (onField(item) ? 1.33 : 1) * radiusOf(optionsOf(item)) * scale,
    [VideoComponentType.ShapePlanar]: 10,
    [VideoComponentType.Magnifier]: scale,
  };
  return [{ item, path: def.path, raw, born: originalsOf(item)[def.path]?.value ?? raw, factor: factors[item.innerType] ?? 0.02 * scale, min: def.min, max: def.max, screen: item.innerType === VideoComponentType.ShapePlanar }];
}

function radiusSlot(items: readonly AnnotationDocument[], item: AnnotationDocument): MeasureSlot[] {
  const path = quickDefinition(item.innerType)?.radius;
  if (!path || !optionsOf(item)[path]) return [];
  return [{ item, path, raw: radiusOf(optionsOf(item)), born: radiusOf(originalsOf(item)), factor: scaleOf(items, item), min: 0.001, max: 4, screen: false }];
}

function measure(items: readonly AnnotationDocument[], slots: MeasureSlot[], scale: QuickScale, fine: boolean): QuickMeasure | null {
  if (!slots.length) return null;
  const main = slots.reduce((best, v) => (v.raw * v.factor > best.raw * best.factor ? v : best), slots[0]);
  const onPitch = onField(main.item) && !!scale.fieldLengthM && !main.screen;
  // Lo que va en la cancha o con un jugador cambia de tamaño con la cámara: el radio se da en metros
  // y el trazo, en los píxeles que ocupa junto a un jugador de tamaño normal.
  const metric = !fine && !main.screen && (onPitch || follows(items, main.item));
  const player = onPitch ? scale.fieldLengthM! / ReferencePlayerMeters : 1 / ReferencePlayerHeight;
  const unit = metric ? 'm' : 'px';
  const shown = main.factor * (main.screen ? 1 : metric ? player * ReferencePlayerMeters : onPitch ? player * ReferencePlayerHeight * scale.videoHeight : scale.videoHeight);
  const value = main.raw * shown;
  const decimals = metric || value < 10 ? 1 : 0;
  const step = decimals ? 0.1 : 1;
  return {
    value,
    unit,
    min: Number((main.min * shown).toFixed(decimals)),
    max: Math.max(Math.min(main.max * shown, metric ? 30 : Infinity), value),
    step,
    decimals,
    change: (next) => slots.map((slot) => {
      const raw = slot === main ? next / shown : proportional(slot.raw, main.raw, next / shown, main.born > 0 ? slot.born / main.born : 1);
      const clamped = Math.min(Math.max(slot.max, slot.raw), Math.max(slot.min, raw));
      return measureChange(slot, Number(clamped.toPrecision(6)));
    }),
  };
}

function measureChange({ item, path, raw }: MeasureSlot, next: number): QuickChange {
  const field = optionsOf(item)[path];
  // El círculo guarda un radio por eje: se estiran los dos por igual.
  if (field?.x) {
    const ratio = raw > 0 ? next / raw : 1;
    const axis = (value: number | undefined) => (raw > 0 ? (value ?? 0) * ratio : next);
    return { id: item._id, path, value: { ...field, x: { ...field.x, value: axis(field.x.value) }, y: { ...(field.y ?? {}), value: axis(field.y?.value) } } };
  }
  return { id: item._id, path, value: { ...(field ?? {}), value: next } };
}

// Lo más chico que se puede pedir en «Rápidas» todavía se ve: por debajo, el dibujo desaparecía
// del vídeo y parecía borrado.
/** Trazo, en píxeles del vídeo. */
const ThinnestLine = 1;
/** Radio en metros, o en píxeles si no va en la cancha ni con un jugador. */
const SmallestRadius = { m: 0.3, px: 6 } as const;
/** Escala, en porcentaje. */
const SmallestSize = 25;

const OnlyLine = new Set<string>([VideoComponentType.Ring, VideoComponentType.Line, VideoComponentType.Freehand, VideoComponentType.Trace, VideoComponentType.FutureTrail]);

/** Sin grosor no queda nada que ver: es una línea, o una figura con el relleno transparente. */
function onlyStroke(item: AnnotationDocument): boolean {
  if (OnlyLine.has(item.innerType)) return true;
  const fill = quickDefinition(item.innerType)?.colors.find((v) => v.label === 'Relleno');
  const color = fill && optionsOf(item)[fill.path];
  return !!color && !optionsOf(item)['image'] && (parseColor(color.color ?? color)?.a ?? 1) <= 0.02;
}

function atLeast(measure: QuickMeasure | null, least: number): QuickMeasure | null {
  return measure && { ...measure, min: Math.max(measure.min, least), change: (next) => measure.change(Math.max(next, least)) };
}

export function quickThickness(items: readonly AnnotationDocument[], pieces: readonly AnnotationDocument[], scale: QuickScale): QuickMeasure | null {
  const slots = pieces.flatMap((item) => thicknessSlot(items, item));
  // Un borde sin grosor de una etiqueta no decide el del anillo.
  const drawn = slots.filter((v) => v.raw > 0 && !(v.screen && slots.some((s) => !s.screen)));
  const thickness = measure(items, drawn.length ? drawn : slots, scale, true);
  return slots.some((v) => onlyStroke(v.item)) ? atLeast(thickness, ThinnestLine) : thickness;
}

export function quickRadius(items: readonly AnnotationDocument[], pieces: readonly AnnotationDocument[], scale: QuickScale): QuickMeasure | null {
  const radius = measure(items, pieces.flatMap((item) => radiusSlot(items, item)), scale, false);
  return atLeast(radius, radius ? SmallestRadius[radius.unit as 'm' | 'px'] ?? 0 : 0);
}

/** Tamaño de lo que no tiene radio: su escala, en porcentaje. */
export function quickSize(units: readonly AnnotationDocument[]): QuickMeasure | null {
  const sized = units.filter((item) => (isLinkedGroup(item) || quickDefinition(item.innerType)?.size) && optionsOf(item)['scale']?.x);
  if (!sized.length) return null;
  const now = (item: AnnotationDocument) => Math.abs(optionsOf(item)['scaleAll']?.value ?? optionsOf(item)['scale'].x.value ?? 1);
  const current = Math.max(...sized.map(now));
  return {
    value: Math.round(current * 100),
    unit: '%',
    min: SmallestSize,
    max: 500,
    step: 1,
    decimals: 0,
    change: (next) => sized.map((item) => ({ id: item._id, path: 'scaleAll', value: { ...(optionsOf(item)['scaleAll'] ?? {}), value: Math.min(5, Math.max(0.01, proportional(now(item), current, Math.max(next, SmallestSize) / 100, 1))) } })),
  };
}

// -- Fijar al campo ----------------------------------------------------------------

/** Si el conjunto va fijo a la cancha y si se puede cambiar (`null`: ninguna pieza lo admite). */
export function quickField(units: readonly AnnotationDocument[]): { checked: boolean; locked: boolean; mixed: boolean } | null {
  const able = units.filter(item => optionsOf(item)['is3d'] && !optionsOf(item)['is3dLocked']?.checked);
  if (!able.length) return units.some(onField) ? { checked: true, locked: true, mixed: false } : null;
  const checked = able.every(onField);
  return { checked, locked: false, mixed: !checked && able.some(onField) };
}

// -- Entrada -----------------------------------------------------------------------

const DefaultEntranceMs = 300;

const entranceOn = (options: Record<string, any>) => options['hasTransitionIn']?.checked !== false;
const entranceList = (options: Record<string, any>): RendererAnimation[] => (options['transitionsIn']?.values as RendererAnimation[] | undefined) ?? [];

/** Cómo aparece el conjunto. `original` es la de la visualización; `custom`, una mezcla hecha en «Avanzadas». */
export interface QuickEntrance {
  value: string;
  options: { value: string; label: string; disabled?: boolean }[];
  /** Milisegundos de la más larga (0 sin entrada). */
  duration: number;
  choose: (value: string) => QuickChange[];
  setDuration: (ms: number) => QuickChange[];
}

export function quickEntrance(items: readonly AnnotationDocument[], item: AnnotationDocument): QuickEntrance | null {
  const all = settingsHierarchy(items, item).filter((v) => v.options && !isStandard(v));
  const units = quickUnits(items, item);
  if (!units.length) return null;
  const active = (doc: AnnotationDocument, options = optionsOf(doc)) => (entranceOn(options) ? entranceList(options) : []);
  const running = all.filter((doc) => active(doc).length);
  const duration = Math.max(0, ...running.flatMap((doc) => active(doc).map((v) => v.duration ?? 0)));

  /** La única animación de todas las partes, si es una sola. */
  const simple = (read: (doc: AnnotationDocument) => RendererAnimation[]): string | null => {
    const ids = new Set(units.flatMap((doc) => read(doc).map((v) => v.id)));
    const nested = all.some((doc) => !units.includes(doc) && read(doc).length);
    return ids.size === 1 && !nested && units.every((doc) => read(doc).length === 1) ? [...ids][0] : null;
  };
  const shape = (options: Record<string, any>, doc: AnnotationDocument) => active(doc, options).map((v) => v.id).join('|');
  const born = (doc: AnnotationDocument) => active(doc, originalsOf(doc));
  const isOriginal = all.every((doc) => shape(optionsOf(doc), doc) === shape(originalsOf(doc), doc));
  const hasOriginal = all.some((doc) => doc.originalOptions && born(doc).length) && !simple(born);

  const value = !running.length ? 'none' : simple(active) ?? (isOriginal && hasOriginal ? 'original' : 'custom');
  // Sólo las que sirven para todas las partes (una línea que sigue a jugadores no se escala).
  const allowed = units.map((doc) => new Set(transitionChoices(doc, 'In').map((v) => v.id)));
  const common = allowed.reduce((a, b) => new Set([...a].filter((id) => b.has(id))), allowed[0]);
  const choices = transitionChoices(units[0], 'In').filter((v) => common.has(v.id));
  const options = [
    ...(value === 'custom' ? [{ value: 'custom', label: 'Personalizada', disabled: true }] : []),
    ...(hasOriginal ? [{ value: 'original', label: 'Original' }] : []),
    { value: 'none', label: 'Ninguna' },
    ...choices.map((v) => ({ value: v.id, label: transitionName(v.id) })),
    ...(value !== 'none' && value !== 'custom' && value !== 'original' && !common.has(value) ? [{ value, label: transitionName(value) }] : []),
  ];

  const toggle = (doc: AnnotationDocument, checked: boolean): QuickChange => ({ id: doc._id, path: 'hasTransitionIn', value: { ...(optionsOf(doc)['hasTransitionIn'] ?? {}), checked } });
  const list = (doc: AnnotationDocument, values: RendererAnimation[]): QuickChange => ({ id: doc._id, path: 'transitionsIn', value: { ...(optionsOf(doc)['transitionsIn'] ?? {}), values } });

  return {
    value,
    options,
    duration,
    choose: (next) => {
      if (next === 'custom' || next === value) return [];
      if (next === 'none') return running.map((doc) => toggle(doc, false));
      if (next === 'original') return all.flatMap((doc) => [toggle(doc, entranceOn(originalsOf(doc))), list(doc, structuredClone(entranceList(originalsOf(doc))))]);
      if (!common.has(next)) return [];
      const nested = running.filter((doc) => !units.includes(doc)).map((doc) => toggle(doc, false));
      return [...nested, ...units.flatMap((doc) => {
        const choice = transitionChoices(doc, 'In').find((v) => v.id === next);
        if (!choice) return [];
        // Reactivar el mismo efecto conserva sus parámetros (retraso, curva, etc.).
        const existing = entranceList(optionsOf(doc));
        if (existing.length === 1 && existing[0].id === next) return [toggle(doc, true)];
        const animation = newTransition(choice);
        // La animación de imagen dura lo que dura su imagen.
        if (next !== 'sprite') animation.duration = duration || DefaultEntranceMs;
        return [toggle(doc, true), list(doc, [animation])];
      })];
    },
    setDuration: (ms) => running.map((doc) => list(doc, active(doc).map((animation) => ({ ...animation, duration: Math.max(0, Math.round(duration > 0 ? ((animation.duration ?? 0) / duration) * ms : ms)) })))),
  };
}

// -- Conjunto ----------------------------------------------------------------------

/** Dibujo del panel que representa al conjunto. */
export function quickSymbol(items: readonly AnnotationDocument[], item: AnnotationDocument): string {
  const pieces = quickPieces(items, item);
  const has = (...types: VideoComponentType[]) => pieces.some((v) => types.includes(v.innerType));
  const mark = has(VideoComponentType.Ring, VideoComponentType.Circle, VideoComponentType.Halo, VideoComponentType.Radar);
  if (item.innerType !== VideoComponentType.Group && pieces.length < 2) return item.innerType;
  if (mark && has(VideoComponentType.Line)) return 'linkRing';
  if (mark && has(VideoComponentType.Text)) return 'idRing';
  if (has(VideoComponentType.Ring)) return 'ring';
  if (has(VideoComponentType.Halo)) return 'halo';
  if (mark) return 'radar';
  if (has(VideoComponentType.Line) && has(VideoComponentType.Text)) return 'ruler';
  if (item.innerType !== VideoComponentType.Group) return item.innerType;
  return has(VideoComponentType.Text) ? 'text' : 'layers';
}

/** Un texto que se escribe a mano (los que llevan variables se completan solos). */
export function isPlainText(item: AnnotationDocument): boolean {
  return item.innerType === VideoComponentType.Text && !/%[a-z][\w.-]*%/i.test(String(optionsOf(item)['text']?.text ?? ''));
}
