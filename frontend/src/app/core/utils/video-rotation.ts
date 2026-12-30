export interface TurnedVideo {
  width: number;
  height: number;
  /** Giro que trae el archivo (grados); los celulares graban de lado y lo anotan. */
  rotation?: number;
}

export function isTurned(video: Pick<TurnedVideo, 'rotation'> | null | undefined): boolean {
  return (video?.rotation ?? 0) % 360 !== 0;
}

/** Ancho y alto con que se ve: el archivo guarda los de antes de girarlo. */
export function displaySize({ width, height, rotation }: TurnedVideo): { width: number; height: number } {
  return Math.abs(rotation ?? 0) % 180 === 90 ? { width: height, height: width } : { width, height };
}
