import { describe, expect, it } from 'vitest';
import { MediaType } from '../../models/database/media.model';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import type { AnnotationDocument } from '../database/annotation-database';
import { layersBlockedBy, layersRequest } from './export-frame-renderer';
import { exportAttempts, worthRetrying } from './export-video.service';
import { LayerReader, paintedRect, writeLayerHeader } from './layer-reader';

describe('capas de dibujos', () => {
  /** Mapa de 5 × 3 cuadritos con esos pintados. */
  const map = (...painted: [number, number][]) => {
    const out = new Uint8Array(5 * 3 * 4);
    for (const [column, row] of painted) out[(row * 5 + column) * 4] = 255;
    return out;
  };

  it('lee solo la zona pintada, sin salirse de la imagen', () => {
    expect(paintedRect(map(), 5, 3, 76, 40)).toBeNull();
    expect(paintedRect(map([1, 1]), 5, 3, 76, 40)).toEqual({ x: 16, bottom: 16, width: 16, height: 16 });
    expect(paintedRect(map([1, 0], [4, 2]), 5, 3, 76, 40)).toEqual({ x: 16, bottom: 0, width: 60, height: 40 });
  });

  it('arma el mensaje que lee Rust', () => {
    const bytes = new Uint8Array(200);
    const rect = { x: 16, bottom: 32, width: 2, height: 4 };
    const { offsets, bytes: size } = writeLayerHeader(bytes, 12.5, [{ above: false, rect }, { above: true, rect: { ...rect, width: 4 } }]);
    expect(offsets).toEqual([52, 84]);
    expect(size).toBe(148);
    const view = new DataView(bytes.buffer);
    expect(view.getFloat64(0, true)).toBe(12.5);
    expect(view.getUint32(8, true)).toBe(2);
    // El primer número dice si va debajo de los jugadores.
    expect([0, 1, 2, 3, 4].map((i) => view.getUint32(12 + 4 * i, true))).toEqual([1, 16, 32, 2, 4]);
    expect([0, 1, 2, 3, 4].map((i) => view.getUint32(32 + 4 * i, true))).toEqual([0, 16, 32, 4, 4]);
  });

  const target = (video: object = {}, medias = 1) => ({
    workspace: { folderPath: 'C:/p' },
    timeline: { medias: Array.from({ length: medias }, () => ({ type: MediaType.Video, video: { filePath: 'v.mp4', width: 1920, height: 1080, rotation: 0, ...video }, chromaKey: { colors: { values: [{ r: 0.2, g: 0.4, b: 0.1, threshold: 0.1 }] } } })) },
  });
  const blocked = (video?: object, items: string[] = [], medias?: number) =>
    layersBlockedBy({ workspaceTimeline: target(video, medias), width: 1280, height: 720, frameFormat: 'yuv420p' } as never, items.map((innerType) => ({ innerType })) as unknown as AnnotationDocument[]);

  it('dice qué secuencias necesitan el motor habitual', () => {
    expect(blocked({}, [VideoComponentType.Ring, VideoComponentType.Text, VideoComponentType.FieldRadar])).toBeNull();
    expect(blocked({}, [VideoComponentType.Magnifier])).toContain('lupa');
    expect(blocked({}, [VideoComponentType.Dragger])).toContain('arrastrador');
    expect(blocked({ rotation: 90 })).toContain('girado');
    expect(blocked({ width: 1440 })).toContain('bandas');
    expect(blocked({}, [], 0)).toContain('único video');
  });

  it('manda el recorte del césped con los límites del lienzo', () => {
    expect(layersRequest(target() as never)).toEqual({ path: 'C:/p/v.mp4', grass: [[0.2, 0.4, 0.1, 0.1, 0.000001]], blur: 1, resolution: 0.33 });
  });
});

describe('reintentos de la exportación', () => {
  const [fast, usual, cpu] = exportAttempts(true, true);

  it('ordena los intentos', () => {
    expect(exportAttempts(true, true)).toEqual([{ fast: true, hardware: true }, { fast: false, hardware: true }, { fast: true, hardware: false }, { fast: false, hardware: false }]);
    expect(exportAttempts(false, true)).toEqual([{ fast: false, hardware: true }, { fast: false, hardware: false }]);
    expect(exportAttempts(false, false)).toEqual([{ fast: false, hardware: false }]);
  });

  it('si fallan el codificador GPU y luego la composición rápida aún queda el motor habitual por CPU', () => {
    const attempts = exportAttempts(true, true);
    expect(worthRetrying('encoder amf failed', attempts[0], attempts[2])).toBe(true);
    expect(worthRetrying('La GPU no respondió al exportar', attempts[2], attempts[3])).toBe(true);
  });

  it('si falla el codificador pasa a la CPU y si falla el motor rápido, al habitual', () => {
    const encoder = '[h264_nvenc @ 0x1] OpenEncodeSessionEx failed: out of memory';
    expect(worthRetrying(encoder, fast, usual)).toBe(false);
    expect(worthRetrying(encoder, fast, cpu)).toBe(true);
    expect(worthRetrying('La GPU no respondió al exportar', fast, usual)).toBe(true);
    expect(worthRetrying('La GPU no respondió al exportar', usual, cpu)).toBe(false);
  });

  it('no repite lo que saldría igual', () => {
    for (const error of ['No space left on device', 'Access is denied. (os error 5)', "ya existe 'x.mp4'; elige otro nombre", "no existe el video 'v.mp4'"]) {
      expect(worthRetrying(error, fast, usual)).toBe(false);
      expect(worthRetrying(error, fast, cpu)).toBe(false);
    }
  });
});

describe('LayerReader: avisa a three.js', () => {
  it('al prepararse, después de su último cambio de estado', () => {
    const calls: string[] = [];
    // Un WebGL de mentira: anota cada llamada y contesta algo que sirva.
    const gl = new Proxy({}, {
      get: (_, name: string) => /^[A-Z_0-9]+$/.test(name) ? name : () => {
        calls.push(name);
        return name === 'checkFramebufferStatus' ? 'FRAMEBUFFER_COMPLETE' : {};
      },
    }) as unknown as WebGL2RenderingContext;
    new LayerReader(gl, 64, 32, () => calls.push('aviso'));
    expect(calls).toContain('useProgram');
    expect(calls.at(-1)).toBe('aviso');
  });
});
