import { afterEach, describe, expect, it, vi } from 'vitest';
import { VideoComponentType } from '../models/rendering/video-component-type.model';
import { preloadFont } from 'troika-three-text';
import { VisualizationThumbnailService } from './visualization-thumbnail.service';
import type { VisualizationPreset } from './visualization.service';

vi.mock('troika-three-text', () => ({ preloadFont: vi.fn(), Text: class {} }));

function preset(id: string, text = false): VisualizationPreset {
  return {
    id, name: id, groupId: null, createdAt: 0,
    items: [{
      name: id, key: id, parentKey: null, offset: 0, duration: 1000, order: 0,
      innerType: text ? VideoComponentType.Text : VideoComponentType.Ring,
      options: text ? { fontFamily: { selected: 'test' } } : {},
    }],
  };
}

describe('Cola de miniaturas', () => {
  afterEach(() => vi.useRealTimers());

  it('prioriza resultados nuevos sin duplicar dibujos y una fuente pendiente no frena los anillos', async () => {
    vi.useFakeTimers();
    let ready!: () => void;
    vi.mocked(preloadFont).mockImplementation((_options, done) => { ready = done; });
    const thumbs = new VisualizationThumbnailService();
    const render = vi.spyOn(thumbs as unknown as { _render: (p: VisualizationPreset) => Promise<string> }, '_render')
      .mockImplementation(async p => 'img-' + p.id);
    const ring = preset('ring');
    thumbs.prioritize([preset('text', true), preset('other'), preset('old'), ring]);
    thumbs.prioritize([ring]);
    await vi.runAllTimersAsync();
    expect(render.mock.calls.map(([p]) => p.id)).toEqual(['other', 'ring', 'old']);
    expect(thumbs.images().get('ring')).toBe('img-ring');
    ready();
    await vi.runAllTimersAsync();
    expect(thumbs.images().get('text')).toBe('img-text');
    thumbs.request(ring);
    expect(render).toHaveBeenCalledTimes(4);
  });
});
