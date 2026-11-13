import { describe, expect, it } from 'vitest';
import { basenamePath, dirnamePath, extnamePath, isAbsolutePath, isLocalPath, joinPath, normalizePath } from './path';
import { parsePath } from './path-parser';

describe('libs/path', () => {
  it('normaliza separadores, puntos y dobles barras', () => {
    expect(normalizePath('C:\\datos\\.\\partidos\\..\\Final\\')).toBe('C:/datos/Final/');
    expect(normalizePath('/a//b/../c')).toBe('/a/c');
    expect(normalizePath('a/../../b')).toBe('../b');
    expect(normalizePath('/../a')).toBe('/a');
    expect(normalizePath('\\\\servidor\\recurso\\x')).toBe('//servidor/recurso/x');
    expect(normalizePath('')).toBe('');
    expect(normalizePath('./')).toBe('.');
  });

  it('joinPath une y normaliza', () => {
    expect(joinPath('C:/Final', 'videos', 'a.mp4')).toBe('C:/Final/videos/a.mp4');
    expect(joinPath('C:/Final/', '../Otro')).toBe('C:/Otro');
  });

  it('absolutas y locales', () => {
    expect(isAbsolutePath('C:/x')).toBe(true);
    expect(isAbsolutePath('/x')).toBe(true);
    expect(isAbsolutePath('videos/x')).toBe(false);
    expect(isLocalPath('C:/x.mp4')).toBe(true);
    expect(isLocalPath('rtmp://host/live')).toBe(false);
  });

  it('dirname, basename y extname como Node', () => {
    expect(dirnamePath('C:/a/b.mp4')).toBe('C:/a');
    expect(dirnamePath('C:/b.mp4')).toBe('C:/');
    expect(dirnamePath('b.mp4')).toBe('.');
    expect(basenamePath('C:\\a\\b.mp4')).toBe('b.mp4');
    expect(extnamePath('C:/a/b.tar.gz')).toBe('.gz');
    expect(extnamePath('C:/a/.oculto')).toBe('');
  });

  it('parsePath separa carpeta, nombre y extension', () => {
    expect(parsePath('C:\\p\\Final.tobbyworkspace', true)).toEqual({ root: 'C:\\', dir: 'C:\\p', base: 'Final.tobbyworkspace', ext: '.tobbyworkspace', name: 'Final' });
    expect(parsePath('/home/p/F.x', false)).toEqual({ root: '/', dir: '/home/p', base: 'F.x', ext: '.x', name: 'F' });
  });
});
