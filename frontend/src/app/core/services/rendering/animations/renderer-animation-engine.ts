import { AnimationTimeType, AnimationType } from '../../../models/rendering/animations/animation-type.model';
import { addLiveAnimations } from '../../playback/live-animations';
import { AnimationEasing, applyEasing } from './easing';

// Transiciones de los objetos dibujados (aparecer, desaparecer, latir...).
// Las ligadas al reproductor se calculan a partir del tiempo: el mismo
// tiempo siempre da el mismo valor, asi que arrastrar la aguja hacia atras o
// adelante funciona. Las "en vivo" usan el reloj acumulado.

export type AnimationDirection = 'normal' | 'alternate' | 'reverse';

export interface RendererAnimationTarget {
  /** Que se anima: 'opacity', 'position', 'scale'... (el renderer sabe aplicarlo). */
  container: string;
  key?: string;
  from: number;
  to?: number;
  /** Valores despues de `from`, repartidos parejo en la duracion. */
  keyframes?: number[];
  /** Datos extra para el renderer (ej. desplazamiento de un movimiento). */
  data?: unknown;
}

export interface RendererAnimation {
  id: string;
  type: AnimationType;
  timeType?: AnimationTimeType;
  /** ms */
  duration?: number;
  /** ms antes de empezar (en un bucle, solo la primera vez). */
  delay?: number;
  direction?: AnimationDirection;
  targetParams: RendererAnimationTarget[];
  /** Bucles: centro y amplitud de la oscilacion como fraccion de `to - from`. */
  offsetFactor?: number;
  amplitudeFactor?: number;
  /** Curva de aceleracion (por defecto lineal). */
  easing?: AnimationEasing;
  /** Solo las de un solo uso: se llama al terminar (ya retirada del motor). */
  onComplete?: () => void;
}

/** Lo que el motor necesita del objeto animado. */
export interface AnimatableRenderer {
  readonly objectId: string;
  /** Inicio y fin del objeto en el timeline (ms); `null` si siempre esta. */
  getAnimationTimeRange(): { start: number; end: number } | null;
  /** Aplica un valor; `null` = sin animacion activa (volver al valor normal). */
  applyAnimationValue(container: string, value: number | null, animation: RendererAnimation): void;
  markRenderAsDirty(): void;
}

/** Contexto de reproduccion para saltear transiciones al estar pausado en un borde. */
export interface AnimationPlaybackState {
  isPlaying: boolean;
  isSeeking: boolean;
  /** ms por frame (para comparar "justo en el borde"). */
  frameDuration: number;
}

/** Prioridad cuando varias animaciones tocan lo mismo: salida > entrada > bucle. */
const Priority: Record<AnimationType, number> = {
  [AnimationType.Loop]: 0,
  [AnimationType.Disposable]: 1,
  [AnimationType.In]: 2,
  [AnimationType.Out]: 3,
};

/**
 * Valor de un objetivo en un progreso 0..1, con su curva de aceleracion (y
 * keyframes si hay). Curvas como "con retroceso" o "elastica" pueden pasarse
 * un poco de los extremos: es parte del efecto.
 */
export function interpolateTarget(target: RendererAnimationTarget, progress: number, easing?: AnimationEasing): number {
  const t = applyEasing(easing, progress);
  if (target.keyframes && target.keyframes.length > 0) {
    const values = [target.from, ...target.keyframes];
    const scaled = t * (values.length - 1);
    const index = Math.min(values.length - 2, Math.max(0, Math.floor(scaled)));
    return values[index] + (values[index + 1] - values[index]) * (scaled - index);
  }
  const to = target.to ?? target.from;
  return target.from + (to - target.from) * t;
}

/**
 * Oscilación de un bucle, como la referencia (el motor la recalcula en cada
 * búsqueda): con desplazamiento o amplitud definidos, el valor va de
 * `offsetFactor - amplitudeFactor` a `offsetFactor + amplitudeFactor` (lo que
 * se ve lo da el dato de la transición: ángulo, desplazamiento, escala...).
 * Los bucles propios de Tobby sin esos factores quedan como están.
 */
