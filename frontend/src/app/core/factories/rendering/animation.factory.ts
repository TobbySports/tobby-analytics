import { AnimationTimeType, AnimationType } from '../../models/rendering/animations/animation-type.model';

export interface AnimationTargetParam {
  id: string;
  from: number;
  container: string;
  key: string;
  onUpdate?: (value: number) => void;
  to?: number;
  // Puntos por los que pasa la animacion DESPUES de "from" (no repetir "from" aca,
  // ya es el primer punto). Ej.: from=0, keyframes=[100, 0] -> sube a 100 y vuelve a 0.
  keyframes?: number[];
}

// Receta de animacion: describe que valor animar y como, pero no la ejecuta.
// Quien la corre de verdad es animation-engine.ts (con GSAP).
export interface AnimationRecipe {
  id: string;
  type: AnimationType;
  timeType: AnimationTimeType;
  targetParams: AnimationTargetParam[];
  onComplete?: () => void;
  duration?: number;
}

function buildAnimation(
  id: string,
  type: AnimationType,
  to: number | number[],
  duration: number | undefined,
  onUpdate: (value: number) => void,
  onComplete?: () => void,
): AnimationRecipe {
  const targetParam: AnimationTargetParam = {
    id,
    from: 0,
    container: 'value',
    key: '',
    onUpdate,
  };
  if (Array.isArray(to)) {
    targetParam.keyframes = to;
  } else {
    targetParam.to = to;
  }

  const animation: AnimationRecipe = {
    // Varias animaciones pueden solaparse en el tiempo, por eso el id final es unico
    // aunque se pida la misma animacion dos veces.
    id: `${id}|${crypto.randomUUID()}`,
    type,
    timeType: AnimationTimeType.AccumulatedTime,
    targetParams: [targetParam],
    onComplete,
  };
  if (duration !== undefined) {
    animation.duration = duration;
  }
  return animation;
}

// Animacion de un solo uso: corre una vez y se descarta al terminar.
export function createDisposableAnimation(
  id: string,
  to: number | number[],
  duration: number | undefined,
  onUpdate: (value: number) => void,
  onComplete?: () => void,
): AnimationRecipe {
  return buildAnimation(id, AnimationType.Disposable, to, duration, onUpdate, onComplete);
}

// Animacion de entrada: corre una vez cuando algo aparece en pantalla.
export function createInAnimation(
  id: string,
  to: number | number[],
  duration: number | undefined,
  onUpdate: (value: number) => void,
  onComplete?: () => void,
): AnimationRecipe {
  return buildAnimation(id, AnimationType.In, to, duration, onUpdate, onComplete);
}

// Animacion de salida: corre una vez cuando algo desaparece de pantalla.
export function createOutAnimation(
  id: string,
  to: number | number[],
  duration: number | undefined,
  onUpdate: (value: number) => void,
  onComplete?: () => void,
): AnimationRecipe {
  return buildAnimation(id, AnimationType.Out, to, duration, onUpdate, onComplete);
}

// Animacion en bucle: se repite para siempre (oscila ida y vuelta) hasta que se cancele
// a mano con kill(). No tiene sentido pasarle onComplete: nunca termina sola.
export function createLoopAnimation(
  id: string,
  to: number | number[],
  duration: number | undefined,
  onUpdate: (value: number) => void,
): AnimationRecipe {
  return buildAnimation(id, AnimationType.Loop, to, duration, onUpdate);
}
