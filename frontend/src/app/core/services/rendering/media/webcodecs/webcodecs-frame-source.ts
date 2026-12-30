import { HttpRangeReader, type ByteReader } from './byte-reader';
import { MatroskaDemuxer } from './matroska-demuxer';
import { Mp4Demuxer } from './mp4-demuxer';
import type { EncodedVideoPacket, VideoDemuxer } from './video-demuxer';

/** Lo que se usa de `VideoDecoder` (en pruebas se simula). */
export interface DecoderLike {
  readonly state: string;
  readonly decodeQueueSize: number;
  configure(config: VideoDecoderConfig): void;
  decode(chunk: EncodedVideoChunk): void;
  flush(): Promise<void>;
  reset(): void;
  close(): void;
}

/** Lo que se usa de cada `VideoFrame`. */
export interface FrameLike {
  readonly timestamp: number;
  clone(): FrameLike;
  close(): void;
}

export interface FrameSourceDeps {
  createDecoder(init: { output: (frame: FrameLike) => void; error: (error: Error) => void }): DecoderLike;
  isConfigSupported(config: VideoDecoderConfig): Promise<boolean>;
  createChunk(packet: EncodedVideoPacket): EncodedVideoChunk;
}

const browserDeps: FrameSourceDeps = {
  createDecoder: (init) => new VideoDecoder(init as unknown as VideoDecoderInit) as unknown as DecoderLike,
  isConfigSupported: async (config) => (await VideoDecoder.isConfigSupported(config)).supported === true,
  createChunk: (p) => new EncodedVideoChunk({ type: p.key ? 'key' : 'delta', timestamp: Math.round(p.timestampUs), data: p.data }),
};

/** Cuántos paquetes se le dan al decodificador por delante (más retiene superficies de GPU). */
const MaxDecodeQueue = 6;
/**
 * Cuadros decodificados por delante del pedido que se guardan. Se decodifican en segundo
 * plano entre pedido y pedido: al reproducir, el cuadro siguiente ya está listo.
 */
const MaxAhead = 5;
/** Algunos archivos guardan la hora de cada cuadro redondeada al milisegundo (la misma holgura que `frame_source.rs`). */
const ClockSlackUs = 800;
/** Saltar hacia adelante más que esto reinicia desde el cuadro clave (si no, se decodifica de corrido). */
const SequentialWindowUs = 3_000_000;

/** Abre un archivo por su contenedor (por la cabecera). */
export async function openDemuxer(reader: ByteReader): Promise<VideoDemuxer> {
  const head = await reader.read(0, 12);
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return MatroskaDemuxer.open(reader);
  const brand = String.fromCharCode(...head.subarray(4, 8));
  if (['ftyp', 'moov', 'mdat', 'free', 'wide', 'skip'].includes(brand)) return Mp4Demuxer.open(reader);
  throw new Error('Contenedor de video no soportado');
}

/**
 * Decodifica el video con WebCodecs (por hardware si se puede) y entrega el cuadro
 * exacto de cada tiempo, como la referencia con su decodificador propio. Pensado para
 * pedidos hacia adelante (exportación, reproducción): decodifica de corrido y solo
 * vuelve al cuadro clave al saltar. Un pedido a la vez.
 */
export class WebCodecsFrameSource {
  private _decoder: DecoderLike | null = null;
  private _packets: AsyncIterableIterator<EncodedVideoPacket> | null = null;
  private _ended = false;
  private _error: Error | null = null;
  /** Cuadros decodificados, por tiempo. */
  private readonly _queue: FrameLike[] = [];
  /** Último tiempo pedido (µs) y último cuadro entregado. */
  private _lastRequestUs = -Infinity;
  private _wake: (() => void) | null = null;
  private _busy = false;
  /** Tiempo del pedido en curso: los cuadros que quedan atrás se sueltan apenas salen. */
  private _limitUs = -Infinity;
  /** Paquetes dados al decodificador que todavía no salieron como cuadro. */
  private _inFlight = 0;
  /** El ciclo que alimenta al decodificador (uno solo a la vez) y su generación. */
  private _loop: Promise<void> | null = null;
  private _generation = 0;

