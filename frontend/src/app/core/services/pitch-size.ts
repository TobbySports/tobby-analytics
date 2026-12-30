import { FieldSizes } from './rendering/fields/field-sizes';

/** Cuánto mide la cancha de un video. Se mide una vez y la usan todos sus clips. */
export interface PitchSize {
  version: 1;
  lengthM: number;
  widthM: number;
  /** Del recorrido previo por todo el partido, o puesta por el usuario. */
  source: 'survey' | 'manual';
  /** Si el recorrido vio con claridad el largo y el ancho. */
  seen?: [boolean, boolean];
}

export type PitchDimensions = Pick<PitchSize, 'lengthM' | 'widthM'>;

const { default: usual, min, max } = FieldSizes.football;
export const UsualPitch: PitchDimensions = { lengthM: usual[0], widthM: usual[1] };
/** Mínimo y máximo que acepta la calibración (m). */
export const PitchLimits = { length: [min[0], max[0]], width: [min[1], max[1]] } as const;

export function isValidPitch({ lengthM, widthM }: PitchDimensions): boolean {
  const within = (value: number, [low, high]: readonly [number, number]) => value >= low && value <= high;
  return within(lengthM, PitchLimits.length) && within(widthM, PitchLimits.width) && lengthM > widthM;
}

/** «105 × 70,9 m». */
export function pitchLabel({ lengthM, widthM }: PitchDimensions): string {
  const text = (value: number) => value.toLocaleString('es', { maximumFractionDigits: 2 });
  return `${text(lengthM)} × ${text(widthM)} m`;
}

/** De dónde salen las medidas que se están usando. */
export function pitchOrigin(size: PitchSize | null): string {
  if (!size) return 'Todavía no se ha medido: se usan las habituales. Se mide sola la primera vez que calibras un clip de este video.';
  if (size.source === 'manual') return 'Son las que pusiste a mano.';
  const [length, width] = size.seen ?? [false, false];
  if (length && width) return 'Se midió con momentos de todo el video.';
  if (length) return 'El largo se midió con el video. Las bandas no se ven bien: el ancho es el habitual. Si lo conoces, escríbelo.';
  if (width) return 'El ancho se midió con el video. Los extremos no se ven bien: el largo es el habitual. Si lo conoces, escríbelo.';
  return 'El video no muestra lo suficiente para medirla: se usan las habituales. Si conoces las medidas, escríbelas.';
}

/** Nombre del archivo donde se guardan las medidas de un video: el mismo para todos sus clips. */
export function pitchSizeFileName(videoPath: string): string {
  let hash = 0x811c9dc5;
  for (const letter of videoPath.replace(/[/\\]+/g, '/').toLowerCase()) {
    hash = Math.imul(hash ^ letter.codePointAt(0)!, 0x01000193) >>> 0;
  }
  return `cancha-${hash.toString(16).padStart(8, '0')}.medidas.json`;
}

/** Las medidas guardadas, o `null` si el archivo no sirve. */
export function parsePitchSize(text: string): PitchSize | null {
  try {
    const value = JSON.parse(text) as PitchSize;
    return value.version === 1 && isValidPitch(value) ? value : null;
  } catch {
    return null;
  }
}
