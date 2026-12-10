/** Mensajes con el worker que decodifica el video. */
export type FrameWorkerRequest =
  | { type: 'open'; url: string }
  | { type: 'frameAt'; id: number; seconds: number }
  | { type: 'close' };

export type FrameWorkerReply =
  | { type: 'opened'; width: number; height: number; codec: string }
  | { type: 'unsupported'; message: string }
  | { type: 'frame'; id: number; frame: VideoFrame }
  | { type: 'error'; id: number; message: string };

/** Lo que se usa de un `Worker` (en pruebas se simula). */
export interface WorkerLike {
  postMessage(message: FrameWorkerRequest): void;
  onmessage: ((event: MessageEvent<FrameWorkerReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  terminate(): void;
}

const OpenTimeoutMs = 15000;

/**
 * Fuente de cuadros WebCodecs que trabaja en un worker. Mismo uso que la fuente directa:
 * `frameAt(segundos)` da el cuadro exacto (quien lo recibe lo cierra).
 */
export class WorkerVideoFrameSource {
  private _nextId = 1;
  private readonly _pending = new Map<number, { resolve: (frame: VideoFrame) => void; reject: (error: Error) => void }>();
  private _closed = false;

  private constructor(
    private readonly _worker: WorkerLike,
    readonly width: number,
    readonly height: number,
    readonly codec: string,
  ) {
    _worker.onmessage = (event) => {
      const reply = event.data;
      if (reply.type !== 'frame' && reply.type !== 'error') return;
      const pending = this._pending.get(reply.id);
      this._pending.delete(reply.id);
      if (reply.type === 'frame') {
        if (pending && !this._closed) pending.resolve(reply.frame);
        else reply.frame.close();
      } else {
        pending?.reject(new Error(reply.message));
      }
    };
    _worker.onerror = (event) => this._failAll(new Error(event.message || 'Falló el worker del video'));
  }

  /** `null` si no hay workers o WebCodecs, o si el video no se puede decodificar así. */
  static async open(url: string, createWorker: (() => WorkerLike) | null = null): Promise<WorkerVideoFrameSource | null> {
    if (!createWorker && (typeof Worker === 'undefined' || typeof VideoDecoder === 'undefined')) return null;
    const worker =
      createWorker?.() ??
      (new Worker(new URL('./webcodecs-frame.worker', import.meta.url), { type: 'module', name: 'video-webcodecs' }) as unknown as WorkerLike);
    const reply = await new Promise<FrameWorkerReply>((resolve) => {
      const timer = setTimeout(() => resolve({ type: 'unsupported', message: 'El worker del video no respondió' }), OpenTimeoutMs);
      worker.onmessage = (event) => {
        clearTimeout(timer);
        resolve(event.data);
      };
      worker.onerror = (event) => {
        clearTimeout(timer);
        resolve({ type: 'unsupported', message: event.message || 'No se pudo iniciar el worker del video' });
      };
      worker.postMessage({ type: 'open', url });
    });
    if (reply.type !== 'opened') {
      worker.terminate();
      if (reply.type === 'unsupported') console.info('Video sin WebCodecs:', reply.message);
      return null;
    }
    return new WorkerVideoFrameSource(worker, reply.width, reply.height, reply.codec);
  }

  frameAt(seconds: number): Promise<VideoFrame> {
    if (this._closed) return Promise.reject(new Error('La fuente de cuadros está cerrada'));
    const id = this._nextId++;
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject });
      this._worker.postMessage({ type: 'frameAt', id, seconds });
    });
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    this._failAll(new Error('La fuente de cuadros está cerrada'));
    try {
      this._worker.postMessage({ type: 'close' });
    } finally {
      this._worker.terminate();
    }
  }

  private _failAll(error: Error): void {
    for (const pending of this._pending.values()) pending.reject(error);
    this._pending.clear();
  }
}
