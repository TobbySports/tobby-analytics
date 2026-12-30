import { parseColor } from '../../services/rendering/element-settings/quick-settings';

/** Colores de una barra: relleno donde se lee texto blanco, borde y borde de cuando está elegida. */
export interface BarTone { fill: string; edge: string; bright: string }

type Rgb = readonly [number, number, number];
/** Fondo de la línea de tiempo: hacia él se oscurece el color. */
const Base: Rgb = [16, 18, 22];
const White: Rgb = [255, 255, 255];
/** Con el relleno por debajo de esta luminancia, el texto blanco contrasta al menos 4,5:1. */
const MaxFill = 0.178;
/** Por encima de esta, el borde de la barra elegida se distingue del fondo. */
const MinBright = 0.14;

const mix = (from: Rgb, to: Rgb, share: number): Rgb => [0, 1, 2].map((i) => Math.round(from[i] + (to[i] - from[i]) * share)) as unknown as Rgb;
const css = (color: Rgb) => `rgb(${color.join(' ')})`;

/** Luminancia relativa de WCAG. */
function luminance(color: Rgb): number {
  const [r, g, b] = color.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const tones = new Map<string, BarTone>();

const categories = ['#429aff', '#a47aff', '#18bb9f', '#f59a42', '#ee6698', '#49bed9', '#9abc45'];

/** Tinte de presentación por código para eventos sin tono propio. */
export function eventTone(color: string, code: string): BarTone {
  const rgb = parseColor(color);
  if (rgb && (rgb.r !== rgb.g || rgb.g !== rgb.b)) return barTone(color);
  let hash = 0;
  for (const char of code) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return barTone(categories[hash % categories.length]);
}

/** El color del dibujo o del código, oscurecido lo justo para leer su nombre encima. */
export function barTone(color: string): BarTone {
  const known = tones.get(color);
  if (known) return known;
  const parsed = parseColor(color);
  const own: Rgb = parsed ? [parsed.r, parsed.g, parsed.b] : [102, 67, 153];
  // Un poco apagado: junto al vídeo, un rojo o un azul puros llaman más que la jugada.
  const soft = mix(own, White, 0.12);
  let share = 0.7;
  while (share > 0.3 && luminance(mix(Base, soft, share)) > MaxFill) share -= 0.02;
  let bright = own;
  for (let light = 0.1; luminance(bright) < MinBright && light < 1; light += 0.1) bright = mix(own, White, light);
  const fill = mix(Base, soft, share);
  const tone = { fill: css(fill), edge: css(mix(fill, bright, 0.42)), bright: css(bright) };
  tones.set(color, tone);
  return tone;
}
