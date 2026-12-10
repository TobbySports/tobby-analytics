/** Un cuadro codificado del video, como lo pide `VideoDecoder`. */
export interface EncodedVideoPacket {
  /** Tiempo de presentación en microsegundos, desde el inicio del archivo (el primer cuadro = 0). */
  timestampUs: number;
  key: boolean;
  data: Uint8Array;
}

/** Lo que el decodificador necesita del contenedor (MKV/WebM o MP4). */
export interface VideoDemuxer {
  readonly codec: string;
  /** `avcC`/`hvcC`/`av1C` cuando el códec lo necesita. */
  readonly description: Uint8Array | null;
  readonly width: number;
  readonly height: number;
  /** Duración del video en microsegundos (0 si no se sabe). */
  readonly durationUs: number;
  /**
   * Paquetes en orden de decodificación desde el cuadro clave anterior o igual a
   * `timeUs`: el primero siempre es clave.
   */
  packetsFrom(timeUs: number): AsyncIterableIterator<EncodedVideoPacket>;
}

const hex2 = (value: number) => value.toString(16).padStart(2, '0');
/** Los campos de `vp09.PP.LL.DD` van en decimal de dos cifras. */
const dec2 = (value: number) => String(value).padStart(2, '0');

/** `avc1.PPCCLL` desde el `avcC` (AVCDecoderConfigurationRecord). */
export function avcCodecString(avcC: Uint8Array): string {
  if (avcC.length < 4) throw new Error('avcC inválido');
  return `avc1.${hex2(avcC[1])}${hex2(avcC[2])}${hex2(avcC[3])}`;
}

/** `hvc1.…` desde el `hvcC` (HEVCDecoderConfigurationRecord), como ISO/IEC 14496-15 anexo E. */
export function hevcCodecString(hvcC: Uint8Array, sampleEntry = 'hvc1'): string {
  if (hvcC.length < 13) throw new Error('hvcC inválido');
  const space = hvcC[1] >> 6;
  const tier = (hvcC[1] >> 5) & 1;
  const profile = hvcC[1] & 0x1f;
  let compat = ((hvcC[2] << 24) | (hvcC[3] << 16) | (hvcC[4] << 8) | hvcC[5]) >>> 0;
  // Los bits de compatibilidad van en orden inverso.
  let reversed = 0;
  for (let i = 0; i < 32; i++) {
    reversed = ((reversed << 1) | (compat & 1)) >>> 0;
    compat >>>= 1;
  }
  const level = hvcC[12];
  const constraints = Array.from(hvcC.subarray(6, 12));
  while (constraints.length && constraints[constraints.length - 1] === 0) constraints.pop();
  const spaceLetter = ['', 'A', 'B', 'C'][space];
  return [`${sampleEntry}`, `${spaceLetter}${profile}`, reversed.toString(16), `${tier ? 'H' : 'L'}${level}`, ...constraints.map((b) => b.toString(16).toUpperCase())].join('.');
}

/** `vp09.PP.LL.DD` desde el `vpcC` de MP4. */
export function vp9CodecStringFromVpcC(vpcC: Uint8Array): string {
  // FullBox: versión (1) + flags (3), luego perfil, nivel y profundidad (4 bits).
  if (vpcC.length < 7) throw new Error('vpcC inválido');
  const profile = vpcC[4];
  const level = vpcC[5];
  const bitDepth = vpcC[6] >> 4;
  return `vp09.${dec2(profile)}.${dec2(level)}.${dec2(bitDepth)}`;
}

/**
 * `vp09.PP.10.DD` mirando la cabecera del primer cuadro VP9 (en MKV no hay `vpcC`). El
 * nivel no está en el cuadro: se usa 1.0, que el decodificador no valida contra el video.
 */
export function vp9CodecStringFromFrame(frame: Uint8Array): string {
  const first = frame[0] ?? 0;
  if (first >> 6 !== 0b10) return 'vp09.00.10.08';
  const profile = ((first >> 4) & 1) | (((first >> 5) & 1) << 1);
  const bitDepth = profile >= 2 ? 10 : 8;
  return `vp09.${dec2(profile)}.10.${dec2(bitDepth)}`;
}

/** `av01.P.LLT.DD` desde el `av1C`. */
export function av1CodecString(av1C: Uint8Array): string {
  if (av1C.length < 4) throw new Error('av1C inválido');
  const profile = av1C[1] >> 5;
  const level = av1C[1] & 0x1f;
  const tier = av1C[2] >> 7;
  const highBitDepth = (av1C[2] >> 6) & 1;
  const twelveBit = (av1C[2] >> 5) & 1;
  const bitDepth = highBitDepth ? (twelveBit ? 12 : 10) : 8;
  return `av01.${profile}.${String(level).padStart(2, '0')}${tier ? 'H' : 'M'}.${String(bitDepth).padStart(2, '0')}`;
}
