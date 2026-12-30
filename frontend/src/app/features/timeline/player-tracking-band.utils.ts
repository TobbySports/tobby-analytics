import type { PlayerTrackingFile } from '../../core/services/automated-tracking-data.service';

/** Dos tramos más juntos que esto se ven como uno. */
const JoinMs = 400;

/**
 * Por dónde hay jugadores seguidos (ms del archivo): de su primer cuadro al último, uniendo los que se tocan. El seguimiento
 * empieza y acaba unos segundos fuera de lo pedido, para no fallar en los bordes: eso no se cuenta.
 */
export function trackedRanges({ requestedStartMs, requestedEndMs, segmentStartMs, tracks }: Pick<PlayerTrackingFile, 'requestedStartMs' | 'requestedEndMs' | 'segmentStartMs' | 'tracks'>): { startMs: number; endMs: number }[] {
  const at = (frame: number) => segmentStartMs + frame * 1000 / tracks.fps;
  const spans = tracks.tracks.filter(({ frames }) => frames.length)
    .map(({ frames }) => ({ startMs: Math.max(requestedStartMs, at(frames[0].frame)), endMs: Math.min(requestedEndMs, at(frames.at(-1)!.frame + 1)) }))
    .filter(({ startMs, endMs }) => endMs > startMs)
    .sort((a, b) => a.startMs - b.startMs);
  const ranges: { startMs: number; endMs: number }[] = [];
  for (const span of spans) {
    const last = ranges.at(-1);
    if (last && span.startMs <= last.endMs + JoinMs) last.endMs = Math.max(last.endMs, span.endMs);
    else ranges.push(span);
  }
  return ranges;
}
