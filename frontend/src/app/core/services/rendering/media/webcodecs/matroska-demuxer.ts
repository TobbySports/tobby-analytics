import type { ByteReader } from './byte-reader';
import { av1CodecString, avcCodecString, hevcCodecString, vp9CodecStringFromFrame, type EncodedVideoPacket, type VideoDemuxer } from './video-demuxer';
import { trimEndChars } from '../../../../utils/trim-chars.utils';

/** IDs de Matroska/WebM que se usan (con los bits de marca, como se escriben). */
const Id = {
  Ebml: 0x1a45dfa3,
  Segment: 0x18538067,
  SeekHead: 0x114d9b74,
  Seek: 0x4dbb,
  SeekId: 0x53ab,
  SeekPosition: 0x53ac,
  Info: 0x1549a966,
  TimecodeScale: 0x2ad7b1,
  Duration: 0x4489,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackType: 0x83,
  CodecId: 0x86,
  CodecPrivate: 0x63a2,
  ContentEncodings: 0x6d80,
  Video: 0xe0,
  PixelWidth: 0xb0,
  PixelHeight: 0xba,
  Cues: 0x1c53bb6b,
  CuePoint: 0xbb,
  CueTime: 0xb3,
  CueTrackPositions: 0xb7,
  CueTrack: 0xf7,
  CueClusterPosition: 0xf1,
  Cluster: 0x1f43b675,
  Timecode: 0xe7,
  SimpleBlock: 0xa3,
  BlockGroup: 0xa0,
  Block: 0xa1,
  ReferenceBlock: 0xfb,
} as const;

/** Una cabecera de elemento EBML dentro de un buffer. */
export interface EbmlElement {
  id: number;
  /** Tamaño de los datos (-1 = desconocido). */
  size: number;
  dataStart: number;
  dataEnd: number;
}

function vintLength(first: number): number {
  for (let i = 0; i < 8; i++) if (first & (0x80 >> i)) return i + 1;
  return 0;
}

/** Lee un elemento EBML en `pos`; `null` si la cabecera no entra en el buffer. */
export function readElement(buf: Uint8Array, pos: number): EbmlElement | null {
  if (pos >= buf.length) return null;
  const idLength = vintLength(buf[pos]);
  if (!idLength || idLength > 4 || pos + idLength >= buf.length) return null;
  let id = 0;
  for (let i = 0; i < idLength; i++) id = id * 256 + buf[pos + i];
  const sizePos = pos + idLength;
  const sizeLength = vintLength(buf[sizePos]);
  if (!sizeLength || sizePos + sizeLength > buf.length) return null;
  let size = buf[sizePos] & (0xff >> sizeLength);
  let allOnes = size === 0xff >> sizeLength;
  for (let i = 1; i < sizeLength; i++) {
    const byte = buf[sizePos + i];
    allOnes &&= byte === 0xff;
    size = size * 256 + byte;
  }
  const dataStart = sizePos + sizeLength;
  if (allOnes) return { id, size: -1, dataStart, dataEnd: -1 };
  return { id, size, dataStart, dataEnd: dataStart + size };
}

function readUint(buf: Uint8Array, start: number, end: number): number {
  let value = 0;
  for (let i = start; i < end; i++) value = value * 256 + buf[i];
  return value;
}

function readFloat(buf: Uint8Array, start: number, end: number): number {
  const view = new DataView(buf.buffer, buf.byteOffset + start, end - start);
  return end - start === 4 ? view.getFloat32(0) : end - start === 8 ? view.getFloat64(0) : 0;
}

/** Hijos de un elemento (sin bajar más). */
function* children(buf: Uint8Array, start: number, end: number): Generator<EbmlElement> {
  let pos = start;
  while (pos < end) {
    const element = readElement(buf, pos);
    if (!element || element.size < 0 || element.dataEnd > buf.length) return;
    yield element;
    pos = element.dataEnd;
  }
}

interface CuePoint {
  /** En microsegundos desde el inicio del archivo. */
  timeUs: number;
  /** Posición absoluta del cluster. */
  clusterPosition: number;
}

