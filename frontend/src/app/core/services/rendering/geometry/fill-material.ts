import * as THREE from 'three';

/** Como se rellena una forma: color pleno, rayas o cuadros. */
export type FillType = 'solid' | 'stripes' | 'squared';

export interface FillMaterialSettings {
  color: THREE.ColorRepresentation;
  opacity: number;
  type: FillType;
  /** Tamano del dibujo (1 = rayas de 0,0125 del alto del lienzo). */
  size: number;
  /** Giro del dibujo en radianes (como la referencia; el editor lo muestra en grados). */
  rotation: number;
  /** Reloj en segundos: las rayas avanzan y el brillo pasa con el tiempo del video. */
  time: number;
  /** Velocidad del brillo que recorre el relleno (0 = sin brillo). */
  sweepSpeed: number;
  /** Escala de las UV para el brillo (el circulo usa su tamano). */
  sweepScale: THREE.Vector2;
}

const FillTypeIndex: Record<FillType, number> = { solid: 0, stripes: 1, squared: 2 };
const BaseStripeSize = 0.0125;

const vertexShader = /* glsl */ `
  varying vec2 vPosition;
  varying vec2 vUv;
  void main() {
    // Posicion en el mundo: el dibujo no se estira con la escala de la forma.
    vPosition = (modelMatrix * vec4(position, 1.0)).xy;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 color;
  uniform float opacity;
  uniform int fillType;
  uniform float fillSize;
  uniform float fillRotation;
  uniform float time;
  uniform float sweepSpeed;
  uniform vec2 sweepScale;
  varying vec2 vPosition;
  varying vec2 vUv;

  // Franja de brillo: campana entre 0 y 1 con subida a y bajada b (máximo 1).
  float sweepBand(float x, float a, float b) {
    x = clamp(x, 0.0, 1.0);
    float k = pow(a + b, a + b) / (pow(a, a) * pow(b, b));
    return k * pow(x, a) * pow(1.0 - x, b);
  }

  void main() {
    vec3 rgb = color;
    float alpha = opacity;
    if (sweepSpeed > 0.0) {
      // Un brillo blanco cruza el relleno en diagonal cada tanto.
      float m = (mod(time * sweepSpeed, 4.0) - 2.0) / 0.25;
      float x = dot(vUv * sweepScale, vec2(1.0, 0.1)) / 0.25;
      rgb = mix(rgb, vec3(1.0), sweepBand(x - m, 3.0, 3.0) * 0.25);
    }
    if (fillType != 0) {
      // Rayas o cuadros suaves que avanzan con el tiempo.
      float size = ${BaseStripeSize} * max(fillSize, 0.001);
      vec2 uv = vPosition / size;
      float sr = sin(fillRotation);
      float cr = cos(fillRotation);
      vec2 xy = vec2(cr * uv.x + sr * uv.y, -sr * uv.x + cr * uv.y);
      xy.x += time * 1.5 / max(fillSize, 0.001);
      vec2 sxy = sin(3.14159 * xy);
      vec2 fw = fwidth(sxy) * 0.7071;
      vec2 ss = 2.0 * smoothstep(-fw, fw, sxy) - 1.0;
      float t = fillType == 1 ? 0.5 * ss.x + 0.5 : 0.5 * (ss.x * ss.y) + 0.5;
      rgb = mix(rgb, vec3(0.0), t);
      alpha = mix(alpha, 0.0, t);
    }
    if (alpha <= 0.0) {
      discard;
    }
    gl_FragColor = vec4(rgb, alpha);
    #include <colorspace_fragment>
  }
`;

/** Material de relleno de poligonos, circulos y formas. */
export class FillMaterial extends THREE.ShaderMaterial {
  constructor(settings: Partial<FillMaterialSettings> = {}) {
    super({
      uniforms: {
        color: { value: new THREE.Color(settings.color ?? 0xffffff) },
        opacity: { value: settings.opacity ?? 1 },
        fillType: { value: FillTypeIndex[settings.type ?? 'solid'] ?? 0 },
        fillSize: { value: settings.size ?? 1 },
        fillRotation: { value: settings.rotation ?? 0 },
        time: { value: settings.time ?? 0 },
        sweepSpeed: { value: settings.sweepSpeed ?? 0 },
        sweepScale: { value: settings.sweepScale?.clone() ?? new THREE.Vector2(1, 1) },
      },
      vertexShader,
      fragmentShader,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
  }

  get fillType(): FillType {
    const index = this.uniforms['fillType'].value as number;
    return (Object.keys(FillTypeIndex) as FillType[]).find((k) => FillTypeIndex[k] === index) ?? 'solid';
  }

  update(settings: Partial<FillMaterialSettings>): void {
    const u = this.uniforms;
    if (settings.color !== undefined) {
      (u['color'].value as THREE.Color).set(settings.color);
    }
    if (settings.opacity !== undefined) {
      u['opacity'].value = settings.opacity;
    }
    if (settings.type !== undefined) {
      u['fillType'].value = FillTypeIndex[settings.type] ?? 0;
    }
    if (settings.size !== undefined) {
      u['fillSize'].value = settings.size;
    }
    if (settings.rotation !== undefined) {
      u['fillRotation'].value = settings.rotation;
    }
    if (settings.time !== undefined) {
      u['time'].value = settings.time;
    }
    if (settings.sweepSpeed !== undefined) {
      u['sweepSpeed'].value = settings.sweepSpeed;
    }
    if (settings.sweepScale !== undefined) {
      (u['sweepScale'].value as THREE.Vector2).copy(settings.sweepScale);
    }
  }
}
