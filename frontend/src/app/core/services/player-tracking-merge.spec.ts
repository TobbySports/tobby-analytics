import { describe, expect, it } from 'vitest';
import type { AnnotationDocument } from './database/annotation-database';
import type { PlayerTrackingFile } from './automated-tracking-data.service';
import { mergeSegment } from './player-tracking-merge';
import { expandTrackCopies, trackCopySource } from './rendering/playback-canvas.controller';
import { toggleTrack, trackListChanges } from './rendering/element-settings/track-list';

type Track = PlayerTrackingFile['tracks']['tracks'][number];

/** Jugador quieto en x, de `from` a `to` (cuadros). */
function track(id: number, x: number, from: number, to: number, role: Track['role'] = 'team0'): Track {
  const frames = [];
  for (let f = from; f <= to; f++) frames.push({ frame: f, bbox: { x1: x, y1: 100, x2: x + 20, y2: 160 }, interpolated: false });
  return { id, role, frames, review: [] };
}

function file(startMs: number, tracks: Track[]): PlayerTrackingFile {
  return {
    version: 1, videoPath: 'v.mp4', requestedStartMs: startMs, requestedEndMs: startMs + 4000, segmentStartMs: startMs,
    device: 'cpu', gpuRejected: null, mosaicFrames: 0, seconds: 1,
    tracks: { fps: 25, width: 1280, height: 720, tracks, stats: { tracks: tracks.length, team0: 0, team1: 0, referees: 0, others: 0, sceneCuts: 0, doubtfulLinks: 0 } },
  };
}

describe('mergeSegment', () => {
  it('sin resultado previo, el tramo es el resultado', () => {
    const seg = file(1000, [track(1, 10, 0, 10)]);
    expect(mergeSegment(null, seg).tracks.tracks).toEqual(seg.tracks.tracks);
  });

  it('el tramo completa los huecos de cada jugador sin partir a nadie ni cambiar sus números', () => {
    // Resultado: jugador 5 en x=100 de 0 a 99 con un hueco de 50 a 74; jugador 6 en x=600 entero.
    const five = { ...track(5, 100, 0, 99, 'team1'), name: '10' };
    five.frames = five.frames.filter((f) => f.frame < 50 || f.frame > 74);
    const base = file(0, [five, track(6, 600, 0, 99)]);
    // Tramo desde 1,8 s (cuadro 45) con solape: el 5 visto en x=102 de 45 a 80, el 6, y uno nuevo en x=900.
    const seg = { ...file(1800, [track(1, 102, 0, 35), track(2, 600, 0, 35), track(3, 900, 5, 30)]), requestedStartMs: 2000, requestedEndMs: 3000 };
    const merged = mergeSegment(base, seg).tracks.tracks;
    expect(merged.map((t) => t.id)).toEqual([5, 6, 7]);
    const m5 = merged.find((t) => t.id === 5)!;
    expect(m5.name).toBe('10');
    expect(m5.role).toBe('team1');
    // Sin hueco, y lo que ya tenía no cambió (x=100); lo que faltaba viene del tramo (x=102).
    expect(m5.frames.map((f) => f.frame)).toEqual(Array.from({ length: 100 }, (_, i) => i));
    expect(m5.frames[40].bbox.x1).toBe(100);
    expect(m5.frames[60].bbox.x1).toBe(102);
    expect(merged.find((t) => t.id === 6)!.frames).toHaveLength(100);
    expect(merged.find((t) => t.id === 7)!.frames[0].bbox.x1).toBe(900);
  });

  it('aunque el tramo numere al revés, los números del resultado se conservan', () => {
    const base = file(0, [track(5, 100, 0, 99), track(6, 300, 0, 99)]);
    const seg = { ...file(1200, [track(1, 300, 0, 39), track(2, 100, 0, 39)]), requestedStartMs: 1600, requestedEndMs: 2400 };
    const merged = mergeSegment(base, seg).tracks.tracks;
    expect(merged).toHaveLength(2);
    expect(merged.find((t) => t.id === 5)!.frames.every((f) => f.bbox.x1 === 100)).toBe(true);
    expect(merged.find((t) => t.id === 6)!.frames.every((f) => f.bbox.x1 === 300)).toBe(true);
  });

  it('un tramo antes del inicio del resultado corre los cuadros previos', () => {
    const base = file(2000, [track(1, 100, 0, 9)]);
    const seg = file(0, [track(1, 500, 0, 9)]);
    const merged = mergeSegment(base, seg);
    expect(merged.segmentStartMs).toBe(0);
    expect(merged.tracks.tracks.find((t) => t.frames[0].bbox.x1 === 100)!.frames[0].frame).toBe(50);
  });
});

