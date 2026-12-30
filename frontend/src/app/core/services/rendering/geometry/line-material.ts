import * as THREE from 'three';

/** Ajustes del material de lineas (todos se pueden cambiar despues). */
export interface LineMaterialSettings {
  color: THREE.ColorRepresentation;
  opacity: number;
  /** Opacidad en los bordes a lo ancho (1 = borde duro, 0 = se esfuma). */
  edgeOpacity: number;
  /** Largo de guion y hueco en unidades de la linea; 0 = continua. */
  dashSize: number;
  /** Largo real de la linea (para que los guiones no se estiren). */
  lineLength: number;
  /** Hasta donde se ve (0..1): dibujar la linea de a poco. */
  progress: number;
  /** Desvanecido desde el inicio: hasta esta fraccion la linea va apareciendo. */
  fadeStart: number;
  /** Brillo que recorre la línea (0 = sin brillo, 1 = brillo completo). */
  sweep: number;
  /** Brillo propio de las líneas y la mano alzada (1 = como la referencia, 0 = trazo liso). */
  shine: number;
  /** Reloj del brillo, en segundos. */
  time: number;
  /**
   * Como se pinta: 'ribbon' (bordes a lo ancho, para overlays), 'line' (lineas y
   * flechas como la referencia), 'freehand' (mano alzada) o 'shadow' (sombra negra).
   */
  style: LineMaterialStyle;
  /** Hueco entre guiones (largo real); con `dashSize` > 0. */
  dashGap: number;
  /** Hasta donde hay guiones (0..1): la punta de flecha va entera. */
  dashEnd: number;
  /** Desvanecer tambien el final (lineas sin flecha). */
  tail: boolean;
}

export type LineMaterialStyle = 'ribbon' | 'line' | 'freehand' | 'shadow';
const StyleIds: Record<LineMaterialStyle, number> = { ribbon: 0, line: 1, freehand: 2, shadow: 3 };

const DefaultSettings: LineMaterialSettings = { color: 0xffffff, opacity: 1, edgeOpacity: 1, dashSize: 0, lineLength: 1, progress: 1, fadeStart: 0, sweep: 0, shine: 1, time: 0, style: 'ribbon', dashGap: -1, dashEnd: 1, tail: false };

/** Brillo: tarda este tiempo (s) en recorrer la línea y tiene este ancho (fracción del largo). */
export const SweepPeriodSeconds = 4;
const SweepWidth = 0.12;

const vertexShader = /* glsl */ `
  attribute float segmentLength;
  attribute float segmentDashEnd;
  varying vec2 vUv;
  varying float vSegmentLength;
  varying float vSegmentDashEnd;
  void main() {
    vUv = uv;
    // Lineas por tramos: cada tramo trae su largo (sin el atributo vale 0 y se usa el uniform).
    vSegmentLength = segmentLength;
    vSegmentDashEnd = segmentDashEnd;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 color;
  uniform float opacity;
  uniform float edgeOpacity;
  uniform float dashSize;
  uniform float dashGap;
  uniform float dashEnd;
  varying float vSegmentLength;
  varying float vSegmentDashEnd;
  uniform float lineLength;
  uniform float progress;
  uniform float fadeStart;
  uniform float sweep;
  uniform float shine;
  uniform float time;
  uniform int style;
  uniform bool tail;
  varying vec2 vUv;

  // Franja de brillo: campana entre 0 y 1 con subida a y bajada b (máximo 1).
  float sweepBand(float x, float a, float b) {
    x = clamp(x, 0.0, 1.0);
    float k = pow(a + b, a + b) / (pow(a, a) * pow(b, b));
    return k * pow(x, a) * pow(1.0 - x, b);
  }

  // Aparece desde el inicio (y desaparece al final con 'tail') segun 'edgeOpacity'.
  float endsFade() {
    float lo = clamp(edgeOpacity - 0.3, 0.0, 1.0);
    float hi = clamp(edgeOpacity, 0.0, 1.0);
    float alpha = smoothstep(lo, hi, vUv.x);
    if (tail) {
      alpha *= smoothstep(lo, hi, 1.0 - vUv.x);
    }
    return alpha;
  }

  void main() {
    if (vUv.x > progress) {
      discard;
    }
    float gap = dashGap < 0.0 ? dashSize : dashGap;
    float length = vSegmentLength > 0.0 ? vSegmentLength : lineLength;
    float until = vSegmentLength > 0.0 ? vSegmentDashEnd : dashEnd;
    if (dashSize > 0.0 && vUv.x < until && mod(vUv.x * length, dashSize + gap) > dashSize) {
      discard;
    }
    vec3 rgb = color;
    float alpha = opacity;
    if (style == 1) {
      // Linea: mas oscura al inicio, un brillo que la recorre con el tiempo y
      // los extremos desvanecidos.
      float m = (mod(time, 4.0) - 2.0) / 0.75;
      float band = sweepBand(vUv.x / 0.75 - m, 3.0, 3.0) * shine;
      rgb *= mix(0.6, 1.0, smoothstep(0.0, 0.6, vUv.x));
      rgb = mix(rgb, vec3(1.0), band * 0.35);
      alpha *= endsFade();
    } else if (style == 2) {
      // Mano alzada: brillo mas lento y aparece desde 'fadeStart'.
      float m = (mod(time * 0.75, 3.0) - 1.5) / 0.5;
      float band = sweepBand(vUv.x / 0.5 - m, 3.0, 3.0) * shine;
      rgb = mix(rgb, vec3(1.0), band * 0.35);
      // El fundido ocupa esa parte de lo que queda visible: así el otro extremo llega
      // siempre a verse entero, aunque el jugador esté casi al final del recorrido.
      float fade = max(edgeOpacity * (1.0 - fadeStart), 0.0001);
      alpha *= smoothstep(fadeStart, fadeStart + fade, vUv.x);
    } else if (style == 3) {
      // Sombra: negra y tenue, con los mismos extremos que la linea.
      rgb = vec3(0.0);
      alpha *= 0.25 * endsFade();
    } else {
      // Distancia al borde mas cercano a lo ancho: 0 en el borde, 1 en el centro.
      float edge = 1.0 - abs(vUv.y * 2.0 - 1.0);
      alpha *= mix(edgeOpacity, 1.0, smoothstep(0.0, 0.5, edge));
      if (fadeStart > 0.0) {
        alpha *= smoothstep(0.0, fadeStart, vUv.x);
      }
      if (sweep > 0.0) {
        // Una franja clara entra por el inicio, recorre la línea y sale por el final.
        float center = mod(time / ${SweepPeriodSeconds.toFixed(1)}, 1.0) * (1.0 + 4.0 * ${SweepWidth}) - 2.0 * ${SweepWidth};
        float b = exp(-pow((vUv.x - center) / ${SweepWidth}, 2.0));
        rgb = mix(rgb, vec3(1.0), b * 0.85 * sweep);
      }
    }
    gl_FragColor = vec4(rgb, alpha);
    #include <colorspace_fragment>
  }
`;

