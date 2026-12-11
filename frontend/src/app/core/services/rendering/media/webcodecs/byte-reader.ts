/** Lee tramos de un archivo grande sin cargarlo entero. */
export interface ByteReader {
  /** Tamaño del archivo en bytes. */
  readonly size: number;
  /** `length` bytes desde `offset` (menos si el archivo termina antes). */
  read(offset: number, length: number): Promise<Uint8Array>;
}

/**
 * Bloques que se piden de a uno y se guardan los últimos (lectura casi siempre hacia
 * adelante). El protocolo de archivos de Tauri corta cada respuesta en 1000 × 1024 bytes:
 * los bloques son más chicos y, si igual llega menos, se pide el resto.
 */
const BlockSize = 512 * 1024;
const CachedBlocks = 24;

type FetchLike = (url: string, init: { headers: Record<string, string> }) => Promise<{ status: number; headers: { get(name: string): string | null }; arrayBuffer(): Promise<ArrayBuffer> }>;

/**
 * Lee por tramos (`Range`) un archivo que sirve el protocolo de Tauri (`asset://`), igual
 * que lo hace el `<video>`. Guarda los últimos bloques leídos.
 */
export class HttpRangeReader implements ByteReader {
  private readonly _blocks = new Map<number, Promise<Uint8Array>>();

  private constructor(
    private readonly _url: string,
    readonly size: number,
    private readonly _fetch: FetchLike,
  ) {}

  static async open(url: string, fetchFn: FetchLike = (u, init) => fetch(u, init)): Promise<HttpRangeReader> {
    const response = await fetchFn(url, { headers: { Range: 'bytes=0-0' } });
    const range = response.headers.get('content-range');
    const total = range ? Number(range.split('/')[1]) : Number.NaN;
    if (response.status !== 206 || !Number.isFinite(total) || total <= 0) {
      throw new Error('El archivo no se puede leer por tramos');
    }
    return new HttpRangeReader(url, total, fetchFn);
  }

  async read(offset: number, length: number): Promise<Uint8Array> {
    const start = Math.max(0, Math.floor(offset));
    const end = Math.min(this.size, start + Math.max(0, Math.floor(length)));
    if (end <= start) return new Uint8Array(0);
    const first = Math.floor(start / BlockSize);
    const last = Math.floor((end - 1) / BlockSize);
    if (first === last) {
      const block = await this._block(first);
      return block.subarray(start - first * BlockSize, end - first * BlockSize);
    }
    const out = new Uint8Array(end - start);
    const blocks = await Promise.all(Array.from({ length: last - first + 1 }, (_, i) => this._block(first + i)));
    blocks.forEach((block, i) => {
      const blockStart = (first + i) * BlockSize;
      const from = Math.max(start, blockStart) - blockStart;
      const to = Math.min(end, blockStart + block.length) - blockStart;
      out.set(block.subarray(from, to), blockStart + from - start);
    });
    return out;
  }

  /** Bytes `from`..`to` (inclusive); si el servidor entrega menos, pide lo que falta. */
  private async _fetchRange(from: number, to: number): Promise<Uint8Array> {
    const out = new Uint8Array(to - from + 1);
    let filled = 0;
    while (filled < out.length) {
      const at = from + filled;
      const response = await this._fetch(this._url, { headers: { Range: `bytes=${at}-${to}` } });
      if (response.status !== 206 && response.status !== 200) throw new Error(`No se pudo leer el archivo (${response.status})`);
      let data = new Uint8Array(await response.arrayBuffer());
      // Un servidor sin tramos devolvería el archivo entero.
      if (response.status === 200) data = data.subarray(at, to + 1);
      if (!data.length) throw new Error('El archivo terminó antes de lo esperado');
      out.set(data.subarray(0, out.length - filled), filled);
      filled += data.length;
    }
    return out;
  }

  private _block(index: number): Promise<Uint8Array> {
    const cached = this._blocks.get(index);
    if (cached) {
      // Al final: es el más reciente.
      this._blocks.delete(index);
      this._blocks.set(index, cached);
      return cached;
    }
    const from = index * BlockSize;
    const to = Math.min(this.size, from + BlockSize) - 1;
    const promise = this._fetchRange(from, to);
    promise.catch(() => this._blocks.delete(index));
    this._blocks.set(index, promise);
    while (this._blocks.size > CachedBlocks) {
      this._blocks.delete(this._blocks.keys().next().value!);
    }
    return promise;
  }
}

/** Para pruebas y archivos chicos: todo en memoria. */
export class MemoryByteReader implements ByteReader {
  constructor(private readonly _data: Uint8Array) {}
  get size(): number {
    return this._data.length;
  }
  async read(offset: number, length: number): Promise<Uint8Array> {
    return this._data.subarray(Math.max(0, offset), Math.min(this._data.length, offset + length));
  }
}
