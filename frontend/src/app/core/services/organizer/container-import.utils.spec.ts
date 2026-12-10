import { describe, expect, it } from 'vitest';
import { DatabaseType } from '../../models/database/database-type.model';
import { MediaType } from '../../models/database/media.model';
import { buildContainerImport } from './container-import.utils';

function ids(): () => string {
  let n = 0;
  return () => `n${++n}`;
}

const options = (extra: Record<string, unknown> = {}) => ({ workspaceId: 'ws', parentContainerId: 'imported-container|raiz', renamedDatas: {}, newId: ids(), now: 1000, ...extra });

const timeline = (id: string, extra: Record<string, unknown> = {}) => ({
  _id: id, type: 'timeline', name: id, parentId: null, order: 0, workspaceId: 'otro',
  medias: [{ id: 'm-' + id, type: MediaType.Video, timelineId: id, video: { filePath: 'videos/gol-abc.mp4' } }],
  currentElementProgress: null, annotations: [], codingItemsByType: {}, containerName: null,
  ...extra,
});

describe('importar contenedor: de container.json a elementos del proyecto', () => {
  it('cada secuencia recibe id nuevo, pasa a este proyecto y cuelga de la carpeta importada', () => {
    const result = buildContainerImport({ elements: [timeline('video|viejo')] }, options());
    expect(result.timelines).toHaveLength(1);
    const [imported] = result.timelines as any[];
    expect(imported._id).toBe('video|n1');
    expect(imported.workspaceId).toBe('ws');
    expect(imported.parentId).toBe('imported-container|raiz');
    expect(imported.medias[0]).toMatchObject({ id: 'n2', timelineId: 'video|n1', workspaceId: 'ws' });
    // Los campos que solo existen en el archivo exportado no entran al proyecto.
    for (const key of ['currentElementProgress', 'annotations', 'codingItemsByType', 'containerName', 'order']) expect(key in imported).toBe(false);
  });

  it('las carpetas del contenedor conservan su jerarquía con ids nuevos', () => {
    const result = buildContainerImport({ elements: [
      { _id: 'c1', type: 'container', name: 'Ataque', parentId: null, order: 0 },
      { _id: 'c2', type: 'container', name: 'Córners', parentId: 'c1', order: 1 },
      timeline('video|t1', { parentId: 'c2', order: 2 }),
    ] }, options());
    const [attack, corners] = result.containers;
    expect(attack).toMatchObject({ name: 'Ataque', parentId: 'imported-container|raiz' });
    expect(corners).toMatchObject({ name: 'Córners', parentId: attack._id });
    expect((result.timelines[0] as any).parentId).toBe(corners._id);
    expect(attack._id).not.toBe('c1');
  });

  it('el vídeo apunta a la carpeta de vídeos del proyecto, venga como venga la ruta', () => {
    const result = buildContainerImport({ elements: [timeline('video|t1', { medias: [{ id: 'm', type: MediaType.Video, video: { filePath: 'C:\\otro equipo\\gol-abc.mp4' } }] })] }, options());
    expect((result.timelines[0] as any).medias[0].video.filePath).toBe('videos/gol-abc.mp4');
  });

  it('una diapositiva apunta a la carpeta de imágenes y su id lleva el prefijo de diapositiva', () => {
    const result = buildContainerImport({ elements: [timeline('slide|s1', { medias: [{ id: 'm', type: MediaType.Slide, video: { filePath: 'images/pizarra.png' } }] })] }, options());
    const [slide] = result.timelines as any[];
    expect(slide._id.startsWith('slide|')).toBe(true);
    expect(slide.medias[0].video.filePath).toBe('images/pizarra.png');
  });

  it('los dibujos conservan su jerarquía y apuntan a la secuencia y al medio nuevos', () => {
    const result = buildContainerImport({ elements: [timeline('video|t1', { annotations: [
      { _id: 'a1', parentId: null, timelineId: 'video|t1', mediaId: 'm-video|t1', options: { timelineId: 'video|t1' } },
      { _id: 'a2', parentId: 'a1', timelineId: 'video|t1', mediaId: null },
      { _id: 'a3', parentId: 'no-existe', timelineId: 'video|t1', mediaId: null },
    ] })] }, options());
    const [imported] = result.timelines as any[];
    const [base, child, orphan] = result.annotations as any[];
    expect(base.timelineId).toBe(imported._id);
    expect(base.mediaId).toBe(imported.medias[0].id);
    expect(base.options.timelineId).toBe(imported._id);
    expect(child.parentId).toBe(base._id);
    expect(orphan.parentId).toBeNull();
    expect(new Set([base._id, child._id, orphan._id, 'a1', 'a2', 'a3']).size).toBe(6);
    expect(result.timelinesWithoutAnnotations).toEqual([]);
  });

  it('una secuencia sin dibujos se marca para crearle el dibujo base', () => {
    const result = buildContainerImport({ elements: [timeline('video|t1')] }, options());
    expect(result.timelinesWithoutAnnotations).toEqual([(result.timelines[0] as any)._id]);
  });

  it('un archivo de datos que entró con otro nombre se actualiza en el medio', () => {
    const element = timeline('video|t1', { medias: [{ id: 'm', type: MediaType.Video, video: { filePath: 'videos/a.mp4' }, tracking: { filePath: 'files/pista.bin' } }] });
    const result = buildContainerImport({ elements: [element] }, options({ renamedDatas: { 'pista.bin': 'files/pista_ab12.bin' } }));
    expect((result.timelines[0] as any).medias[0].tracking.filePath).toBe('files/pista_ab12.bin');
  });

  it('respeta el orden del contenedor', () => {
    const result = buildContainerImport({ elements: [timeline('video|b', { order: 2, name: 'B' }), timeline('video|a', { order: 1, name: 'A' })] }, options());
    expect(result.timelines.map((t) => t.name)).toEqual(['A', 'B']);
  });

  it('importa códigos, etiquetas y eventos con ids nuevos y relaciones consistentes', () => {
    const element = timeline('video|t1', { codingItemsByType: {
      'coding-code': [{ _id: 'coding-code|c1', type: 'coding-code', workspaceId: 'otro', timelineIds: ['video|t1'], tagIds: ['coding-tag|tag1'], name: 'Presión' }],
      'coding-tag': [{ _id: 'coding-tag|tag1', type: 'coding-tag', workspaceId: 'otro', timelineIds: ['video|t1'], name: 'Alta' }],
      'coding-event': [{ _id: 'coding-event|e1', type: 'coding-event', workspaceId: 'otro', timelineId: 'video|t1', codeId: 'coding-code|c1', tagIds: ['coding-tag|tag1'], startTime: 100, endTime: 500 }],
    } });
    const result = buildContainerImport({ elements: [element] }, options());
    const importedTimeline = result.timelines[0] as any;
    const code = result.codingItemsByType[DatabaseType.CodingCode]![0] as any;
    const tag = result.codingItemsByType[DatabaseType.CodingTag]![0] as any;
    const event = result.codingItemsByType[DatabaseType.CodingEvent]![0] as any;
    expect(code._id).not.toBe('coding-code|c1');
    expect(tag._id).not.toBe('coding-tag|tag1');
    expect(code.timelineIds).toEqual([importedTimeline._id]);
    expect(code.tagIds).toEqual([tag._id]);
    expect(event).toMatchObject({ timelineId: importedTimeline._id, codeId: code._id, workspaceId: 'ws', dateUpdate: 1000 });
    expect(event.tagIds).toEqual([tag._id]);
  });

  it('un contenedor vacío no crea nada', () => {
    expect(buildContainerImport({}, options())).toEqual({ containers: [], timelines: [], annotations: [], timelinesWithoutAnnotations: [], codingItemsByType: {} });
  });
});
