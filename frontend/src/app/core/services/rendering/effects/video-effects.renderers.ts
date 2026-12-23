import * as THREE from 'three';
import type { AnnotationBaseRendererOptions } from '../../../factories/rendering/annotation-base-options.factory';
import type { ColorField, ValueField, Vector3 } from '../../../factories/rendering/controlled-value.model';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { cssAlpha, cssToThreeColor } from '../../../utils/color.utils';
import type { ReadonlyTimeCode } from '../../playback/playback.class';
import { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import { RenderingType } from '../rendering.model';

/** Lo que estos efectos necesitan del video del lienzo. */
export interface VideoImageSource {
  getTexture(): THREE.Texture | null;
  canvasToUv(x: number, y: number): [number, number] | null;
  getVideoRect(): { x: number; y: number; width: number; height: number } | null;
  readRegion?(u0: number, v0: number, u1: number, v1: number, maxSize?: number): { data: Uint8ClampedArray; width: number; height: number } | null;
}

/**
 * Si la GPU ya entrega este cuadro en lineal. three.js sube los videos (`VideoTexture`) sin
 * convertir, pero las demás texturas sRGB (cuadros de WebCodecs, copias en un lienzo y los de
 * la exportación) las convierte la GPU al leerlas. Convertirlas otra vez en el sombreado
 * oscurecía la lupa, el arrastre y el recorte del césped.
 */
export function isFrameDecoded(texture: THREE.Texture | null): boolean {
  return !!texture && !(texture as Partial<THREE.VideoTexture>).isVideoTexture && texture.colorSpace === THREE.SRGBColorSpace;
}

/** Color del cuadro en sRGB o en lineal, venga la textura convertida o no (ver `isFrameDecoded`). */
export const frameColorGlsl = /* glsl */ `
  uniform bool frameDecoded;
  vec3 frameSrgb(vec4 texel) { return frameDecoded ? sRGBTransferOETF(texel).rgb : texel.rgb; }
  vec3 frameLinear(vec4 texel) { return frameDecoded ? texel.rgb : sRGBTransferEOTF(texel).rgb; }
`;

/** Transformación desde el rectángulo visible hasta la imagen, incluida su rotación. */
export function videoUvTransform(source: VideoImageSource, rect: { x: number; y: number; width: number; height: number }): THREE.Matrix3 {
  const origin = source.canvasToUv(rect.x, rect.y) ?? [0, 0];
  const right = source.canvasToUv(rect.x + rect.width, rect.y) ?? [1, 0];
  const bottom = source.canvasToUv(rect.x, rect.y + rect.height) ?? [0, 1];
  return new THREE.Matrix3().set(right[0] - origin[0], bottom[0] - origin[0], origin[0], right[1] - origin[1], bottom[1] - origin[1], origin[1], 0, 0, 1);
}

function findVideoSource(renderer: BaseObjectRenderer<any>): VideoImageSource | null {
  const media = renderer.renderEngine.getImageMediaRenderer() as unknown as Partial<VideoImageSource> | null;
  return media && typeof media.getTexture === 'function' && typeof media.canvasToUv === 'function' ? (media as VideoImageSource) : null;
}

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Color que mas se repite en la zona (el cesped alrededor de un jugador),
 * como la referencia: cada pixel cae en una de 64 cajas segun su luminancia,
 * su tono y su luminosidad (los 2 bits altos de cada uno) y se promedia el
 * color de la caja mas llena. RGB 0..1; `null` si no hay pixeles.
 */
export function dominantColor(rgba: Uint8ClampedArray): [number, number, number] | null {
  const sums = new Float64Array(64 * 4);
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const [hue, , lightness] = byteHsl(r, g, b);
    const luma = Math.trunc(r * 0.2126 + g * 0.7152 + b * 0.0722);
    const box = ((luma & 192) >> 2) + ((hue & 192) >> 4) + ((lightness & 192) >> 6);
    sums[box * 4] += r;
    sums[box * 4 + 1] += g;
    sums[box * 4 + 2] += b;
    sums[box * 4 + 3]++;
  }
  let best = -1;
  for (let box = 0; box < 64; box++) {
    if (sums[box * 4 + 3] > (best < 0 ? 0 : sums[best * 4 + 3])) best = box;
  }
  if (best < 0) return null;
  const count = sums[best * 4 + 3];
  return [Math.trunc(sums[best * 4] / count) / 255, Math.trunc(sums[best * 4 + 1] / count) / 255, Math.trunc(sums[best * 4 + 2] / count) / 255];
}

