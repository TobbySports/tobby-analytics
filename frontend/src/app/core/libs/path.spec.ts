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

  // Resultados de las expresiones regulares originales de path-parse (comprobados contra
  // 200 000 rutas al azar al quitarlas): la versión sin expresiones regulares debe igualarlos.
  it('parsePath conserva los casos límite de path-parse', () => {
    expect(parsePath('\\\\srv\\share\\x.y', true)).toEqual({ root: '\\\\srv\\share\\', dir: '\\\\srv\\share\\', base: 'x.y', ext: '.y', name: 'x' });
    expect(parsePath('C:file', true)).toEqual({ root: 'C:', dir: 'C:', base: 'file', ext: '', name: 'file' });
    expect(parsePath('a/b/', false)).toEqual({ root: '', dir: 'a/b', base: '', ext: '', name: '' });
    expect(parsePath('.bashrc', false)).toEqual({ root: '', dir: '', base: '.bashrc', ext: '', name: '.bashrc' });
    expect(parsePath('..x', false)).toEqual({ root: '', dir: '', base: '..x', ext: '.x', name: '.' });
    expect(parsePath('a.b.c', false)).toEqual({ root: '', dir: '', base: 'a.b.c', ext: '.c', name: 'a.b' });
    expect(parsePath('a..', false)).toEqual({ root: '', dir: '', base: 'a..', ext: '.', name: 'a.' });
  });

  it('parsePath es lineal con rutas muy largas', () => {
    const start = performance.now();
    parsePath(`${'a'.repeat(50_000)}${'/'.repeat(50_000)}x`, false);
    parsePath(`C:${'\\'.repeat(50_000)}${'.'.repeat(50_000)}`, true);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
