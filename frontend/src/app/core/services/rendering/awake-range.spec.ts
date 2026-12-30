import { describe, expect, it } from 'vitest';
import { AwakeAfterMs, AwakeBeforeMs, awakeRanges } from './awake-range';

const item = (id: string, startTime: number, endTime: number, parentId: string | null = null, visible = true) =>
  ({ _id: id, startTime, endTime, parentId, options: { isVisible: { checked: visible } } }) as any;

describe('awakeRanges', () => {
  it('despierta un poco antes de entrar y duerme un poco después de salir', () => {
    expect(awakeRanges([item('a', 5000, 8000)]).get('a')).toEqual({ start: 5000 - AwakeBeforeMs, end: 8000 + AwakeAfterMs });
  });

  it('las piezas de un grupo duermen y despiertan juntas, aunque el grupo no se dibuje', () => {
    const ranges = awakeRanges([item('g', 5000, 6000), item('b', 5000, 9000, 'g'), item('c', 2000, 3000, 'b'), item('x', 1000, 2000, 'radar'), item('y', 7000, 8000, 'radar')]);
    const family = { start: 2000 - AwakeBeforeMs, end: 9000 + AwakeAfterMs };
    for (const id of ['g', 'b', 'c']) expect(ranges.get(id)).toEqual(family);
    expect(ranges.get('x')).toEqual({ start: 0, end: 8000 + AwakeAfterMs });
    expect(ranges.get('y')).toEqual(ranges.get('x'));
  });

  it('lo oculto no se actualiza, salvo que otra pieza de su grupo se vea', () => {
    const ranges = awakeRanges([item('a', 0, 10, null, false), item('g', 0, 10, null, false), item('b', 4000, 5000, 'g')]);
    expect(ranges.get('a')).toBeNull();
    expect(ranges.get('g')).toEqual({ start: 3000, end: 5000 + AwakeAfterMs });
  });

  it('un grupo que se contiene a sí mismo no lo cuelga', () => {
    expect(awakeRanges([item('a', 0, 10, 'b'), item('b', 0, 10, 'a')]).size).toBe(2);
  });
});
