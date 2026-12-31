import * as THREE from 'three';
import type { AnnotationBaseRendererOptions } from '../../../factories/rendering/annotation-base-options.factory';
import type { ColorField, SelectedField, ValueField } from '../../../factories/rendering/controlled-value.model';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { cssAlpha, cssToThreeColor } from '../../../utils/color.utils';
import type { ReadonlyTimeCode } from '../../playback/playback.class';
import { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import type { Vec3 } from '../geometry/curve.utils';
import { buildRibbon, mergeRibbons, RibbonData, toBufferGeometry } from '../geometry/ribbon-geometry';
import { RenderingType, type RendererUserData } from '../rendering.model';

// Marcadores que se ponen sobre un jugador o un punto: anillo, halo, radar
// y forma 3D. Sin tracking quedan donde se ubican; con tracking siguen al
// jugador (su tamano relativo al del jugador lo dara el tracking).

const colorShader = (body: string, declarations = '') => /* glsl */ `
  uniform vec3 color;
  uniform float opacity;
  ${declarations}
  varying vec2 vUv;
  void main() {
    ${body}
    #include <colorspace_fragment>
  }
`;

/** Tipo GLSL de un valor de uniform (los que usan estos materiales). */
export function glslType(value: unknown): string {
  if (typeof value === 'boolean') return 'bool';
  if (typeof value === 'number') return 'float';
  if (value instanceof THREE.Vector2) return 'vec2';
  if (value instanceof THREE.Vector3 || value instanceof THREE.Color) return 'vec3';
  if (value instanceof THREE.Vector4) return 'vec4';
  throw new Error(`Uniform sin tipo GLSL conocido: ${String(value)}`);
}

/** Declaraciones GLSL de los uniforms extra (sin esto el shader no compila). */
export function uniformDeclarations(uniforms: Record<string, THREE.IUniform>): string {
  return Object.entries(uniforms)
    .map(([name, uniform]) => `uniform ${glslType(uniform.value)} ${name};`)
    .join(' ');
}

const uvVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

function colorMaterial(fragmentBody: string, extraUniforms: Record<string, THREE.IUniform> = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color() }, opacity: { value: 1 }, ...extraUniforms },
    vertexShader: uvVertexShader,
    fragmentShader: colorShader(fragmentBody, uniformDeclarations(extraUniforms)),
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
}

function setColor(material: THREE.ShaderMaterial, color: string, opacity: number): void {
  (material.uniforms['color'].value as THREE.Color).set(cssToThreeColor(color));
  material.uniforms['opacity'].value = cssAlpha(color) * opacity;
}

/** Centra el marcador segun el anclaje, medido en su diametro. */
function placeByAnchor(group: THREE.Object3D, radius: number, anchor: { x: { value: number }; y: { value: number } }): void {
  group.position.set(2 * radius * anchor.x.value, 2 * radius * anchor.y.value, group.position.z);
}

// -- Anillo -------------------------------------------------------------------

export interface RingOptions extends AnnotationBaseRendererOptions {
  segments: ValueField;
  gap: ValueField;
  radius: ValueField;
  width: ValueField;
  height: ValueField;
  color: ColorField;
  /** Resplandor alrededor de la línea (0..1); los anillos guardados antes no lo llevan. */
  glow?: ValueField;
}

/** Medio ancho del anillo por unidad de `width` (como la referencia: 0,01 × 5). */
export const RingHalfWidthUnit = 0.05;
/** Grosor del anillo por unidad de `height` (siempre, como la referencia). */
const RingThicknessUnit = 0.025;
const RingDivisions = 32;
/** Hasta dónde llega el resplandor desde el borde de la línea (en radios). */
const RingGlowReach = 0.24;

/**
 * Puntos de un anillo de radio 1, como la referencia: sin segmentos es un
 * aro cerrado de 32 puntos; con segmentos, cada arco son 32 puntos que
 * cubren 31/32 de 1/(1 + gap) de su tramo (con `gap` 0,01 los arcos casi se
 * tocan y con 1 ocupan la mitad). Los arcos van en sentido horario
 * (la referencia da vuelta el anillo para que el arco del medio quede al frente).
 */
