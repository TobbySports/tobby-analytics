import type { ByteReader } from './byte-reader';
import { av1CodecString, avcCodecString, hevcCodecString, vp9CodecStringFromVpcC, type EncodedVideoPacket, type VideoDemuxer } from './video-demuxer';

interface Box {
  type: string;
  /** Posición de los datos (después de la cabecera) y fin, dentro del buffer. */
  start: number;
  end: number;
}

function readBox(buf: Uint8Array, view: DataView, pos: number, limit: number): Box | null {
  if (pos + 8 > limit) return null;
  let size = view.getUint32(pos);
  const type = String.fromCharCode(buf[pos + 4], buf[pos + 5], buf[pos + 6], buf[pos + 7]);
  let header = 8;
  if (size === 1) {
    if (pos + 16 > limit) return null;
    size = Number(view.getBigUint64(pos + 8));
    header = 16;
  } else if (size === 0) {
    size = limit - pos;
  }
  if (size < header || pos + size > limit) return null;
  return { type, start: pos + header, end: pos + size };
}

function* boxes(buf: Uint8Array, view: DataView, start: number, end: number): Generator<Box> {
  let pos = start;
  while (pos < end) {
    const box = readBox(buf, view, pos, end);
    if (!box) return;
    yield box;
    pos = box.end;
  }
}

function find(buf: Uint8Array, view: DataView, parent: { start: number; end: number }, ...path: string[]): Box | null {
  let current: { start: number; end: number } | null = parent;
  let found: Box | null = null;
  for (const type of path) {
    found = null;
    for (const box of boxes(buf, view, current!.start, current!.end)) {
      if (box.type === type) {
        found = box;
        break;
      }
    }
    if (!found) return null;
    current = found;
  }
  return found;
}

/** Tabla de cuadros del video, en orden de decodificación. */
interface SampleTable {
  offsets: Float64Array;
  sizes: Uint32Array;
  /** Tiempo de presentación en microsegundos (ya con la lista de edición). */
  pts: Float64Array;
  key: Uint8Array;
}

/**
 * Lee el video de un MP4/MOV con el índice completo en `moov` (no fragmentado). Los
 * cuadros se leen por tramos a pedido.
 */
export class Mp4Demuxer implements VideoDemuxer {
  private constructor(
    private readonly _reader: ByteReader,
    private readonly _samples: SampleTable,
    readonly codec: string,
    readonly description: Uint8Array | null,
    readonly width: number,
    readonly height: number,
    readonly durationUs: number,
  ) {}

  static async open(reader: ByteReader): Promise<Mp4Demuxer> {
    // Las cajas de primer nivel: el `moov` puede estar al final (después del `mdat`).
    let pos = 0;
    let moov: Uint8Array | null = null;
    while (pos < reader.size) {
      const header = await reader.read(pos, 16);
      const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
      if (header.length < 8) break;
      let size = view.getUint32(0);
      const type = String.fromCharCode(header[4], header[5], header[6], header[7]);
      let headerSize = 8;
      if (size === 1) {
        size = Number(view.getBigUint64(8));
        headerSize = 16;
      } else if (size === 0) {
        size = reader.size - pos;
      }
      if (size < headerSize) break;
      if (type === 'moov') {
        moov = await reader.read(pos + headerSize, size - headerSize);
        break;
      }
      if (type === 'moof') throw new Error('MP4 fragmentado no soportado');
      pos += size;
    }
    if (!moov) throw new Error('MP4 sin índice (moov)');
    const view = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
    const all = { start: 0, end: moov.length };
    for (const trak of boxes(moov, view, all.start, all.end)) {
      if (trak.type !== 'trak') continue;
      const hdlr = find(moov, view, trak, 'mdia', 'hdlr');
      if (!hdlr || String.fromCharCode(...moov.subarray(hdlr.start + 8, hdlr.start + 12)) !== 'vide') continue;
      return Mp4Demuxer._fromTrack(reader, moov, view, trak);
    }
    throw new Error('MP4 sin pista de video');
  }

