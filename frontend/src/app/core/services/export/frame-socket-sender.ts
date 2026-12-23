/** Canal local que abre Rust para un export con dibujos (`export_video_start`). */
export interface FrameSocketInfo {
  port: number;
  token: string;
}

export type WebSocketFactory = (url: string) => WebSocket;

/**
 * Envía los cuadros de un export por un WebSocket en 127.0.0.1. Rust confirma
 * con `ok` cada cuadro escrito en FFmpeg; como mucho hay `window` cuadros en
 * vuelo, así se dibuja el siguiente mientras el anterior viaja y se codifica,
 * sin acumular memoria. `WebSocket.send` copia los bytes: el llamador puede
 * reutilizar su búfer en cuanto `send` vuelve.
 */
export class FrameSocketSender {
  private _inFlight = 0;
  private _waiters: (() => void)[] = [];
  private _error: Error | null = null;
  private _closed = false;
  private _onCopied: ((frames: number) => void) | null = null;

  private constructor(private readonly _ws: WebSocket, private readonly _window: number) {
    _ws.onmessage = (event) => {
      const copied = /^copied:(\d+)$/.exec(String(event.data));
      if (copied) {
        this._onCopied?.(Number(copied[1]));
      } else if (event.data === 'ok') {
        this._inFlight = Math.max(0, this._inFlight - 1);
        this._wake();
      } else {
        this._fail(new Error(String(event.data).replace(/^error:\s*/, '')));
      }
    };
    _ws.onclose = () => this._fail(new Error('Se cerró el canal de cuadros del export.'));
  }

  static open(info: FrameSocketInfo, window = 2, factory: WebSocketFactory = (url) => new WebSocket(url)): Promise<FrameSocketSender> {
    return new Promise((resolve, reject) => {
      const ws = factory(`ws://127.0.0.1:${info.port}`);
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        ws.onerror = null;
        ws.send(info.token);
        resolve(new FrameSocketSender(ws, Math.max(1, window)));
      };
      ws.onerror = () => reject(new Error('No se pudo abrir el canal de cuadros del export.'));
    });
  }

  /** Manda un cuadro; vuelve cuando hay lugar para el siguiente. */
  async send(frame: Uint8Array<ArrayBuffer>): Promise<void> {
    this._throwIfFailed();
    this._ws.send(frame);
    this._inFlight++;
    while (this._inFlight >= this._window) {
      await this._next();
      this._throwIfFailed();
    }
  }

  /**
   * Rust pasa `frames` cuadros del video directo a FFmpeg, desde ese segundo del archivo, sin
   * que lleguen a la interfaz (tramos sin dibujos). Vuelve cuando terminaron de escribirse.
   */
  async copyVideo(path: string, seconds: number, frames: number, onCopied: (frames: number) => void): Promise<void> {
    await this.flush();
    this._throwIfFailed();
    this._onCopied = onCopied;
    try {
      this._ws.send(JSON.stringify({ path, seconds, frames }));
      this._inFlight++;
      await this.flush();
    } finally {
      this._onCopied = null;
    }
  }

  /** Espera la confirmación de todos los cuadros enviados. */
  async flush(): Promise<void> {
    while (this._inFlight > 0) {
      this._throwIfFailed();
      await this._next();
    }
    this._throwIfFailed();
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    this._ws.onclose = null;
    this._ws.onmessage = null;
    this._ws.close();
    this._wake();
  }

  private _next(): Promise<void> {
    return new Promise((resolve) => this._waiters.push(resolve));
  }

  private _wake(): void {
    const waiters = this._waiters;
    this._waiters = [];
    waiters.forEach((resolve) => resolve());
  }

  private _fail(error: Error): void {
    if (!this._closed && !this._error) this._error = error;
    this._wake();
  }

  private _throwIfFailed(): void {
    if (this._error) throw this._error;
    if (this._closed) throw new Error('El canal de cuadros del export ya está cerrado.');
  }
}
