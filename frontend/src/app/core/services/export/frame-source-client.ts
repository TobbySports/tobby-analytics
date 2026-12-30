import type { WebSocketFactory } from './frame-socket-sender';

/** Lo que devuelve Rust al abrir la fuente de cuadros (`export_frames_open`). */
export interface FrameSourceInfo {
  port: number;
  token: string;
  width: number;
  height: number;
  /** `yuv420p`: I420 BT.709 de rango limitado (1,5 bytes por píxel); sin esto, RGBA. */
  format?: 'rgba' | 'yuv420p';
}

/**
 * Pide a Rust cada cuadro del video por su tiempo (segundo del archivo) y lo
 * recibe ya decodificado (en `format`). FFmpeg lee el tramo de corrido, así el export
 * no mueve el `<video>` a cada cuadro (cada salto decodificaba desde el último
 * cuadro clave). Rust responde en el mismo orden que los pedidos.
 */
export class FrameSourceClient {
  private readonly _pending: { resolve: (frame: Uint8Array<ArrayBuffer>) => void; reject: (error: Error) => void }[] = [];
  private _error: Error | null = null;

  private constructor(private readonly _ws: WebSocket, readonly width: number, readonly height: number, readonly format: 'rgba' | 'yuv420p' = 'rgba') {
    _ws.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) this._pending.shift()?.resolve(new Uint8Array(event.data));
      else this._fail(new Error(String(event.data).replace(/^error:\s*/, '')));
    };
    _ws.onclose = () => this._fail(new Error('Se cerró la fuente de cuadros del video.'));
  }

  static open(info: FrameSourceInfo, factory: WebSocketFactory = (url) => new WebSocket(url)): Promise<FrameSourceClient> {
    return new Promise((resolve, reject) => {
      const ws = factory(`ws://127.0.0.1:${info.port}`);
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        ws.onerror = null;
        ws.send(info.token);
        resolve(new FrameSourceClient(ws, info.width, info.height, info.format ?? 'rgba'));
      };
      ws.onerror = () => reject(new Error('No se pudo abrir la fuente de cuadros del video.'));
    });
  }

  /** Cuadro del video en ese segundo del archivo. */
  frameAt(seconds: number): Promise<Uint8Array<ArrayBuffer>> {
    if (this._error) return Promise.reject(this._error);
    if (this._pending.length >= 2) return Promise.reject(new Error('Ya hay dos cuadros pedidos.'));
    return new Promise((resolve, reject) => {
      this._ws.send(seconds.toFixed(4));
      this._pending.push({ resolve, reject });
    });
  }

  close(): void {
    this._fail(new Error('Se cerró la fuente de cuadros del video.'));
    this._ws.onclose = null;
    this._ws.onmessage = null;
    this._ws.close();
  }

  private _fail(error: Error): void {
    this._error ??= error;
    for (const pending of this._pending.splice(0)) pending.reject(error);
  }
}
