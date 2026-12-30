import { describe, expect, it } from 'vitest';
import type { AnnotationDocument } from '../database/annotation-database';
import { AnimationEasing } from '../rendering/animations/easing';
import { linkPoses, linkStyle, PoseFloats, type LinkStyle } from './link-clip';

const checked = { checked: true };
const entrance = (id: string, container: string, duration: number, extra: object = {}, data?: object) => ({ id, duration, type: 'in', targetParams: [{ container, from: 0, to: 1, ...(data ? { data } : {}) }], ...extra });
const small = { x: { value: 0.01 }, y: { value: 0.01 }, z: { value: 1 } };
const yellow = { color: 'rgba(255, 230, 10, 0.95)' };

/** Un enlace como el del preset, con cambios por pieza. */
function link(patch: { group?: object; ring?: object; line?: object; root?: object } = {}, end = 11000): AnnotationDocument[] {
  const base = { isVisible: checked, is3d: checked, isTracking: checked, isChromaKey: checked, hasTransitionIn: checked, hasTransitionOut: checked, trackIds: { values: [] } };
  const item = (id: string, parentId: string | null, innerType: string, options: object) => ({ _id: id, parentId, innerType, startTime: 1000, endTime: end, options: { ...base, ...options } });
  return [
    item('root', null, 'group', { trackIds: { values: ['6', '4', '9'] }, ...patch.root }),
    item('group', 'root', 'group', { order: 1, transitionsIn: { values: [entrance('scale', 'scale', 400, {}, small)] }, ...patch.group }),
    item('ring', 'group', 'ring', { transitionsIn: { values: [entrance('fade', 'opacity', 500)] }, color: yellow, radius: { value: 0.00667 }, width: { value: 0.9 }, glow: { value: 1 }, ...patch.ring }),
    item('line', 'root', 'line', { transitionsIn: { values: [entrance('fade', 'opacity', 500), entrance('line-curve', 'curveIn', 500)] }, color: yellow, widthMultiplier: { value: 0.059 }, order: 19, arrowType: { selected: 'static' }, ...patch.line }),
  ] as unknown as AnnotationDocument[];
}
const styleOf = (items: AnnotationDocument[]): LinkStyle => {
  const style = linkStyle(items, 1000, 9000);
  if (typeof style === 'string') throw new Error(style);
  return style;
};

describe('enlace que dibuja Rust', () => {
  it('con el preset, la entrada va como en el lienzo', () => {
    const style = styleOf(link());
    expect(style.at(1000)).toEqual({ scale: 0.01, ringFade: 0, lineFade: 0, curve: 0 });
    expect(style.at(1200).scale).toBeCloseTo(0.505);
    expect(style.at(1250)).toMatchObject({ ringFade: 0.5, lineFade: 0.5, curve: 0.5 });
    expect(style.at(3000)).toEqual({ scale: 1, ringFade: 1, lineFade: 1, curve: 1 });
  });

  it('respeta la duración, el retraso y la curva que se cambien', () => {
    const fade = entrance('fade', 'opacity', 1000, { delay: 200 });
    const style = styleOf(link({
      group: { transitionsIn: { values: [entrance('scale', 'scale', 2000, { easing: AnimationEasing.EaseInQuad }, small)] } },
      ring: { transitionsIn: { values: [fade] } },
      line: { transitionsIn: { values: [fade, entrance('line-curve', 'curveIn', 4000)] } },
    }));
    expect(style.at(2000).scale).toBeCloseTo(0.01 + 0.99 * 0.25);
    expect(style.at(1100).ringFade).toBe(0);
    expect(style.at(1700).ringFade).toBeCloseTo(0.5);
    expect(style.at(3000).curve).toBeCloseTo(0.5);
  });

  it.each([
    ['salida larga', link({ ring: { transitionsOut: { values: [{ id: 'fade', duration: 3000, targetParams: [] }] } } })],
    ['bucle', link({ ring: { transitionsLoop: { values: [{ id: 'scale-xy' }] } } })],
    ['otra entrada', link({ ring: { transitionsIn: { values: [entrance('ring-width', 'width', 500)] } } })],
    ['escala por eje', link({ group: { transitionsIn: { values: [entrance('scale', 'scale', 400, {}, { ...small, y: { value: 1 } })] } } })],
    ['jugadores propios', link({ ring: { trackIds: { values: ['7'] } } })],
    ['anillo con altura', link({ ring: { height: { value: 1 } } })],
    ['flecha', link({ line: { arrowMultiplier: { value: 2 } } })],
    ['guiones', link({ line: { arrowType: { selected: 'dashed' } } })],
    ['arco', link({ line: { height: { value: 0.2 } } })],
    ['un solo jugador', link({ root: { trackIds: { values: ['6'] } } })],
    ['puntos fijos', link({ root: { trackIds: { values: ['6', '4'] } }, line: { points: [{}, {}, {}] } })],
    ['sin recorte', link({ line: { isChromaKey: { checked: false } } })],
    ['línea debajo del anillo', link({ line: { order: 0 } })],
  ])('deja al motor habitual: %s', (_name, items) => {
    expect(typeof linkStyle(items, 1000, 9000)).toBe('string');
  });

  it('acepta los colores, grosores y bordes que se elijan', () => {
    const style = styleOf(link({ ring: { width: { value: 3 }, glow: undefined }, line: { color: { color: '#ff0000' }, edgeOpacity: { value: 0.3 }, widthMultiplier: { value: 0.5 } } }));
    expect(style.ringHalfWidth).toBeCloseTo(0.15);
    expect(style.glow).toBe(0);
    expect(style.lineHalfWidth).toBeCloseTo(0.005);
    expect(style.lineColor).toEqual([1, 0, 0, 1]);
    expect(style.ringColor[3]).toBe(0.95);
  });
});