  private static _fromTrack(reader: ByteReader, buf: Uint8Array, view: DataView, trak: Box): Mp4Demuxer {
    const mdhd = find(buf, view, trak, 'mdia', 'mdhd');
    const stbl = find(buf, view, trak, 'mdia', 'minf', 'stbl');
    if (!mdhd || !stbl) throw new Error('MP4 con pista de video incompleta');
    const version = buf[mdhd.start];
    const timescale = version === 1 ? view.getUint32(mdhd.start + 20) : view.getUint32(mdhd.start + 12);
    const mediaDuration = version === 1 ? Number(view.getBigUint64(mdhd.start + 24)) : view.getUint32(mdhd.start + 16);

    // Códec y descripción desde la primera entrada de stsd.
    const stsd = find(buf, view, stbl, 'stsd');
    if (!stsd) throw new Error('MP4 sin stsd');
    const entry = readBox(buf, view, stsd.start + 8, stsd.end);
    if (!entry) throw new Error('MP4 con stsd vacío');
    const width = view.getUint16(entry.start + 24);
    const height = view.getUint16(entry.start + 26);
    // VisualSampleEntry ocupa 78 bytes antes de sus cajas hijas.
    const config = (type: string) => find(buf, view, { start: entry.start + 78, end: entry.end }, type);
    let codec: string;
    let description: Uint8Array | null = null;
    switch (entry.type) {
      case 'avc1':
      case 'avc3': {
        const avcC = config('avcC');
        if (!avcC) throw new Error('H.264 sin avcC');
        description = buf.slice(avcC.start, avcC.end);
        codec = avcCodecString(description);
        break;
      }
      case 'hvc1':
      case 'hev1': {
        const hvcC = config('hvcC');
        if (!hvcC) throw new Error('HEVC sin hvcC');
        description = buf.slice(hvcC.start, hvcC.end);
        codec = hevcCodecString(description, entry.type);
        break;
      }
      case 'vp09': {
        const vpcC = config('vpcC');
        codec = vpcC ? vp9CodecStringFromVpcC(buf.subarray(vpcC.start, vpcC.end)) : 'vp09.00.10.08';
        break;
      }
      case 'av01': {
        const av1C = config('av1C');
        if (!av1C) throw new Error('AV1 sin av1C');
        description = buf.slice(av1C.start, av1C.end);
        codec = av1CodecString(description);
        break;
      }
      default:
        throw new Error(`Códec de MP4 no soportado: ${entry.type}`);
    }

    // Tabla de cuadros: tamaños, posiciones (por trozos), tiempos y cuadros clave.
    const stsz = find(buf, view, stbl, 'stsz');
    const stco = find(buf, view, stbl, 'stco') ?? find(buf, view, stbl, 'co64');
    const stsc = find(buf, view, stbl, 'stsc');
    const stts = find(buf, view, stbl, 'stts');
    if (!stsz || !stco || !stsc || !stts) throw new Error('MP4 con tabla de cuadros incompleta');
    const uniform = view.getUint32(stsz.start + 4);
    const count = view.getUint32(stsz.start + 8);
    const sizes = new Uint32Array(count);
    for (let i = 0; i < count; i++) sizes[i] = uniform || view.getUint32(stsz.start + 12 + i * 4);

    const is64 = stco.type === 'co64';
    const chunkCount = view.getUint32(stco.start + 4);
    const chunkOffset = (i: number) => (is64 ? Number(view.getBigUint64(stco.start + 8 + i * 8)) : view.getUint32(stco.start + 8 + i * 4));
    const offsets = new Float64Array(count);
    const stscCount = view.getUint32(stsc.start + 4);
    let sample = 0;
    for (let e = 0; e < stscCount; e++) {
      const firstChunk = view.getUint32(stsc.start + 8 + e * 12) - 1;
      const perChunk = view.getUint32(stsc.start + 12 + e * 12);
      const nextFirst = e + 1 < stscCount ? view.getUint32(stsc.start + 8 + (e + 1) * 12) - 1 : chunkCount;
      for (let chunk = firstChunk; chunk < nextFirst && sample < count; chunk++) {
        let offset = chunkOffset(chunk);
        for (let k = 0; k < perChunk && sample < count; k++) {
          offsets[sample] = offset;
          offset += sizes[sample];
          sample++;
        }
      }
    }

    const dts = new Float64Array(count);
    let t = 0;
    let s = 0;
    const sttsCount = view.getUint32(stts.start + 4);
    for (let e = 0; e < sttsCount && s < count; e++) {
      const n = view.getUint32(stts.start + 8 + e * 8);
      const delta = view.getUint32(stts.start + 12 + e * 8);
      for (let k = 0; k < n && s < count; k++, s++) {
        dts[s] = t;
        t += delta;
      }
    }
    const pts = new Float64Array(dts);
    const ctts = find(buf, view, stbl, 'ctts');
    if (ctts) {
      const signed = buf[ctts.start] === 1;
      const cttsCount = view.getUint32(ctts.start + 4);
      s = 0;
      for (let e = 0; e < cttsCount && s < count; e++) {
        const n = view.getUint32(ctts.start + 8 + e * 8);
        const offset = signed ? view.getInt32(ctts.start + 12 + e * 8) : view.getUint32(ctts.start + 12 + e * 8);
        for (let k = 0; k < n && s < count; k++, s++) pts[s] += offset;
      }
    }
    // Lista de edición simple: el corrimiento del primer tramo (típico con cuadros B).
    let shift = 0;
    const elst = find(buf, view, trak, 'edts', 'elst');
    if (elst) {
      const elstVersion = buf[elst.start];
      const entries = view.getUint32(elst.start + 4);
      for (let e = 0; e < entries; e++) {
        const base = elst.start + 8 + e * (elstVersion === 1 ? 20 : 12);
        const mediaTime = elstVersion === 1 ? Number(view.getBigInt64(base + 8)) : view.getInt32(base + 4);
        if (mediaTime >= 0) {
          shift = mediaTime;
          break;
        }
      }
    }
    let minPts = Infinity;
    for (let i = 0; i < count; i++) minPts = Math.min(minPts, pts[i]);
    const zero = shift || (Number.isFinite(minPts) ? minPts : 0);
    const ptsUs = new Float64Array(count);
    for (let i = 0; i < count; i++) ptsUs[i] = ((pts[i] - zero) * 1_000_000) / timescale;

    const key = new Uint8Array(count);
    const stss = find(buf, view, stbl, 'stss');
    if (stss) {
      const n = view.getUint32(stss.start + 4);
      for (let i = 0; i < n; i++) {
        const index = view.getUint32(stss.start + 8 + i * 4) - 1;
        if (index >= 0 && index < count) key[index] = 1;
      }
    } else {
      key.fill(1);
    }
    const durationUs = timescale > 0 ? (mediaDuration * 1_000_000) / timescale : 0;
    return new Mp4Demuxer(reader, { offsets, sizes, pts: ptsUs, key }, codec, description, width, height, durationUs);
  }

  async *packetsFrom(timeUs: number): AsyncIterableIterator<EncodedVideoPacket> {
    const { offsets, sizes, pts, key } = this._samples;
    const count = sizes.length;
    // El último cuadro clave que se presenta en o antes del tiempo pedido.
    let start = 0;
    for (let i = 0; i < count; i++) {
      if (key[i] && pts[i] <= timeUs + 1) start = i;
      else if (key[i] && pts[i] > timeUs + 1) break;
    }
    for (let i = start; i < count; i++) {
      const data = await this._reader.read(offsets[i], sizes[i]);
      yield { timestampUs: pts[i], key: key[i] === 1, data: data.slice() };
    }
  }
}
