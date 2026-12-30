import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { AnnotationBaseRendererOptions } from '../../../factories/rendering/annotation-base-options.factory';
import type { ColorField, SelectedField, ValueField, Vector2 } from '../../../factories/rendering/controlled-value.model';
import type { ShapePlanarType } from '../../../models/rendering/shape.model';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { cssAlpha, cssToThreeColor } from '../../../utils/color.utils';
import type { ReadonlyTimeCode } from '../../playback/playback.class';
import { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import { FillMaterial, FillType } from '../geometry/fill-material';
import { createPlanarShape, shapeOutline } from '../geometry/shape.utils';
import { RenderingType } from '../rendering.model';

// -- Circulo ------------------------------------------------------------------

export interface CircleOptions extends AnnotationBaseRendererOptions {
  fillColor: ColorField;
  radius: Vector2;
  fillType: SelectedField;
  fillSize: ValueField;
  fillRotation: ValueField;
  borderWidth: ValueField;
  borderColor: ColorField;
}

/** Ancho base del borde como fraccion del radio. */
const CircleBorderUnit = 0.05;
const CircleSegments = 64;

/**
 * Circulo o elipse (radio X e Y) con relleno (pleno, rayas o cuadros) y
 * borde. En 3D el borde es un poco mas ancho para que se vea en perspectiva.
 */
export class CircleRenderer extends BaseObjectRenderer<CircleOptions> {
  private readonly _transform = new THREE.Group();
  private readonly _fillMaterial = new FillMaterial({ sweepSpeed: 0.375 });
  /** Borde con un reflejo blanco arriba y abajo (como la referencia). */
  private readonly _borderMaterial = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color() }, opacity: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      uniform float opacity;
      varying vec2 vUv;
      void main() {
        float highlight = smoothstep(0.0, 0.125, clamp(abs(vUv.x - 0.5), 0.0, 0.125));
        gl_FragColor = vec4(mix(color, vec3(1.0), (1.0 - highlight) * 0.25), opacity);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  readonly fillMesh = new THREE.Mesh(new THREE.BufferGeometry(), this._fillMaterial);
  readonly borderMesh = new THREE.Mesh(new THREE.BufferGeometry(), this._borderMaterial);

  constructor(context: RenderingContext, rendererId: string, options: CircleOptions, type = VideoComponentType.Circle, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this.addMesh(this._transform, 'circle-transforms', false, false, this.groupObject);
    this.addMesh(this.fillMesh, 'circle-fill', true, false, this._transform);
    this.addMesh(this.borderMesh, 'circle-border', true, false, this._transform);
    this.updateGeometry();
    this.updateMaterial();
  }

  /** Ancho del borde relativo al radio (0..1). */
  get borderFraction(): number {
    return Math.min(1, CircleBorderUnit * (this.is3d ? 1.33 : 1.0) * this.options.borderWidth.value);
  }

  setRadius(): void {
    this._updateScale();
  }

  override updateGeometry(): void {
    const inner = 1 - this.borderFraction;
    this.fillMesh.geometry.dispose();
    this.fillMesh.geometry = new THREE.CircleGeometry(Math.max(inner, 1e-6), CircleSegments);
    this.borderMesh.geometry.dispose();
    this.borderMesh.geometry = new THREE.RingGeometry(Math.max(inner, 1e-6), 1, CircleSegments, 4);
    this.borderMesh.visible = this.borderFraction > 0;
    this._updateScale();
    this.markRenderAsDirty();
  }

  override updateMaterial(): void {
    const o = this.options;
    this._fillMaterial.update({
      color: cssToThreeColor(o.fillColor.color),
      opacity: cssAlpha(o.fillColor.color) * this.opacity,
      type: o.fillType.selected as FillType,
      size: o.fillSize.value,
      rotation: o.fillRotation.value,
    });
    (this._borderMaterial.uniforms['color'].value as THREE.Color).set(cssToThreeColor(o.borderColor.color));
    this._borderMaterial.uniforms['opacity'].value = cssAlpha(o.borderColor.color) * this.opacity;
    this.markRenderAsDirty();
  }

  protected override onOpacity(): void {
    this.updateMaterial();
  }

  protected override onUpdate(timeCode: ReadonlyTimeCode | null): void {
    // Las rayas avanzan y el brillo pasa con el tiempo del video (en segundos).
    if (timeCode) {
      this._fillMaterial.update({ time: timeCode.timeCount / 1000 });
      this.markRenderAsDirty();
    }
    this._updateScale();
  }

  protected override on3dPerspective(): void {
    this.updateGeometry();
  }

  protected override onDestroy(): void {
    this.fillMesh.geometry.dispose();
    this.borderMesh.geometry.dispose();
    this._fillMaterial.dispose();
    this._borderMaterial.dispose();
  }

  private _updateScale(): void {
    const factor = this.getPlayerScale();
    const rx = Math.max(factor * Math.abs(this.options.radius.x.value), 1e-6);
    const ry = Math.max(factor * Math.abs(this.options.radius.y.value), 1e-6);
    this._transform.scale.set(rx / factor, ry / factor, 1);
    this.groupObject.scale.set(factor, factor, 1);
    this.groupObject.position.set(2 * rx * this.options.anchorPointVisualization.x.value, 2 * ry * this.options.anchorPointVisualization.y.value, this.groupObject.position.z);
    // El brillo usa el tamano del relleno (al cuadrado, como la referencia).
    const size = new THREE.Vector2(rx * (1 - this.borderFraction), ry);
    this._fillMaterial.update({ sweepScale: size.multiply(size) });
    this.markRenderAsDirty();
  }
}

// -- Forma plana ----------------------------------------------------------------

export interface ShapePlanarOptions extends AnnotationBaseRendererOptions {
  color: ColorField;
  strokeColor: ColorField;
  strokeWidth: ValueField;
  size: Vector2;
  offsetWidth: ValueField;
  borderRadius: ValueField;
  shapeType: SelectedField<ShapePlanarType>;
  isGradient: { checked: boolean };
  fade: ValueField;
  offset: Vector2;
  repeat: Vector2;
  /** Imagen que rellena la forma (vacío = color pleno). */
  image?: { path: string; filterType?: string };
  /**
   * Forma centrada en su posición y anclaje hacia afuera (`+tamaño × anclaje`),
   * como la referencia; los hijos quedan en el centro. Sin la marca (dibujos
   * guardados antes), la forma sale de su esquina y el anclaje va hacia adentro.
   */
  centeredShape?: { checked: boolean };
  imageSize?: Vector2;
}

/** Desplazamiento y repetición base de la imagen según la forma (como la referencia). */
const BaseShapeTexture: Record<string, { offset: [number, number]; repeat: [number, number] }> = {
  rectangle: { offset: [0, 0], repeat: [1, 1] },
  triangle: { offset: [0.5, 0.4], repeat: [0.95, 0.95] },
  hexagon: { offset: [0.5, 0.5], repeat: [0.9, 0.9] },
  circle: { offset: [0.5, 0.5], repeat: [0.9, 0.9] },
};

/** Grosor del borde en pixeles por unidad de `strokeWidth`. */
const StrokeUnitPixels = 10.0;
/** Divisiones por curva del contorno (como la referencia). */
const ShapeDivisions = 30;
/** Margen al ajustarse a un hijo (`fitParentBounds`), como la referencia. */
const FitPadding = 1.05;

const shapeVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const shapeFragmentShader = /* glsl */ `
  uniform vec3 color;
  uniform float opacity;
  uniform float fade;
  uniform bool isGradient;
  uniform bool hasTexture;
  uniform bool flipTexture;
  uniform sampler2D frame;
  uniform vec2 offset;
  uniform vec2 repeat;
  varying vec2 vUv;
  void main() {
    float alpha = opacity;
    vec3 tint = color;
    if (hasTexture) {
      // La imagen se tiñe con el color y aporta su transparencia (como la referencia).
      vec2 uv = vUv * repeat + offset;
      if (flipTexture) uv.y = 1.0 - uv.y;
      vec4 texel = texture2D(frame, uv);
      tint *= texel.rgb;
      alpha *= texel.a;
    }
    if (isGradient) {
      // Degradado como la referencia: pleno a la izquierda y se esfuma hacia la derecha.
      alpha *= pow(max(1.0 - vUv.x, 0.0), fade);
    } else if (fade > 0.0) {
      // Bordes esfumados hacia el centro.
      vec2 d = min(vUv, 1.0 - vUv);
      alpha *= smoothstep(0.0, fade * 0.5, min(d.x, d.y));
    }
    gl_FragColor = vec4(tint, alpha);
    #include <colorspace_fragment>
  }
`;

/**
 * Forma plana (rectangulo, triangulo, hexagono o circulo) del tamano pedido,
 * con esquinas redondeadas, borde de grosor fijo en pantalla y relleno pleno,
 * esfumado o en degradado. Otras anotaciones se pueden ajustar a ella
 * (`fitParentBounds`): por eso el relleno va en un contenedor propio.
 */
export class ShapePlanarRenderer extends BaseObjectRenderer<ShapePlanarOptions> {
  private readonly _container = new THREE.Group();
  private readonly _fillMaterial = new THREE.ShaderMaterial({
    uniforms: {
      color: { value: new THREE.Color() }, opacity: { value: 1 }, fade: { value: 0 }, isGradient: { value: false },
      hasTexture: { value: false }, flipTexture: { value: true }, frame: { value: null }, offset: { value: new THREE.Vector2() }, repeat: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: shapeVertexShader,
    fragmentShader: shapeFragmentShader,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  private readonly _strokeMaterial: LineMaterial;
  readonly fillMesh = new THREE.Mesh(new THREE.BufferGeometry(), this._fillMaterial);
  readonly strokeMesh: Line2;
  private _geometryKey = '';
  private _texture: THREE.Texture | null = null;
  private _texturePath = '';

  constructor(context: RenderingContext, rendererId: string, options: ShapePlanarOptions, type = VideoComponentType.ShapePlanar, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this._strokeMaterial = new LineMaterial({
      color: 0xffffff,
      linewidth: StrokeUnitPixels * options.strokeWidth.value * context.renderEngine.getDisplayScale(),
      transparent: true,
      depthWrite: false,
      depthTest: false,
      resolution: new THREE.Vector2(this.renderEngine.getWidth(), this.renderEngine.getHeight()),
    });
    this.strokeMesh = new Line2(new LineGeometry(), this._strokeMaterial);
    this.addMesh(this._container, 'shape-planar-container', false, false, this.groupObject);
    this.addMesh(this.fillMesh, 'shape-planar-fill', true, false, this._container);
    this.addMesh(this.strokeMesh, 'shape-planar-stroke', true, false, this.fillMesh);
    this.updateGeometry();
    this.updateMaterial();
    const a = options.anchorPointVisualization;
    this.updateAnchorPoint(a.x.value, a.y.value, a.z.value);
  }

  override updateGeometry(): void {
    const o = this.options;
    const width = Math.abs(o.size.x.value);
    const height = Math.abs(o.size.y.value);
    const key = JSON.stringify([width, height, o.borderRadius.value, o.shapeType.selected]);
    if (key !== this._geometryKey) {
      this._geometryKey = key;
      const shape = createPlanarShape(o.shapeType.selected, o.borderRadius.value, width, height);
      this.fillMesh.geometry.dispose();
      // Como la referencia: 30 divisiones por curva (esquinas redondeadas y círculo lisos).
      this.fillMesh.geometry = new THREE.ShapeGeometry(shape, ShapeDivisions);
      this.fillMesh.geometry.computeBoundingBox();
      // Geometría nueva para el borde: three.js recuerda cuántos tramos tenía la anterior
      // (`_maxInstanceCount`) y, al pasar de un rectángulo a un hexágono redondeado,
      // dibujaba sólo los primeros (el borde salía cortado). La referencia lo borra a mano.
      const stroke = new LineGeometry().setPositions(shapeOutline(shape, ShapeDivisions).flat());
      this.strokeMesh.geometry.dispose();
      this.strokeMesh.geometry = stroke;
      this.strokeMesh.computeLineDistances();
    }
    // La forma unitaria se estira al tamano (negativo = espejada).
    this._updateTrackedSize();
    this.markRenderAsDirty();
  }

  /**
   * Como la referencia (`fitParentBounds`): la forma crece para abarcar a un
   * hijo (ej. el texto del cronómetro), sin achicarse por debajo de su tamaño,
   * con un 5 % de margen y corrida según su anclaje. `content` es la caja del
   * hijo en el espacio donde cuelgan los hijos de la forma; `null` vuelve al tamaño propio.
   */
  fitToContent(content: THREE.Box3 | null): void {
    const container = this._container;
    if (!content || content.isEmpty()) {
      container.scale.set(1, 1, 1);
      container.position.set(0, 0, 0);
      this.markRenderAsDirty();
      return;
    }
    // Caja propia de la forma (sin el estiramiento del contenedor).
    this.fillMesh.updateMatrix();
    const own = (this.fillMesh.geometry.boundingBox ?? new THREE.Box3()).clone().applyMatrix4(this.fillMesh.matrix);
    if (own.isEmpty()) return;
    const center = own.getCenter(new THREE.Vector3()).negate();
    own.translate(center);
    const expected = own.clone().union(content.clone()).translate(center);
    const factor = (axis: 'x' | 'y') => {
      if (Math.abs(own.max[axis]) < 1e-9) return 1;
      return Math.max(1, Math.abs(expected.max[axis]) / Math.abs(own.max[axis]), Math.abs(expected.min[axis]) / Math.abs(own.min[axis]));
    };
    const xFactor = factor('x');
    const yFactor = factor('y');
    const anchor = this.options.anchorPointVisualization;
    const xSize = this.options.size.x.value;
    const ySize = this.options.size.y.value;
    container.scale.set(xFactor > 1 ? xFactor * FitPadding : 1, yFactor > 1 ? yFactor * FitPadding : 1, 1);
    container.position.set((xFactor - 1) * xSize * anchor.x.value, (yFactor - 1) * ySize * anchor.y.value, 0);
    this.markRenderAsDirty();
  }

  override updateMaterial(): void {
    const o = this.options;
    const u = this._fillMaterial.uniforms;
    (u['color'].value as THREE.Color).set(cssToThreeColor(o.color.color));
    u['opacity'].value = cssAlpha(o.color.color) * this.opacity;
    u['fade'].value = o.fade.value;
    u['isGradient'].value = o.isGradient.checked;
    this._strokeMaterial.color.set(cssToThreeColor(o.strokeColor.color));
    this._strokeMaterial.opacity = cssAlpha(o.strokeColor.color) * this.opacity;
    this._applyStroke();
    this._updateTexture();
    this.markRenderAsDirty();
  }

  /** Grosor del borde: el de las opciones más la transición 'stroke' (contorno de forma), como la referencia. */
  private _applyStroke(): void {
    const width = Math.max(0, this.options.strokeWidth.value + this.animatedValue('stroke'));
    this._strokeMaterial.linewidth = StrokeUnitPixels * width * this.renderEngine.getDisplayScale();
    this.strokeMesh.visible = width > 0;
  }

  protected override onUpdate(timeCode: ReadonlyTimeCode | null): void {
    super.onUpdate(timeCode);
    this._applyStroke();
    this._updateTrackedSize();
    this.markRenderAsDirty();
  }

  /** Aplica `offsetWidth` y el factor de perspectiva del jugador. */
  private _updateTrackedSize(): void {
    const o = this.options;
    const { base, factor } = this.getTrackWidthData();
    const xSize = base * o.offsetWidth.value + factor * o.size.x.value;
    const ySize = base * o.offsetWidth.value + factor * o.size.y.value;
    this.fillMesh.scale.set(xSize / factor || 1e-6, ySize / factor || 1e-6, 1);
    const centered = !!o.centeredShape?.checked;
    this.fillMesh.position.set(centered ? -xSize / (2 * factor) : 0, centered ? -ySize / (2 * factor) : 0, 0);
    this.groupObject.scale.set(factor, factor, 1);
    const sign = centered ? 1 : -1;
    this.groupObject.position.set(sign * xSize * o.anchorPointVisualization.x.value, sign * ySize * o.anchorPointVisualization.y.value, this.groupObject.position.z);
  }

  override reloadImages(changed: ReadonlySet<string>): void {
    if (!changed.has(this._texturePath)) return;
    this._texturePath = '';
    this._updateTexture();
  }

  /** Carga la imagen de relleno si cambió y ajusta desplazamiento y repetición. */
  private _updateTexture(): void {
    const o = this.options;
    const u = this._fillMaterial.uniforms;
    const base = BaseShapeTexture[o.shapeType.selected] ?? BaseShapeTexture['rectangle'];
    (u['offset'].value as THREE.Vector2).set(base.offset[0] + (o.offset?.x.value ?? 0), base.offset[1] + (o.offset?.y.value ?? 0));
    (u['repeat'].value as THREE.Vector2).set(base.repeat[0] + (o.repeat?.x.value ?? 0), base.repeat[1] + (o.repeat?.y.value ?? 0));
    const path = o.image?.path && !o.image.path.startsWith('*') ? o.image.path : '';
    if (path === this._texturePath) return;
    this._texturePath = path;
    this._setTexture(null);
    if (!path || !this.context.loadImageTexture) return;
    void this.context.loadImageTexture(path).then((texture) => {
      if (this._texturePath !== path) {
        texture?.dispose();
        return;
      }
      this._setTexture(texture);
    }).catch(() => undefined);
  }

  private _setTexture(texture: THREE.Texture | null): void {
    this._texture?.dispose();
    this._texture = texture;
    const u = this._fillMaterial.uniforms;
    u['frame'].value = texture;
    u['hasTexture'].value = !!texture;
    u['flipTexture'].value = texture?.flipY ?? true;
    this.markRenderAsDirty();
  }

  /** El anclaje se mide en el tamano de la forma (0,0 = esquina, 0,5 = centro). */
  protected override updateAnchorPoint(x: number, y: number, z: number): void {
    const size = this.options?.size;
    if (!size) {
      super.updateAnchorPoint(x, y, z);
      return;
    }
    const sign = this.options.centeredShape?.checked ? 1 : -1;
    this.groupObject.position.set(sign * x * size.x.value, sign * y * size.y.value, z);
  }

  protected override onOpacity(): void {
    this.updateMaterial();
  }

  protected override onResize(width: number, height: number): void {
    this._strokeMaterial.resolution.set(width, height);
    this._applyStroke();
  }

  protected override onDestroy(): void {
    this.fillMesh.geometry.dispose();
    this.strokeMesh.geometry.dispose();
    this._fillMaterial.dispose();
    this._strokeMaterial.dispose();
    this._texturePath = '';
    this._setTexture(null);
  }
}