  private constructor(
    readonly demuxer: VideoDemuxer,
    private readonly _config: VideoDecoderConfig,
    private readonly _deps: FrameSourceDeps,
  ) {}

  get width(): number {
    return this.demuxer.width;
  }
  get height(): number {
    return this.demuxer.height;
  }
  get codec(): string {
    return this.demuxer.codec;
  }

  /** `null` si el navegador no tiene WebCodecs o no decodifica ese video. */
  static async open(url: string, deps: FrameSourceDeps | null = null): Promise<WebCodecsFrameSource | null> {
    if (!deps && typeof VideoDecoder === 'undefined') return null;
    const used = deps ?? browserDeps;
    const demuxer = await openDemuxer(await HttpRangeReader.open(url));
    return WebCodecsFrameSource.fromDemuxer(demuxer, used);
  }

  static async fromDemuxer(demuxer: VideoDemuxer, deps: FrameSourceDeps = browserDeps): Promise<WebCodecsFrameSource | null> {
    const config: VideoDecoderConfig = {
      codec: demuxer.codec,
      codedWidth: demuxer.width,
      codedHeight: demuxer.height,
      ...(demuxer.description ? { description: demuxer.description } : {}),
      hardwareAcceleration: 'no-preference',
      optimizeForLatency: true,
    };
    if (!(await deps.isConfigSupported(config))) return null;
    return new WebCodecsFrameSource(demuxer, config, deps);
  }

  /**
   * El cuadro que se ve en ese segundo del archivo (el último que empieza antes o justo
   * en ese tiempo). Quien lo recibe lo tiene que cerrar.
   */
  async frameAt(seconds: number): Promise<FrameLike> {
    if (this._error) throw this._error;
    if (this._busy) throw new Error('Ya hay un cuadro pedido.');
    this._busy = true;
    try {
      const targetUs = Math.max(0, seconds * 1_000_000);
      const limit = targetUs + ClockSlackUs;
      const newest = this._queue[this._queue.length - 1];
      // Atrás solo si el cuadro pedido ya se soltó: el reloj del reproductor se corrige unos
      // milisegundos para atrás a menudo, y volver al cuadro clave cada vez cuesta ~80 ms.
      const oldest = this._queue[0];
      const jumpBack = oldest ? limit < oldest.timestamp : targetUs < this._lastRequestUs - 0.5;
      const jumpAhead = !newest ? targetUs - Math.max(0, this._lastRequestUs) > SequentialWindowUs : targetUs - newest.timestamp > SequentialWindowUs;
      if (!this._decoder || jumpBack || jumpAhead || (this._ended && !this._queue.some((f) => f.timestamp <= limit))) {
        await this._restart(targetUs);
      }
      this._lastRequestUs = targetUs;
      this._limitUs = limit;
      // Lo que se decodificó por delante y ahora quedó atrás se suelta ya: si no, ocupa las
      // superficies del decodificador, que deja de sacar cuadros y el pedido no termina nunca.
      this._dropBehind();
      // Decodifica hasta tener un cuadro posterior al pedido (o hasta el final).
      while (!this._queue.some((f) => f.timestamp > limit) && !this._ended && !this._error) {
        await this._ensureLoop();
      }
      if (this._error) throw this._error;
      let index = -1;
      for (let i = 0; i < this._queue.length; i++) if (this._queue[i].timestamp <= limit) index = i;
      if (index < 0) {
        // Antes del primer cuadro: el primero que haya.
        if (!this._queue.length) throw new Error('El video no tiene cuadros en ese tiempo');
        index = 0;
      }
      // Los anteriores ya no sirven: se sueltan para liberar el decodificador.
      for (const old of this._queue.splice(0, index)) old.close();
      const frame = this._queue[0].clone();
      // Sigue decodificando por delante mientras se dibuja este.
      void this._ensureLoop();
      return frame;
    } finally {
      this._busy = false;
    }
  }

