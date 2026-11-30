/**
 * Convierte en la GPU el cuadro dibujado (RGBA) a YUV 4:2:0 planar (I420), BT.709 de
 * rango limitado, con las filas de arriba hacia abajo: lo que FFmpeg recibe con
 * `-pix_fmt yuv420p` (ver `frame_format` en `export.rs`). Son 1,5 bytes por píxel en
 * vez de 4, así que la GPU, el socket y FFmpeg mueven 2,7 veces menos datos, y FFmpeg
 * ya no convierte colores en el CPU.
 *
 * Los tres planos se escriben uno tras otro en una textura RGBA8: cada texel son 4 bytes
 * seguidos del archivo I420, así una sola `readPixels` entrega el cuadro listo.
 */

/** Bytes de un cuadro I420 de `width` × `height` (los dos pares). */
export function i420FrameBytes(width: number, height: number): number {
  return width * height * 3 / 2;
}

/** Tamaño de la textura RGBA8 donde caben los bytes I420 (4 por texel). */
export function i420TargetSize(width: number, height: number): { width: number; height: number } {
  const texelWidth = width / 2;
  return { width: texelWidth, height: Math.ceil(i420FrameBytes(width, height) / 4 / texelWidth) };
}

/** Referencia en CPU de un píxel (R'G'B' de 0 a 255): Y, Cb, Cr de 8 bits, BT.709 rango limitado. */
export function bt709Limited(r: number, g: number, b: number): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const cb = (B - y) / 1.8556;
  const cr = (R - y) / 1.5748;
  const byte = (v: number) => Math.min(255, Math.max(0, Math.round(v)));
  return [byte(16 + 219 * y), byte(128 + 224 * cb), byte(128 + 224 * cr)];
}

/**
 * Referencia en CPU de la conversión completa (las pruebas comparan la GPU contra esto).
 * `rgba` con filas de abajo hacia arriba, como `readPixels`. El color de cada bloque 2×2
 * es el promedio de sus cuatro píxeles.
 */
export function rgbaToI420(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(i420FrameBytes(width, height));
  const at = (x: number, y: number) => ((height - 1 - y) * width + x) * 4;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = at(x, y);
      out[y * width + x] = bt709Limited(rgba[i], rgba[i + 1], rgba[i + 2])[0];
    }
  }
  const cw = width / 2;
  const u = width * height;
  const v = u + cw * (height / 2);
  for (let cy = 0; cy < height / 2; cy++) {
    for (let cx = 0; cx < cw; cx++) {
      let r = 0, g = 0, b = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const i = at(cx * 2 + dx, cy * 2 + dy);
        r += rgba[i]; g += rgba[i + 1]; b += rgba[i + 2];
      }
      const [, cb, cr] = bt709Limited(r / 4, g / 4, b / 4);
      out[u + cy * cw + cx] = cb;
      out[v + cy * cw + cx] = cr;
    }
  }
  return out;
}

const VertexShader = `#version 300 es
void main() {
  // Un triángulo que cubre todo el destino.
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FragmentShader = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D source;
uniform ivec2 size;     // cuadro de salida, en píxeles
uniform int texelWidth; // ancho del destino, en texels de 4 bytes
out vec4 color;

const vec3 KY = vec3(0.2126, 0.7152, 0.0722);

// Fila y de arriba hacia abajo; la textura viene de la GPU con la fila 0 abajo.
vec3 rgbAt(vec2 xy) {
  return texture(source, vec2(xy.x, float(size.y) - xy.y) / vec2(size)).rgb;
}

float byteAt(int index) {
  int w = size.x, h = size.y;
  int luma = w * h;
  int cw = w / 2;
  int chroma = cw * (h / 2);
  if (index < luma) {
    vec3 c = rgbAt(vec2(float(index % w) + 0.5, float(index / w) + 0.5));
    return 16.0 + 219.0 * dot(c, KY);
  }
  int i = index - luma;
  bool red = i >= chroma;
  if (red) i -= chroma;
  if (i >= chroma) return 0.0; // relleno del último texel
  // Entre los cuatro píxeles del bloque: el filtro lineal devuelve su promedio.
  vec3 c = rgbAt(vec2(float(i % cw) * 2.0 + 1.0, float(i / cw) * 2.0 + 1.0));
  float y = dot(c, KY);
  return red ? 128.0 + 224.0 * (c.r - y) / 1.5748 : 128.0 + 224.0 * (c.b - y) / 1.8556;
}

void main() {
  int base = (int(gl_FragCoord.y) * texelWidth + int(gl_FragCoord.x)) * 4;
  vec4 bytes = vec4(byteAt(base), byteAt(base + 1), byteAt(base + 2), byteAt(base + 3));
  color = clamp(floor(bytes + 0.5), 0.0, 255.0) / 255.0;
}`;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('No se pudo crear el shader YUV');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`No compiló el shader YUV: ${log}`);
  }
  return shader;
}

