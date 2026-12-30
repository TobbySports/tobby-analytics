import { describe, expect, it } from 'vitest';
import type { AnnotationDocument } from '../../core/services/database/annotation-database';
import { drawingTimelineVisual } from './timeline-drawing.utils';

function drawing(options: Record<string, any>): AnnotationDocument {
  return { _id: 'd', name: 'Anillo', startTime: 1000, endTime: 5000, options } as AnnotationDocument;
}

describe('estados visuales de dibujos en la línea de tiempo', () => {
  it('calcula las franjas con demora y las limita al intervalo', () => {
    const visual = drawingTimelineVisual(drawing({
      hasTransitionIn: { checked: true }, transitionsIn: { values: [{ duration: 1000, delay: 250 }, { duration: 500 }] },
      hasTransitionOut: { checked: true }, transitionsOut: { values: [{ duration: 9000 }] },
    }), false);
    expect(visual.transitionIn).toBe(1250);
    expect(visual.transitionOut).toBe(4000);
  });

  it('ignora transiciones apagadas y cuenta en la ayuda los estados que no dependen del tracking', () => {
    const visual = drawingTimelineVisual(drawing({
      isLocked: { checked: true }, isChromaKey: { checked: true }, is3d: { checked: true }, isTracking: { checked: true },
      hasTransitionIn: { checked: false }, transitionsIn: { values: [{ duration: 500 }] },
    }), true);
    expect(visual.transitionIn).toBe(0);
    expect(visual.hint).toContain('bloqueado, grupo, detrás de los jugadores (croma), fijado a la cancha');
    expect(visual.hint).toContain('Anillo · 0:01,00–0:05,00 · duración 0:04,00');
    expect(visual.hint).not.toContain('Tracking');
  });
});
