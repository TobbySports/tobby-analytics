/**
 * Lee de la GPU la capa transparente de los dibujos, y solo la zona pintada: casi siempre es una
 * parte chica de la imagen, y así ni el video ni el resto del cuadro pasan por el navegador.
 *
 * Cada cuadro hace dos viajes sin bloquear: primero un mapa de qué cuadritos tienen algo y
 * después los píxeles de ese rectángulo. Mientras tanto se dibujan los siguientes.
 */

/** Lado (px) de cada cuadrito del mapa. */
const Tile = 16;
/** Cuadros a la vez entre el dibujo y el envío: uno recién dibujado y `LayerQueue` en cada espera. */
export const LayerQueue = 2;
const MaxSlots = (2 * LayerQueue + 1) * 2;
/** Cabecera del mensaje y de cada capa (`frame_compose::parse` en Rust). */
const HeaderBytes = 12;
const LayerHeaderBytes = 20;

export interface LayerRect { x: number; bottom: number; width: number; height: number }

interface DrawnLayer {
  above: boolean;
  slot: Slot;
  fence: WebGLSync | null;
  rect: LayerRect | null;
}

/** Un cuadro en camino: dónde va en la salida, qué instante del video es y sus capas. */
export interface LayerFrame {
  index: number;
  seconds: number;
  layers: DrawnLayer[];
}

interface Slot {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  map: WebGLBuffer;
  pixels: WebGLBuffer;
}

/** Rectángulo (en píxeles, dentro de la imagen) que cubre los cuadritos pintados; `null` si no hay. */
export function paintedRect(map: Uint8Array, columns: number, rows: number, width: number, height: number): LayerRect | null {
  let [left, right, first, last] = [columns, -1, rows, -1];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (!map[(row * columns + column) * 4]) continue;
      if (column < left) left = column;
      if (column > right) right = column;
      if (row < first) first = row;
      last = row;
    }
  }
  if (right < 0) return null;
  const x = left * Tile, bottom = first * Tile;
  return { x, bottom, width: Math.min(width, (right + 1) * Tile) - x, height: Math.min(height, (last + 1) * Tile) - bottom };
}

/** Escribe la cabecera del mensaje y devuelve dónde empiezan los píxeles de cada capa. */
export function writeLayerHeader(target: Uint8Array<ArrayBuffer>, seconds: number, layers: readonly { above: boolean; rect: LayerRect }[]): { offsets: number[]; bytes: number } {
  const view = new DataView(target.buffer, target.byteOffset, target.byteLength);
  view.setFloat64(0, seconds, true);
  view.setUint32(8, layers.length, true);
  let bytes = HeaderBytes + layers.length * LayerHeaderBytes;
  const offsets = layers.map(({ above, rect }, i) => {
    [above ? 0 : 1, rect.x, rect.bottom, rect.width, rect.height].forEach((value, k) => view.setUint32(HeaderBytes + i * LayerHeaderBytes + k * 4, value, true));
    const offset = bytes;
    bytes += rect.width * rect.height * 4;
    return offset;
  });
  return { offsets, bytes };
}

const VertexShader = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FragmentShader = `#version 300 es
precision highp float;
uniform sampler2D drawn;
out vec4 painted;
void main() {
  ivec2 first = ivec2(gl_FragCoord.xy) * ${Tile};
  ivec2 size = textureSize(drawn, 0);
  painted = vec4(0.0);
  for (int y = 0; y < ${Tile}; y++) for (int x = 0; x < ${Tile}; x++) {
    ivec2 p = first + ivec2(x, y);
    if (p.x < size.x && p.y < size.y && texelFetch(drawn, p, 0).a > 0.0) { painted = vec4(1.0); return; }
  }
}`;

export class LayerReader {
  private readonly slots: Slot[] = [];
  private readonly free: Slot[] = [];
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly mapTexture: WebGLTexture;
  private readonly mapFramebuffer: WebGLFramebuffer;
  private readonly columns: number;
  private readonly rows: number;
  private readonly map: Uint8Array<ArrayBuffer>;
  private buffer: Uint8Array<ArrayBuffer> = new Uint8Array(64 * 1024);
  private channel?: MessageChannel;

  /** `onStateChanged`: tras tocar WebGL directo (three.js debe volver a leer su estado). */
  constructor(private readonly gl: WebGL2RenderingContext, private readonly width: number, private readonly height: number, private readonly onStateChanged: () => void = () => undefined) {
    this.columns = Math.ceil(width / Tile);
    this.rows = Math.ceil(height / Tile);
    this.map = new Uint8Array(this.columns * this.rows * 4);
    this.program = this.link();
    this.vao = gl.createVertexArray()!;
    this.mapTexture = this.texture(this.columns, this.rows);
    this.mapFramebuffer = this.framebuffer(this.mapTexture);
    // Preparar esto ya cambió el programa y las texturas: sin avisar, three.js mandaba los datos del
    // primer dibujo a ningún lado y no los repetía (una imagen sola salía blanca en todo el video).
    this.onStateChanged();
  }

