// Pausas de una secuencia (como en Metrica): durante una pausa el video queda
// quieto en el cuadro donde empieza y el reloj de la secuencia sigue. Todo lo
// que viene después se corre: el tiempo del video es el de la secuencia menos
// las pausas que ya pasaron.

/** Una pausa en tiempo de secuencia (ms): `[start, end)`. */
export interface SequencePause {
  start: number;
  end: number;
}

/** Duración por defecto de una pausa nueva (como Metrica). */
export const DefaultPauseMs = 5000;

/** Ordenadas, sin vacías ni superpuestas (si se pisan, se unen). */
export function normalizePauses(pauses: readonly SequencePause[]): SequencePause[] {
  const sorted = pauses.filter((p) => Number.isFinite(p.start) && Number.isFinite(p.end) && p.end > p.start).map((p) => ({ start: p.start, end: p.end })).sort((a, b) => a.start - b.start);
  const result: SequencePause[] = [];
  for (const pause of sorted) {
    const last = result[result.length - 1];
    if (last && pause.start <= last.end) last.end = Math.max(last.end, pause.end);
    else result.push(pause);
  }
  return result;
}

export function totalPauseMs(pauses: readonly SequencePause[]): number {
  return pauses.reduce((sum, p) => sum + Math.max(0, p.end - p.start), 0);
}

/** La pausa en la que cae `time`, si hay. */
export function pauseAt(time: number, pauses: readonly SequencePause[]): SequencePause | null {
  return pauses.find((p) => p.start <= time && time < p.end) ?? null;
}

/** Tiempo del video (ms, sin `fromTime`) que se ve en el tiempo `time` de la secuencia. */
export function mediaTimeAt(time: number, pauses: readonly SequencePause[]): number {
  let shift = 0;
  for (const pause of pauses) {
    if (time >= pause.end) shift += pause.end - pause.start;
    else if (time >= pause.start) return pause.start - shift;
    else break;
  }
  return time - shift;
}

/**
 * Lo inverso de `mediaTimeAt`: primer momento de la secuencia (ms) en que se ve ese tiempo
 * del video (ms, sin `fromTime`). Las pausas que empiezan antes lo corren hacia adelante.
 */
export function timelineTimeAt(mediaTime: number, pauses: readonly SequencePause[]): number {
  let time = mediaTime;
  for (const pause of pauses) {
    if (pause.start < time) time += pause.end - pause.start;
    else break;
  }
  return time;
}

/** Un tramo del archivo para exportar, con cuadros congelados antes o después (ms). */
export interface MediaChunk {
  mediaStart: number;
  mediaEnd: number;
  padBefore: number;
  padAfter: number;
}

/**
 * Cómo se arma `[start, end)` de la secuencia con el archivo: tramos del
 * video y, en cada pausa, el último cuadro repetido (y silencio).
 */
export function mediaChunks(start: number, end: number, pauses: readonly SequencePause[], minChunkMs = 1): MediaChunk[] {
  const chunks: MediaChunk[] = [];
  let pendingBefore = 0;
  let cursor = start;
  for (const pause of pauses) {
    if (pause.end <= start) continue;
    if (pause.start >= end) break;
    if (pause.start > cursor) {
      chunks.push({ mediaStart: mediaTimeAt(cursor, pauses), mediaEnd: mediaTimeAt(pause.start, pauses), padBefore: pendingBefore, padAfter: 0 });
      pendingBefore = 0;
    }
    const frozen = Math.min(pause.end, end) - Math.max(pause.start, cursor);
    // El congelado va al final del tramo anterior; si la secuencia empieza en pausa, al principio del siguiente.
    if (chunks.length) chunks[chunks.length - 1].padAfter += frozen;
    else pendingBefore += frozen;
    cursor = Math.min(pause.end, end);
  }
  if (cursor < end) chunks.push({ mediaStart: mediaTimeAt(cursor, pauses), mediaEnd: mediaTimeAt(end, pauses), padBefore: pendingBefore, padAfter: 0 });
  else if (pendingBefore > 0) {
    // Toda la secuencia está en pausa: un cuadro del video estirado.
    const at = mediaTimeAt(start, pauses);
    chunks.push({ mediaStart: at, mediaEnd: at + minChunkMs, padBefore: 0, padAfter: Math.max(0, pendingBefore - minChunkMs) });
  }
  return chunks;
}