/** Tono y saturacion en 0..255 y luminosidad en 0..255 (enteros), como la referencia. */
function byteHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) >> 1;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const sat = l > 127 ? d / (510 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  return [h * 255, sat * 255, l];
}

// -- Lupa -------------------------------------------------------------------------

export interface MagnifierOptions extends AnnotationBaseRendererOptions {
  color: ColorField;
  zoom: ValueField;
  radius: ValueField;
  strokeWidth: ValueField;
  shadowColor: ColorField;
  shadowWidth: ValueField;
}

/** Cuanto del alto del video entra en la lupa segun el zoom (0..1): mas zoom, menos area. */
export function magnifierSpan(zoom: number): number {
  return 0.12 + 0.1 * (1.0 - zoom);
}

/**
 * Lupa: un circulo que muestra ampliada la zona del video donde esta
 * ubicado, con borde y sombra. El anclaje permite correr el circulo del
 * punto que amplia.
 */
export class MagnifierRenderer extends BaseObjectRenderer<MagnifierOptions> {
  private readonly _material = new THREE.ShaderMaterial({
    uniforms: {
      frame: { value: null },
      frameDecoded: { value: false },
      center: { value: new THREE.Vector2(0.5, 0.5) },
      span: { value: new THREE.Vector2(0.1, 0.1) },
      uvTransform: { value: new THREE.Matrix3() },
      color: { value: new THREE.Color() },
      opacity: { value: 1 },
      circleRadius: { value: 0.45 },
      strokeWidth: { value: 0.04 },
      shadowColor: { value: new THREE.Color() },
      shadowOffset: { value: new THREE.Vector2(0.01, 0.01) },
      shadowWidth: { value: 0.008 },
      hasFrame: { value: false },
    },
    vertexShader,
    fragmentShader: /* glsl */ `
      uniform sampler2D frame;
      ${frameColorGlsl}
      uniform vec2 center;
      uniform vec2 span;
      uniform mat3 uvTransform;
      uniform vec3 color;
      uniform float opacity;
      uniform float circleRadius;
      uniform float strokeWidth;
      uniform vec3 shadowColor;
      uniform vec2 shadowOffset;
      uniform float shadowWidth;
      uniform bool hasFrame;
      varying vec2 vUv;
      void main() {
        // Como la referencia: el círculo con el video ampliado, un borde
        // centrado en el radio (con los bordes suavizados) y una sombra corrida.
        vec2 circleUV = vUv - vec2(0.5);
        float circleDist = length(circleUV);
        float circleT = pow(smoothstep(circleRadius + strokeWidth, circleRadius, circleDist), 10.0);
        float strokeT = smoothstep(circleRadius - strokeWidth, circleRadius, circleDist)
                      - smoothstep(circleRadius, circleRadius + strokeWidth, circleDist);
        strokeT = pow(clamp(strokeT, 0.0, 1.0), 10.0);
        float shadowDist = length(circleUV - shadowOffset);
        float shadowT = smoothstep(circleRadius + strokeWidth + shadowWidth, circleRadius, shadowDist)
                      - smoothstep(circleRadius, circleRadius - strokeWidth - shadowWidth, circleDist);
        shadowT = pow(clamp(shadowT, 0.0, 1.0), 2.0);
        vec4 zoomColor = vec4(0.0, 0.0, 0.0, 1.0);
        if (hasFrame) {
          // De -1 a 1 por el ancho de la lupa, por la zona que pide el aumento.
          vec2 offset = (uvTransform * vec3((vUv * 2.0 - 1.0) * span, 0.0)).xy;
          // En lineal, como el resto del dibujo.
          zoomColor = vec4(frameLinear(texture2D(frame, center + offset)), 1.0);
        }
        vec4 finalColor = zoomColor * circleT * (1.0 - strokeT) + vec4(color, 1.0) * strokeT + vec4(shadowColor, 0.5) * shadowT;
        gl_FragColor = vec4(finalColor.rgb, finalColor.a * opacity);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  readonly lensMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this._material);

  constructor(context: RenderingContext, rendererId: string, options: MagnifierOptions, type = VideoComponentType.Magnifier, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this.addMesh(this.lensMesh, 'magnifier', true, false, this.groupObject);
    this.updateMaterial();
    this.updateGeometry();
  }

  get uniforms(): Record<string, THREE.IUniform> {
    return this._material.uniforms;
  }

  override updateGeometry(): void {
    const radius = Math.max(this.options.radius.value, 1e-6);
    this.lensMesh.scale.set(radius, radius, 1);
    const anchor = this.options.anchorPointVisualization;
    this.groupObject.position.set(radius * anchor.x.value, radius * anchor.y.value, 0);
    this._updateSource();
    this.markRenderAsDirty();
  }

  override updateMaterial(): void {
    const o = this.options;
    const u = this._material.uniforms;
    (u['color'].value as THREE.Color).set(cssToThreeColor(o.color.color));
    u['opacity'].value = cssAlpha(o.color.color) * this.opacity;
    u['strokeWidth'].value = o.strokeWidth.value;
    (u['shadowColor'].value as THREE.Color).set(cssToThreeColor(o.shadowColor.color));
    u['shadowWidth'].value = o.shadowWidth.value;
    this.markRenderAsDirty();
  }

  protected override onUpdate(_t: ReadonlyTimeCode | null): void {
    this.updateGeometry();
  }

  protected override onOpacity(): void {
    this.updateMaterial();
  }

  protected override onDestroy(): void {
    this.lensMesh.geometry.dispose();
    this._material.dispose();
  }

  /** La zona que se amplía sale de dónde quedó la lupa: antes de seguir al jugador sería la del cuadro anterior. */
  protected override onPlaced(): void {
    this._updateSource();
  }

  /** Textura del video y zona a ampliar (el punto donde esta la lupa). */
  private _updateSource(): void {
    const source = findVideoSource(this);
    const u = this._material.uniforms;
    const texture = source?.getTexture() ?? null;
    const rect = source?.getVideoRect() ?? null;
    const position = this.rootGroupObject.position;
    const uv = source?.canvasToUv(position.x, position.y) ?? null;
    u['hasFrame'].value = !!texture && !!uv;
    u['frame'].value = texture;
    u['frameDecoded'].value = isFrameDecoded(texture);
    if (uv && rect) {
      (u['uvTransform'].value as THREE.Matrix3).copy(videoUvTransform(source!, rect));
      (u['center'].value as THREE.Vector2).set(uv[0], uv[1]);
      const span = magnifierSpan(this.options.zoom.value);
      // Cuadrado en pantalla: en X se divide por la proporcion del video.
      (u['span'].value as THREE.Vector2).set(span * (rect.height / rect.width), span);
      this.markResourcesAsReady();
    }
  }
}

// -- Arrastrador -------------------------------------------------------------------------

export interface DraggerOptions extends AnnotationBaseRendererOptions {
  threshold: ValueField;
  smoothing: ValueField;
  sourceOpacity: ValueField;
  fade: ValueField;
  sizeFactor: ValueField;
  scaleFactor: ValueField;
  startPoint: Vector3;
  endPoint: Vector3;
}

/**
 * Zona del jugador como la referencia: medio ancho 0,03 del video y medio
 * alto 0,08 × proporcion del lienzo (con `scaleFactor` 1). La copia mide
 * 4,2 y 2 veces esa media zona.
 */
const DraggerScaleRelative = { x: 0.03, y: 0.08 };
const DraggerMeshFactor = { x: 4.2, y: 2 };

const draggerFragment = /* glsl */ `
  uniform sampler2D frame;
  ${frameColorGlsl}
  uniform vec2 regionCenter;
  uniform vec2 regionHalf;
  uniform mat3 uvTransform;
  uniform vec3 chromaColor;
  uniform float threshold;
  uniform float smoothing;
  uniform float fade;
  uniform float opacity;
  uniform bool hasFrame;
  uniform bool isSource;
  uniform float imageOpacity;
  varying vec2 vUv;
  void main() {
    if (!hasFrame) {
      discard;
    }
    vec2 offset = (uvTransform * vec3((vUv * 2.0 - 1.0) * regionHalf, 0.0)).xy;
    vec2 uv = regionCenter + offset;
    // Se compara en sRGB, como se eligio el color del cesped, y se dibuja en lineal.
    vec4 texel = texture2D(frame, uv);
    vec3 srgb = frameSrgb(texel);
    vec3 linear = frameLinear(texel);
    float key = smoothstep(threshold, threshold + max(smoothing, 0.000001), distance(srgb, chromaColor));
    // Borde circular esfumado.
    float solid = (1.0 - fade) * 0.5;
    float circle = 1.0 - smoothstep(min(solid, 0.499999), 0.5, length(vUv - 0.5));
    // En el origen, como la referencia: el jugador se tapa con el color del cesped
    // y queda sólo 'imageOpacity' de él.
    vec3 rgb = isSource ? mix(sRGBTransferEOTF(vec4(chromaColor, 1.0)).rgb, linear, imageOpacity) : linear;
    gl_FragColor = vec4(rgb, key * circle * opacity);
    #include <colorspace_fragment>
  }
`;

function draggerMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      frame: { value: null },
      frameDecoded: { value: false },
      regionCenter: { value: new THREE.Vector2(0.5, 0.5) },
      regionHalf: { value: new THREE.Vector2(0.05, 0.05) },
      uvTransform: { value: new THREE.Matrix3() },
      chromaColor: { value: new THREE.Vector3(0, 0.5, 0) },
      threshold: { value: 0.2 },
      smoothing: { value: 0.05 },
      fade: { value: 0.5 },
      opacity: { value: 1 },
      hasFrame: { value: false },
      isSource: { value: false },
      imageOpacity: { value: 1 },
    },
    vertexShader,
    fragmentShader: draggerFragment,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
}

/**
 * Arrastrador: recorta al jugador del cesped (por color) en su lugar y lo
 * lleva a otro punto, para mostrar donde deberia estar. En el origen queda
 * un fantasma con `sourceOpacity`. Las transiciones 'moveIn' y 'moveOut' lo
 * mueven entre el inicio y el final.
 */
export class DraggerRenderer extends BaseObjectRenderer<DraggerOptions> {
  private readonly _ghostMaterial = draggerMaterial();
  private readonly _movedMaterial = draggerMaterial();
  readonly ghostMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this._ghostMaterial);
  readonly movedMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this._movedMaterial);
  private _chroma: [number, number, number] | null = null;

  constructor(context: RenderingContext, rendererId: string, options: DraggerOptions, type = VideoComponentType.Dragger, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this.ghostMesh.visible = false;
    this.movedMesh.visible = false;
    this.ghostMesh.renderOrder = 1;
    this.movedMesh.renderOrder = 1;
    // El arrastrador se ubica con sus puntos: el grupo se lleva al origen del lienzo.
    this.addMesh(this.ghostMesh, 'dragged', false, false, this.rootGroupObject);
    this.addMesh(this.movedMesh, 'dragging', true, false, this.rootGroupObject);
    this.updateMaterial();
  }

  /** Color del cesped detectado (RGB 0..1) o `null` si todavia no se pudo leer. */
  get chromaColor(): [number, number, number] | null {
    return this._chroma;
  }

  /** Vuelve a medir el color del cesped (ej. despues de mover la zona). */
  resetChromaColor(): void {
    this._chroma = null;
    this.markUpdateAsDirty();
  }

  override updateMaterial(): void {
    const o = this.options;
    for (const material of [this._ghostMaterial, this._movedMaterial]) {
      const u = material.uniforms;
      u['threshold'].value = o.threshold.value;
      u['smoothing'].value = o.smoothing.value;
      u['fade'].value = o.fade.value;
    }
    this._ghostMaterial.uniforms['isSource'].value = true;
    this._ghostMaterial.uniforms['imageOpacity'].value = o.sourceOpacity.value;
    this._ghostMaterial.uniforms['opacity'].value = this.opacity;
    this._movedMaterial.uniforms['opacity'].value = this.opacity;
    this.markRenderAsDirty();
  }

  protected override onUpdate(_t: ReadonlyTimeCode | null): void {
    this._layout();
  }

  protected override onOpacity(): void {
    this.updateMaterial();
  }

  protected override onMedia(): void {
    this.resetChromaColor();
  }

  protected override onDestroy(): void {
    this.ghostMesh.geometry.dispose();
    this.movedMesh.geometry.dispose();
    this._ghostMaterial.dispose();
    this._movedMaterial.dispose();
  }

  private _layout(): void {
    const o = this.options;
    // Las posiciones son absolutas en el lienzo: el renderer no se desplaza.
    this.rootGroupObject.position.set(0, 0, 0);
    // Media zona en la imagen (fraccion del video) y tamaño de la copia en el lienzo, como la referencia.
    const aspect = this.renderEngine.getAspectRatio();
    const halfUv: [number, number] = [DraggerScaleRelative.x * o.scaleFactor.value, DraggerScaleRelative.y * o.scaleFactor.value * aspect];
    const size = { x: halfUv[0] * DraggerMeshFactor.x, y: halfUv[1] * DraggerMeshFactor.y };
    const start = o.startPoint;
    const end = o.endPoint;
    const inProgress = this.animationDatas['moveIn']?.progress;
    const outProgress = this.animationDatas['moveOut']?.progress;
    const dx = end.x.value - start.x.value;
    const dy = end.y.value - start.y.value;
    let x = end.x.value;
    let y = end.y.value;
    if (outProgress !== undefined) {
      x = end.x.value - dx * outProgress;
      y = end.y.value - dy * outProgress;
    } else if (inProgress !== undefined) {
      x = start.x.value + dx * inProgress;
      y = start.y.value + dy * inProgress;
    }
    this.ghostMesh.position.set(start.x.value, start.y.value, 0);
    this.ghostMesh.scale.set(size.x, size.y, 1);
    this.movedMesh.position.set(x, y, 0);
    this.movedMesh.scale.set(size.x * o.sizeFactor.value, size.y * o.sizeFactor.value, 1);
    this._updateSource(halfUv);
    this.markRenderAsDirty();
  }

  /** Zona del jugador en la imagen y color del cesped alrededor. */
  private _updateSource(halfUv: [number, number]): void {
    const source = findVideoSource(this);
    const rect = source?.getVideoRect() ?? null;
    // Como la referencia, la zona se toma alrededor de la posicion de la pieza.
    const position = this.options.position;
    const uv = source?.canvasToUv(position.x.value, position.y.value) ?? null;
    const texture = source?.getTexture() ?? null;
    if (!source || !rect || !uv || !texture) {
      this.ghostMesh.visible = false;
      this.movedMesh.visible = false;
      return;
    }
    const transform = videoUvTransform(source, rect);
    if (!this._chroma) {
      const m = transform.elements;
      const extentX = Math.abs(m[0]) * halfUv[0] + Math.abs(m[3]) * halfUv[1];
      const extentY = Math.abs(m[1]) * halfUv[0] + Math.abs(m[4]) * halfUv[1];
      const region = source.readRegion?.(uv[0] - extentX, uv[1] - extentY, uv[0] + extentX, uv[1] + extentY) ?? null;
      this._chroma = region ? dominantColor(region.data) : null;
    }
    const ready = !!this._chroma;
    for (const material of [this._ghostMaterial, this._movedMaterial]) {
      const u = material.uniforms;
      u['frame'].value = texture;
    u['frameDecoded'].value = isFrameDecoded(texture);
      u['hasFrame'].value = ready;
      (u['uvTransform'].value as THREE.Matrix3).copy(transform);
      (u['regionCenter'].value as THREE.Vector2).set(uv[0], uv[1]);
      (u['regionHalf'].value as THREE.Vector2).set(halfUv[0], halfUv[1]);
      if (this._chroma) {
        (u['chromaColor'].value as THREE.Vector3).set(...this._chroma);
      }
    }
    this.ghostMesh.visible = ready;
    this.movedMesh.visible = ready;
    if (ready) {
      this.markResourcesAsReady();
    }
  }
}
