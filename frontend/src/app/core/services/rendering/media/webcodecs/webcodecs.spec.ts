import { describe, expect, it } from 'vitest';
import { HttpRangeReader, MemoryByteReader } from './byte-reader';
import { MatroskaDemuxer, readElement } from './matroska-demuxer';
import { avcCodecString, hevcCodecString, vp9CodecStringFromFrame } from './video-demuxer';
import { WebCodecsFrameSource, type DecoderLike, type FrameLike, type FrameSourceDeps } from './webcodecs-frame-source';
import type { EncodedVideoPacket, VideoDemuxer } from './video-demuxer';

// --- EBML para armar un MKV chico en la prueba ---
function vint(value: number): number[] {
  for (let length = 1; length <= 8; length++) {
    if (value < 2 ** (7 * length) - 1) {
      const bytes: number[] = [];
      let v = value;
      for (let i = 0; i < length; i++) {
        bytes.unshift(v & 0xff);
        v = Math.floor(v / 256);
      }
      bytes[0] |= 0x80 >> (length - 1);
      return bytes;
    }
  }
  throw new Error('muy grande');
}
function idBytes(id: number): number[] {
  const out: number[] = [];
  let v = id;
  while (v > 0) {
    out.unshift(v & 0xff);
    v = Math.floor(v / 256);
  }
  return out;
}
const el = (id: number, data: number[]) => [...idBytes(id), ...vint(data.length), ...data];
const uint = (value: number, bytes = 4) => Array.from({ length: bytes }, (_, i) => Math.floor(value / 256 ** (bytes - 1 - i)) & 0xff);
const text = (s: string) => [...new TextEncoder().encode(s)];
/** Un SimpleBlock de la pista 1 con su tiempo relativo y un byte de datos (marca de VP9 perfil 0). */
const block = (relative: number, key: boolean, payload: number) => el(0xa3, [0x81, (relative >> 8) & 0xff, relative & 0xff, key ? 0x80 : 0, 0x82, payload]);

/** MKV de 2 clusters (0 y 1 s) con 50 cuadros de 20 ms cada uno; Cues apunta a los dos. */
function tinyMkv(): Uint8Array {
  const ebml = el(0x1a45dfa3, el(0x4282, text('webm')));
  const info = el(0x1549a966, el(0x2ad7b1, uint(1_000_000, 3)));
  const tracks = el(0x1654ae6b, el(0xae, [...el(0xd7, [1]), ...el(0x83, [1]), ...el(0x86, text('V_VP9')), ...el(0xe0, [...el(0xb0, uint(64, 2)), ...el(0xba, uint(36, 2))])]));
  const cluster = (time: number, first: number) =>
    el(0x1f43b675, [...el(0xe7, uint(time, 2)), ...Array.from({ length: 50 }, (_, i) => block(i * 20, i === 0, first + i)).flat()]);
  const c0 = cluster(0, 0);
  const c1 = cluster(1000, 50);
  // Posiciones relativas al inicio de los datos del segmento.
  const head = [...info, ...tracks];
  const cuesFor = (c1Pos: number) =>
    el(0x1c53bb6b, [
      ...el(0xbb, [...el(0xb3, [0]), ...el(0xb7, [...el(0xf7, [1]), ...el(0xf1, uint(head.length, 4))])]),
      ...el(0xbb, [...el(0xb3, uint(1000, 2)), ...el(0xb7, [...el(0xf7, [1]), ...el(0xf1, uint(c1Pos, 4))])]),
    ]);
  const c1Pos = head.length + c0.length;
  const cues = cuesFor(c1Pos);
  const segmentData = [...head, ...c0, ...c1, ...cues];
  // SeekHead al principio para que encuentre los Cues al final.
  const seek = (id: number, pos: number) => el(0x4dbb, [...el(0x53ab, idBytes(id)), ...el(0x53ac, uint(pos, 4))]);
  const seekHeadFor = (shift: number) => el(0x114d9b74, [...seek(0x1c53bb6b, head.length + c0.length + c1.length + shift)]);
  const shift = seekHeadFor(0).length;
  const withSeek = [...seekHeadFor(shift), ...segmentData];
  // Con el SeekHead delante todo se corre: se rearman los Cues con las posiciones corridas.
  const fixedCues = el(0x1c53bb6b, [
    ...el(0xbb, [...el(0xb3, [0]), ...el(0xb7, [...el(0xf7, [1]), ...el(0xf1, uint(shift + head.length, 4))])]),
    ...el(0xbb, [...el(0xb3, uint(1000, 2)), ...el(0xb7, [...el(0xf7, [1]), ...el(0xf1, uint(shift + c1Pos, 4))])]),
  ]);
  const body = [...seekHeadFor(shift), ...head, ...c0, ...c1, ...fixedCues];
  expect(withSeek.length).toBe(body.length);
  return new Uint8Array([...ebml, ...el(0x18538067, body)]);
}