export function ringArcs(segments: number, gap: number): Vec3[][] {
  const fullTurn = Math.PI * 2;
  const point = (angle: number): Vec3 => [Math.cos(angle), -Math.sin(angle), 0];
  if (segments <= 0) {
    return [Array.from({ length: RingDivisions }, (_, i) => point((i / RingDivisions) * fullTurn))];
  }
  const slot = fullTurn / segments;
  const step = slot / (1 + Math.max(0, gap)) / RingDivisions;
  return Array.from({ length: segments }, (_, s) => Array.from({ length: RingDivisions }, (_, i) => point(s * slot + i * step)));
}

const litVertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  void main() {
    vUv = uv;
    vNormal = normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Anillo alrededor de un jugador: aro o arcos con ancho y grosor. Cada arco
 * es mas oscuro al inicio (como la referencia) y en 3D los costados quedan
 * en sombra. La transicion 'width' lo ensancha.
 */
export class RingRenderer extends BaseObjectRenderer<RingOptions> {
  private readonly _material = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color() }, opacity: { value: 1 }, lit: { value: false } },
    vertexShader: litVertexShader,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      uniform float opacity;
      uniform bool lit;
      varying vec2 vUv;
      varying vec3 vNormal;
      void main() {
        vec3 rgb = color * mix(0.6, 1.0, smoothstep(0.0, 0.6, vUv.x));
        if (lit) {
          // Luz ambiente mas una luz desde arriba: la cara de arriba plena, los costados oscuros.
          float light = 0.333 + max(dot(normalize(vNormal), normalize(vec3(0.1, 0.1, 1.0))), 0.0);
          rgb *= min(light, 1.0);
        }
        gl_FragColor = vec4(rgb, opacity);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  /** Pleno junto a la línea y se apaga hacia los dos lados. */
  private readonly _glowMaterial = colorMaterial(
    `
    float t = clamp(1.0 - abs(vUv.x * 2.0 - 1.0), 0.0, 1.0);
    gl_FragColor = vec4(color, opacity * glow * (0.35 * t + 0.65 * t * t * t));
  `,
    { glow: { value: 0 } },
  );
  readonly ringMesh = new THREE.Mesh(new THREE.BufferGeometry(), this._material);
  /** Sin resplandor no tiene geometría: no cuesta nada ni cambia los anillos de siempre. */
  readonly glowMesh = new THREE.Mesh(new THREE.BufferGeometry(), this._glowMaterial);
  private _geometryKey = '';
  private _glowKey = '';

  constructor(context: RenderingContext, rendererId: string, options: RingOptions, type = VideoComponentType.Ring, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this.addMesh(this.glowMesh, 'ring-glow', false, false, this.groupObject);
    (this.glowMesh.userData as RendererUserData).excludeFromFit = true;
    this.addMesh(this.ringMesh, 'ring', true, false, this.groupObject);
    (this.ringMesh.userData as RendererUserData).pickRadius = 1;
    this.updateGeometry();
    this.updateMaterial();
  }

  override updateGeometry(): void {
    const o = this.options;
    const width = 2 * (o.width.value + this.animatedValue('width')) * RingHalfWidthUnit;
    const key = JSON.stringify([o.segments.value, o.gap.value, width, o.height.value]);
    if (key !== this._geometryKey) {
      this._geometryKey = key;
      const thickness = Math.max(0, o.height.value) * RingThicknessUnit;
      const parts: RibbonData[] = ringArcs(o.segments.value, o.gap.value).map((arc) => buildRibbon(arc, { width, thickness, closed: o.segments.value <= 0 }));
      toBufferGeometry(mergeRibbons(parts), this.ringMesh.geometry);
    }
    this._updateGlow(width / 2);
    const factor = this.getPlayerScale();
    const radius = Math.max(factor * o.radius.value, 1e-6);
    // El grosor no se escala con el radio (como la referencia).
    this.ringMesh.scale.set(radius / factor, radius / factor, 1);
    this.glowMesh.scale.copy(this.ringMesh.scale);
    this.groupObject.scale.set(factor, factor, 1);
    placeByAnchor(this.groupObject, radius, o.anchorPointVisualization);
    this.markRenderAsDirty();
  }

  private _updateGlow(halfWidth: number): void {
    const reach = (this.options.glow?.value ?? 0) > 0 ? Math.min(halfWidth + RingGlowReach, 0.98) : 0;
    const key = String(reach);
    if (key === this._glowKey) return;
    this._glowKey = key;
    this.glowMesh.geometry.dispose();
    if (!reach) {
      this.glowMesh.geometry = new THREE.BufferGeometry();
      return;
    }
    const band = new THREE.RingGeometry(1 - reach, 1 + reach, 64, 8);
    // U de adentro (0) hacia afuera (1); la línea queda en el medio.
    const uv = band.getAttribute('uv') as THREE.BufferAttribute;
    const position = band.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (Math.hypot(position.getX(i), position.getY(i)) - 1 + reach) / (2 * reach), 0);
    this.glowMesh.geometry = band;
  }

  override updateMaterial(): void {
    setColor(this._material, this.options.color.color, this.opacity);
    this._material.uniforms['lit'].value = this.is3d;
    setColor(this._glowMaterial, this.options.color.color, this.opacity);
    this._glowMaterial.uniforms['glow'].value = Math.min(1, Math.max(0, this.options.glow?.value ?? 0));
    this.markRenderAsDirty();
  }

  protected override on3dPerspective(): void {
    this.updateMaterial();
  }

  protected override onUpdate(_t: ReadonlyTimeCode | null): void {
    this.updateGeometry();
  }

  protected override onOpacity(): void {
    this.updateMaterial();
  }

  protected override onDestroy(): void {
    this.ringMesh.geometry.dispose();
    this.glowMesh.geometry.dispose();
    this._material.dispose();
    this._glowMaterial.dispose();
  }
}

