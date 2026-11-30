import type { WebSocketFactory } from './frame-socket-sender';

/** Lo que devuelve Rust al abrir la fuente de cuadros (`export_frames_open`). */
export interface FrameSourceInfo {
  port: number;
  token: string;
  width: number;
  height: number;
}

/**
 * Pide a Rust cada cuadro del video por su tiempo (segundo del archivo) y lo
 * recibe ya decodificado en RGBA. FFmpeg lee el tramo de corrido, así el export
 * no mueve el `<video>` a cada cuadro (cada salto decodificaba desde el último
 * cuadro clave). Un pedido a la vez.
 */
export class FrameSourceClient {
  private _pending: { resolve: (frame: Uint8Array<ArrayBuffer>) => void; reject: (error: Error) => void } | null = null;
  private _error: Error | null = null;

  private constructor(private readonly _ws: WebSocket, readonly width: number, readonly height: number) {
    _ws.onmessage = (event) => {
      const pending = this._pending;
      this._pending = null;
      if (event.data instanceof ArrayBuffer) pending?.resolve(new Uint8Array(event.data));
      else this._fail(new Error(String(event.data).replace(/^error:\s*/, '')), pending);
    };
    _ws.onclose = () => this._fail(new Error('Se cerró la fuente de cuadros del video.'), this._pending);
  }

  static open(info: FrameSourceInfo, factory: WebSocketFactory = (url) => new WebSocket(url)): Promise<FrameSourceClient> {
    return new Promise((resolve, reject) => {
      const ws = factory(`ws://127.0.0.1:${info.port}`);
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        ws.onerror = null;
        ws.send(info.token);
        resolve(new FrameSourceClient(ws, info.width, info.height));
      };
      ws.onerror = () => reject(new Error('No se pudo abrir la fuente de cuadros del video.'));
    });
  }

  /** Cuadro RGBA (ancho × alto × 4) del video en ese segundo del archivo. */
  frameAt(seconds: number): Promise<Uint8Array<ArrayBuffer>> {
    if (this._error) return Promise.reject(this._error);
    if (this._pending) return Promise.reject(new Error('Ya hay un cuadro pedido.'));
    return new Promise((resolve, reject) => {
      this._pending = { resolve, reject };
      this._ws.send(seconds.toFixed(4));
    });
  }

  close(): void {
    this._ws.onclose = null;
    this._ws.onmessage = null;
    this._ws.close();
  }

  private _fail(error: Error, pending: { reject: (error: Error) => void } | null): void {
    this._error ??= error;
    this._pending = null;
    pending?.reject(error);
  }
}