describe('anclar dibujos a jugadores', () => {
  it('tocar jugadores: agrega, cierra el polígono en el primero y quita el último', () => {
    expect(toggleTrack([], '3')).toEqual(['3']);
    expect(toggleTrack(['3', '4'], '4')).toEqual(['3']);
    expect(toggleTrack(['3', '4', '5'], '3')).toEqual(['3', '4', '5', '3']);
    expect(toggleTrack(['3', '4'], '3')).toEqual(['3', '4']);
  });

  it('al anclar el primero la posición pasa a cero; al quitar el último vuelve al centro', () => {
    const ring = { innerType: 'ring', options: { trackIds: { values: [] }, position: { x: { value: 0.4 }, y: { value: 0.3 }, z: { value: 0.01 } } } } as unknown as AnnotationDocument;
    expect(trackListChanges(ring, ['2'])[1]).toEqual({ path: 'position', value: { x: { value: 0 }, y: { value: 0 }, z: { value: 0.01 } } });
    const line = { ...ring, innerType: 'line' } as AnnotationDocument;
    expect(trackListChanges(line, ['2'])).toHaveLength(1);
  });

  it('un anillo con tres jugadores se dibuja tres veces; la línea no se copia', () => {
    const ring = { _id: 'a', innerType: 'ring', options: { isTracking: { checked: true }, trackIds: { values: ['1', '2', '3'] } } } as unknown as AnnotationDocument;
    const line = { _id: 'b', innerType: 'line', options: { isTracking: { checked: true }, trackIds: { values: ['1', '2', '3'] } } } as unknown as AnnotationDocument;
    const cache = new Map<string, AnnotationDocument>();
    const out = expandTrackCopies([ring, line], cache);
    expect(out.map((v) => v._id)).toEqual(['a', 'b', 'a~jugador~1', 'a~jugador~2']);
    expect([out[0], out[2], out[3]].map((v) => (v.options as any).trackIds.values)).toEqual([['1'], ['2'], ['3']]);
    expect(trackCopySource('a~jugador~2')).toBe('a');
    // Sin cambios, las copias se reutilizan (no se rehacen los dibujos).
    const again = expandTrackCopies([ring, line], cache);
    expect(again[2]).toBe(out[2]);
  });

  it('un grupo con jugadores se copia con sus piezas; su línea une a todos y el texto sabe a quién sigue', () => {
    const doc = (id: string, innerType: string, parentId: string | null, options: Record<string, unknown> = {}) =>
      ({ _id: id, innerType, parentId, options: { isTracking: { checked: true }, trackIds: { values: [] }, ...options } }) as unknown as AnnotationDocument;
    const group = doc('g', 'group', null, { trackIds: { values: ['4', '7'] } });
    const ring = doc('r', 'ring', 'g');
    const text = doc('t', 'text', 'g');
    const link = doc('l', 'line', 'g');
    const out = expandTrackCopies([group, ring, text, link], new Map());
    const byId = new Map(out.map((v) => [v._id, v]));
    expect(out.map((v) => v._id).sort()).toEqual(['g', 'g~jugador~1', 'l', 'r', 'r~jugador~1', 't', 't~jugador~1'].sort());
    expect((byId.get('g')!.options as any).trackIds.values).toEqual(['4']);
    expect((byId.get('g~jugador~1')!.options as any).trackIds.values).toEqual(['7']);
    expect(byId.get('r~jugador~1')!.parentId).toBe('g~jugador~1');
    expect((byId.get('t~jugador~1')!.options as any).inheritedTrackIds).toEqual(['7']);
    expect((byId.get('l')!.options as any).trackIds.values).toEqual(['4', '7']);
    expect(trackCopySource('r~jugador~1')).toBe('r');
  });
});