/**
 * Deja el cuadro en I420 en su propio framebuffer, listo para `readPixels` de
 * `target.width` × `target.height` texels RGBA (los primeros `frameBytes` son el cuadro).
 * Usa WebGL directo: quien comparte el contexto (three.js) debe volver a leer el estado
 * después (`renderer.resetState()`).
 */
export class YuvFrameConverter {
  readonly frameBytes: number;
  readonly target: { width: number; height: number };
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private sourceTexture: WebGLTexture;
  private sourceFramebuffer: WebGLFramebuffer;
  /** Formatos de la copia del lienzo que faltan probar (la del antialias exige el mismo). */
  private readonly sourceFormats: number[];
  private readonly targetTexture: WebGLTexture;
  private readonly targetFramebuffer: WebGLFramebuffer;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly width: number, private readonly height: number) {
    if (width % 2 || height % 2) throw new Error('YUV 4:2:0 necesita ancho y alto pares');
    this.frameBytes = i420FrameBytes(width, height);
    this.target = i420TargetSize(width, height);
    const vertex = compile(gl, gl.VERTEX_SHADER, VertexShader);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, FragmentShader);
    const program = gl.createProgram();
    if (!program) throw new Error('No se pudo crear el programa YUV');
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`No enlazó el programa YUV: ${gl.getProgramInfoLog(program)}`);
    this.program = program;
    this.vao = gl.createVertexArray()!;
    // Un lienzo sin alfa suele ser RGB8; si no, RGBA8.
    this.sourceFormats = [gl.RGB8, gl.RGBA8];
    this.sourceTexture = this.texture(width, height, gl.LINEAR, this.sourceFormats.shift()!);
    this.sourceFramebuffer = this.framebuffer(this.sourceTexture);
    this.targetTexture = this.texture(this.target.width, this.target.height, gl.NEAREST);
    this.targetFramebuffer = this.framebuffer(this.targetTexture);
    gl.useProgram(program);
    gl.uniform1i(gl.getUniformLocation(program, 'source'), 0);
    gl.uniform2i(gl.getUniformLocation(program, 'size'), width, height);
    gl.uniform1i(gl.getUniformLocation(program, 'texelWidth'), this.target.width);
    gl.useProgram(null);
  }

  /**
   * Convierte lo que hay en el lienzo (`readFramebuffer`, por defecto el del canvas) y deja
   * enlazado para lectura el framebuffer con los bytes I420.
   */
  convert(readFramebuffer: WebGLFramebuffer | null = null): void {
    const gl = this.gl;
    // El lienzo (con antialias) se resuelve en una textura que el shader puede leer.
    this.copySource(readFramebuffer);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.targetFramebuffer);
    gl.viewport(0, 0, this.target.width, this.target.height);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.useProgram(null);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.targetFramebuffer);
  }

  destroy(): void {
    const gl = this.gl;
    gl.deleteFramebuffer(this.sourceFramebuffer);
    gl.deleteFramebuffer(this.targetFramebuffer);
    gl.deleteTexture(this.sourceTexture);
    gl.deleteTexture(this.targetTexture);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
  }

  /**
   * Copia el lienzo a la textura de origen. La primera vez comprueba que WebGL acepte el
   * formato (con antialias debe ser igual al del lienzo) y, si no, prueba el siguiente.
   */
  private copySource(readFramebuffer: WebGLFramebuffer | null): void {
    const gl = this.gl;
    const checking = this.sourceFormats.length > 0;
    if (checking) while (gl.getError() !== gl.NO_ERROR) { /* errores anteriores, ajenos */ }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readFramebuffer);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.sourceFramebuffer);
    gl.blitFramebuffer(0, 0, this.width, this.height, 0, 0, this.width, this.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    if (!checking) return;
    if (gl.getError() === gl.NO_ERROR) {
      this.sourceFormats.length = 0;
      return;
    }
    const format = this.sourceFormats.shift()!;
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.deleteFramebuffer(this.sourceFramebuffer);
    gl.deleteTexture(this.sourceTexture);
    this.sourceTexture = this.texture(this.width, this.height, gl.LINEAR, format);
    this.sourceFramebuffer = this.framebuffer(this.sourceTexture);
    if (this.sourceFormats.length === 0) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readFramebuffer);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.sourceFramebuffer);
      gl.blitFramebuffer(0, 0, this.width, this.height, 0, 0, this.width, this.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      if (gl.getError() !== gl.NO_ERROR) throw new Error('No se pudo copiar el lienzo para convertirlo a YUV');
      return;
    }
    this.copySource(readFramebuffer);
  }

  private texture(width: number, height: number, filter: number, format: number = this.gl.RGBA8): WebGLTexture {
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) throw new Error('No se pudo crear la textura YUV');
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return texture;
  }

  private framebuffer(texture: WebGLTexture): WebGLFramebuffer {
    const gl = this.gl;
    const framebuffer = gl.createFramebuffer();
    if (!framebuffer) throw new Error('No se pudo crear el framebuffer YUV');
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error('El framebuffer YUV no está completo');
    return framebuffer;
  }
}