  close(): void {
    this._generation++;
    this._closeDecoder();
    for (const frame of this._queue.splice(0)) frame.close();
    void this._packets?.return?.();
    this._packets = null;
  }

  private async _restart(targetUs: number): Promise<void> {
    // El ciclo anterior se da cuenta por la generación y no toca el decodificador nuevo.
    this._generation++;
    await this._loop?.catch(() => undefined);
    this._closeDecoder();
    for (const frame of this._queue.splice(0)) frame.close();
    void this._packets?.return?.();
    this._ended = false;
    this._error = null;
    this._inFlight = 0;
    this._decoder = this._deps.createDecoder({
      output: (frame) => {
        // Llegan en orden de presentación. Al buscar desde el cuadro clave salen muchos
        // anteriores al pedido: se sueltan ya, o el decodificador se queda sin superficies.
        this._inFlight = Math.max(0, this._inFlight - 1);
        this._queue.push(frame);
        this._dropBehind();
        this._wake?.();
      },
      error: (error) => {
        this._error = error instanceof Error ? error : new Error(String(error));
        this._wake?.();
      },
    });
    this._decoder.configure(this._config);
    this._packets = this.demuxer.packetsFrom(targetUs);
  }

  private _ensureLoop(): Promise<void> {
    if (!this._loop) {
      this._loop = this._runLoop(this._generation).finally(() => {
        this._loop = null;
      });
    }
    return this._loop;
  }

  /**
   * Alimenta al decodificador hasta tener `MaxAhead` cuadros por delante del pedido (o el
   * final). Si hay un reinicio en el medio (otra generación), deja todo como está.
   */
  private async _runLoop(generation: number): Promise<void> {
    const decoder = this._decoder;
    const packets = this._packets;
    if (!decoder) return;
    let source = packets;
    while (generation === this._generation && !this._ended && !this._error) {
      const ahead = this._queue.filter((f) => f.timestamp > this._limitUs).length;
      if (ahead >= MaxAhead) return;
      // Por delante cuentan también los que están adentro del decodificador: así no se
      // acumulan más cuadros de los que el decodificador tiene para entregar.
      if (source && decoder.decodeQueueSize < MaxDecodeQueue && ahead + this._inFlight < MaxAhead + MaxDecodeQueue) {
        const next = await source.next();
        if (generation !== this._generation) return;
        if (next.done) {
          source = null;
          this._packets = null;
          await decoder.flush().catch((error: unknown) => {
            if (generation === this._generation) this._error ??= error instanceof Error ? error : new Error(String(error));
          });
          if (generation === this._generation) this._ended = true;
          return;
        }
        decoder.decode(this._deps.createChunk(next.value));
        this._inFlight++;
        continue;
      }
      if (!source) {
        this._ended = true;
        return;
      }
      // Espera a que salga un cuadro (el decodificador trabaja aparte).
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 50);
        this._wake = () => {
          clearTimeout(timer);
          this._wake = null;
          resolve();
        };
      });
      // Si hay un pedido esperando y ya salió su cuadro, que siga; sin pedido, se llena el adelanto.
      if (this._busy && this._queue.some((f) => f.timestamp > this._limitUs)) return;
    }
  }

  /** Suelta los cuadros que quedaron antes del pedido (menos el último, que es el que se ve). */
  private _dropBehind(): void {
    while (this._queue.length >= 2 && this._queue[1].timestamp <= this._limitUs) this._queue.shift()!.close();
  }

  private _closeDecoder(): void {
    const decoder = this._decoder;
    this._decoder = null;
    if (decoder && decoder.state !== 'closed') {
      try {
        decoder.close();
      } catch {
        // ya estaba cerrado
      }
    }
  }
}
