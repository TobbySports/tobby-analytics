import { VideoComponentType } from '../models/rendering/video-component-type.model';
import { describe, expect, it } from 'vitest';
import type { AnnotationDocument } from './database/annotation-database';
import type { PlayerTrackingFile } from './automated-tracking-data.service';
import { keepPlayerNumbers, mergeSegment } from './player-tracking-merge';
import { describeLostPlayers } from '../../features/playback/playback-panel.component';
import { AnnotationType } from '../models/rendering/annotation-type.model';
import { detachPieces, expandTrackCopies, looseRadarGroups, trackCopyIndex, trackCopySource } from './rendering/playback-canvas.controller';
import { describeHidden, toFeetChanges, toggleTrack, trackListChanges } from './rendering/element-settings/track-list';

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

describe('keepPlayerNumbers', () => {
  const at = (tracks: Track[]) => tracks.map((t) => [t.id, t.frames[0].bbox.x1]);

  it('aunque la detección nueva los numere distinto, cada jugador conserva su número y su nombre', () => {
    const before = file(1000, [track(1, 10, 0, 40), { ...track(7, 200, 0, 40), name: 'Pedri' }, track(8, 400, 0, 40)]);
    const { file: after, lost } = keepPlayerNumbers(before, file(1000, [track(1, 401, 0, 40), track(2, 11, 0, 40), track(3, 201, 0, 40)]));
    expect(at(after.tracks.tracks)).toEqual([[1, 11], [7, 201], [8, 401]]);
    expect(after.tracks.tracks[1].name).toBe('Pedri');
    expect(lost).toEqual([]);
  });

  it('un jugador nuevo no hereda el número del que desapareció', () => {
    const { file: after, lost } = keepPlayerNumbers(file(1000, [track(1, 10, 0, 40), track(8, 400, 0, 40)]), file(1000, [track(1, 10, 0, 40), track(2, 900, 0, 40)]));
    expect(at(after.tracks.tracks)).toEqual([[1, 10], [9, 900]]);
    expect(lost).toEqual([8]);
  });

  it('si uno de antes se partió en dos, el número es del trozo más largo', () => {
    const { file: after } = keepPlayerNumbers(file(1000, [track(4, 10, 0, 40)]), file(1000, [track(1, 10, 0, 9), track(2, 10, 12, 40)]));
    expect(after.tracks.tracks.map((t) => [t.id, t.frames.length])).toEqual([[4, 29], [5, 10]]);
  });

  it('empareja aunque la nueva empiece en otro momento, a otro ritmo y a otro tamaño', () => {
    const before = file(1000, [track(3, 10, 0, 100), track(5, 300, 0, 100)]);
    // Empieza 1 s después, a 12,5 cuadros por segundo y a la mitad de tamaño.
    const half = (id: number, x: number): Track => ({ id, role: 'team0', review: [], frames: Array.from({ length: 30 }, (_, frame) => ({ frame, bbox: { x1: x / 2, y1: 50, x2: (x + 20) / 2, y2: 80 }, interpolated: false })) });
    const now = file(2000, [half(1, 300), half(2, 10)]);
    now.tracks.fps = 12.5; now.tracks.width = 640; now.tracks.height = 360;
    expect(at(keepPlayerNumbers(before, now).file.tracks.tracks)).toEqual([[3, 5], [5, 150]]);
  });

  it('avisa del dibujo que se quedó sin jugador, una vez por grupo', () => {
    const item = (_id: string, name: string, values: string[], parentId: string | null = null) => ({ _id, name, parentId, options: { trackIds: { values } } }) as unknown as AnnotationDocument;
    const items = [item('g', 'Anillo 06', ['8']), item('p', 'Anillo', ['8'], 'g'), item('x', 'Foco', ['1'])];
    expect(describeLostPlayers(items, [8])).toBe('Sin su jugador en la detección nueva: «Anillo 06» (Jugador 8). Elige otro en Propiedades.');
    expect(describeLostPlayers(items, [5])).toBeNull();
  });
});

