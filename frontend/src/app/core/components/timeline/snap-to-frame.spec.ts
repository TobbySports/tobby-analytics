import { describe, expect, it } from 'vitest';
import { isShownAt } from '../../services/rendering/awake-range';
import { snapToFrame } from './timeline.component';

describe('Límites de un dibujo ajustados a cuadro', () => {
  for (const [name, fps] of [['25', 25], ['29,97', 30000 / 1001], ['30', 30], ['50', 50], ['59,94', 60000 / 1001], ['60', 60]] as const) {
    it(`a ${name} cuadros por segundo se ve del primero al último, ni antes ni después`, () => {
      const frameMs = 1000 / fps;
      // El tiempo del reproductor parado en un cuadro (`Playback.seekTime`), que también usa la exportación.
      const timeOf = (frame: number) => Math.floor(frame * frameMs);
      for (let first = 1; first < 400; first++) {
        const last = first + 7;
        // Un arrastre suelta la barra cerca del cuadro, no justo encima.
        const item = { startTime: snapToFrame((first + 0.3) * frameMs, frameMs), endTime: snapToFrame((last - 0.4) * frameMs, frameMs) };
        const seen = [];
        for (let frame = first - 1; frame <= last + 1; frame++) if (isShownAt(item, timeOf(frame))) seen.push(frame);
        expect([seen[0], seen.at(-1), seen.length]).toEqual([first, last, 8]);
      }
    });
  }
});
