import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReleaseDelayMs, ResultHolds } from './result-holds';

describe('ResultHolds', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('suelta el resultado cuando nadie lo usa, no antes', () => {
    const dropped: string[] = [];
    const holds = new ResultHolds((id) => dropped.push(id));
    const player = holds.hold('a');
    const exporting = holds.hold('a');
    player();
    player();
    vi.advanceTimersByTime(ReleaseDelayMs * 2);
    expect(dropped).toEqual([]);
    exporting();
    vi.advanceTimersByTime(ReleaseDelayMs - 1);
    expect(dropped).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(dropped).toEqual(['a']);
  });

  it('volver enseguida a la secuencia lo conserva', () => {
    const drop = vi.fn();
    const holds = new ResultHolds(drop);
    holds.hold('a')();
    vi.advanceTimersByTime(ReleaseDelayMs / 2);
    holds.hold('a');
    vi.advanceTimersByTime(ReleaseDelayMs * 3);
    expect(drop).not.toHaveBeenCalled();
    expect(() => holds.hold(null)()).not.toThrow();
  });

  it('espera a que termine el proceso que lo necesita', () => {
    const drop = vi.fn();
    let busy = true;
    const holds = new ResultHolds(drop, () => busy);
    holds.hold('a')();
    vi.advanceTimersByTime(ReleaseDelayMs * 3);
    expect(drop).not.toHaveBeenCalled();
    busy = false;
    vi.advanceTimersByTime(ReleaseDelayMs);
    expect(drop).toHaveBeenCalledWith('a');
  });
});