describe('aviso al borrar la calibración o los jugadores', () => {
  const item = (_id: string, name: string, options: object, parentId: string | null = null) => ({ _id, name, parentId, options }) as unknown as AnnotationDocument;
  const field = { is3d: { checked: true } };

  it('nombra los dibujos que dejarán de verse, sin repetir las piezas de un grupo', () => {
    const items = [item('z', 'Zona 14', field), item('p', 'Línea', field, 'z'), item('t', 'Tercios', field), item('x', 'Título', { is3d: { checked: false } })];
    expect(describeHidden(items, 'field')).toBe('Hasta entonces no se verán: «Zona 14» y «Tercios».');
    expect(describeHidden(items, 'players')).toBeNull();
    const rings = ['A', 'B', 'C', 'D', 'E'].map((name) => item(name, name, { trackIds: { values: ['8'] } }));
    expect(describeHidden(rings, 'players')).toContain('No se verán: «A», «B», «C» y 2 más.');
  });
});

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

  it('un rótulo con tres jugadores lleva su texto en cada copia; las estelas también se repiten', () => {
    const doc = (id: string, innerType: string, parentId: string | null, values: string[] = []) =>
      ({ _id: id, innerType, parentId, options: { isTracking: { checked: values.length > 0 }, trackIds: { values } } }) as unknown as AnnotationDocument;
    const cache = new Map<string, AnnotationDocument>();
    const scene = [doc('rotulo', 'shape-planar', null, ['1', '2', '3']), doc('texto', 'text', 'rotulo'), doc('estela', 'future-trail', null, ['4', '5'])];
    const out = expandTrackCopies(scene, cache);
    const parents = new Map(out.map((v) => [v._id, v.parentId]));
    expect(parents.get('texto')).toBe('rotulo');
    expect(parents.get('texto~jugador~1')).toBe('rotulo~jugador~1');
    expect(parents.get('texto~jugador~2')).toBe('rotulo~jugador~2');
    expect((out.find((v) => v._id === 'estela~jugador~1')!.options as any).trackIds.values).toEqual(['5']);
    expect([trackCopyIndex('estela'), trackCopyIndex('estela~jugador~1')]).toEqual([0, 1]);
    const again = expandTrackCopies(scene, cache);
    expect(again.every((v, i) => v === out[i])).toBe(true);
  });

  it('un grupo con radar deja sueltas sus piezas; oculto, se quitan todas', () => {
    const doc = (id: string, innerType: string, type: string, parentId: string | null, visible = true) =>
      ({ _id: id, innerType, type, parentId, options: { isVisible: { checked: visible } } }) as unknown as AnnotationDocument;
    const pieces = [doc('radar', 'field-radar', AnnotationType.Video, 'g'), doc('equipo', 'team-size', AnnotationType.Video, 'g'), doc('texto', 'text', AnnotationType.Video, 'equipo')];
    const other = [doc('g2', 'group', AnnotationType.Group, null), doc('aro', 'ring', AnnotationType.Video, 'g2')];
    const shown = looseRadarGroups([doc('g', 'group', AnnotationType.Group, null), ...pieces, ...other]);
    expect(shown.documents.map((v) => v._id)).toEqual(['radar', 'equipo', 'texto', 'g2', 'aro']);
    expect([...shown.loose]).toEqual(['g']);
    const hidden = looseRadarGroups([doc('g', 'group', AnnotationType.Group, null, false), ...pieces, ...other]);
    expect(hidden.documents.map((v) => v._id)).toEqual(['g2', 'aro']);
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

describe('piezas que no pueden dibujarse dentro de su grupo', () => {
  const xyz = (x = 0, y = 0, z = 0) => ({ x: { value: x }, y: { value: y }, z: { value: z } });
  const make = (id: string, innerType: string, parentId: string | null, options: Record<string, unknown>) =>
    ({ _id: id, type: innerType === 'group' && !parentId ? AnnotationType.Group : AnnotationType.Video, innerType, parentId, startTime: 0, endTime: 1000, options: { is3d: { checked: true }, position: xyz(), scale: xyz(1, 1, 1), rotation3d: xyz(), isChromaKey: { checked: false }, ...options } }) as any;
  const scene = (group: Record<string, unknown> = {}) => [
    make('grupo', 'group', null, { position: xyz(0.1, 0.2), isTracking: { checked: true }, trackIds: { values: ['15'] }, ...group }),
    make('anillos', 'group', 'grupo', { position: xyz(0.01), isChromaKey: { checked: true } }),
    make('aro', 'ring', 'anillos', { isChromaKey: { checked: true } }),
    make('etiqueta', 'shape-planar', 'grupo', {}),
  ];
  const find = (docs: readonly any[], id: string) => docs.find((d) => d._id === id)!;

  it('el anillo pasa a ser raíz, con el jugador y la posición del grupo; la etiqueta se queda', () => {
    const cache = new WeakMap();
    const docs = expandTrackCopies(scene(), new Map());
    const out = detachPieces(docs, cache);
    const rings = find(out, 'anillos');
    expect(rings.parentId).toBeNull();
    expect(rings.options.trackIds.values).toEqual(['15']);
    expect(rings.options.isTracking.checked).toBe(true);
    expect(rings.options.position.x.value).toBeCloseTo(0.11);
    expect(rings.options.position.y.value).toBeCloseTo(0.2);
    expect(find(out, 'aro').parentId).toBe('anillos');
    expect(find(out, 'etiqueta').parentId).toBe('grupo');
    // Sin cambios no se rehace el dibujo.
    expect(find(detachPieces(docs, cache), 'anillos')).toBe(rings);
  });

  it('no separa las piezas si el grupo está oculto, usa chroma key o tiene giro, escala, opacidad o transiciones', () => {
    for (const group of [
      { isVisible: { checked: false } }, { isChromaKey: { checked: true } }, { rotation3d: xyz(0, 0, 1) }, { scale: xyz(2, 2, 1) },
      { opacity: { value: 0.5 } }, { transitionsIn: { values: [{ id: 'fade' }] } },
    ]) expect(find(detachPieces(expandTrackCopies(scene(group), new Map())), 'anillos').parentId).toBe('grupo');
  });

  it('una pieza de cancha en un grupo plano queda como raíz en su sitio (y al revés); las de la misma escena siguen dentro', () => {
    const flat = { is3d: { checked: false }, rotation2d: xyz() };
    for (const type of [AnnotationType.Group, AnnotationType.Video]) {
      const docs = [
        { ...make('fuera', 'group', null, { ...flat, position: xyz(0.3, 0.1) }), type },
        { ...make('dentro', 'group', 'fuera', flat), type },
        make('zona', 'shape-planar', 'dentro', { position: xyz(0.6, 0.3) }),
        make('flecha', 'line', 'dentro', { is3d: { checked: false }, position: xyz(0.2, 0.2) }),
      ];
      const out = detachPieces(docs);
      // La posición del grupo plano está en pantalla: no le sirve a la zona, que va en metros de cancha.
      expect(find(out, 'zona')).toMatchObject({ parentId: null, options: { position: xyz(0.6, 0.3) } });
      expect(find(out, 'flecha')).toBe(docs[3]);
    }
    const onField = [make('grupo', 'group', null, {}), make('zona', 'shape-planar', 'grupo', {}), make('flecha', 'line', 'grupo', { is3d: { checked: false } })];
    expect(detachPieces(onField).map((d) => d.parentId)).toEqual([null, 'grupo', null]);
  });

  it('también saca las piezas de un grupo que está dentro de otro, sumando sus posiciones y sin rehacerlas', () => {
    const cache = new WeakMap();
    const docs = [
      make('nuevo', 'group', null, { position: xyz(0.1) }),
      { ...make('tercios', 'group', 'nuevo', { position: xyz(0.02, 0.05) }), type: AnnotationType.Group },
      make('franja', 'shape-planar', 'tercios', { position: xyz(0.3, 0.3), isChromaKey: { checked: true } }),
      make('texto', 'text', 'franja', { isChromaKey: { checked: true } }),
    ];
    const strip = find(detachPieces(docs, cache), 'franja');
    expect(strip.parentId).toBeNull();
    expect(strip.options.position.x.value).toBeCloseTo(0.42);
    expect(strip.options.position.y.value).toBeCloseTo(0.35);
    expect(find(detachPieces(docs, cache), 'franja')).toBe(strip);
    expect(find(detachPieces(docs, cache), 'texto')).toBe(docs[3]);
    // Si el grupo de afuera cambia, sí se rehace.
    const moved = [make('nuevo', 'group', null, { position: xyz(0.2) }), ...docs.slice(1)];
    expect(find(detachPieces(moved, cache), 'franja').options.position.x.value).toBeCloseTo(0.52);
    // Un grupo girado o escalado en el camino la sigue moviendo: se queda dentro.
    const turned = [make('nuevo', 'group', null, { scale: xyz(2, 2, 1) }), ...docs.slice(1)];
    expect(find(detachPieces(turned, cache), 'franja').parentId).toBe('tercios');
  });

  it('en el grupo de un radar, la pieza separada sigue siendo hermana del radar', () => {
    const { documents, loose } = looseRadarGroups([
      make('equipo', 'group', null, {}),
      make('radar', 'field-radar', 'equipo', { is3d: { checked: false } }),
      { ...make('tercios', 'group', 'equipo', {}), type: AnnotationType.Group },
      make('franja', 'shape-planar', 'tercios', { isChromaKey: { checked: true } }),
    ]);
    expect([...loose]).toEqual(['equipo']);
    expect(find(detachPieces(documents), 'franja').parentId).toBe('equipo');
    expect(find(detachPieces(documents), 'radar').parentId).toBe('equipo');
  });

  it('la pieza separada no se ve fuera del tiempo de su grupo', () => {
    const docs = scene();
    docs[0].startTime = 200;
    docs[0].endTime = 700;
    expect(find(detachPieces(docs), 'anillos')).toMatchObject({ startTime: 200, endTime: 700 });
  });
});

describe('Llevar a los pies', () => {
  const at = (x: number, y: number, z = 0) => ({ x: { value: x }, y: { value: y }, z: { value: z } });
  const doc = (id: string, innerType: string, options: object, parentId: string | null = null) => ({ _id: id, innerType, parentId, options }) as unknown as AnnotationDocument;

  it('un anillo desplazado vuelve al jugador y conserva su altura; en su sitio, o sin jugador, no cambia nada', () => {
    const ring = doc('a', VideoComponentType.Ring, { trackIds: { values: ['7'] }, position: at(0.076, 0.038, 0.19) });
    expect(toFeetChanges([ring], ring)).toEqual([{ id: 'a', path: 'position', value: at(0, 0, 0.19) }]);
    expect(toFeetChanges([], doc('b', VideoComponentType.Ring, { trackIds: { values: ['7'] }, position: at(0, 0) }))).toEqual([]);
    expect(toFeetChanges([], doc('c', VideoComponentType.Ring, { trackIds: { values: [] }, position: at(0.5, 0.5) }))).toEqual([]);
  });

  it('en un grupo mueve sus anillos, no el texto', () => {
    const group = doc('g', VideoComponentType.Group, { trackIds: { values: ['7'] }, position: at(0, 0) });
    const items = [group, doc('r', VideoComponentType.Ring, { position: at(0.1, 0) }, 'g'), doc('t', VideoComponentType.Text, { position: at(0, -0.2) }, 'g')];
    expect(toFeetChanges(items, group).map((change) => change.id)).toEqual(['r']);
  });
});
