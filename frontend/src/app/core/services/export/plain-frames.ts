import { mediaTimeAt, type SequencePause } from '../playback/pauses';
import type { AnnotationDocument } from '../database/annotation-database';

/** Cuadros seguidos en los que solo se ve el video. */
export interface PlainRun {
  /** Primer cuadro de la salida. */
  first: number;
  count: number;
  /** Milisegundo del timeline (sin pausas) que muestra ese primer cuadro. */
  mediaTime: number;
}

/** Con menos que esto no compensa arrancar otro FFmpeg y volver a abrir la fuente de cuadros. */
const MinPlainMs = 1500;
/** Cuadros de más que se dibujan a cada lado de un dibujo, por los redondeos de tiempo. */
const MarginFrames = 2;

/**
 * Tramos de la salida sin ningún dibujo: ahí el cuadro es el video tal cual y FFmpeg puede
 * pasarlo directo, sin decodificarlo a RGBA, subirlo a la GPU, dibujarlo y leerlo de vuelta.
 * En un partido completo con unas pocas visualizaciones son casi todos los cuadros.
 * Ante la duda se dibuja: cuenta cualquier anotación (oculta o no) y las pausas quedan afuera.
 */
export function plainFrameRuns(annotations: readonly AnnotationDocument[], start: number, total: number, fps: number, pauses: readonly SequencePause[] = []): PlainRun[] {
  const frameMs = 1000 / fps;
  const drawn = new Uint8Array(total);
  for (const item of annotations) {
    if (typeof item.startTime !== 'number' || typeof item.endTime !== 'number') return [];
    const from = Math.max(0, Math.floor((item.startTime - start) / frameMs) - MarginFrames);
    const to = Math.min(total, Math.ceil((item.endTime - start) / frameMs) + MarginFrames + 1);
    if (to > from) drawn.fill(1, from, to);
  }
  const minimum = Math.max(1, Math.ceil(MinPlainMs / frameMs));
  const runs: PlainRun[] = [];
  const mediaTime = (i: number) => mediaTimeAt(start + i * frameMs, pauses);
  for (let i = 0; i < total;) {
    if (drawn[i]) {
      i++;
      continue;
    }
    const first = i;
    const origin = mediaTime(first);
    // En una pausa el video no avanza al paso de la salida: el tramo termina ahí.
    do i++; while (i < total && !drawn[i] && Math.abs(mediaTime(i) - origin - (i - first) * frameMs) < frameMs / 4);
    if (i - first >= minimum) runs.push({ first, count: i - first, mediaTime: origin });
  }
  return runs;
}
