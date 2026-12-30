import { describe, expect, it } from 'vitest';
import { toBufferGeometry } from './ribbon-geometry';

const ribbon = {
  positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
  uvs: [0, 0, 1, 0, 0, 0.3], indices: [0, 1, 2], length: 1,
};

describe('toBufferGeometry', () => {
  it('conserva buffers, actualiza límites y solo sube los canales que cambian', () => {
    const g = toBufferGeometry(ribbon);
    const { position, uv } = g.attributes;
    const index = g.index!;
    toBufferGeometry({ ...ribbon, positions: [2, ...ribbon.positions.slice(1)] }, g);
    expect(g.attributes['position']).toBe(position);
    expect(g.attributes['uv']).toBe(uv);
    expect(uv).toMatchObject({ version: 0 });
    expect(position).toMatchObject({ version: 1 });
    expect(g.boundingBox?.max.x).toBe(2);
    expect(g.index).toBe(index);
    expect(index.version).toBe(0);
    toBufferGeometry({ ...ribbon, indices: [2, 1, 0] }, g);
    expect(index.version).toBe(1);
    expect(index.getX(0)).toBe(2);
  });

  it('libera los buffers al cambiar de canales, ancho de índice o tamaño', () => {
    const g = toBufferGeometry(ribbon);
    let released = 0;
    g.addEventListener('dispose', () => released++);
    toBufferGeometry({ ...ribbon, segmentLengths: [1,1,1], segmentDashEnds: [0,0,0] }, g);
    expect(g.hasAttribute('segmentLength')).toBe(true);
    toBufferGeometry(ribbon, g);
    expect(g.hasAttribute('segmentDashEnd')).toBe(false);
    toBufferGeometry({ ...ribbon, indices: [0, 1, 65535] }, g);
    expect(g.index?.array).toBeInstanceOf(Uint32Array);
    toBufferGeometry({ ...ribbon, indices: [] }, g);
    expect(released).toBe(4);
  });
});
