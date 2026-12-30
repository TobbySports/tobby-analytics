/** Zona de la cancha en metros: a lo largo (x) y a lo ancho (y, desde la banda lejana). */
interface FieldZone { x: readonly [number, number]; y: readonly [number, number] }

/** Fondo del área grande y medio ancho de las dos áreas (metros reglamentarios). */
const PenaltyAreaDepthM = 16.5;
const PenaltyAreaHalfWidthM = 20.16;
const GoalAreaHalfWidthM = 9.16;
/** Tamaño de la Zona 14: el de la referencia. */
const Zone14DepthM = 16.7;
const Zone14HalfWidthM = 14.9;

/**
 * Dónde va cada zona fija de la cancha. La referencia las trae colocadas a ojo (los tercios
 * se salían 1 m por las bandas y medían 33, 40 y 32 m), y sobre una cancha bien calibrada
 * parecía un error de alineación. Aquí salen de las medidas de la cancha: los canales siguen
 * los bordes de las áreas y la Zona 14 se apoya en la línea del área grande.
 */
const FieldZones: Record<string, (length: number, width: number) => FieldZone> = {
  'default-thirds|group|def-shape-planar': (l, w) => ({ x: [0, l / 3], y: [0, w] }),
  'default-thirds|group|mid-shape-planar': (l, w) => ({ x: [l / 3, (2 * l) / 3], y: [0, w] }),
  'default-thirds|group|att-shape-planar': (l, w) => ({ x: [(2 * l) / 3, l], y: [0, w] }),
  'default-channels|group|far-wide-shape-planar': (l, w) => ({ x: [0, l], y: [0, w / 2 - PenaltyAreaHalfWidthM] }),
  'default-channels|group|far-half-space-shape-planar': farHalfSpace,
  'default-channels|group|center-shape-planar': (l, w) => ({ x: [0, l], y: [w / 2 - GoalAreaHalfWidthM, w / 2 + GoalAreaHalfWidthM] }),
  'default-channels|group|near-half-space-shape-planar': nearHalfSpace,
  'default-channels|group|near-wide-shape-planar': (l, w) => ({ x: [0, l], y: [w / 2 + PenaltyAreaHalfWidthM, w] }),
  'default-half-spaces|group|far-half': farHalfSpace,
  'default-half-spaces|group|near-half': nearHalfSpace,
  'default-zone-14|group|left': (_, w) => ({ x: [PenaltyAreaDepthM, PenaltyAreaDepthM + Zone14DepthM], y: [w / 2 - Zone14HalfWidthM, w / 2 + Zone14HalfWidthM] }),
  'default-zone-14|group|right': (l, w) => ({ x: [l - PenaltyAreaDepthM - Zone14DepthM, l - PenaltyAreaDepthM], y: [w / 2 - Zone14HalfWidthM, w / 2 + Zone14HalfWidthM] }),
};

function farHalfSpace(l: number, w: number): FieldZone {
  return { x: [0, l], y: [w / 2 - PenaltyAreaHalfWidthM, w / 2 - GoalAreaHalfWidthM] };
}

function nearHalfSpace(l: number, w: number): FieldZone {
  return { x: [0, l], y: [w / 2 + GoalAreaHalfWidthM, w / 2 + PenaltyAreaHalfWidthM] };
}

/** Coloca una zona fija en su sitio exacto, en unidades de cancha (1 = el largo). El resto de piezas no cambia. */
export function placeFieldZone(itemKey: string, options: Record<string, any>, lengthM: number, widthM: number): void {
  const zone = FieldZones[itemKey]?.(lengthM, widthM);
  if (!zone) return;
  const center = (range: readonly [number, number]) => ({ value: (range[0] + range[1]) / 2 / lengthM });
  const size = (range: readonly [number, number]) => ({ value: (range[1] - range[0]) / lengthM });
  options['position'] = { ...options['position'], x: center(zone.x), y: center(zone.y) };
  options['size'] = { ...options['size'], x: size(zone.x), y: size(zone.y) };
}
