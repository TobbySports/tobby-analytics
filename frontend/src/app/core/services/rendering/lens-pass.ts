import * as THREE from 'three';
import type { GpuRenderer } from './render-engine';
import { Lens } from './lens';

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Para cada punto de la pantalla busca qué se dibujó ahí en la cámara perfecta.
const fragmentShader = /* glsl */ `
  uniform sampler2D drawn;
  uniform vec4 canvas;
  uniform vec4 area;
  uniform vec3 lens;
  uniform float k;
  uniform float limit;
  varying vec2 vUv;
  vec3 decode(vec3 c) {
    return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  }
  void main() {
    vec2 seen = (mix(canvas.xy, canvas.zw, vUv) - lens.xy) / lens.z;
    vec2 ideal = lens.xy + seen * (1.0 + k * min(dot(seen, seen), limit)) * lens.z;
    vec4 texel = texture2D(drawn, (ideal - area.xy) / (area.zw - area.xy));
    if (texel.a <= 0.0) discard;
    gl_FragColor = vec4(decode(clamp(texel.rgb / texel.a, 0.0, 1.0)), texel.a);
    #include <colorspace_fragment>
    gl_FragColor.rgb *= gl_FragColor.a;
  }
`;

/**
 * Dibuja las escenas de la cancha con una cámara perfecta y las curva como la lente del video.
 * Se curva la imagen ya dibujada: así valen por igual líneas, zonas, textos y objetos con altura,
 * y las rectas largas quedan curvas de verdad sin partirlas en trozos.
 */
export class LensPass {
  private _target: THREE.WebGLRenderTarget | null = null;
  private readonly _camera = new THREE.Camera();
  private readonly _material = new THREE.ShaderMaterial({
    uniforms: {
      drawn: { value: null },
      canvas: { value: new THREE.Vector4() },
      area: { value: new THREE.Vector4() },
      lens: { value: new THREE.Vector3() },
      k: { value: 0 },
      limit: { value: 0 },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    // El color ya viene multiplicado por su opacidad.
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  private readonly _mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this._material);
  private readonly _scene = new THREE.Scene();

  constructor() {
    this._camera.matrixAutoUpdate = false;
    this._camera.matrixWorldAutoUpdate = false;
    this._mesh.frustumCulled = false;
    this._scene.add(this._mesh);
  }

  /** Dibuja `scene` en su textura. Después el motor vuelve a su destino y llama a `blend`. */
  draw(gpu: GpuRenderer, scene: THREE.Scene, camera: THREE.Camera, lens: Lens, camera2d: THREE.OrthographicCamera, width: number, height: number): void {
    camera2d.updateMatrixWorld();
    const first = new THREE.Vector3(-1, -1, 0).unproject(camera2d);
    const last = new THREE.Vector3(1, 1, 0).unproject(camera2d);
    const area = idealArea(lens, first, last);
    // La misma cámara, encuadrando la zona que hace falta en vez del lienzo.
    const toNdc = (value: number, from: number, to: number) => ((value - from) / (to - from)) * 2 - 1;
    const [x0, x1] = [toNdc(area.x0, first.x, last.x), toNdc(area.x1, first.x, last.x)];
    const [y0, y1] = [toNdc(area.y0, first.y, last.y), toNdc(area.y1, first.y, last.y)];
    this._camera.matrixWorld.copy(camera.matrixWorld);
    this._camera.matrixWorldInverse.copy(camera.matrixWorldInverse);
    this._camera.projectionMatrix
      .set(2 / (x1 - x0), 0, 0, -(x1 + x0) / (x1 - x0), 0, 2 / (y1 - y0), 0, -(y1 + y0) / (y1 - y0), 0, 0, 1, 0, 0, 0, 0, 1)
      .multiply(camera.projectionMatrix);
    this._camera.projectionMatrixInverse.copy(this._camera.projectionMatrix).invert();

    const target = this._ensureTarget(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
    gpu.setViewport(target.viewport);
    gpu.setRenderTarget(target);
    gpu.setClearAlpha(0);
    gpu.clear();
    gpu.render(scene, this._camera);

    const uniforms = this._material.uniforms;
    uniforms['drawn'].value = target.texture;
    uniforms['canvas'].value.set(first.x, first.y, last.x, last.y);
    uniforms['area'].value.set(area.x0, area.y0, area.x1, area.y1);
    uniforms['lens'].value.set(lens.centerX, lens.centerY, lens.halfWidth);
    uniforms['k'].value = lens.k;
    uniforms['limit'].value = Math.min(lens.limit, 1e6);
  }

  blend(gpu: GpuRenderer): void {
    gpu.render(this._scene, this._camera);
  }

  dispose(): void {
    this._target?.dispose();
    this._target = null;
    this._mesh.geometry.dispose();
    this._material.dispose();
  }

  private _ensureTarget(width: number, height: number): THREE.WebGLRenderTarget {
    if (this._target?.width === width && this._target.height === height) return this._target;
    this._target?.dispose();
    const target = new THREE.WebGLRenderTarget(width, height, { samples: 4, type: THREE.UnsignedByteType, format: THREE.RGBAFormat, generateMipmaps: false });
    target.texture.colorSpace = THREE.SRGBColorSpace;
    // Mismo formato en la copia suavizada y en la textura: si difieren, WebGL no copia nada.
    target.texture.internalFormat = 'RGBA8';
    // Con esta marca three.js escribe los colores como en la pantalla (sRGB), y las
    // transparencias se mezclan igual que cuando se dibuja directo en el lienzo.
    (target as THREE.WebGLRenderTarget & { isXRRenderTarget?: boolean }).isXRRenderTarget = true;
    this._target = target;
    return target;
  }
}

/** Zona de la cámara perfecta que se llega a ver en el lienzo (`first` y `last`: dos esquinas opuestas). */
export function idealArea(lens: Lens, first: { x: number; y: number }, last: { x: number; y: number }): { x0: number; y0: number; x1: number; y1: number } {
  const xs: number[] = [];
  const ys: number[] = [];
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const [x, y] = [first.x + ((last.x - first.x) * i) / steps, first.y + ((last.y - first.y) * i) / steps];
    for (const p of [lens.undistort(x, first.y), lens.undistort(x, last.y), lens.undistort(first.x, y), lens.undistort(last.x, y)]) {
      xs.push(p.x);
      ys.push(p.y);
    }
  }
  // Un poco de margen: entre dos muestras el borde puede asomar más.
  const pad = 0.01;
  const span = (values: number[], a: number, b: number): [number, number] => {
    const [low, high] = [Math.min(...values), Math.max(...values)];
    const margin = (high - low) * pad;
    return a <= b ? [low - margin, high + margin] : [high + margin, low - margin];
  };
  const [x0, x1] = span(xs, first.x, last.x);
  const [y0, y1] = span(ys, first.y, last.y);
  return { x0, y0, x1, y1 };
}
