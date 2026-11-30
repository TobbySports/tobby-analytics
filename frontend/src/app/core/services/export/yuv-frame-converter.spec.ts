import { describe, expect, it } from 'vitest';
import { bt709Limited, i420FrameBytes, i420TargetSize, rgbaToI420 } from './yuv-frame-converter';

describe('cuadros YUV 4:2:0 del export', () => {
  it('usa BT.709 de rango limitado', () => {
    expect(bt709Limited(0, 0, 0)).toEqual([16, 128, 128]);
    expect(bt709Limited(255, 255, 255)).toEqual([235, 128, 128]);
    // Valores de la norma (8 bits) para los primarios.
    expect(bt709Limited(255, 0, 0)).toEqual([63, 102, 240]);
    expect(bt709Limited(0, 255, 0)).toEqual([173, 42, 26]);
    expect(bt709Limited(0, 0, 255)).toEqual([32, 240, 118]);
  });

  it('mide 1,5 bytes por píxel y cabe en la textura de lectura', () => {
    for (const [w, h] of [[1920, 1080], [1280, 720], [3840, 2160], [642, 362]]) {
      expect(i420FrameBytes(w, h)).toBe(w * h * 1.5);
      const t = i420TargetSize(w, h);
      expect(t.width * t.height * 4).toBeGreaterThanOrEqual(i420FrameBytes(w, h));
      expect(t.width * (t.height - 1) * 4).toBeLessThan(i420FrameBytes(w, h));
    }
  });

  it('da vuelta las filas y promedia el color de cada bloque 2×2', () => {
    // 2×2, filas de abajo hacia arriba: abajo rojo y negro, arriba blanco y negro.
    const rgba = new Uint8Array([255, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
    const yuv = rgbaToI420(rgba, 2, 2);
    expect([...yuv.subarray(0, 4)]).toEqual([235, 16, 63, 16]);
    const [, cb, cr] = bt709Limited(510 / 4, 255 / 4, 255 / 4);
    expect([yuv[4], yuv[5]]).toEqual([cb, cr]);
  });
});
