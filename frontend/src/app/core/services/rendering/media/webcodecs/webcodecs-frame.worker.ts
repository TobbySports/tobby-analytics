import { WebCodecsFrameSource } from './webcodecs-frame-source';
import type { FrameWorkerReply, FrameWorkerRequest } from './worker-frame-source';

/**
 * Lee y decodifica el video fuera del hilo principal (como la referencia, que decodifica
 * aparte): ahí el dibujo y la interfaz no lo frenan. Los cuadros se pasan sin copiarse.
 */
const scope = self as unknown as {
  postMessage(message: FrameWorkerReply, transfer?: Transferable[]): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<FrameWorkerRequest>) => void): void;
  close(): void;
};

let source: WebCodecsFrameSource | null = null;
let chain: Promise<void> = Promise.resolve();

scope.addEventListener('message', (event) => {
  const message = event.data;
  if (message.type === 'open') {
    WebCodecsFrameSource.open(message.url)
      .then((opened) => {
        source = opened;
        scope.postMessage(opened ? { type: 'opened', width: opened.width, height: opened.height, codec: opened.codec } : { type: 'unsupported', message: 'El navegador no decodifica este video' });
      })
      .catch((error: unknown) => scope.postMessage({ type: 'unsupported', message: error instanceof Error ? error.message : String(error) }));
  } else if (message.type === 'frameAt') {
    // De a un pedido (la fuente decodifica por delante entre pedidos).
    chain = chain.then(async () => {
      try {
        if (!source) throw new Error('La fuente de cuadros no está abierta');
        const frame = (await source.frameAt(message.seconds)) as unknown as VideoFrame;
        scope.postMessage({ type: 'frame', id: message.id, frame }, [frame as unknown as Transferable]);
      } catch (error) {
        scope.postMessage({ type: 'error', id: message.id, message: error instanceof Error ? error.message : String(error) });
      }
    });
  } else if (message.type === 'close') {
    source?.close();
    source = null;
    scope.close();
  }
});
