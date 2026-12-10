import { describe, expect, it } from 'vitest';
import { MediaType } from '../../models/database/media.model';
import { TimelineDatabase } from '../database/timeline-database';
import { buildContainerElement, containerVideoName } from './export-container.service';

describe('contenedor de Tobby (.tobbycontainer)', () => {
  const timeline = () => {
    const t = TimelineDatabase.GetDefaultDocument('tl#evento-1', 'ws');
    t.name = 'Gol - 1';
    t.start = 0;
    t.end = 60_000;
    t.startOffset = 6000;
    t.endOffset = 52_000;
    t.medias = [{
      type: MediaType.Video, id: 'video', name: 'Partido', timelineId: 'tl', workspaceId: 'ws',
      video: { filePath: 'C:/videos/partido.mp4', width: 1920, height: 1080, fps: 25, length: 60_000, frames: 1500, fromTime: 0, hasVideo: true, hasAudio: true },
      tracking: { filePath: 'files/tracking.bin' },
    } as any];
    return t;
  };

  it('el elemento es el tramo, con el video recortado y su inicio como lo escribe la referencia', () => {
    const video = { _id: 'annotation|video', timelineId: 'tl', innerType: 'video', options: { timelineId: 'tl' } } as any;
    const element = buildContainerElement(timeline(), 0, { from: 6000, to: 8000 }, 'partido-abc.mp4',
      { fps: 25, durationMs: 2000, width: 1920, height: 1080, hasVideo: true, hasAudio: false } as any, [video], 123);
    expect(element).toMatchObject({ type: 'timeline', order: 0, start: 6000, end: 8000, startOffset: 0, endOffset: 0, containerName: null, codingItemsByType: {} });
    expect(element.medias[0].video).toMatchObject({ filePath: 'videos/partido-abc.mp4', length: 2000, frames: 50, fromTime: 6000, fromFrame: 150, hasAudio: false });
    expect(element.medias[0].timelineId).toBe('tl#evento-1');
    // Lo que no viaja no deja rutas colgadas.
    expect((element.medias[0] as any).tracking.filePath).toBe('');
    // El dibujo del video base pasa a la secuencia nueva (sin tocar el original).
    expect(element.annotations).toHaveLength(1);
    expect(element.annotations[0].timelineId).toBe('tl#evento-1');
    expect((element.annotations[0] as any).options.timelineId).toBe('tl#evento-1');
    expect(video.timelineId).toBe('tl');
  });

  it('conserva el conjunto completo de dibujos y la codificación portable sin compartir referencias', () => {
    const annotations = [
      { _id: 'annotation|base', timelineId: 'tl', options: { timelineId: 'tl' } },
      { _id: 'annotation|flecha', timelineId: 'tl', parentId: 'annotation|base', options: { timelineId: 'tl', image: { filePath: 'C:/externa/escudo.png' } } },
    ] as any[];
    const coding = {
      'coding-code': [{ _id: 'coding-code|pressing', type: 'coding-code', timelineIds: ['tl'], name: 'Presión' }],
      'coding-event': [{ _id: 'coding-event|1', type: 'coding-event', timelineId: 'tl', codeId: 'coding-code|pressing', startTime: 6500, endTime: 7000 }],
    };
    const element = buildContainerElement(timeline(), 0, { from: 6000, to: 8000 }, 'partido.mp4',
      { fps: 25, durationMs: 2000, width: 1920, height: 1080, hasVideo: true, hasAudio: true } as any, annotations as any, coding);
    expect(element.annotations.map((item) => item._id)).toEqual(['annotation|base', 'annotation|flecha']);
    expect(element.codingItemsByType).toEqual(coding);
    (element.codingItemsByType['coding-code'][0] as any).name = 'Cambiado';
    expect((coding['coding-code'][0] as any).name).toBe('Presión');
  });

  it('nombre del video: sin carpetas ni acentos y corto (cabe en el TAR)', () => {
    expect(containerVideoName('C:\\Videos\\Final Copa América 2024.mov', 'abc')).toBe('Final-Copa-America-2024-abc.mp4');
    expect(containerVideoName('/x/' + 'a'.repeat(200) + '.mp4', 'id').length).toBeLessThanOrEqual(100);
    expect(containerVideoName('/x/ñ?.mp4', 'id')).toBe('n-id.mp4');
  });
});
