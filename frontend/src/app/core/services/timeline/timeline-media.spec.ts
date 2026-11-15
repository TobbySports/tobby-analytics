import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { TimelineMediaService, type TimelineMediaSource } from './timeline-media.service';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), convertFileSrc: vi.fn((path: string) => `asset:${path}`) }));

const source: TimelineMediaSource = {
  path: 'partido.mp4', revision: 1, fromTime: 2000, duration: 60_000, hasAudio: true, hasVideo: true,
};

describe('medios de la línea de tiempo', () => {
  it('pide el audio una vez y miniaturas solo del tramo visible, con tiempo del archivo', async () => {
    vi.mocked(invoke).mockReset().mockImplementation(async (command, args: any) =>
      command === 'media_waveform' ? [0.1, 0.5, 0.2] : `mini-${args.timeMs}.jpg`);
    vi.mocked(convertFileSrc).mockClear();
    const media = TestBed.inject(TimelineMediaService);
    media.setSource(source);
    media.requestVisible(0, 8000, 24);
    await vi.waitFor(() => expect(media.frames()).toHaveLength(3));
    expect(media.waveform()).toEqual([0.1, 0.5, 0.2]);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith('media_thumbnail', { path: 'partido.mp4', timeMs: 2000, width: 96 });
    const count = vi.mocked(invoke).mock.calls.length;
    media.requestVisible(0, 8000, 24);
    expect(vi.mocked(invoke).mock.calls.length).toBe(count);
    expect(media.frames()[0].url).toContain('asset:mini-');
  });

  it('descarta resultados de la fuente anterior al cambiar de video', async () => {
    let resolveOld!: (value: string) => void;
    vi.mocked(invoke).mockReset().mockImplementation((command: string) =>
      command === 'media_thumbnail' ? new Promise<string>((resolve) => { resolveOld = resolve; }) : Promise.resolve([]));
    const media = TestBed.inject(TimelineMediaService);
    media.setSource({ ...source, hasAudio: false });
    media.requestVisible(0, 0, 24);
    media.setSource({ ...source, path: 'segundo.mp4', hasAudio: false });
    resolveOld('antiguo.jpg');
    await Promise.resolve();
    await Promise.resolve();
    expect(media.frames()).toEqual([]);
  });

  it('con pausas, la miniatura es el cuadro congelado y después se corre; la onda no se vuelve a leer', async () => {
    vi.mocked(invoke).mockReset().mockImplementation(async (command, args: any) =>
      command === 'media_waveform' ? [0.1] : `mini-${args.timeMs}.jpg`);
    const media = TestBed.inject(TimelineMediaService);
    media.setSource({ ...source, path: 'pausas.mp4' });
    await vi.waitFor(() => expect(media.waveform()).toEqual([0.1]));
    media.setSource({ ...source, path: 'pausas.mp4', pauses: [{ start: 4000, end: 8000 }] });
    media.requestVisible(0, 12_000, 24);
    await vi.waitFor(() => expect(media.frames()).toHaveLength(4));
    const times = vi.mocked(invoke).mock.calls.filter(([c]) => c === 'media_thumbnail').map(([, a]: any) => a.timeMs);
    // 0 s → 2 s del archivo; 4 s (pausa) → 6 s; 8 s → 6 s (ya leída); 12 s → 10 s.
    expect(times.sort((a, b) => a - b)).toEqual([2000, 6000, 10_000]);
    expect(vi.mocked(invoke).mock.calls.filter(([c]) => c === 'media_waveform')).toHaveLength(1);
  });
});
