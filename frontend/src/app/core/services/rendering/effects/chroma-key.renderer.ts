import * as THREE from 'three';
import type { AnnotationBaseRendererOptions } from '../../../factories/rendering/annotation-base-options.factory';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import type { ReadonlyTimeCode } from '../../playback/playback.class';
import { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import { RenderingType } from '../rendering.model';
import { videoUvTransform, type VideoImageSource } from './video-effects.renderers';

/**
 * Un color a recortar (el cesped, las lineas...): RGB 0..1 en sRGB, cuanto
 * se parece un pixel para recortarlo (`threshold`) y cuanto se esfuma el
 * borde (`smoothing`).
 */
export interface ChromaKeyColor {
  r: number;
  g: number;
  b: number;
  threshold?: number;
  smoothing?: number;
}

/** Como se ve: normal, la mascara en blanco y negro o el recorte en color (edicion). */
export type ChromaKeyMaskType = 'normal' | 'mono' | 'color';

export const MaxChromaKeyColors = 32;

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D frame;
  uniform vec3 chromaColors[${MaxChromaKeyColors}];
  uniform vec3 chromaParams[${MaxChromaKeyColors}];
  uniform int colorCount;
  uniform int maskType;
  uniform float blurRadius;
  uniform vec2 texelSize;
  uniform float opacity;
  uniform mat3 uvTransform;
  varying vec2 vUv;

  // 1 = se dibuja (no se parece a ningun color), 0 = se recorta.
  float keyAt(vec2 uv) {
    vec2 imageUv = (uvTransform * vec3(uv, 1.0)).xy;
    // La textura de video llega en sRGB (three no la decodifica en shaders propios).
    vec3 srgb = texture2D(frame, imageUv).rgb;
    float alpha = 1.0;
    for (int i = 0; i < ${MaxChromaKeyColors}; i++) {
      if (i >= colorCount) {
        break;
      }
      vec3 p = chromaParams[i];
      alpha = min(alpha, smoothstep(p.x, p.x + p.y, distance(chromaColors[i], srgb)));
    }
    return alpha;
  }

  void main() {
    // Promedio con los vecinos: bordes suaves sin dientes.
    vec2 o = texelSize * blurRadius;
    float alpha = (keyAt(vUv) * 4.0 + keyAt(vUv + vec2(o.x, 0.0)) + keyAt(vUv - vec2(o.x, 0.0)) + keyAt(vUv + vec2(0.0, o.y)) + keyAt(vUv - vec2(0.0, o.y))) / 8.0;
    vec3 color = sRGBTransferEOTF(texture2D(frame, (uvTransform * vec3(vUv, 1.0)).xy)).rgb;
    if (maskType == 1) {
      gl_FragColor = vec4(vec3(1.0 - alpha), opacity);
    } else {
      gl_FragColor = vec4(color, alpha * opacity);
    }
    #include <colorspace_fragment>
  }
`;

const MaskTypeIndex: Record<ChromaKeyMaskType, number> = { normal: 0, mono: 1, color: 2 };

/**
 * Chroma key: vuelve a dibujar el video encima de las anotaciones que lo
 * usan, pero solo lo que no es del color recortado (los jugadores). Asi una
 * flecha o un circulo "pintan el suelo" y quedan por debajo de los jugadores.
 * El motor lo pone en su propia escena, justo despues de esas anotaciones.
 */
export class ChromaKeyRenderer extends BaseObjectRenderer<AnnotationBaseRendererOptions> {
  private readonly _material = new THREE.ShaderMaterial({
    uniforms: {
      frame: { value: null },
      opacity: { value: 1 },
      uvTransform: { value: new THREE.Matrix3() },
      chromaColors: { value: Array.from({ length: MaxChromaKeyColors }, () => new THREE.Vector3()) },
      chromaParams: { value: Array.from({ length: MaxChromaKeyColors }, () => new THREE.Vector3()) },
      colorCount: { value: 0 },
      maskType: { value: 0 },
      blurRadius: { value: 1 },
      texelSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  readonly frameMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this._material);
  private _maskType: ChromaKeyMaskType = 'normal';

  constructor(context: RenderingContext, rendererId: string, options: AnnotationBaseRendererOptions, type = VideoComponentType.ChromaKey, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this.frameMesh.visible = false;
    this.addMesh(this.frameMesh, 'frame', false, false, this.rootGroupObject);
    const settings = this.media?.chromaKey;
    this.setColors((settings?.colors.values ?? []) as ChromaKeyColor[]);
    this.setBlurRadius(settings?.blurRadius.value ?? 1);
  }

  get colorCount(): number {
    return this._material.uniforms['colorCount'].value;
  }

  get maskType(): ChromaKeyMaskType {
    return this._maskType;
  }

  /** Colores a recortar (como mucho 32). Sin colores no se dibuja nada. */
  setColors(colors: readonly ChromaKeyColor[]): void {
    const u = this._material.uniforms;
    const list = colors.slice(0, MaxChromaKeyColors);
    list.forEach((c, i) => {
      (u['chromaColors'].value[i] as THREE.Vector3).set(c.r, c.g, c.b);
      (u['chromaParams'].value[i] as THREE.Vector3).set(Math.max(0, Number.isFinite(c.threshold) ? c.threshold! : 0), Math.max(0.000001, Number.isFinite(c.smoothing) ? c.smoothing! : 0), 1);
    });
    for (let i = list.length; i < MaxChromaKeyColors; i++) {
      (u['chromaParams'].value[i] as THREE.Vector3).set(0, 0, 0);
    }
    u['colorCount'].value = list.length;
    this._updateFrame();
  }

  setBlurRadius(radius: number): void {
    this._material.uniforms['blurRadius'].value = radius;
    this.markRenderAsDirty();
  }

  /** Modo de vista; los que no son "normal" son ayudas de edicion (arriba de todo). */
  setMaskType(maskType: ChromaKeyMaskType): void {
    this._maskType = maskType;
    this._material.uniforms['maskType'].value = MaskTypeIndex[maskType];
    this.setIsEdition(maskType !== 'normal');
    this.markRenderAsDirty();
  }

  protected override onMedia(): void {
    const settings = this.media?.chromaKey;
    this.setColors((settings?.colors.values ?? []) as ChromaKeyColor[]);
    this.setBlurRadius(settings?.blurRadius.value ?? 1);
  }

  protected override onOpacity(): void {
    this._material.uniforms['opacity'].value = this.opacity;
    this.markRenderAsDirty();
  }

  protected override onUpdate(_t: ReadonlyTimeCode | null): void {
    this._updateFrame();
  }

  protected override onResize(): void {
    this._updateFrame();
  }

  protected override onDestroy(): void {
    this.frameMesh.geometry.dispose();
    this._material.dispose();
  }

  /** Mismo lugar y textura que el video; visible solo con colores y video listo. */
  private _updateFrame(): void {
    const source = this.renderEngine.getImageMediaRenderer() as unknown as Partial<VideoImageSource> | null;
    const texture = source?.getTexture?.() ?? null;
    const rect = source?.getVideoRect?.() ?? null;
    // Las posiciones son absolutas en el lienzo.
    this.rootGroupObject.position.set(0, 0, 0);
    if (texture && rect) {
      (this._material.uniforms['uvTransform'].value as THREE.Matrix3).copy(videoUvTransform(source as VideoImageSource, rect));
      this._material.uniforms['frame'].value = texture;
      this.frameMesh.position.set(rect.x + rect.width / 2, rect.y + rect.height / 2, 0);
      this.frameMesh.scale.set(rect.width, rect.height, 1);
      const image = texture.image as { videoWidth?: number; videoHeight?: number; width?: number; height?: number } | undefined;
      const w = image?.videoWidth || image?.width || 1280;
      const h = image?.videoHeight || image?.height || 720;
      (this._material.uniforms['texelSize'].value as THREE.Vector2).set(1 / w, 1 / h);
    }
    this.frameMesh.visible = !!texture && !!rect && this.colorCount > 0;
    this.markRenderAsDirty();
  }
}
