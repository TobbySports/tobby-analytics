import gsap from 'gsap';
import type { AnimationRecipe, AnimationTargetParam } from '../../../factories/rendering/animation.factory';

export interface RunningAnimation {
  /** Salta la animacion a un punto exacto (0 a 1) sin reproducirla, para el scrubbing de la linea de tiempo. */
  seek(progress: number): void;
  /** Cancela la animacion antes de que termine (obligatorio para las de tipo 'loop', que nunca terminan solas). */
  kill(): void;
}

// GSAP no reparte tiempo parejo entre keyframes si no se le dice la duracion de
// cada tramo a mano -- probado: sin esto, el pico de un [0, 100, 0] no cae a la
// mitad del tiempo real, cae mas tarde. Ver animation-engine.spec.ts.
function buildKeyframes(from: number, keyframes: number[], durationSeconds: number) {
  const values = [from, ...keyframes];
  const stepDuration = durationSeconds / (values.length - 1);
  return values.map((value, i) => ({
    value,
    duration: i === 0 ? 0 : stepDuration,
    ease: 'none',
    // Cada tramo es un tween propio y no hereda el `lazy: false` de runAnimation.
    lazy: false,
  }));
}

function buildTweenVars(target: AnimationTargetParam, durationSeconds: number) {
  if (target.keyframes) {
    return { keyframes: buildKeyframes(target.from, target.keyframes, durationSeconds) };
  }
  return { value: target.to };
}

// Motor minimo: toma una receta de animacion (la que arman las funciones de
// animation.factory.ts) y la ejecuta de verdad con GSAP. Cada targetParam de la
// receta se convierte en un tween de GSAP que avisa el valor actual por onUpdate.
export function runAnimation(animation: AnimationRecipe): RunningAnimation {
  const durationSeconds = (animation.duration ?? 500) / 1000;
  const isLoop = animation.type === 'loop';
  const lastIndex = animation.targetParams.length - 1;

  const tweens = animation.targetParams.map((target, index) => {
    const proxy = { value: target.from };
    return gsap.to(proxy, {
      ...buildTweenVars(target, durationSeconds),
      duration: durationSeconds,
      ease: 'none', // interpolacion lineal a proposito: la curva la decide quien arma la receta, no GSAP.
      // seek() también se usa con el reloj pausado; no posponer el render al
      // siguiente tick del ticker (puede estar dormido o con timers simulados).
      lazy: false,
      onUpdate: () => target.onUpdate?.(proxy.value),
      onComplete: !isLoop && index === lastIndex ? animation.onComplete : undefined,
      // Un loop se repite para siempre e "ida y vuelta" (oscila en vez de
      // saltar de golpe al valor inicial); disposable/in/out corren una sola vez.
      repeat: isLoop ? -1 : 0,
      yoyo: isLoop,
    });
  });

  return {
    seek: (progress: number) => tweens.forEach((tween) => tween.progress(progress)),
    kill: () => tweens.forEach((tween) => tween.kill()),
  };
}
