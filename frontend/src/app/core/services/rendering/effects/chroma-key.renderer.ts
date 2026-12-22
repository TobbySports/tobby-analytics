import * as THREE from 'three';
import type { AnnotationBaseRendererOptions } from '../../../factories/rendering/annotation-base-options.factory';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import type { ReadonlyTimeCode } from '../../playback/playback.class';
import { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import { RenderingType } from '../rendering.model';
import { frameColorGlsl, isFrameDecoded, videoUvTransform, type VideoImageSource } from './video-effects.renderers';

export interface ChromaKeyColor {
  r: number;
  g: number;
  b: number;
  threshold?: number;
  smoothing?: number;
}
export type ChromaKeyMaskType = 'normal' | 'mono' | 'color';
export const MaxChromaKeyColors = 32;
/**
 * Ancho mínimo de la máscara (sin pasar del video). Un tercio de un video 4K alcanza, pero en
 * uno de 720p las piernas de un jugador quedaban en uno o dos puntos y salían transparentes.
 */
const MinMaskWidth = 1280;

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

const maskFragmentShader = /* glsl */ `
  uniform sampler2D frame;
  ${frameColorGlsl}
  uniform vec3 chromaColors[${MaxChromaKeyColors}];
  uniform vec3 chromaParams[${MaxChromaKeyColors}];
  uniform int colorCount;
  uniform mat3 uvTransform;
  varying vec2 vUv;
  void main() {
    vec2 imageUv = (uvTransform * vec3(vUv, 1.0)).xy;
    vec3 srgb = frameSrgb(texture2D(frame, imageUv));
    float alpha = 1.0;
    for (int i = 0; i < ${MaxChromaKeyColors}; i++) {
      if (i >= colorCount) break;
      vec3 p = chromaParams[i];
      alpha = min(alpha, smoothstep(p.x, p.x + p.y, distance(chromaColors[i], srgb)));
    }
    gl_FragColor = vec4(alpha, alpha, alpha, 1.0);
  }
`;

const frameFragmentShader = /* glsl */ `
  uniform sampler2D frame;
  ${frameColorGlsl}
  uniform sampler2D mask;
  uniform int maskType;
  uniform float blurRadius;
  uniform vec2 maskTexelSize;
  uniform float opacity;
  uniform mat3 uvTransform;
  varying vec2 vUv;
  float gaussianMask(vec2 uv) {
    vec2 o = maskTexelSize * max(0.0, blurRadius);
    float center = texture2D(mask, uv).r * 4.0;
    float sides = texture2D(mask, uv + vec2(o.x, 0.0)).r
                + texture2D(mask, uv - vec2(o.x, 0.0)).r
                + texture2D(mask, uv + vec2(0.0, o.y)).r
                + texture2D(mask, uv - vec2(0.0, o.y)).r;
    float corners = texture2D(mask, uv + o).r + texture2D(mask, uv - o).r
                  + texture2D(mask, uv + vec2(o.x, -o.y)).r
                  + texture2D(mask, uv + vec2(-o.x, o.y)).r;
    return (center + sides * 2.0 + corners) / 16.0;
  }
  void main() {
    float alpha = gaussianMask(vUv);
    vec2 imageUv = (uvTransform * vec3(vUv, 1.0)).xy;
    vec3 color = frameLinear(texture2D(frame, imageUv));
    if (maskType == 1) {
      gl_FragColor = vec4(vec3(1.0 - alpha), opacity);
    } else if (maskType == 2) {
      vec3 guide = sRGBTransferEOTF(vec4(0.8039, 0.9490, 0.3372, 1.0)).rgb;
      gl_FragColor = vec4(mix(guide, color, alpha), opacity);
    } else {
      gl_FragColor = vec4(color, alpha * opacity);
    }
    #include <colorspace_fragment>
  }
`;

const MaskTypeIndex: Record<ChromaKeyMaskType, number> = { normal: 0, mono: 1, color: 2 };

/**
 * Vuelve a componer el vídeo sobre las anotaciones conservando sólo lo que no
 * coincide con el chroma. La comparación costosa se hace en una máscara de
 * resolución reducida y el cuadro visible sólo suaviza esa máscara.
 */
export class ChromaKeyRenderer extends BaseObjectRenderer<AnnotationBaseRendererOptions> {
  private readonly _maskUniforms = {
    frame: { value: null as THREE.Texture | null },
    frameDecoded: { value: false },
    uvTransform: { value: new THREE.Matrix3() },
    chromaColors: { value: Array.from({ length: MaxChromaKeyColors }, () => new THREE.Vector3()) },
    chromaParams: { value: Array.from({ length: MaxChromaKeyColors }, () => new THREE.Vector3()) },
    colorCount: { value: 0 },
  };
  private readonly _maskMaterial = new THREE.ShaderMaterial({
    uniforms: this._maskUniforms,
    vertexShader,
    fragmentShader: maskFragmentShader,
    depthWrite: false,
  });
  private readonly _maskScene = new THREE.Scene();
  private readonly _maskCamera = new THREE.OrthographicCamera(0, 1, 1, 0, 0, 2);
  private readonly _maskMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this._maskMaterial);
  private readonly _maskTarget = new THREE.WebGLRenderTarget(512, 512, {
    depthBuffer: false,
    stencilBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    format: THREE.RedFormat,
    type: THREE.UnsignedByteType,
  });
  private readonly _frameUniforms = {
    frame: { value: null as THREE.Texture | null },
    frameDecoded: { value: false },
    mask: { value: this._maskTarget.texture },
    opacity: { value: 1 },
    // Alias de diagnóstico: conserva la superficie pública que ya usaban las
    // pruebas y las herramientas de inspección, aunque el cálculo viva en la máscara.
    chromaParams: this._maskUniforms.chromaParams,
    uvTransform: { value: new THREE.Matrix3() },
    maskType: { value: 0 },
    blurRadius: { value: 1 },
    maskTexelSize: { value: new THREE.Vector2(1 / 512, 1 / 512) },
  };
  private readonly _material = new THREE.ShaderMaterial({
    uniforms: this._frameUniforms,
    vertexShader,
    fragmentShader: frameFragmentShader,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  readonly frameMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this._material);
  private _maskType: ChromaKeyMaskType = 'normal';
  private _resolutionFactor = 0.33;
  private _maskWidth = 512;
  private _maskHeight = 512;
  private _maskDirty = true;
  /** Versión de la textura del video con la que se calculó la máscara. */
  private _maskTextureVersion = -1;
  private readonly _renderMask = () => {
    const texture = this._maskUniforms.frame.value as THREE.Texture | null;
    if (!texture || !this.frameMesh.visible) return;
    // Un cuadro nuevo del video también obliga a recalcular la máscara. Antes solo contaba el
    // cambio de tiempo: al saltar con el video en pausa, la máscara se calculaba con el cuadro
    // viejo (el nuevo llega después, con `seeked`) y el recorte mostraba la silueta anterior.
    if (texture.version !== this._maskTextureVersion) this._maskDirty = true;
    if (!this._maskDirty) return;
    this._maskDirty = false;
    this._maskTextureVersion = texture.version;
    this.renderEngine.renderToTarget(this._maskTarget, this._maskScene, this._maskCamera);
  };

  constructor(
    context: RenderingContext,
    rendererId: string,
    options: AnnotationBaseRendererOptions,
    type = VideoComponentType.ChromaKey,
    renderingType = RenderingType.Annotation,
  ) {
    super(context, rendererId, options, type, renderingType);
    this._maskCamera.position.z = 1;
    this._maskMesh.position.set(0.5, 0.5, 0);
    this._maskScene.add(this._maskMesh);
    this.frameMesh.visible = false;
    this.addMesh(this.frameMesh, 'frame', false, false, this.rootGroupObject);
    this.renderEngine.on('renderPreStage', this._renderMask);
    const settings = this.media?.chromaKey;
    this.setResolutionFactor(settings?.resolutionFactor?.value ?? 0.33);
    this.setColors((settings?.colors.values ?? []) as ChromaKeyColor[]);
    this.setBlurRadius(settings?.blurRadius.value ?? 1);
  }

  get colorCount(): number {
    return this._maskUniforms.colorCount.value;
  }
  get maskType(): ChromaKeyMaskType {
    return this._maskType;
  }
  get resolutionFactor(): number {
    return this._resolutionFactor;
  }
  get maskResolution(): readonly [number, number] {
    return [this._maskWidth, this._maskHeight];
  }

  setColors(colors: readonly ChromaKeyColor[]): void {
    const list = colors.slice(0, MaxChromaKeyColors);
    list.forEach((c, i) => {
      this._maskUniforms.chromaColors.value[i].set(c.r, c.g, c.b);
      this._maskUniforms.chromaParams.value[i].set(
        Math.max(0, Number.isFinite(c.threshold) ? c.threshold! : 0),
        Math.max(0.000001, Number.isFinite(c.smoothing) ? c.smoothing! : 0),
        1,
      );
    });
    for (let i = list.length; i < MaxChromaKeyColors; i++)
      this._maskUniforms.chromaParams.value[i].set(0, 0, 0);
    this._maskUniforms.colorCount.value = list.length;
    this._maskDirty = true;
    this._updateFrame();
  }

  setBlurRadius(radius: number): void {
    this._frameUniforms.blurRadius.value = Math.max(0, radius);
    this.markRenderAsDirty();
  }

  setResolutionFactor(factor: number): void {
    const valid = Number.isFinite(factor) ? Math.min(1, Math.max(0.05, factor)) : 0.33;
    if (valid === this._resolutionFactor && this._maskWidth !== 512) return;
    this._resolutionFactor = valid;
    this._updateMaskResolution(this._frameUniforms.frame.value);
    this._maskDirty = true;
    this.markRenderAsDirty();
  }

  setMaskType(maskType: ChromaKeyMaskType): void {
    this._maskType = maskType;
    this._frameUniforms.maskType.value = MaskTypeIndex[maskType];
    this.setIsEdition(maskType !== 'normal');
    this.markRenderAsDirty();
  }

  protected override onMedia(): void {
    const settings = this.media?.chromaKey;
    this.setResolutionFactor(settings?.resolutionFactor?.value ?? 0.33);
    this.setColors((settings?.colors.values ?? []) as ChromaKeyColor[]);
    this.setBlurRadius(settings?.blurRadius.value ?? 1);
  }
  protected override onOpacity(): void {
    this._frameUniforms.opacity.value = this.opacity;
    this.markRenderAsDirty();
  }
  protected override onUpdate(_t: ReadonlyTimeCode | null): void {
    this._updateFrame();
  }
  protected override onResize(): void {
    this._updateFrame();
  }
  protected override onDestroy(): void {
    this.renderEngine.off('renderPreStage', this._renderMask);
    this._maskScene.remove(this._maskMesh);
    this._maskMesh.geometry.dispose();
    this._maskMaterial.dispose();
    this._maskTarget.dispose();
    this.frameMesh.geometry.dispose();
    this._material.dispose();
  }

  private _updateMaskResolution(texture: THREE.Texture | null): void {
    const image = texture?.image as
      { videoWidth?: number; videoHeight?: number; width?: number; height?: number } | undefined;
    const sourceWidth = image?.videoWidth || image?.width || 0;
    const sourceHeight = image?.videoHeight || image?.height || 0;
    const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
    const factor = sourceWidth ? Math.min(1, Math.max(this._resolutionFactor, MinMaskWidth / sourceWidth)) : 1;
    const width = sourceWidth ? even(sourceWidth * factor) : 512;
    const height = sourceHeight ? even(sourceHeight * factor) : 512;
    if (width === this._maskWidth && height === this._maskHeight) return;
    this._maskWidth = width;
    this._maskHeight = height;
    this._maskTarget.setSize(width, height);
    this._frameUniforms.maskTexelSize.value.set(1 / width, 1 / height);
    this._maskDirty = true;
  }

  private _updateFrame(): void {
    const source =
      this.renderEngine.getImageMediaRenderer() as unknown as Partial<VideoImageSource> | null;
    const texture = source?.getTexture?.() ?? null;
    const rect = source?.getVideoRect?.() ?? null;
    this.rootGroupObject.position.set(0, 0, 0);
    if (texture && rect) {
      const transform = videoUvTransform(source as VideoImageSource, rect);
      this._maskUniforms.uvTransform.value.copy(transform);
      this._frameUniforms.uvTransform.value.copy(transform);
      this._maskUniforms.frame.value = texture;
      this._frameUniforms.frame.value = texture;
      this._maskUniforms.frameDecoded.value = this._frameUniforms.frameDecoded.value = isFrameDecoded(texture);
      this._updateMaskResolution(texture);
      this.frameMesh.position.set(rect.x + rect.width / 2, rect.y + rect.height / 2, 0);
      this.frameMesh.scale.set(rect.width, rect.height, 1);
      this._maskDirty = true;
    } else {
      this._maskUniforms.frame.value = null;
      this._frameUniforms.frame.value = null;
    }
    this.frameMesh.visible = !!texture && !!rect && this.colorCount > 0;
    this.markRenderAsDirty();
  }
}