export function loopTarget(target: RendererAnimationTarget, offsetFactor?: number, amplitudeFactor?: number): RendererAnimationTarget {
  if (offsetFactor === undefined && amplitudeFactor === undefined) return target;
  const center = offsetFactor ?? 0;
  const amplitude = amplitudeFactor ?? 0;
  return { ...target, from: center - amplitude, to: center + amplitude, keyframes: undefined };
}

/**
 * Progreso (sin limitar a 0..1) de una animacion en el tiempo `time`:
 *   - entrada: arranca al inicio del objeto;
 *   - salida: termina justo al final del objeto;
 *   - bucle: se repite desde el inicio (la demora solo cuenta la primera vez)
 *     e ida y vuelta si es 'alternate'.
 * `null` si no tiene sentido (sin duracion).
 */
export function computeAnimationProgress(animation: RendererAnimation, time: number, range: { start: number; end: number }): number | null {
  const duration = animation.duration ?? 0;
  const delay = animation.delay ?? 0;
  if (duration <= 0) {
    return null;
  }
  switch (animation.type) {
    case AnimationType.In:
    case AnimationType.Disposable:
      return (time - range.start - delay) / duration;
    case AnimationType.Out:
      return (time - (range.end - duration)) / duration;
    case AnimationType.Loop: {
      const relative = time - range.start;
      if (relative < delay) {
        return 0;
      }
      const cycles = (relative - delay) / duration;
      const index = Math.floor(cycles);
      let progress = cycles - index;
      const direction = animation.direction ?? 'normal';
      if (direction === 'reverse' || (direction === 'alternate' && index % 2 === 1)) {
        progress = 1 - progress;
      }
      return progress;
    }
  }
}

interface Entry {
  renderer: AnimatableRenderer;
  animation: RendererAnimation;
}

/**
 * Lleva todas las transiciones de un lienzo. `seek` calcula el valor de cada
 * una en ese tiempo y lo aplica (si dos tocan lo mismo, gana la de mas
 * prioridad); fuera de su ventana una animacion no aplica nada.
 */
export class RendererAnimationEngine {
  private readonly _entries = new Map<string, Entry>();
  private _revision = 0;
  private _liveCount = 0;

  /** Cambia cada vez que se agrega o quita una animación. */
  get revision(): number {
    return this._revision;
  }

  /** Hay animaciones que se mueven con el reloj aunque el video esté en pausa. */
  hasLiveAnimations(): boolean {
    return this._liveCount > 0;
  }

  private _changeLive(delta: number): void {
    this._liveCount += delta;
    addLiveAnimations(delta);
  }
  private _lastTime = 0;
  private _lastAccumulated = 0;

  get size(): number {
    return this._entries.size;
  }

  add(renderer: AnimatableRenderer, animation: RendererAnimation): string {
    const uniqueId = `${renderer.objectId}|${animation.type}|${animation.id}`;
    if (this._entries.get(uniqueId)?.animation.timeType === AnimationTimeType.AccumulatedTime) this._changeLive(-1);
    this._entries.set(uniqueId, { renderer, animation });
    this._revision++;
    if (animation.timeType === AnimationTimeType.AccumulatedTime) this._changeLive(1);
    return uniqueId;
  }

  remove(uniqueId: string): void {
    const entry = this._entries.get(uniqueId);
    if (!entry) {
      return;
    }
    if (this._entries.delete(uniqueId)) {
      this._revision++;
      if (entry.animation.timeType === AnimationTimeType.AccumulatedTime) this._changeLive(-1);
    }
    for (const target of entry.animation.targetParams) {
      entry.renderer.applyAnimationValue(target.container, null, entry.animation);
    }
  }

  removeByRenderer(objectId: string): void {
    for (const [uniqueId, entry] of [...this._entries]) {
      if (entry.renderer.objectId === objectId) {
        this.remove(uniqueId);
      }
    }
  }

  getAnimations(objectId: string): RendererAnimation[] {
    return [...this._entries.values()].filter((v) => v.renderer.objectId === objectId).map((v) => v.animation);
  }