describe('piezas del enlace', () => {
  // Una cancha vista desde arriba, medida en un video del doble de ancho: 10 px de la salida por metro.
  const field = {
    file: { fps: 12.5, videoWidth: 2560, videoHeight: 1440, fieldLengthM: 100 },
    frameAt: (time: number) => ({ timestamp_ms: Math.floor(time / 80) * 80 }),
    unproject: (x: number, y: number) => ({ x: x / 20, y: y / 20 }),
    project: (x: number, y: number) => ({ x: x * 20, y: y * 20 }),
    opticsAt: () => null,
  } as never;
  const range = { mediaId: 'm', start: 1000, end: 9000, offset: 0, frames: 400, fps: 50, width: 1280, height: 720 };
  /** Los pies van y vienen 1,3 px de la salida de una muestra a la siguiente. */
  const boxOf = (_media: string, seconds: number, id: number) => {
    const u = 0.1 * id + 0.0005 * (1 - 2 * Math.abs(((seconds * 12.5) % 2) - 1));
    return { u1: u - 0.01, u2: u + 0.01, v1: 0.4, v2: 0.5 };
  };
  const clip = (items: AnnotationDocument[], patch: Partial<typeof range> = {}) => {
    const poses = linkPoses({ ...range, ...patch }, items, field, { boxOf } as never);
    if (typeof poses === 'string') throw new Error(poses);
    return Array.from({ length: poses.length / PoseFloats }, (_, i) => Array.from(poses.subarray(i * PoseFloats, (i + 1) * PoseFloats)));
  };

  it('lleva los aros a píxeles y quita el vaivén de los pies', () => {
    const poses = clip(link());
    expect(poses).toHaveLength(400);
    const last = poses[399];
    expect(last).toHaveLength(PoseFloats);
    expect(last[1]).toBeCloseTo(360);
    // Radio de 0,667 m a 10 px por metro.
    expect(1 / last[12]).toBeCloseTo(6.67, 2);
    expect(1 / last[15]).toBeCloseTo(6.67, 2);
    expect(last[13]).toBeCloseTo(0);
    const xs = poses.slice(50).map((row) => row[0]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(1.28 * 0.2);
  });

  it('la línea va de pies a pies, con su ancho y su sombra, y crece con su entrada', () => {
    const poses = clip(link());
    const vertex = (row: number[], v: number) => row.slice(36 + 4 * v, 40 + 4 * v);
    const last = poses[399];
    expect(vertex(last, 0)[0]).toBeCloseTo(last[0], 3);
    expect(vertex(last, 8)[0]).toBeCloseTo(last[4], 3);
    expect(vertex(last, 17)[0]).toBeCloseTo(last[8], 3);
    // 0,059 × 0,01 largos de cancha a cada lado = 0,59 px.
    expect(Math.abs(vertex(last, 3)[3])).toBeCloseTo(0.59, 2);
    expect(Math.abs(last[108 + 1])).toBeCloseTo(2.5, 2);
    const half = poses[12];
    expect((vertex(half, 8)[0] - half[0]) / (half[4] - half[0])).toBeCloseTo(0.48, 2);
  });

  it('con dos jugadores no hay tercer aro ni segundo tramo', () => {
    const last = clip(link({ root: { trackIds: { values: ['6', '4'] } } }))[399];
    expect(last[10]).toBe(0);
    for (let v = 9; v < 18; v++) expect(last.slice(36 + 4 * v, 40 + 4 * v)).toEqual([last[0], last[1], 0, 0]);
  });

  it('sirve para otros tamaños, ritmos y videos que empiezan en otro momento', () => {
    const [half, full] = [clip(link())[200], clip(link(), { width: 2560, height: 1440 })[200]];
    expect(full[0]).toBeCloseTo(half[0] * 2, 2);
    expect(1 / full[12]).toBeCloseTo(2 / half[12], 2);
    // A 25 cuadros por segundo, el cuadro 100 es el mismo instante que el 200 a 50.
    expect(clip(link(), { fps: 25, frames: 200 })[100]).toEqual(half);
    // La animación va con la secuencia aunque el archivo tenga otra hora.
    const moved = clip(link(), { offset: 80000 });
    expect(moved[12][27]).toBeCloseTo(clip(link())[12][27]);
    expect(moved[0][27]).toBe(0);
  });

  it('explica por qué no puede', () => {
    expect(linkPoses(range, link(), field, { boxOf: (m: string, s: number, id: number) => (id === 4 && s > 5 ? null : boxOf(m, s, id)) } as never)).toContain('falta un jugador');
  });
});