// -- Halo -------------------------------------------------------------------------

export interface HaloOptions extends AnnotationBaseRendererOptions {
  haloColor: ColorField;
  ringColor: ColorField;
  heightOpacity: ValueField;
  height: ValueField;
  fade: ValueField;
  radius: ValueField;
}

/**
 * Halo: un aro en el suelo que se esfuma hacia adentro y un cilindro de luz
 * que sube y se desvanece. `fade` es donde empieza el aro (0..1 del radio);
 * la transicion 'haloFade' lo agranda.
 */
export class HaloRenderer extends BaseObjectRenderer<HaloOptions> {
  private readonly _transform = new THREE.Group();
  private readonly _ringMaterial = colorMaterial(`
    float t = smoothstep(0.0, 0.9, vUv.x);
    gl_FragColor = vec4(color, opacity * t * t);
  `);
  private readonly _haloMaterial = colorMaterial(
    `
    // Mas visible a los costados que de frente y se esfuma hacia arriba.
    float a1 = smoothstep(0.0, 0.25, clamp(abs(vUv.x - 0.25), 0.0, 0.25));
    float a2 = smoothstep(0.0, 0.25, clamp(abs(vUv.x - 0.75), 0.0, 0.25));
    float up = smoothstep(0.0, 1.0, is3d ? 1.0 - vUv.y : vUv.y) * heightOpacity;
    gl_FragColor = vec4(color, opacity * (a1 + a2) * up);
  `,
    { heightOpacity: { value: 0.2 }, is3d: { value: false } },
  );
  readonly ringMesh = new THREE.Mesh(new THREE.BufferGeometry(), this._ringMaterial);
  readonly haloMesh = new THREE.Mesh(new THREE.BufferGeometry(), this._haloMaterial);
  private _ringInner = -1;
  private _haloIs3d: boolean | null = null;