interface VideoTrack {
  number: number;
  codecId: string;
  codecPrivate: Uint8Array | null;
  width: number;
  height: number;
}

/** Bloque de video dentro de un cluster (sin las de otras pistas). */
interface ClusterBlock {
  /** En unidades de `TimecodeScale`, absoluto. */
  timecode: number;
  key: boolean;
  data: Uint8Array;
}

/**
 * Lee el video de un MKV/WebM: pistas, índice de cuadros clave (`Cues`) y los clusters
 * a pedido. No soporta bloques con lacing, compresión de contenido ni archivos sin
 * `Cues` (en vivo): en esos casos falla y se usa el camino de siempre.
 */
export class MatroskaDemuxer implements VideoDemuxer {
  private constructor(
    private readonly _reader: ByteReader,
    private readonly _track: VideoTrack,
    private readonly _scaleNs: number,
    private readonly _cues: readonly CuePoint[],
    private readonly _segmentEnd: number,
    private readonly _startTimecode: number,
    readonly codec: string,
    readonly durationUs: number,
  ) {}

  get description(): Uint8Array | null {
    return this._track.codecId === 'V_VP9' || this._track.codecId === 'V_VP8' ? null : this._track.codecPrivate;
  }
  get width(): number {
    return this._track.width;
  }
  get height(): number {
    return this._track.height;
  }