describe('lectura por tramos', () => {
  it('completa las respuestas cortas (el protocolo de Tauri corta en 1000 × 1024 bytes)', async () => {
    const file = new Uint8Array(2_000_000).map((_, i) => i % 251);
    const fetchFn = async (_url: string, init: { headers: Record<string, string> }) => {
      const [from, to] = init.headers['Range'].replace('bytes=', '').split('-').map(Number);
      const end = Math.min(to, from + 1000 * 1024 - 1, file.length - 1);
      const body = file.slice(from, end + 1);
      return { status: 206, headers: { get: (n: string) => (n === 'content-range' ? `bytes ${from}-${end}/${file.length}` : null) }, arrayBuffer: async () => body.buffer };
    };
    const reader = await HttpRangeReader.open('asset://x', fetchFn);
    expect(reader.size).toBe(file.length);
    const part = await reader.read(500_000, 1_200_000);
    expect(part.length).toBe(1_200_000);
    expect(Array.from(part.subarray(0, 5))).toEqual(Array.from(file.subarray(500_000, 500_005)));
    expect(part.every((v, i) => v === file[500_000 + i])).toBe(true);
  });
});

describe('Matroska', () => {
  it('lee cabeceras EBML con tamaño desconocido', () => {
    expect(readElement(new Uint8Array([0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), 0)).toMatchObject({ id: 0x1f43b675, size: -1 });
    expect(readElement(new Uint8Array([0xa3, 0x84, 1, 2, 3, 4]), 0)).toEqual({ id: 0xa3, size: 4, dataStart: 2, dataEnd: 6 });
  });

  it('encuentra pista, códec e índice, y entrega desde el cuadro clave anterior', async () => {
    const demuxer = await MatroskaDemuxer.open(new MemoryByteReader(tinyMkv()));
    expect(demuxer.codec).toBe('vp09.00.10.08');
    expect([demuxer.width, demuxer.height]).toEqual([64, 36]);
    const packets: EncodedVideoPacket[] = [];
    for await (const p of demuxer.packetsFrom(1_500_000)) packets.push(p);
    // Desde el cuadro clave de 1 s, todos seguidos hasta el final.
    expect(packets[0]).toMatchObject({ timestampUs: 1_000_000, key: true });
    expect(packets.length).toBe(50);
    expect(packets.at(-1)!.timestampUs).toBe(1_980_000);
    const all: number[] = [];
    for await (const p of demuxer.packetsFrom(0)) all.push(p.timestampUs);
    expect(all.length).toBe(100);
    expect(all.every((t, i) => t === i * 20_000)).toBe(true);
  });
});

describe('textos de códec', () => {
  it('H.264, HEVC y VP9', () => {
    expect(avcCodecString(new Uint8Array([1, 0x64, 0x00, 0x28]))).toBe('avc1.640028');
    // Main, nivel 120 (4.0), compatibilidad con Main (bit 1 → 0x6 invertido), restricción 0x90.
    const hvcC = new Uint8Array([1, 0x01, 0x60, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 120]);
    expect(hevcCodecString(hvcC)).toBe('hvc1.1.6.L120.90');
    expect(vp9CodecStringFromFrame(new Uint8Array([0x82]))).toBe('vp09.00.10.08');
    expect(vp9CodecStringFromFrame(new Uint8Array([0xa2]))).toBe('vp09.02.10.10');
  });
});

// --- Fuente de cuadros con un decodificador simulado ---
class FakeFrame implements FrameLike {
  closed = false;
  constructor(readonly timestamp: number, private readonly _live: Set<FakeFrame>) {
    _live.add(this);
  }
  clone(): FrameLike {
    return new FakeFrame(this.timestamp, this._live);
  }
  close(): void {
    this.closed = true;
    this._live.delete(this);
  }
}

/** Decodificador que saca cada cuadro al rato y se traba si hay más de `pool` cuadros sin cerrar. */
function fakeDeps(pool: number, live: Set<FakeFrame>, restarts: { n: number }): FrameSourceDeps {
  return {
    isConfigSupported: async () => true,
    createChunk: (p) => ({ timestamp: p.timestampUs }) as unknown as EncodedVideoChunk,
    createDecoder: ({ output }) => {
      restarts.n++;
      const pending: number[] = [];
      let state = 'unconfigured';
      const tick = () => {
        while (pending.length && live.size < pool) output(new FakeFrame(pending.shift()!, live));
        if (pending.length) setTimeout(tick, 2);
      };
      const decoder: DecoderLike = {
        get state() {
          return state;
        },
        get decodeQueueSize() {
          return pending.length;
        },
        configure: () => (state = 'configured'),
        decode: (chunk) => {
          pending.push((chunk as unknown as { timestamp: number }).timestamp);
          setTimeout(tick, 1);
        },
        flush: async () => {
          while (pending.length) await new Promise((r) => setTimeout(r, 2));
        },
        reset: () => pending.splice(0),
        close: () => {
          state = 'closed';
          pending.splice(0);
        },
      };
      return decoder;
    },
  };
}

/** 10 s a 50 cps, cuadro clave cada 2 s. */
const demuxer: VideoDemuxer = {
  codec: 'vp8',
  description: null,
  width: 64,
  height: 36,
  durationUs: 10_000_000,
  async *packetsFrom(timeUs: number) {
    const keyEvery = 100;
    let index = Math.floor(Math.floor(timeUs / 20_000) / keyEvery) * keyEvery;
    for (; index < 500; index++) yield { timestampUs: index * 20_000, key: index % keyEvery === 0, data: new Uint8Array(1) };
  },
};

describe('fuente de cuadros WebCodecs', () => {
  it('da el cuadro exacto hacia adelante, en pausa y al saltar atrás', async () => {
    const live = new Set<FakeFrame>();
    const restarts = { n: 0 };
    const source = (await WebCodecsFrameSource.fromDemuxer(demuxer, fakeDeps(16, live, restarts)))!;
    const at = async (s: number) => {
      const f = await source.frameAt(s);
      const t = f.timestamp;
      f.close();
      return t;
    };
    expect(await at(1.0)).toBe(1_000_000);
    expect(await at(1.03)).toBe(1_020_000);
    for (let i = 0; i < 30; i++) expect(await at(1.04 + i * 0.02)).toBe(1_040_000 + i * 20_000);
    expect(await at(1.6)).toBe(1_600_000);
    expect(await at(1.6)).toBe(1_600_000);
    // Unos milisegundos atrás dentro del mismo cuadro (el reloj se corrige) no vuelve al cuadro clave.
    const before = restarts.n;
    expect(await at(1.615)).toBe(1_600_000);
    expect(await at(1.607)).toBe(1_600_000);
    expect(restarts.n).toBe(before);
    // Atrás de verdad: vuelve al cuadro clave y llega exacto.
    expect(await at(0.5)).toBe(500_000);
    source.close();
    expect(live.size).toBe(0);
  });

  it('no se traba al pedir más adelante que lo ya decodificado (cuadros viejos ocupando el decodificador)', async () => {
    const live = new Set<FakeFrame>();
    const source = (await WebCodecsFrameSource.fromDemuxer(demuxer, fakeDeps(8, live, { n: 0 })))!;
    const first = await source.frameAt(2.0);
    first.close();
    // Deja que decodifique por delante y pide 2,5 s después (dentro de la ventana de corrido).
    await new Promise((r) => setTimeout(r, 50));
    const later = await Promise.race([source.frameAt(4.5), new Promise<null>((r) => setTimeout(() => r(null), 3000))]);
    expect(later?.timestamp).toBe(4_500_000);
    later?.close();
    source.close();
  });
});
