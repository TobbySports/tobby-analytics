import * as THREE from 'three';

/** Fórmula en CPU de un píxel I420 BT.709 de rango limitado a R'G'B' de 0 a 255 (la del sombreador). */
export function bt709ToRgb(y: number, cb: number, cr: number): [number, number, number] {
  const Y = (y - 16) / 219, U = (cb - 128) / 224, V = (cr - 128) / 224;
  const byte = (v: number) => Math.min(255, Math.max(0, Math.round(v * 255)));
  return [byte(Y + 1.5748 * V), byte(Y - 0.187324 * U - 0.468124 * V), byte(Y + 1.8556 * U)];
}

const Vertex = /* glsl */ `
  varying vec2 vPoint;
  void main() { vPoint = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const Fragment = /* glsl */ `
  uniform sampler2D planeY, planeU, planeV;
  varying vec2 vPoint;
  void main() {
    float y = (texture2D(planeY, vPoint).r * 255.0 - 16.0) / 219.0;
    float u = (texture2D(planeU, vPoint).r * 255.0 - 128.0) / 224.0;
    float v = (texture2D(planeV, vPoint).r * 255.0 - 128.0) / 224.0;
    vec3 rgb = clamp(vec3(y + 1.5748 * v, y - 0.187324 * u - 0.468124 * v, y + 1.8556 * u), 0.0, 1.0);
    // El destino es sRGB: la GPU vuelve a codificar lo que se escribe en lineal.
    gl_FragColor = sRGBTransferEOTF(vec4(rgb, 1.0));
  }`;

/**
 * Cuadros del video en I420 (1,5 bytes por píxel en vez de 4), pasados a color en la GPU. La
 * textura que sale es como la de un cuadro RGBA: sRGB y con la fila de arriba primero, así el
 * recorte del césped, la lupa y los demás efectos la leen igual.
 */
export class YuvVideoTexture {
  private readonly planes: THREE.DataTexture[];
  private readonly target: THREE.WebGLRenderTarget;
  private readonly material: THREE.ShaderMaterial;
  private readonly quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly camera = new THREE.Camera();
  readonly frameBytes: number;

  constructor(private readonly renderer: THREE.WebGLRenderer, readonly width: number, readonly height: number) {
    this.frameBytes = (width * height * 3) / 2;
    const empty = new Uint8Array(this.frameBytes);
    this.planes = this.split(empty).map(({ data, width: w, height: h }, i) => {
      const plane = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.UnsignedByteType);
      // El brillo va píxel a píxel; el color, a media resolución, se suaviza.
      plane.minFilter = plane.magFilter = i ? THREE.LinearFilter : THREE.NearestFilter;
      plane.generateMipmaps = false;
      return plane;
    });
    this.target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false, generateMipmaps: false, colorSpace: THREE.SRGBColorSpace, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.material = new THREE.ShaderMaterial({
      uniforms: { planeY: { value: this.planes[0] }, planeU: { value: this.planes[1] }, planeV: { value: this.planes[2] } },
      vertexShader: Vertex, fragmentShader: Fragment, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
  }

  get texture(): THREE.Texture { return this.target.texture; }

  /** Pasa el cuadro a la textura. Los bytes se copian a la GPU aquí mismo. */
  update(frame: Uint8Array<ArrayBuffer>): void {
    this.split(frame).forEach(({ data }, i) => {
      (this.planes[i].image as { data: Uint8Array<ArrayBuffer> }).data = data;
      this.planes[i].needsUpdate = true;
    });
    const previous = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.quad, this.camera);
    this.renderer.setRenderTarget(previous);
  }

  dispose(): void {
    this.planes.forEach((plane) => plane.dispose());
    this.target.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }

  private split(frame: Uint8Array<ArrayBuffer>): { data: Uint8Array<ArrayBuffer>; width: number; height: number }[] {
    const luma = this.width * this.height, chroma = luma / 4;
    const half = { width: this.width / 2, height: this.height / 2 };
    return [
      { data: frame.subarray(0, luma), width: this.width, height: this.height },
      { data: frame.subarray(luma, luma + chroma), ...half },
      { data: frame.subarray(luma + chroma, luma + 2 * chroma), ...half },
    ];
  }
}