  static async open(reader: ByteReader): Promise<MatroskaDemuxer> {
    const head = await reader.read(0, Math.min(reader.size, 512 * 1024));
    const ebml = readElement(head, 0);
    if (!ebml || ebml.id !== Id.Ebml) throw new Error('No es un archivo Matroska/WebM');
    const segment = readElement(head, ebml.dataEnd);
    if (!segment || segment.id !== Id.Segment) throw new Error('Matroska sin segmento');
    const segmentStart = segment.dataStart;
    const segmentEnd = segment.size < 0 ? reader.size : Math.min(reader.size, segment.dataEnd);

    // Elementos de primer nivel: lo que entra en la cabecera, y el resto por el SeekHead.
    const positions = new Map<number, number>();
    let pos = segmentStart;
    while (pos < head.length) {
      const element = readElement(head, pos);
      if (!element) break;
      if (!positions.has(element.id)) positions.set(element.id, pos);
      if (element.id === Id.Cluster || element.size < 0) break;
      if (element.id === Id.SeekHead && element.dataEnd <= head.length) {
        for (const seek of children(head, element.dataStart, element.dataEnd)) {
          if (seek.id !== Id.Seek) continue;
          let id = 0;
          let at = -1;
          for (const field of children(head, seek.dataStart, seek.dataEnd)) {
            if (field.id === Id.SeekId) id = readUint(head, field.dataStart, field.dataEnd);
            if (field.id === Id.SeekPosition) at = readUint(head, field.dataStart, field.dataEnd);
          }
          if (id && at >= 0 && !positions.has(id)) positions.set(id, segmentStart + at);
        }
      }
      pos = element.dataEnd;
    }

    const readTop = async (id: number): Promise<Uint8Array | null> => {
      const at = positions.get(id);
      if (at === undefined) return null;
      const header = await reader.read(at, 16);
      const element = readElement(header, 0);
      if (!element || element.id !== id || element.size < 0) return null;
      return reader.read(at + element.dataStart, element.size);
    };

    const info = await readTop(Id.Info);
    let scaleNs = 1_000_000;
    let duration = 0;
    if (info) {
      for (const field of children(info, 0, info.length)) {
        if (field.id === Id.TimecodeScale) scaleNs = readUint(info, field.dataStart, field.dataEnd) || scaleNs;
        if (field.id === Id.Duration) duration = readFloat(info, field.dataStart, field.dataEnd);
      }
    }

    const tracks = await readTop(Id.Tracks);
    if (!tracks) throw new Error('Matroska sin pistas');
    let track: VideoTrack | null = null;
    for (const entry of children(tracks, 0, tracks.length)) {
      if (entry.id !== Id.TrackEntry) continue;
      const t: VideoTrack & { type: number; encoded: boolean } = { number: 0, type: 0, codecId: '', codecPrivate: null, width: 0, height: 0, encoded: false };
      for (const field of children(tracks, entry.dataStart, entry.dataEnd)) {
        if (field.id === Id.TrackNumber) t.number = readUint(tracks, field.dataStart, field.dataEnd);
        else if (field.id === Id.TrackType) t.type = readUint(tracks, field.dataStart, field.dataEnd);
        else if (field.id === Id.CodecId) t.codecId = trimEndChars(new TextDecoder().decode(tracks.subarray(field.dataStart, field.dataEnd)), '\0');
        else if (field.id === Id.CodecPrivate) t.codecPrivate = tracks.slice(field.dataStart, field.dataEnd);
        else if (field.id === Id.ContentEncodings) t.encoded = true;
        else if (field.id === Id.Video) {
          for (const v of children(tracks, field.dataStart, field.dataEnd)) {
            if (v.id === Id.PixelWidth) t.width = readUint(tracks, v.dataStart, v.dataEnd);
            if (v.id === Id.PixelHeight) t.height = readUint(tracks, v.dataStart, v.dataEnd);
          }
        }
      }
      if (t.type === 1) {
        if (t.encoded) throw new Error('Video de Matroska con compresión de contenido');
        track = t;
        break;
      }
    }
    if (!track) throw new Error('Matroska sin pista de video');

    const cuesData = await readTop(Id.Cues);
    if (!cuesData) throw new Error('Matroska sin índice de cuadros clave (Cues)');
    const raw: { time: number; cluster: number }[] = [];
    for (const point of children(cuesData, 0, cuesData.length)) {
      if (point.id !== Id.CuePoint) continue;
      let time = -1;
      for (const field of children(cuesData, point.dataStart, point.dataEnd)) {
        if (field.id === Id.CueTime) time = readUint(cuesData, field.dataStart, field.dataEnd);
        if (field.id !== Id.CueTrackPositions) continue;
        let trackNumber = 0;
        let cluster = -1;
        for (const p of children(cuesData, field.dataStart, field.dataEnd)) {
          if (p.id === Id.CueTrack) trackNumber = readUint(cuesData, p.dataStart, p.dataEnd);
          if (p.id === Id.CueClusterPosition) cluster = readUint(cuesData, p.dataStart, p.dataEnd);
        }
        if (trackNumber === track.number && time >= 0 && cluster >= 0) raw.push({ time, cluster: segmentStart + cluster });
      }
    }
    if (!raw.length) throw new Error('Matroska sin cuadros clave de video en el índice');
    raw.sort((a, b) => a.time - b.time);

    // El primer cuadro de video marca el cero (como el <video> y FFmpeg).
    const firstCluster = positions.get(Id.Cluster) ?? raw[0].cluster;
    const first = await readCluster(reader, firstCluster, track.number);
    const firstBlock = first.blocks[0];
    if (!firstBlock) throw new Error('Matroska sin cuadros de video en el primer cluster');
    const startTimecode = firstBlock.timecode;
    const toUs = (timecode: number) => ((timecode - startTimecode) * scaleNs) / 1000;
    const cues = raw.map((c) => ({ timeUs: toUs(c.time), clusterPosition: c.cluster }));

    let codec: string;
    switch (track.codecId) {
      case 'V_VP9': {
        const key = first.blocks.find((b) => b.key) ?? firstBlock;
        codec = vp9CodecStringFromFrame(key.data);
        break;
      }
      case 'V_VP8':
        codec = 'vp8';
        break;
      case 'V_MPEG4/ISO/AVC':
        if (!track.codecPrivate) throw new Error('H.264 sin avcC');
        codec = avcCodecString(track.codecPrivate);
        break;
      case 'V_MPEGH/ISO/HEVC':
        if (!track.codecPrivate) throw new Error('HEVC sin hvcC');
        codec = hevcCodecString(track.codecPrivate, 'hev1');
        break;
      case 'V_AV1':
        if (!track.codecPrivate) throw new Error('AV1 sin av1C');
        codec = av1CodecString(track.codecPrivate);
        break;
      default:
        throw new Error(`Códec de Matroska no soportado: ${track.codecId}`);
    }
    const durationUs = duration > 0 ? Math.max(0, (duration * scaleNs) / 1000 - (startTimecode * scaleNs) / 1000) : 0;
    return new MatroskaDemuxer(reader, track, scaleNs, cues, segmentEnd, startTimecode, codec, durationUs);
  }