  constructor(context: RenderingContext, rendererId: string, options: HaloOptions, type = VideoComponentType.Halo, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this.addMesh(this._transform, 'group-halo-ring', false, false, this.groupObject);
    this.addMesh(this.ringMesh, 'halo-ring', true, false, this._transform);
    this.addMesh(this.haloMesh, 'halo-cylinder', true, false, this._transform);
    // La columna puede ser muy alta: el encuadre se hace sobre el aro del piso.
    (this.haloMesh.userData as RendererUserData).excludeFromFit = true;
    this.updateGeometry();
    this.updateMaterial();
  }

  override updateGeometry(): void {
    const o = this.options;
    // `fade` < 1: el aro se esfuma hacia adentro; > 1: resplandor hacia afuera del aro.
    let inner = Math.max(0, o.fade.value + this.animatedValue('haloFade'));
    if (Math.abs(inner - 1) < 0.001) inner = 0.999;
    if (inner !== this._ringInner) {
      this._ringInner = inner;
      this.ringMesh.geometry.dispose();
      const ring = new THREE.RingGeometry(Math.min(inner, 1), Math.max(inner, 1), 32, 4);
      // U de adentro (0) hacia afuera (1): el aro se esfuma hacia el centro.
      const uv = ring.getAttribute('uv') as THREE.BufferAttribute;
      const position = ring.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) {
        const r = Math.hypot(position.getX(i), position.getY(i));
        uv.setXY(i, (r - inner) / (1 - inner), 0);
      }
      this.ringMesh.geometry = ring;
    }
    if (this._haloIs3d !== this.is3d) {
      this._haloIs3d = this.is3d;
      const cylinder = new THREE.CylinderGeometry(1.0, 1.0, 1.0, 32, 16, true);
      // Parado sobre el suelo: hacia arriba en 3D, hacia el espectador en 2D.
      cylinder.applyMatrix4(new THREE.Matrix4().makeTranslation(0.0, this.is3d ? 0.5 : -0.5, 0.0));
      cylinder.applyMatrix4(new THREE.Matrix4().makeRotationX(this.is3d ? Math.PI * 0.5 : -Math.PI * 0.5));
      this.haloMesh.geometry.dispose();
      this.haloMesh.geometry = cylinder;
      this._haloMaterial.uniforms['is3d'].value = this.is3d;
    }
    this.haloMesh.scale.z = o.height.value;
    const factor = this.getPlayerScale();
    const radius = Math.max(factor * o.radius.value, 1e-6);
    this._transform.scale.set(radius / factor, radius / factor, 1);
    this.groupObject.scale.set(factor, factor, 1);
    placeByAnchor(this.groupObject, radius, o.anchorPointVisualization);
    this.markRenderAsDirty();
  }

  override updateMaterial(): void {
    setColor(this._haloMaterial, this.options.haloColor.color, this.opacity);
    setColor(this._ringMaterial, this.options.ringColor.color, this.opacity);
    this._haloMaterial.uniforms['heightOpacity'].value = this.options.heightOpacity.value;
    this.markRenderAsDirty();
  }

  protected override onUpdate(): void {
    this.updateGeometry();
  }

  protected override onOpacity(): void {
    this.updateMaterial();
  }

  protected override on3dPerspective(): void {
    this.updateGeometry();
  }

  protected override onDestroy(): void {
    this.ringMesh.geometry.dispose();
    this.haloMesh.geometry.dispose();
    this._ringMaterial.dispose();
    this._haloMaterial.dispose();
  }
}

// -- Radar (barrido) ----------------------------------------------------------------

export interface RadarOptions extends AnnotationBaseRendererOptions {
  color: ColorField;
  radius: ValueField;
}

/**
 * Barrido de radar: un cuarto de circulo que se aclara hacia el borde y
 * hacia el frente. Gira con una transicion en bucle de 'rotation'.
 */
export class RadarRenderer extends BaseObjectRenderer<RadarOptions> {
  private readonly _material = colorMaterial(`gl_FragColor = vec4(color, opacity * vUv.x * vUv.y);`);
  readonly radarMesh: THREE.Mesh;