  /** Recalcula todo para el tiempo del reproductor y el reloj acumulado. */
  seek(time: number, accumulated: number, playback: AnimationPlaybackState | null = null): void {
    this._lastTime = time;
    this._lastAccumulated = accumulated;
    const byRenderer = new Map<AnimatableRenderer, Map<string, { priority: number; value: number; animation: RendererAnimation }>>();
    const touched = new Map<AnimatableRenderer, Map<string, RendererAnimation>>();
    const completed: string[] = [];
    for (const [uniqueId, { renderer, animation }] of this._entries) {
      const isLive = animation.timeType === AnimationTimeType.AccumulatedTime;
      const range = renderer.getAnimationTimeRange() ?? { start: 0, end: Number.POSITIVE_INFINITY };
      const progress = computeAnimationProgress(animation, isLive ? accumulated : time, isLive ? { start: 0, end: Number.POSITIVE_INFINITY } : range);
      let containers = touched.get(renderer);
      if (!containers) {
        containers = new Map();
        touched.set(renderer, containers);
      }
      for (const target of animation.targetParams) {
        containers.set(target.container, animation);
      }
      if (progress === null || !this._isActive(animation, progress)) {
        continue;
      }
      if (animation.type === AnimationType.Disposable && progress >= 1) {
        completed.push(uniqueId);
      }
      const finalTarget = (target: RendererAnimationTarget) =>
        animation.type === AnimationType.Loop ? loopTarget(target, animation.offsetFactor, animation.amplitudeFactor) : target;
      let effective = progress;
      // Pausado justo en el borde: se muestra como si la transicion ya hubiera pasado.
      if (playback && !isLive && !playback.isPlaying && !playback.isSeeking) {
        const atStart = Math.abs(time - range.start) < playback.frameDuration * 0.5;
        const atEnd = Math.abs(time - range.end) < playback.frameDuration * 0.5;
        if (animation.type === AnimationType.In && atStart) {
          effective = 1;
        } else if (animation.type === AnimationType.Out && atEnd) {
          effective = 0;
        }
      }
      let values = byRenderer.get(renderer);
      if (!values) {
        values = new Map();
        byRenderer.set(renderer, values);
      }
      for (const target of animation.targetParams) {
        // Un sprite de efecto solo existe mientras corre su transicion (no antes ni despues).
        if (target.container === 'sprite' && animation.type !== AnimationType.Loop && (progress < 0 || progress > 1)) {
          continue;
        }
        const priority = Priority[animation.type];
        const current = values.get(target.container);
        if (!current || priority >= current.priority) {
          values.set(target.container, { priority, value: interpolateTarget(finalTarget(target), effective, animation.easing), animation });
        }
      }
    }
    for (const [renderer, containers] of touched) {
      const values = byRenderer.get(renderer);
      for (const [container, animation] of containers) {
        const applied = values?.get(container);
        renderer.applyAnimationValue(container, applied ? applied.value : null, applied ? applied.animation : animation);
      }
      renderer.markRenderAsDirty();
    }
    // Las de un solo uso que terminaron se retiran (el objeto vuelve a su
    // valor normal) y avisan.
    for (const uniqueId of completed) {
      const entry = this._entries.get(uniqueId);
      if (!entry) {
        continue;
      }
      this.remove(uniqueId);
      entry.renderer.markRenderAsDirty();
      entry.animation.onComplete?.();
    }
  }

  /** Vuelve a aplicar el ultimo tiempo (ej. despues de agregar una animacion). */
  refresh(playback: AnimationPlaybackState | null = null): void {
    this.seek(this._lastTime, this._lastAccumulated, playback);
  }

  clear(): void {
    for (const uniqueId of [...this._entries.keys()]) {
      this.remove(uniqueId);
    }
  }

  /** Entrada: hasta que termina; salida: desde que empieza; bucle: siempre. */
  private _isActive(animation: RendererAnimation, progress: number): boolean {
    switch (animation.type) {
      case AnimationType.In:
        return progress <= 1;
      case AnimationType.Disposable:
        // Pasado el final tambien: se aplica el valor final y se retira.
        return progress >= 0;
      case AnimationType.Out:
        return progress >= 0;
      case AnimationType.Loop:
        return true;
    }
  }
}
