/**
 * En qué se va el tiempo de una exportación con dibujos. Son las esperas de la interfaz, una
 * tras otra: sumadas dan casi toda la exportación, y la mayor dice qué etapa la frena.
 */
export interface ExportStages {
  /** Esperando el cuadro del video (FFmpeg lo decodifica y llega por el canal local). */
  video: number;
  /** Colocando y dibujando el cuadro. */
  draw: number;
  /** Trayendo de la GPU lo dibujado. */
  read: number;
  /** Mandando el cuadro a FFmpeg (canal local y codificador). */
  send: number;
  /** Tramos sin dibujos, que van directo. */
  copy: number;
  /** Cuadros dibujados (los que pasan directo no cuentan). */
  frames: number;
}

export function emptyStages(): ExportStages {
  return { video: 0, draw: 0, read: 0, send: 0, copy: 0, frames: 0 };
}

const Labels: readonly [Exclude<keyof ExportStages, 'frames'>, string][] = [
  ['video', 'leer el video'], ['draw', 'dibujar'], ['read', 'traer de la GPU'], ['send', 'codificar'], ['copy', 'tramos sin dibujos'],
];

/** «dibujar 45 % · leer el video 30 %…», de mayor a menor; vacío si no se midió nada. */
export function describeStages(stages: ExportStages): string {
  const total = Labels.reduce((sum, [key]) => sum + stages[key], 0);
  if (!(total > 0)) return '';
  return Labels.map(([key, label]) => ({ label, share: Math.round((stages[key] / total) * 100) }))
    .filter((stage) => stage.share > 0)
    .sort((a, b) => b.share - a.share)
    .map((stage) => `${stage.label} ${stage.share} %`)
    .join(' · ');
}
