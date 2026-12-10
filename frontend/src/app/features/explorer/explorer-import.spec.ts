import { describe, expect, it } from 'vitest';
import { classifyDroppedFiles, DroppedFileErrorReason } from './explorer-import.service';

const existsIn = (files: string[]) => async (path: string) => files.includes(path);

describe('classifyDroppedFiles', () => {
  it('separa proyectos, contenedores, carpetas y no compatibles', async () => {
    const result = await classifyDroppedFiles(['C:/a/Liga.tobbyworkspace', 'C:/a/Pack.tobbycontainer', 'C:/a/Carpeta', 'C:/a/notas.txt'], existsIn([]));
    expect(result.workspaces).toEqual(['C:/a/Liga.tobbyworkspace']);
    expect(result.containers).toEqual(['C:/a/Pack.tobbycontainer']);
    expect(result.folders).toEqual(['C:/a/Carpeta']);
    expect(result.errors).toEqual([{ path: 'C:/a/notas.txt', reason: DroppedFileErrorReason.UnsupportedExtension }]);
  });

  it('un XML y un vídeo sueltos forman pareja aunque se llamen distinto', async () => {
    const result = await classifyDroppedFiles(['C:/a/codigo.xml', 'C:/b/partido.mp4'], existsIn([]));
    expect(result.pairs).toEqual([{ xml: 'C:/a/codigo.xml', video: 'C:/b/partido.mp4' }]);
  });

  it('empareja por nombre en un lote y busca al lado el que falta', async () => {
    const result = await classifyDroppedFiles(
      ['C:\\a\\p1.xml', 'C:/a/p1.mp4', 'C:/a/p2.xml', 'C:/a/p3.xml'],
      existsIn(['C:/a/p2.mov']),
    );
    expect(result.pairs).toEqual([
      { xml: 'C:\\a\\p1.xml', video: 'C:/a/p1.mp4' },
      { xml: 'C:/a/p2.xml', video: 'C:/a/p2.mov' },
    ]);
    expect(result.errors).toEqual([{ path: 'C:/a/p3.xml', reason: DroppedFileErrorReason.NoMatchingVideo }]);
  });

  it('un vídeo sin XML al lado es un error de par', async () => {
    const result = await classifyDroppedFiles(['C:/a/v1.mp4', 'C:/a/v2.mp4'], existsIn(['C:/a/v1.xml']));
    expect(result.pairs).toEqual([{ xml: 'C:/a/v1.xml', video: 'C:/a/v1.mp4' }]);
    expect(result.errors).toEqual([{ path: 'C:/a/v2.mp4', reason: DroppedFileErrorReason.NoMatchingXml }]);
  });
});