  async *packetsFrom(timeUs: number): AsyncIterableIterator<EncodedVideoPacket> {
    let index = 0;
    for (let i = 0; i < this._cues.length; i++) {
      if (this._cues[i].timeUs <= timeUs) index = i;
      else break;
    }
    let position = this._cues[index].clusterPosition;
    let started = false;
    let next: Promise<ClusterRead> | null = readCluster(this._reader, position, this._track.number);
    while (next) {
      const cluster = await next;
      position = cluster.next;
      // El siguiente cluster se pide mientras se entregan los cuadros de este.
      next = position < this._segmentEnd ? readCluster(this._reader, position, this._track.number).catch(() => ({ blocks: [], next: Infinity, end: true })) : null;
      for (const block of cluster.blocks) {
        if (!started && !block.key) continue;
        started = true;
        yield { timestampUs: ((block.timecode - this._startTimecode) * this._scaleNs) / 1000, key: block.key, data: block.data };
      }
      if (cluster.end) break;
    }
  }
}

interface ClusterRead {
  blocks: ClusterBlock[];
  /** Posición absoluta del elemento siguiente. */
  next: number;
  /** No hay más clusters (llegó a otro elemento o al final). */
  end?: boolean;
}

/** Lee el cluster en `position` (o salta el elemento que no sea cluster) y devuelve sus bloques de video. */
async function readCluster(reader: ByteReader, position: number, trackNumber: number): Promise<ClusterRead> {
  for (;;) {
    if (position >= reader.size) return { blocks: [], next: position, end: true };
    const header = await reader.read(position, 16);
    const element = readElement(header, 0);
    if (!element) return { blocks: [], next: reader.size, end: true };
    if (element.size < 0) throw new Error('Cluster de tamaño desconocido');
    if (element.id !== Id.Cluster) {
      // Cues, Tags, Void… entre clusters: se saltan.
      position += element.dataEnd;
      continue;
    }
    const data = await reader.read(position + element.dataStart, element.size);
    const blocks: ClusterBlock[] = [];
    let clusterTime = 0;
    for (const child of children(data, 0, data.length)) {
      if (child.id === Id.Timecode) clusterTime = readUint(data, child.dataStart, child.dataEnd);
      else if (child.id === Id.SimpleBlock) {
        const block = parseBlock(data, child.dataStart, child.dataEnd, trackNumber, clusterTime, true);
        if (block) blocks.push(block);
      } else if (child.id === Id.BlockGroup) {
        let block: ClusterBlock | null = null;
        let referenced = false;
        for (const part of children(data, child.dataStart, child.dataEnd)) {
          if (part.id === Id.Block) block = parseBlock(data, part.dataStart, part.dataEnd, trackNumber, clusterTime, false);
          if (part.id === Id.ReferenceBlock) referenced = true;
        }
        if (block) blocks.push({ ...block, key: !referenced });
      }
    }
    return { blocks, next: position + element.dataEnd };
  }
}

function parseBlock(buf: Uint8Array, start: number, end: number, trackNumber: number, clusterTime: number, simple: boolean): ClusterBlock | null {
  const trackLength = vintLength(buf[start]);
  if (!trackLength) return null;
  let track = buf[start] & (0xff >> trackLength);
  for (let i = 1; i < trackLength; i++) track = track * 256 + buf[start + i];
  if (track !== trackNumber) return null;
  const at = start + trackLength;
  const relative = (buf[at] << 24) >> 16 | buf[at + 1];
  const flags = buf[at + 2];
  if ((flags >> 1) & 3) throw new Error('Bloques de video con lacing no soportados');
  return { timecode: clusterTime + relative, key: simple ? (flags & 0x80) !== 0 : true, data: buf.slice(at + 3, end) };
}
