import { WebCodecsFrameSource } from '../rendering/media/webcodecs/webcodecs-frame-source';
import { renderTimelineFrames, type FrameRenderOptions } from './export-frame-renderer';

/** Experimento 720p. El consumidor recibe H.264 Annex B en orden, sin B-frames. */
export async function encodeClip(options: Pick<FrameRenderOptions, 'workspaceTimeline' | 'annotations' |
    'playerPositions' | 'fieldCalibration' | 'getUnits' | 'width' | 'height' | 'fps' | 'resolveFileUrl' | 'isCanceled'>,
    write: (bytes: Uint8Array) => void) {
  const { width, height, fps } = options;
  if (width !== 1280 || height !== 720 || !(fps > 0 && fps <= 60)) throw new Error('Se requiere 720p hasta 60 fps');
  const config: VideoEncoderConfig = {
    codec: 'avc1.4d4020', width, height, framerate: fps,
    bitrate: Math.round(width * height * fps * 6.5 * 0.025),
    hardwareAcceleration: 'prefer-hardware', latencyMode: 'realtime', bitrateMode: 'constant', avc: { format: 'annexb' },
  };
  if (!(await VideoEncoder.isConfigSupported(config)).supported) throw new Error('Sin H.264 acelerado');
  const pts = (i: number) => Math.round(i * 1e6 / fps);
  let failure: unknown;
  let count = 0;
  const encoder = new VideoEncoder({
    error: e => { failure = e; },
    output: chunk => {
      try {
        if (chunk.timestamp !== pts(count)) throw new Error('Cuadro fuera de orden: ' + count);
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        write(bytes);
        count++;
      } catch (e) { failure ??= e; }
    },
  });
  try {
    encoder.configure(config);
    const total = await renderTimelineFrames({
      ...options,
      openWebCodecsSource: async url => {
        const source = await WebCodecsFrameSource.open(url);
        if (!source) throw new Error('Sin decodificador');
        return { frameAt: async t => await source.frameAt(t) as VideoFrame, close: () => source.close() };
      },
      sendFrame: async () => { throw new Error('No se admiten píxeles por CPU'); },
      encodeCanvas: async (canvas, i) => {
        if (failure) throw failure;
        // flush obliga al codificador a iniciar otro GOP. Esperar espacio
        // mantiene la predicción entre cuadros y acota las superficies vivas.
        if (encoder.encodeQueueSize >= 4) {
          await new Promise<void>((resolve, reject) => {
            const timeout = setTimeout(() => {
              encoder.ondequeue = null;
              reject(new Error('El codificador no liberó la cola'));
            }, 10000);
            encoder.ondequeue = () => {
              if (encoder.encodeQueueSize >= 4) return;
              clearTimeout(timeout);
              encoder.ondequeue = null;
              resolve();
            };
          });
        }
        if (failure) throw failure;
        const frame = new VideoFrame(canvas, { timestamp: pts(i), duration: pts(i + 1) - pts(i) });
        try { encoder.encode(frame, { keyFrame: i % Math.round(fps * 2) === 0 }); }
        finally { frame.close(); }
      },
    });
    await encoder.flush();
    if (failure) throw failure;
    if (options.isCanceled() || count !== total) throw new Error('Exportación incompleta: ' + count + '/' + total);
    return count;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
}
