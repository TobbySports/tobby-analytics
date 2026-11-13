import { describe, expect, it } from 'vitest';
import { formatSequenceTime } from './time.utils';

describe('formatSequenceTime', () => {
  it('trunca la duración y mantiene los minutos y horas', () => {
    expect(formatSequenceTime(6_500)).toBe('0:06');
    expect(formatSequenceTime(62_999, 2)).toBe('1:02,99');
    expect(formatSequenceTime(3_725_000)).toBe('1:02:05');
  });
});