  constructor(context: RenderingContext, rendererId: string, options: RadarOptions, type = VideoComponentType.Radar, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    const geometry = new THREE.CircleGeometry(1.0, 32, 0.0, Math.PI * 0.5);
    // U: del centro (0) al borde (1). V: a lo largo del barrido (0 -> 1).
    const segments = geometry.parameters.segments;
    const uvs = [0, 0];
    for (let s = 0; s <= segments; s++) {
      uvs.push(1, s / segments);
    }
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    this.radarMesh = new THREE.Mesh(geometry, this._material);
    this.addMesh(this.radarMesh, 'radar', true, false, this.groupObject);
    this.updateGeometry();
    this.updateMaterial();
  }

  override updateGeometry(): void {
    const factor = this.getPlayerScale();
    const radius = Math.max(factor * this.options.radius.value, 1e-6);
    this.radarMesh.scale.set(radius / factor, radius / factor, 1);
    this.groupObject.scale.set(factor, factor, 1);
    placeByAnchor(this.groupObject, radius, this.options.anchorPointVisualization);
    this.markRenderAsDirty();
  }

  override updateMaterial(): void {
    setColor(this._material, this.options.color.color, this.opacity);
    this.markRenderAsDirty();
  }

  protected override onUpdate(): void {
    // El barrido gira con la animación general 'rotation' del objeto (como la referencia).
    this.updateGeometry();
  }

  protected override onOpacity(): void {
    this.updateMaterial();
  }

  protected override onDestroy(): void {
    this.radarMesh.geometry.dispose();
    this._material.dispose();
  }
}

// -- Forma 3D ---------------------------------------------------------------------

export interface Shape3dOptions extends AnnotationBaseRendererOptions {
  color: ColorField;
  type: SelectedField;
  size: { x: ValueField; y: ValueField; z: ValueField };
  fieldPosition?: { x: number; y: number } | null;
}

/** Forma con volumen (cubo; tambien esfera y cilindro) del tamano pedido. */
export class Shape3dRenderer extends BaseObjectRenderer<Shape3dOptions> {
  private readonly _material = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide });
  readonly mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>(new THREE.BoxGeometry(1, 1, 1), this._material);
  private _shapeType = '';

  constructor(context: RenderingContext, rendererId: string, options: Shape3dOptions, type = VideoComponentType.Shape3d, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this.addMesh(this.mesh, 'shape-3d', true, false, this.groupObject);
    this.updateGeometry();
    this.updateMaterial();
  }

  override updateGeometry(): void {
    const shapeType = this.options.type?.selected ?? 'cube';
    if (shapeType !== this._shapeType) {
      this._shapeType = shapeType;
      this.mesh.geometry.dispose();
      this.mesh.geometry =
        shapeType === 'sphere' ? new THREE.SphereGeometry(0.5, 32, 16) : shapeType === 'cylinder' ? new THREE.CylinderGeometry(0.5, 0.5, 1, 32).rotateX(Math.PI / 2) : new THREE.BoxGeometry(1, 1, 1);
    }
    const s = this.options.size;
    this.mesh.scale.set(s.x.value, s.y.value, s.z.value);
    this.markRenderAsDirty();
  }

  override updateMaterial(): void {
    this._material.color.set(cssToThreeColor(this.options.color.color));
    this._material.opacity = cssAlpha(this.options.color.color) * this.opacity;
    this.markRenderAsDirty();
  }

  protected override onUpdate(): void {
    const field = this.options.fieldPosition;
    if (field && this.context.getFieldCalibration?.()) {
      // La posición representa el punto de apoyo sobre el césped, no el centro
      // del volumen. Así ninguna mitad del cubo/esfera/cilindro queda enterrada.
      this.rootGroupObject.position.set(field.x, field.y, this.options.position.z.value + this.options.size.z.value / 2);
    } else {
      const position = this.options.position;
      this.rootGroupObject.position.set(position.x.value, position.y.value, position.z.value);
    }
  }

  protected override onOpacity(): void {
    this.updateMaterial();
  }

  protected override onDestroy(): void {
    this.mesh.geometry.dispose();
    this._material.dispose();
  }
}
