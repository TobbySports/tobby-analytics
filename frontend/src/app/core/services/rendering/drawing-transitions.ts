import { AnimationType } from '../../models/rendering/animations/animation-type.model';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { AnimationEasing } from './animations/easing';
import type { RendererAnimation } from './animations/renderer-animation-engine';

/** Las tres listas de transiciones de un dibujo. */
export type TransitionKind = 'In' | 'Out' | 'Loop';
export const TransitionKinds: readonly { kind: TransitionKind; label: string }[] = [
  { kind: 'In', label: 'Transición de entrada' },
  { kind: 'Out', label: 'Transición de salida' },
  { kind: 'Loop', label: 'Animación (en bucle)' },
];

const LineTypes: readonly VideoComponentType[] = [VideoComponentType.Line, VideoComponentType.Polygon, VideoComponentType.Freehand];

/** Efecto que se puede agregar: sólo los que el motor sabe aplicar. */
export interface TransitionPreset {
  id: string;
  label: string;
  kind: TransitionKind;
  /** Duración por defecto, en ms. */
  duration: number;
  /** Sólo para estos tipos (si no, para todos). */
  types?: readonly VideoComponentType[];
  build(duration: number): RendererAnimation;
}

const preset = (id: string, label: string, kind: TransitionKind, duration: number, targetParams: RendererAnimation['targetParams'], extra: Partial<RendererAnimation> = {}, types?: readonly VideoComponentType[]): TransitionPreset => ({
  id, label, kind, duration, types,
  build: (ms) => ({ id, type: AnimationTypes[kind], duration: ms, targetParams: structuredClone(targetParams), ...structuredClone(extra) }),
});

const AnimationTypes: Record<TransitionKind, AnimationType> = { In: AnimationType.In, Out: AnimationType.Out, Loop: AnimationType.Loop };

export const TransitionPresets: readonly TransitionPreset[] = [
  preset('aparecer', 'Aparecer (fundido)', 'In', 300, [{ container: 'opacity', from: 0, to: 1 }]),
  preset('crecer', 'Crecer', 'In', 450, [{ container: 'scale', from: 0, to: 1 }], { easing: AnimationEasing.EaseOutBack }),
  preset('dibujar', 'Dibujarse', 'In', 700, [{ container: 'curveIn', from: 0, to: 1 }], { easing: AnimationEasing.EaseOutCubic }, LineTypes),
  preset('desvanecer', 'Desvanecer (fundido)', 'Out', 300, [{ container: 'opacity', from: 1, to: 0 }]),
  preset('achicar', 'Achicar', 'Out', 300, [{ container: 'scale', from: 1, to: 0 }]),
  preset('borrar', 'Borrarse', 'Out', 500, [{ container: 'curveOut', from: 0, to: 1 }], {}, LineTypes),
  preset('girar', 'Girar', 'Loop', 4000, [{ container: 'rotation-z', from: 0, to: 1 }]),
  preset('girar-inverso', 'Girar al revés', 'Loop', 4000, [{ container: 'rotation-z', from: 0, to: -1 }]),
  preset('latir', 'Latir', 'Loop', 900, [{ container: 'scale', from: 1, to: 1.15 }], { direction: 'alternate', easing: AnimationEasing.EaseInOutSine }),
  preset('parpadear', 'Parpadear', 'Loop', 900, [{ container: 'opacity', from: 1, to: 0.3 }], { direction: 'alternate', easing: AnimationEasing.EaseInOutSine }),
];

export function transitionPresets(type: VideoComponentType, kind: TransitionKind): TransitionPreset[] {
  return TransitionPresets.filter((p) => p.kind === kind && (!p.types || p.types.includes(type)));
}

/** Nombre legible de una transición guardada (las del catálogo pueden no tener preset). */
export function transitionLabel(animation: RendererAnimation): string {
  return TransitionPresets.find((p) => p.id === animation.id)?.label ?? animation.id;
}

export const MinTransitionMs = 50;
export const MaxTransitionMs = 60000;

export interface TransitionState {
  enabled: boolean;
  list: RendererAnimation[];
}

export function transitionState(options: Record<string, any>, kind: TransitionKind): TransitionState {
  const list = options[`transitions${kind}`]?.values;
  return { enabled: options[`hasTransition${kind}`]?.checked !== false, list: Array.isArray(list) ? list : [] };
}

/** Valida y escribe una lista de transiciones en las opciones (las del catálogo se conservan tal cual). */
export function setTransitionState(options: Record<string, any>, kind: TransitionKind, state: TransitionState): void {
  const type = AnimationTypes[kind];
  for (const animation of state.list) {
    if (!animation || typeof animation !== 'object' || animation.type !== type || !Array.isArray(animation.targetParams))
      throw new Error('Transición inválida');
    const duration = animation.duration ?? 0;
    if (!Number.isFinite(duration) || duration < MinTransitionMs || duration > MaxTransitionMs)
      throw new Error(`La duración debe estar entre ${MinTransitionMs} y ${MaxTransitionMs} ms`);
  }
  options[`hasTransition${kind}`] = { ...(options[`hasTransition${kind}`] ?? {}), checked: state.enabled };
  options[`transitions${kind}`] = { ...(options[`transitions${kind}`] ?? {}), values: structuredClone(state.list) };
}
