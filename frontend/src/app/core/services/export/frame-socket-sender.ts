/** Canal local que abre Rust para un export con dibujos (`export_video_start`). */
export interface FrameSocketInfo {
  port: number;
  token: string;
  sharedSlots?: number;
}

/** Video sobre el que Rust pone las capas, y su recorte del césped (`LayersRequest` en Rust). */
export interface LayersRequest {
  path: string;
  /** `[r, g, b, umbral, suavizado]` por color. */
  grass: number[][];
  blur: number;
  resolution: number;
}

interface SharedEvent extends Event {
  additionalData?: { tobbyExport: number; size: number };
  getBuffer(): ArrayBuffer;
}
interface WebView extends EventTarget { releaseBuffer(data: ArrayBuffer): void; }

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
  private _ring?: { slots: Uint8Array<ArrayBuffer>[]; release: () => void };
  private _slot = 0;
  private _fallback?: () => void;
  get shared(): boolean { return !!this._ring; }
  private _onCopied: ((frames: number) => void) | null = null;

  private constructor(private readonly _ws: WebSocket, private readonly _window: number) {
    _ws.onmessage = (event) => {
      const copied = /^copied:(\d+)$/.exec(String(event.data));
      if (copied) {
        this._onCopied?.(Number(copied[1]));
      } else if (event.data === 'fallback') {
        this._fallback?.();
      } else if (event.data === 'ok') {
        this._inFlight = Math.max(0, this._inFlight - 1);
        this._wake();
      } else {
        this._fail(new Error(String(event.data).replace(/^error:\s*/, '')));
      }
    };
    _ws.onclose = () => this._fail(new Error('Se cerró el canal de cuadros del export.'));
  }

  // Mantener varios cuadros en vuelo permite que WebGL, WebView y FFmpeg
  // trabajen solapados. El límite evita que la exportación acumule memoria.
  static open(info: FrameSocketInfo, window = 8, factory: WebSocketFactory = (url) => new WebSocket(url)): Promise<FrameSocketSender> {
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

  /** Negocia al abrir el canal. Versiones anteriores usan mensajes binarios. */
  async enableShared(info: FrameSocketInfo, view = (window as Window & { chrome?: { webview?: WebView } }).chrome?.webview): Promise<void> {
    const count = info.sharedSlots;
    if (!view?.releaseBuffer || count !== 3 || this._ring || this._inFlight || this._fallback) return;
    this._throwIfFailed();
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        view.removeEventListener('sharedbufferreceived', receive);
        this._fallback = undefined;
        resolve();
      };
      const receive = (event: Event) => {
        const e = event as SharedEvent;
        const meta = e.additionalData;
        if (meta?.tobbyExport !== info.port) return;
        try {
          const data = e.getBuffer();
          const release = () => view.releaseBuffer(data);
          if (!Number.isInteger(meta.size) || meta.size <= 0 || data.byteLength !== count * meta.size) {
            release();
            return;
          }
          const slots = Array.from({ length: count }, (_, i) => new Uint8Array(data, i * meta.size, meta.size));
          this._ring = { slots, release };
        } finally { finish(); }
      };
      this._fallback = finish;
      const timer = setTimeout(finish, 1500);
      view.addEventListener('sharedbufferreceived', receive);
      this._ws.send('shared');
    });
    this._throwIfFailed();
  }

  /** El productor secuencial espera a send antes de pedir otro destino. */
  acquireShared(bytes: number): Uint8Array<ArrayBuffer> {
    this._throwIfFailed();
    const slot = this._ring?.slots[this._slot];
    if (!slot || slot.length !== bytes || this._inFlight >= this._ring!.slots.length) {
      throw new Error('No hay espacio compartido para el cuadro.');
    }
    return slot;
  }

  /** Manda un cuadro; vuelve cuando hay lugar para el siguiente. */
  async send(frame: Uint8Array<ArrayBuffer>): Promise<void> {
    this._throwIfFailed();
    const slots = this._ring?.slots;
    if (slots) {
      const slot = slots[this._slot];
      if (frame.byteLength !== slot.byteLength) throw new Error('Tamaño de cuadro compartido incorrecto.');
      if (slot !== frame) slot.set(frame);
      this._ws.send('slot:' + this._slot);
      this._slot = (this._slot + 1) % slots.length;
    } else {
      this._ws.send(frame);
    }
    this._inFlight++;
    const limit = slots ? Math.min(this._window, slots.length) : this._window;
    while (this._inFlight >= limit) {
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

  /** Rust dibuja un tramo entero con un enlace de jugadores (`linkPoses`). Vuelve cuando está escrito. */
  async drawLink(request: LayersRequest & { seconds: number; frames: number }, poses: Float32Array<ArrayBuffer>, onDrawn: (frames: number) => void): Promise<void> {
    await this.flush();
    this._throwIfFailed();
    this._onCopied = onDrawn;
    try {
      this._ws.send(JSON.stringify({ link: request }));
      this._ws.send(poses);
      this._inFlight++;
      await this.flush();
    } finally {
      this._onCopied = null;
    }
  }

  /**
   * Desde aquí `send` lleva solo la capa de los dibujos (`LayerReader`) y Rust la pone sobre ese
   * video; con `null` vuelve a llevar cuadros enteros.
   */
  async setLayers(layers: LayersRequest | null): Promise<void> {
    if (this._ring) throw new Error('Las capas no usan memoria compartida.');
    await this.flush();
    this._throwIfFailed();
    this._ws.send(JSON.stringify({ layers }));
    this._inFlight++;
    await this.flush();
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
    this._fallback?.();
    this._ring?.release();
    this._ring = undefined;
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
    this._fallback?.();
    this._wake();
  }

  private _throwIfFailed(): void {
    if (this._error) throw this._error;
    if (this._closed) throw new Error('El canal de cuadros del export ya está cerrado.');
  }
}
