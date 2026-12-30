import { invoke } from '@tauri-apps/api/core';

// Superficies (mapas de valores sobre la cancha) como Metrica: cada media puede
// tener varias (`media.surfaces`), cada una en un `.srf` (lo escribe
// `surface_import_json` en Rust a partir de un JSON). Aquí se leen y se da el
// cuadro de valores que corresponde a cada cuadro del video.

/** Celda sin dato (`InvalidValue` de Metrica). */
export const SurfaceInvalidValue = -100;
const HeaderLength = 44;

export interface SurfaceHeader {
  version: number;
  nFrames: number;
  fromFrame: number;
  fps: number;
  width: number;
  height: number;
  limitLow: number;
  limitHigh: number;
}

/** f16 (IEEE 754 half) → número. */
export function f16ToNumber(half: number): number {
  const sign = half & 0x8000 ? -1 : 1;
  const exp = (half >> 10) & 0x1f;
  const mantissa = half & 0x3ff;
  if (exp === 0) return sign * mantissa * 2 ** -24;
  if (exp === 0x1f) return mantissa ? Number.NaN : sign * Infinity;
  return sign * (1 + mantissa / 1024) * 2 ** (exp - 15);
}

/** Lee un `.srf` (encabezado y todos los valores como Float32Array). */
export function parseSurfaceFile(buffer: ArrayBuffer): { header: SurfaceHeader; data: Float32Array } {
  const view = new DataView(buffer);
  if (buffer.byteLength < HeaderLength) throw new Error('El archivo de superficie está incompleto');
  const fourCc = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (fourCc !== 'SRF_') throw new Error('El archivo no es una superficie (.srf)');
  const header: SurfaceHeader = {
    version: view.getInt32(4, true),
    nFrames: view.getInt32(8, true),
    fromFrame: view.getInt32(12, true),
    fps: view.getFloat32(16, true),
    width: view.getInt32(20, true),
    height: view.getInt32(24, true),
    limitLow: view.getFloat32(28, true),
    limitHigh: view.getFloat32(32, true),
  };
  const dataInfoLength = view.getInt32(40, true);
  if (header.version !== 1 || header.nFrames < 0 || header.width <= 0 || header.height <= 0 ||
      !Number.isFinite(header.fps) || header.fps <= 0 || dataInfoLength < 0 ||
      !Number.isFinite(header.limitLow) || !Number.isFinite(header.limitHigh) || header.limitLow > header.limitHigh) {
    throw new Error('El encabezado de superficie no es válido');
  }
  const start = HeaderLength + dataInfoLength;
  const count = header.nFrames * header.width * header.height;
  if (!Number.isSafeInteger(count)) throw new Error('Dimensiones de superficie no válidas');
  if (start + count * 2 > buffer.byteLength) throw new Error('El archivo de superficie está incompleto');
  const data = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const value = f16ToNumber(view.getUint16(start + i * 2, true));
    data[i] = Number.isFinite(value) ? value : SurfaceInvalidValue;
  }
  return { header, data };
}

/** Los valores de una superficie por cuadro del video (`SurfaceHandler` de Metrica). */
export class SurfaceHandler {
  private readonly _empty: Float32Array;

  constructor(readonly header: SurfaceHeader, private readonly _data: Float32Array, private readonly _frameOffset = 0) {
    this._empty = new Float32Array(Math.max(1, header.width * header.height)).fill(SurfaceInvalidValue);
  }

  private _index(frame: number): number {
    return frame - this.header.fromFrame - this._frameOffset;
  }

  /** Hay datos para ese cuadro y al menos una celda es válida. */
  isValid(frame: number): boolean {
    const index = this._index(frame);
    if (index < 0 || index >= this.header.nFrames) return false;
    return this.getFrameData(frame).some((v) => v > SurfaceInvalidValue);
  }

  /** Valores del cuadro (fila por fila, la fila 0 sobre la banda y = 0). */
  getFrameData(frame: number): Float32Array {
    const grid = this.header.width * this.header.height;
    const index = this._index(frame);
    if (index < 0 || index >= this.header.nFrames) return this._empty;
    return this._data.subarray(index * grid, (index + 1) * grid);
  }
}

/** Lee un `.srf` del disco. Llega en bytes, sin base64: uno de un partido entero pesa más de 100 MB. */
export function readSurfaceFile(path: string): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>('surface_read', { path });
}

/** Junta las lecturas del mismo archivo (varias anotaciones pueden usarlo). No lo guarda: lo hace quien lo muestra. */
export class SurfaceLibrary {
  private readonly _files = new Map<string, Promise<{ header: SurfaceHeader; data: Float32Array } | null>>();

  constructor(private readonly _read: (path: string) => Promise<ArrayBuffer>) {}

  /** `key` cambia si el archivo se reescribió (ej. su fecha). */
  load(path: string, key = ''): Promise<{ header: SurfaceHeader; data: Float32Array } | null> {
    const id = `${path}|${key}`;
    let file = this._files.get(id);
    if (!file) {
      file = this._read(path).then(parseSurfaceFile).catch((error) => {
        console.warn('No se pudo leer la superficie', path, error);
        return null;
      }).finally(() => this._files.delete(id));
      this._files.set(id, file);
    }
    return file;
  }
}