/**
 * Material de lineas y flechas hecho para la geometria de cinta (usa sus
 * UV): color, transparencia, bordes difuminados, guiones, dibujo progresivo
 * y desvanecido desde el inicio.
 */
export class RibbonLineMaterial extends THREE.ShaderMaterial {
  constructor(settings: Partial<LineMaterialSettings> = {}) {
    const values = { ...DefaultSettings, ...settings };
    super({
      uniforms: {
        color: { value: new THREE.Color(values.color) },
        opacity: { value: values.opacity },
        edgeOpacity: { value: values.edgeOpacity },
        dashSize: { value: values.dashSize },
        lineLength: { value: values.lineLength },
        progress: { value: values.progress },
        fadeStart: { value: values.fadeStart },
        sweep: { value: values.sweep },
        shine: { value: values.shine },
        time: { value: values.time },
        style: { value: StyleIds[values.style] },
        dashGap: { value: values.dashGap },
        dashEnd: { value: values.dashEnd },
        tail: { value: values.tail },
      },
      vertexShader,
      fragmentShader,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
  }

  get settings(): LineMaterialSettings {
    const u = this.uniforms;
    return {
      color: (u['color'].value as THREE.Color).getHex(),
      opacity: u['opacity'].value,
      edgeOpacity: u['edgeOpacity'].value,
      dashSize: u['dashSize'].value,
      lineLength: u['lineLength'].value,
      progress: u['progress'].value,
      fadeStart: u['fadeStart'].value,
      sweep: u['sweep'].value,
      shine: u['shine'].value,
      time: u['time'].value,
      style: (Object.keys(StyleIds) as LineMaterialStyle[]).find((k) => StyleIds[k] === u['style'].value) ?? 'ribbon',
      dashGap: u['dashGap'].value,
      dashEnd: u['dashEnd'].value,
      tail: u['tail'].value,
    };
  }

  /** Cambia algunos ajustes (los demas quedan igual). */
  update(settings: Partial<LineMaterialSettings>): void {
    const u = this.uniforms;
    if (settings.color !== undefined) {
      (u['color'].value as THREE.Color).set(settings.color);
    }
    for (const key of ['opacity', 'edgeOpacity', 'dashSize', 'lineLength', 'progress', 'fadeStart', 'sweep', 'shine', 'time', 'dashGap', 'dashEnd', 'tail'] as const) {
      if (settings[key] !== undefined) {
        u[key].value = settings[key];
      }
    }
    if (settings.style !== undefined) {
      u['style'].value = StyleIds[settings.style];
    }
  }
}
