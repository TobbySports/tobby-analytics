/**
 * Pool circular de cuadros para el puente de exportación.
 *
 * WebView2 no puede entregar un SharedArrayBuffer directamente a Rust: el
 * último salto sigue siendo el WebSocket local. El pool sí elimina la
 * asignación y recolección de un Uint8Array por cuadro y deja preparado el
 * contrato para sustituir el transporte por memoria compartida nativa.
 */
export class FrameBufferPool {
  private readonly _buffers: Uint8Array<ArrayBuffer>[];
  private _next = 0;

  constructor(bytes: number, size = 3) {
    if (!Number.isInteger(bytes) || bytes <= 0) throw new Error('Tamaño de cuadro inválido');
    this._buffers = Array.from({ length: Math.max(2, size) }, () => new Uint8Array(new ArrayBuffer(bytes)));
  }

  /** Obtiene el siguiente slot; el consumidor debe terminar de usarlo antes de pedir otro. */
  acquire(): Uint8Array<ArrayBuffer> {
    const buffer = this._buffers[this._next];
    this._next = (this._next + 1) % this._buffers.length;
    return buffer;
  }

  get size(): number { return this._buffers.length; }
}