  /** Los espacios se crean al hacer falta: cada uno ocupa una imagen entera en la GPU. */
  private newSlot(): Slot {
    if (this.slots.length >= MaxSlots) throw new Error('Demasiadas capas en camino');
    const gl = this.gl;
    const texture = this.texture(this.width, this.height);
    const slot: Slot = { texture, framebuffer: this.framebuffer(texture), map: gl.createBuffer()!, pixels: gl.createBuffer()! };
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.map);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, this.map.length, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.slots.push(slot);
    return slot;
  }

  /** Guarda lo que hay ahora en el lienzo y pide su mapa. */
  capture(above: boolean): DrawnLayer {
    const gl = this.gl;
    const slot = this.free.pop() ?? this.newSlot();
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, slot.framebuffer);
    gl.disable(gl.SCISSOR_TEST);
    gl.blitFramebuffer(0, 0, this.width, this.height, 0, 0, this.width, this.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.mapFramebuffer);
    gl.viewport(0, 0, this.columns, this.rows);
    for (const state of [gl.BLEND, gl.DEPTH_TEST, gl.STENCIL_TEST, gl.CULL_FACE]) gl.disable(state);
    gl.colorMask(true, true, true, true);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, slot.texture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.useProgram(null);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.map);
    gl.readPixels(0, 0, this.columns, this.rows, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    return { above, slot, fence: this.finishCommands(), rect: null };
  }

  /** Con el mapa listo, pide los píxeles de la zona pintada. */
  async locate(frame: LayerFrame): Promise<void> {
    const gl = this.gl;
    for (const layer of frame.layers) {
      await this.signaled(layer);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, layer.slot.map);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.map);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      layer.rect = paintedRect(this.map, this.columns, this.rows, this.width, this.height);
      if (!layer.rect) continue;
      const { x, bottom, width, height } = layer.rect;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, layer.slot.framebuffer);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, layer.slot.pixels);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, width * height * 4, gl.STREAM_READ);
      gl.readPixels(x, bottom, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      layer.fence = this.finishCommands();
    }
  }

  /** El mensaje para Rust. Vale hasta la próxima llamada: `WebSocket.send` copia los bytes. */
  async message(frame: LayerFrame): Promise<Uint8Array<ArrayBuffer>> {
    const gl = this.gl;
    const layers = frame.layers.filter((layer): layer is DrawnLayer & { rect: LayerRect } => !!layer.rect);
    const size = layers.reduce((sum, { rect }) => sum + rect.width * rect.height * 4, HeaderBytes + 2 * LayerHeaderBytes);
    if (this.buffer.length < size) this.buffer = new Uint8Array(Math.ceil(size * 1.25));
    const { offsets, bytes } = writeLayerHeader(this.buffer, frame.seconds, layers);
    for (const [i, layer] of layers.entries()) {
      await this.signaled(layer);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, layer.slot.pixels);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.buffer, offsets[i], layer.rect.width * layer.rect.height * 4);
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.release(frame);
    return this.buffer.subarray(0, bytes);
  }

  /** Suelta un cuadro que ya no se va a leer. */
  release(frame: LayerFrame): void {
    for (const layer of frame.layers.splice(0)) {
      if (layer.fence) this.gl.deleteSync(layer.fence);
      this.free.push(layer.slot);
    }
  }

  destroy(): void {
    const gl = this.gl;
    this.channel?.port1.close();
    this.channel?.port2.close();
    for (const slot of this.slots) {
      gl.deleteFramebuffer(slot.framebuffer);
      gl.deleteTexture(slot.texture);
      gl.deleteBuffer(slot.map);
      gl.deleteBuffer(slot.pixels);
    }
    gl.deleteFramebuffer(this.mapFramebuffer);
    gl.deleteTexture(this.mapTexture);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
  }

  private finishCommands(): WebGLSync {
    const gl = this.gl;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.onStateChanged();
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) throw new Error('No se pudo esperar la lectura de la GPU');
    gl.flush();
    return fence;
  }

  private async signaled(layer: DrawnLayer): Promise<void> {
    const gl = this.gl;
    const fence = layer.fence;
    if (!fence) return;
    const deadline = performance.now() + 10_000;
    while (true) {
      const result = gl.clientWaitSync(fence, 0, 0);
      if (result === gl.ALREADY_SIGNALED || result === gl.CONDITION_SATISFIED) break;
      if (result === gl.WAIT_FAILED || performance.now() > deadline) throw new Error('La GPU no respondió al exportar');
      await this.turn();
    }
    gl.deleteSync(fence);
    layer.fence = null;
  }

  /** Cede el turno sin el mínimo de 4 ms de `setTimeout`. */
  private turn(): Promise<void> {
    const { port1, port2 } = (this.channel ??= new MessageChannel());
    return new Promise((resolve) => {
      port1.onmessage = () => resolve();
      port2.postMessage(0);
    });
  }

  private link(): WebGLProgram {
    const gl = this.gl;
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VertexShader], [gl.FRAGMENT_SHADER, FragmentShader]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`No se pudo preparar la lectura por capas: ${gl.getProgramInfoLog(program)}`);
    gl.useProgram(program);
    gl.uniform1i(gl.getUniformLocation(program, 'drawn'), 0);
    gl.useProgram(null);
    return program;
  }

  private texture(width: number, height: number): WebGLTexture {
    const gl = this.gl;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return texture;
  }

  private framebuffer(texture: WebGLTexture): WebGLFramebuffer {
    const gl = this.gl;
    const framebuffer = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('No se pudo preparar la lectura por capas');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return framebuffer;
  }
}
