import * as THREE from 'three';
import type { AnnotationBaseRendererOptions } from '../../../factories/rendering/annotation-base-options.factory';
import type { CheckedField, ColorField, SelectedField, ValueField } from '../../../factories/rendering/controlled-value.model';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import type { ReadonlyTimeCode } from '../../playback/playback.class';
import { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import { RenderingType } from '../rendering.model';

export interface SurfaceOptions extends AnnotationBaseRendererOptions {
  startColor: ColorField;
  middleColor: ColorField;
  endColor: ColorField;
  startOpacity: ValueField;
  middleOpacity: ValueField;
  endOpacity: ValueField;
  threeColors: CheckedField;
  center: ValueField;
  gradient: ValueField;
  neutralZoneWidth: ValueField;
  surfaceOpacity: ValueField;
  limitLow: ValueField;
  limitHigh: ValueField;
  /** Superficie del media que se dibuja (si no existe, se usa `surfaceIndex`). */
  surfaceId: string;
  surfaceIndex?: SelectedField;
}

// Shaders como los de la referencia: el valor de cada punto se lee con
// interpolación bicúbica, se lleva a 0..1 con los límites y se pinta con un
// degradado de 2 o 3 colores alrededor de `center` (`gradient` = su ancho a
// cada lado, `width` = zona neutra de color medio).
const VertexShader = /* glsl */ `
  varying vec2 vUv;
  void main(void) {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vUv = uv;
  }
`;

const shaderHelpers = (numColors: number) => /* glsl */ `
  const int NUM_COLORS = ${numColors};

  vec4 cubic(float v) {
    vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v;
    vec4 s = n * n * n;
    float x = s.x;
    float y = s.y - 4.0 * s.x;
    float z = s.z - 4.0 * s.y + 6.0 * s.x;
    float w = 6.0 - x - y - z;
    return vec4(x, y, z, w) * (1.0 / 6.0);
  }

  vec4 textureBicubic(sampler2D sampler, vec2 texCoords) {
    vec2 texSize = vec2(textureSize(sampler, 0));
    vec2 invTexSize = 1.0 / texSize;
    texCoords = texCoords * texSize - 0.5;
    vec2 fxy = fract(texCoords);
    texCoords -= fxy;
    vec4 xcubic = cubic(fxy.x);
    vec4 ycubic = cubic(fxy.y);
    vec4 c = texCoords.xxyy + vec2(-0.5, 1.5).xyxy;
    vec4 s = vec4(xcubic.xz + xcubic.yw, ycubic.xz + ycubic.yw);
    vec4 offset = (c + vec4(xcubic.yw, ycubic.yw) / s) * invTexSize.xxyy;
    vec4 sample0 = texture(sampler, offset.xz);
    vec4 sample1 = texture(sampler, offset.yz);
    vec4 sample2 = texture(sampler, offset.xw);
    vec4 sample3 = texture(sampler, offset.yw);
    float sx = s.x / (s.x + s.y);
    float sy = s.z / (s.z + s.w);
    return mix(mix(sample3, sample2, sx), mix(sample1, sample0, sx), sy);
  }

  float inverseLerp(float lo, float hi, float v) {
    return clamp((v - lo) / (hi - lo), 0.0, 1.0);
  }

  vec4 mixColors(vec4 colors[NUM_COLORS], float t, float width) {
    float tTotal = t * float(NUM_COLORS - 1);
    int tColor = min(int(tTotal), NUM_COLORS - 2);
    t = inverseLerp(width, 1.0 - width, tTotal - float(tColor));
    return mix(colors[tColor], colors[tColor + 1], t);
  }

  float linearGradient(float origin, float destination, float point) {
    float od = destination - origin;
    float op = point - origin;
    return clamp(op * od / (od * od), 0.0, 1.0);
  }
`;

const fragmentShader = (threeColors: boolean) => /* glsl */ `
  ${shaderHelpers(threeColors ? 3 : 2)}
  varying vec2 vUv;
  uniform sampler2D map;
  uniform float limitLow;
  uniform float limitHigh;
  uniform vec3 startColor;
  uniform vec3 middleColor;
  uniform vec3 endColor;
  uniform float startOpacity;
  uniform float middleOpacity;
  uniform float endOpacity;
  uniform float opacity;
  uniform float center;
  uniform float gradient;
  uniform float width;

  void main(void) {
    vec4 colors[NUM_COLORS] = vec4[NUM_COLORS](
      ${threeColors ? 'vec4(startColor, startOpacity), vec4(middleColor, middleOpacity), vec4(endColor, endOpacity)' : 'vec4(startColor, startOpacity), vec4(endColor, endOpacity)'}
    );
    float g = max(0.0001, gradient);
    float value = textureBicubic(map, vUv).r;
    // Con los dos límites iguales se dividía entre cero: ahí es un corte, por debajo y por encima.
    float v = limitLow == limitHigh ? step(limitLow, value) : inverseLerp(limitLow, limitHigh, value);
    vec4 color = mixColors(colors, linearGradient(center - g, center + g, v), ${threeColors ? '0.5 - width' : '0.0'});
    gl_FragColor = vec4(color.rgb, color.a * opacity);
    #include <colorspace_fragment>
  }
`;

/** Lo que el renderer necesita de una superficie (ver `SurfaceHandler`). */
export interface SurfaceFrames {
  readonly header: { width: number; height: number };
  isValid(frame: number): boolean;
  getFrameData(frame: number): Float32Array;
}

/** Superficies de los medias (las carga el lienzo; null mientras no estén leídas). */
export interface SurfaceSource {
  getSurface(mediaId: string, surfaceId: string, index: number): SurfaceFrames | null;
}

/**
 * Superficie como la referencia: un plano que cubre la cancha calibrada (de
 * x = 0 a 1 y de y = 0 a ancho/largo) con los valores del cuadro actual del
 * video como textura. Sin datos para ese cuadro, no se ve.
 */
export class SurfaceRenderer extends BaseObjectRenderer<SurfaceOptions> {
  private _texture = SurfaceRenderer._createTexture(new Float32Array(1), 1, 1);
  private _material: THREE.ShaderMaterial;
  private _threeColors: boolean;
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private _shownFrame: Float32Array | null = null;

  constructor(context: RenderingContext, rendererId: string, options: SurfaceOptions, type = VideoComponentType.Surface, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this._threeColors = !!options.threeColors?.checked;
    this._material = this._createMaterial();
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this._material);
    this.mesh.visible = false;
    this.addMesh(this.mesh, 'surface', false, false, this.groupObject);
    this.updateGeometry();
  }

  /** Datos del cuadro que se muestra (null = no se ve). Para pruebas. */
  get shownFrame(): Float32Array | null {
    return this._shownFrame;
  }

  get material(): THREE.ShaderMaterial {
    return this._material;
  }

  private static _createTexture(data: Float32Array, width: number, height: number): THREE.DataTexture {
    // Datos escalares: lineales, sin conversión sRGB.
    const texture = new THREE.DataTexture(data as Float32Array<ArrayBuffer>, width, height, THREE.RedFormat, THREE.FloatType);
    // Lectura lineal: el shader arma el bicúbico con 4 lecturas.
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.colorSpace = THREE.LinearSRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  }

  private _uniforms(): Record<string, THREE.IUniform> {
    const o = this.options;
    return {
      map: { value: this._texture },
      limitLow: { value: o.limitLow.value },
      limitHigh: { value: o.limitHigh.value },
      startColor: { value: new THREE.Color(o.startColor.color) },
      middleColor: { value: new THREE.Color(o.middleColor.color) },
      endColor: { value: new THREE.Color(o.endColor.color) },
      startOpacity: { value: o.startOpacity.value },
      middleOpacity: { value: o.middleOpacity.value },
      endOpacity: { value: o.endOpacity.value },
      opacity: { value: o.surfaceOpacity.value * this.opacity },
      center: { value: o.center.value },
      gradient: { value: o.gradient.value },
      width: { value: o.neutralZoneWidth.value },
    };
  }

  private _createMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: this._uniforms(),
      vertexShader: VertexShader,
      fragmentShader: fragmentShader(this._threeColors),
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
  }

  /** El plano toma la proporción de la cancha calibrada (largo = 1). */
  override updateGeometry(): void {
    const field = this.context.getFieldCalibration?.();
    const ratio = field && field.lengthM > 0 && field.widthM > 0 ? field.widthM / field.lengthM : 68 / 105;
    this.mesh.scale.set(1, ratio, 1);
    this.mesh.position.set(0.5, ratio / 2, 0);
    this.markRenderAsDirty();
  }

  override updateMaterial(): void {
    const threeColors = !!this.options.threeColors?.checked;
    if (threeColors !== this._threeColors) {
      // Cambia la cantidad de colores: otro shader.
      this._threeColors = threeColors;
      const old = this._material;
      this._material = this._createMaterial();
      this.mesh.material = this._material;
      old.dispose();
    } else {
      const next = this._uniforms();
      for (const [key, uniform] of Object.entries(next)) this._material.uniforms[key].value = uniform.value;
    }
    this.markRenderAsDirty();
  }

  protected override onOpacity(opacity: number): void {
    this._material.uniforms['opacity'].value = this.options.surfaceOpacity.value * opacity;
  }

  /** Lo último que se subió a la gráfica. */
  private _uploaded: { surface: unknown; frame: number; data: Float32Array } | null = null;

  /** Cuadro del video que se muestra en ese momento del timeline. */
  private _mediaFrame(timeCode: ReadonlyTimeCode | null): number | null {
    const video = this.media?.video;
    if (!timeCode || !video || !(video.fps > 0)) return null;
    // Con pausas en la secuencia, el cuadro es el del video (que queda quieto en la pausa).
    const mediaMs = this.context.mediaTimeMs?.(timeCode.timeCount) ?? timeCode.timeCount;
    return Math.round(((mediaMs + (video.fromTime ?? 0)) * video.fps) / 1000);
  }

  protected override onUpdate(timeCode: ReadonlyTimeCode | null): void {
    this.mesh.visible = false;
    this._shownFrame = null;
    const mediaId = this.mediaId;
    const frame = this._mediaFrame(timeCode);
    const source = this.context.surfaceSource;
    if (!mediaId || frame === null || !source) return;
    const index = Number.parseInt(this.options.surfaceIndex?.selected ?? '0', 10) || 0;
    const surface = source.getSurface(mediaId, this.options.surfaceId, index);
    if (!surface || !surface.isValid(frame)) return;
    // Los datos de un cuadro son un trozo nuevo cada vez: se comparan la superficie y el cuadro.
    const same = this._uploaded?.surface === surface && this._uploaded.frame === frame;
    const data = same ? this._uploaded!.data : surface.getFrameData(frame);
    this._uploaded = { surface, frame, data };
    const { width, height } = surface.header;
    const image = this._texture.image as unknown as { data: Float32Array; width: number; height: number };
    if (image.width !== width || image.height !== height) {
      this._texture.dispose();
      this._texture = SurfaceRenderer._createTexture(data, width, height);
      this._material.uniforms['map'].value = this._texture;
    } else if (image.data !== data) {
      image.data = data;
      this._texture.needsUpdate = true;
    }
    this._shownFrame = data;
    this.mesh.visible = true;
  }

  protected override onDestroy(): void {
    this.mesh.geometry.dispose();
    this._material.dispose();
    this._texture.dispose();
  }
}
