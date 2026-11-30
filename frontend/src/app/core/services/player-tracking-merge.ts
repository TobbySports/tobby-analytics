import type { PlayerTrackingFile } from './automated-tracking-data.service';

type Track = PlayerTrackingFile['tracks']['tracks'][number];
type Frame = Track['frames'][number];
type Box = Frame['bbox'];

/**
 * Solape con que se procesa un tramo a cada lado (`marginMs` del pedido a Rust): ahí
 * el tramo y el resultado anterior ven a los mismos jugadores y se emparejan.
 */
export const SegmentOverlapMs = 2000;
/** Coincidencia media mínima de las cajas, y cuadros en común, para ser el mismo jugador. */
const MatchIoU = 0.5;
const MatchFrames = 4;

function iou(a: Box, b: Box): number {
  const w = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1));
  const h = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
  const inter = w * h;
  const union = (a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Suma el resultado de un tramo al tracking del video, sin cambiar los números que ya
 * existen (los dibujos anclados los usan):
 *
 * - Cada jugador del tramo se empareja con el del resultado anterior cuyas cajas más
 *   coinciden en los cuadros que comparten (el tramo se procesa con `SegmentOverlapMs`
 *   de solape a cada lado, así siempre comparten cuadros en los bordes).
 * - Emparejado: el tramo solo completa los cuadros que a ese jugador le faltaban (sus
 *   huecos, o todo el tramo si el resultado anterior no llegaba hasta ahí).
 * - Sin pareja: es un jugador nuevo, salvo que sus cajas ya estén en otro jugador
 *   (un fragmento repetido), que se descarta.
 *
 * Volver a seguir una zona ya seguida puede decidir distinto quién es quién en un cruce;
 * reemplazar partiría a esos jugadores en dos números. Sin resultado previo, el tramo es
 * el resultado.
 */
export function mergeSegment(base: PlayerTrackingFile | null, segment: PlayerTrackingFile): PlayerTrackingFile {
  if (!base || !base.tracks.tracks.length || base.tracks.fps !== segment.tracks.fps || base.tracks.width !== segment.tracks.width || base.tracks.height !== segment.tracks.height) {
    return { ...segment, corrections: [...(base?.corrections ?? []), { what: 'Tramo procesado', when: new Date().toISOString() }] };
  }
  const fps = base.tracks.fps;
  const startMs = Math.min(base.segmentStartMs, segment.segmentStartMs);
  const shift = (file: PlayerTrackingFile) => Math.round(((file.segmentStartMs - startMs) / 1000) * fps);
  const moveTrack = (t: Track, by: number): Track => ({ ...t, frames: t.frames.map((f) => ({ ...f, frame: f.frame + by })), review: t.review.map((r) => r + by) });
  const segTracks = segment.tracks.tracks.map((t) => moveTrack(t, shift(segment))).filter((t) => t.frames.length);
  const out = base.tracks.tracks.map((t) => moveTrack(t, shift(base)));
  if (!segTracks.length) return base;
  const maps = out.map((t) => new Map(t.frames.map((f) => [f.frame, f])));

  /** Coincidencia media con cada jugador del resultado en los cuadros que comparten. */
  const scores = (s: Track): { b: number; v: number; n: number }[] =>
    out.map((_, b) => {
      let sum = 0;
      let n = 0;
      for (const f of s.frames) {
        const o = maps[b].get(f.frame);
        if (!o) continue;
        sum += iou(o.bbox, f.bbox);
        n++;
      }
      return { b, v: n ? sum / n : 0, n };
    });

  let next = Math.max(0, ...out.map((t) => t.id)) + 1;
  let added = 0;
  for (const s of segTracks) {
    const best = scores(s).filter((x) => x.n >= MatchFrames && x.v >= MatchIoU).sort((x, y) => y.v - x.v)[0];
    if (best) {
      // El mismo jugador: el tramo completa solo los cuadros que le faltaban.
      const target = out[best.b];
      const missing = s.frames.filter((f) => !maps[best.b].has(f.frame));
      if (!missing.length) continue;
      for (const f of missing) maps[best.b].set(f.frame, f);
      target.frames = [...maps[best.b].values()].sort((x, y) => x.frame - y.frame);
      const lo = missing[0].frame;
      const hi = missing[missing.length - 1].frame;
      target.review = [...new Set([...target.review, ...s.review.filter((r) => r >= lo && r <= hi)])].sort((x, y) => x - y);
      added += missing.length;
      continue;
    }
    // Sin pareja: nuevo, salvo que sus cajas ya las tenga otro jugador (fragmento repetido).
    const covered = s.frames.filter((f) => maps.some((m) => {
      const o = m.get(f.frame);
      return !!o && iou(o.bbox, f.bbox) >= MatchIoU;
    })).length;
    if (s.frames.length - covered < MatchFrames) continue;
    const track: Track = { id: next++, role: s.role, frames: s.frames, review: s.review };
    if (s.name) track.name = s.name;
    out.push(track);
    maps.push(new Map(s.frames.map((f) => [f.frame, f])));
    added += s.frames.length;
  }
  out.sort((a, b) => a.id - b.id);
  return {
    ...base,
    requestedStartMs: Math.min(base.requestedStartMs, segment.requestedStartMs),
    requestedEndMs: Math.max(base.requestedEndMs, segment.requestedEndMs),
    segmentStartMs: startMs,
    seconds: base.seconds + segment.seconds,
    mosaicFrames: base.mosaicFrames + segment.mosaicFrames,
    tracks: { ...base.tracks, tracks: out, stats: { ...base.tracks.stats, sceneCuts: base.tracks.stats.sceneCuts + segment.tracks.stats.sceneCuts, doubtfulLinks: base.tracks.stats.doubtfulLinks + segment.tracks.stats.doubtfulLinks } },
    corrections: [...(base.corrections ?? []), { what: `Tramo ${(segment.requestedStartMs / 1000).toFixed(1)}–${(segment.requestedEndMs / 1000).toFixed(1)} s procesado (${added} cajas nuevas)`, when: new Date().toISOString() }],
  };
}
