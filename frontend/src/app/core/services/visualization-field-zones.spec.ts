import { beforeAll, describe, expect, it } from 'vitest';
import { type BuiltinVisualization, loadBuiltinVisualizations } from './visualization-catalog';
import { placeFieldZone } from './visualization-field-zones';

let catalog: readonly BuiltinVisualization[] = [];

/** Bordes en metros de cada pieza de una visualización, ya colocada en una cancha de esas medidas. */
function zones(presetId: string, length = 105, width = 68) {
  const preset = catalog.find((p) => p.id === presetId)!;
  return preset.items.filter((item) => item.innerType === 'shape-planar').map((item) => {
    const o = structuredClone(item.options);
    placeFieldZone(item.key, o, length, width);
    const edges = (axis: 'x' | 'y') => [-0.5, 0.5].map((side) => (o['position'][axis].value + side * o['size'][axis].value) * length);
    return { x: edges('x'), y: edges('y') };
  });
}

describe('zonas fijas de la cancha', () => {
  beforeAll(async () => { catalog = await loadBuiltinVisualizations(); });

  it('los tercios son iguales y llegan justo a las líneas', () => {
    for (const [length, width] of [[105, 68], [100, 64]]) {
      const thirds = zones('builtin|thirds', length, width).sort((a, b) => a.x[0] - b.x[0]);
      expect(thirds).toHaveLength(3);
      thirds.forEach((zone, i) => {
        expect(zone.x[0]).toBeCloseTo((i * length) / 3);
        expect(zone.x[1]).toBeCloseTo(((i + 1) * length) / 3);
        expect(zone.y[0]).toBeCloseTo(0);
        expect(zone.y[1]).toBeCloseTo(width);
      });
    }
  });

  it('los canales cubren el ancho sin huecos y siguen los bordes de las áreas', () => {
    const channels = zones('builtin|channels').sort((a, b) => a.y[0] - b.y[0]);
    const edges = [0, 13.84, 24.84, 43.16, 54.16, 68];
    expect(channels).toHaveLength(5);
    channels.forEach((zone, i) => {
      expect(zone.y[0]).toBeCloseTo(edges[i]);
      expect(zone.y[1]).toBeCloseTo(edges[i + 1]);
    });
    const half = zones('builtin|half-spaces').sort((a, b) => a.y[0] - b.y[0]);
    expect(half.map((z) => z.y[0])).toEqual([channels[1].y[0], channels[3].y[0]]);
  });

  it('la Zona 14 se apoya en la línea del área grande y queda centrada', () => {
    const [left, right] = zones('builtin|zone-14').sort((a, b) => a.x[0] - b.x[0]);
    expect(left.x[0]).toBeCloseTo(16.5);
    expect(right.x[1]).toBeCloseTo(88.5);
    for (const zone of [left, right]) expect((zone.y[0] + zone.y[1]) / 2).toBeCloseTo(34);
  });

  it('no toca las demás piezas', () => {
    const options = { position: { x: { value: 0.3 } }, size: { x: { value: 0.1 } } };
    placeFieldZone('default-offside|offside', options, 105, 68);
    expect(options).toEqual({ position: { x: { value: 0.3 } }, size: { x: { value: 0.1 } } });
  });
});
