import type { PlayerTrackingFile } from './automated-tracking-data.service';

type Track = PlayerTrackingFile['tracks']['tracks'][number];
type Box = Track['frames'][number]['bbox'];

/** Lo que escribe Rust al seguir jugadores (`player_follow_start`). */
export interface PlayerFollowFile {
  fps: number;
  width: number;
  height: number;
  startSeconds: number;
  players: { id: number; frames: { seconds: number; bbox: Box }[] }[];
  /**
   * Dónde y por qué se dejó de seguir a cada uno: `perdido`, `duda`, `cambio` (al verificar
   * hacia atrás no se llegó a la misma persona), `fin` o `detenido`.
   */
  stops: { id: number; seconds: number; reason: string }[];
  /** Cruces que se decidieron con poca diferencia: quedan marcados «revisar». */
  reviews?: { id: number; seconds: number }[];
}

/** Huecos más largos que esto (s) entre dos cajas seguidas no se rellenan. */
const MaxFillSeconds = 1.5;

/** Resultado vacío (sin tracking de clip completo) para agregar jugadores con clics. */
export function emptyTrackingFile(videoPath: string, startMs: number, endMs: number, width: number, height: number, fps = 12.5): PlayerTrackingFile {
  return {
    version: 1,
    videoPath,
    requestedStartMs: startMs,
    requestedEndMs: endMs,
    segmentStartMs: startMs,
    device: '',
    gpuRejected: null,
    mosaicFrames: 0,
    seconds: 0,
    tracks: { fps, width, height, tracks: [], stats: { tracks: 0, team0: 0, team1: 0, referees: 0, others: 0, sceneCuts: 0, doubtfulLinks: 0 } },
    corrections: [],
  };
}

/** Cuadro del resultado en ese segundo del archivo; corre el inicio si hace falta (cuadros negativos). */
function frameIn(file: PlayerTrackingFile, seconds: number): number {
  const fps = file.tracks.fps;
  let k = Math.round(((seconds * 1000 - file.segmentStartMs) / 1000) * fps);
  if (k < 0) {
    // El resultado empezaba después: todo se corre para que el primer cuadro sea el 0.
    const by = -k;
    for (const t of file.tracks.tracks) {
      for (const f of t.frames) f.frame += by;
      t.review = t.review.map((r) => r + by);
    }
    file.segmentStartMs -= (by * 1000) / fps;
    k = 0;
  }
  return k;
}

/** Agrega un jugador nuevo con una caja en ese segundo; devuelve su número. */
export function addPlayer(file: PlayerTrackingFile, seconds: number, bbox: Box): number {
  const frame = frameIn(file, seconds);
  const id = Math.max(0, ...file.tracks.tracks.map((t) => t.id)) + 1;
  file.tracks.tracks.push({ id, role: 'other', frames: [{ frame, bbox, interpolated: false }], review: [] });
  return id;
}

/** Pone la caja de un jugador en ese segundo (corrección con un clic antes de seguir otra vez). */
export function setPlayerBox(file: PlayerTrackingFile, trackId: number, seconds: number, bbox: Box): void {
  const t = file.tracks.tracks.find((x) => x.id === trackId);
  if (!t) throw new Error(`No existe el jugador ${trackId}`);
  const frame = frameIn(file, seconds);
  t.frames = [...t.frames.filter((f) => f.frame !== frame), { frame, bbox, interpolated: false }].sort((a, b) => a.frame - b.frame);
}

/**
 * Suma lo seguido al resultado: en el tramo seguido de cada jugador, sus cajas reemplazan
 * a las que tenía; los cuadros sin caja entre dos seguidas (mientras dudaba, hasta
 * `MaxFillSeconds`) se rellenan en línea recta. Si se detuvo por duda, o decidió un
 * cruce con poca diferencia, queda marcado «revisar» ahí. Un número que no existía se crea. Devuelve los segundos seguidos por jugador.
 */
export function applyFollow(file: PlayerTrackingFile, follow: PlayerFollowFile): Map<number, number> {
  const fps = file.tracks.fps;
  const followed = new Map<number, number>();
  // Primero el corrimiento (si el seguimiento empieza antes que el resultado).
  for (const p of follow.players) for (const f of p.frames.slice(0, 1)) frameIn(file, f.seconds);
  for (const p of follow.players) {
    if (!p.frames.length) continue;
    let t = file.tracks.tracks.find((x) => x.id === p.id);
    if (!t) {
      t = { id: p.id, role: 'other', frames: [], review: [] };
      file.tracks.tracks.push(t);
    }
    const ks = p.frames.map((f) => ({ frame: frameIn(file, f.seconds), bbox: f.bbox }));
    const from = ks[0].frame;
    const to = ks[ks.length - 1].frame;
    const filled: Track['frames'] = [];
    ks.forEach((x, i) => {
      filled.push({ frame: x.frame, bbox: x.bbox, interpolated: false });
      const next = ks[i + 1];
      if (!next || next.frame - x.frame <= 1 || (next.frame - x.frame) / fps > MaxFillSeconds) return;
      for (let f = x.frame + 1; f < next.frame; f++) {
        const w = (f - x.frame) / (next.frame - x.frame);
        const lerp = (a: number, b: number) => a + (b - a) * w;
        filled.push({ frame: f, bbox: { x1: lerp(x.bbox.x1, next.bbox.x1), y1: lerp(x.bbox.y1, next.bbox.y1), x2: lerp(x.bbox.x2, next.bbox.x2), y2: lerp(x.bbox.y2, next.bbox.y2) }, interpolated: true });
      }
    });
    t.frames = [...t.frames.filter((f) => f.frame < from || f.frame > to), ...filled].sort((a, b) => a.frame - b.frame);
    const stop = follow.stops.find((s) => s.id === p.id);
    const marks = (follow.reviews ?? []).filter((r) => r.id === p.id).map((r) => r.seconds);
    if (stop?.reason === 'duda' || stop?.reason === 'cambio') marks.push(stop.seconds);
    if (marks.length) t.review = [...new Set([...t.review, ...marks.map((m) => frameIn(file, m))])].sort((a, b) => a - b);
    followed.set(p.id, (to - from) / fps);
  }
  return followed;
}
