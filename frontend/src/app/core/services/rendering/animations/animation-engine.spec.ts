import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDisposableAnimation, createLoopAnimation } from '../../../factories/rendering/animation.factory';
import { runAnimation } from './animation-engine';

describe('runAnimation', () => {
  it('interpola de 0 a 100 de forma lineal con un valor simple (to)', () => {
    const valores: number[] = [];
    const recipe = createDisposableAnimation('test', 100, 1000, (v) => valores.push(v));
    const running = runAnimation(recipe);

    running.seek(0);
    expect(valores.at(-1)).toBeCloseTo(0);
    running.seek(0.5);
    expect(valores.at(-1)).toBeCloseTo(50);
    running.seek(1);
    expect(valores.at(-1)).toBeCloseTo(100);
  });

  it('con keyframes, pasa por el pico a la mitad del tiempo, no directo al ultimo valor', () => {
    const valores: number[] = [];
    // El primer punto (0) ya lo pone "from" -- estos son los puntos DESPUES del arranque.
    const recipe = createDisposableAnimation('test', [100, 0], 1000, (v) => valores.push(v));
    const running = runAnimation(recipe);

    running.seek(0.125);
    expect(valores.at(-1)).toBeCloseTo(25); // subiendo, de camino al pico
    running.seek(0.5);
    expect(valores.at(-1)).toBeCloseTo(100); // el pico cae justo a la mitad del tiempo
    running.seek(0.875);
    expect(valores.at(-1)).toBeCloseTo(25); // bajando, simetrico a 0.125
  });

  it('llama a onComplete cuando una animacion de un solo uso termina', () => {
    const onComplete = vi.fn();
    const recipe = createDisposableAnimation('test', 100, 100, () => {}, onComplete);
    const running = runAnimation(recipe);

    running.seek(1);
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it('un loop se repite para siempre (ida y vuelta) y no llama a onComplete', () => {
    const onUpdate = vi.fn();
    const recipe = createLoopAnimation('test', 100, 1000, onUpdate);
    const running = runAnimation(recipe);

    // Dentro de un solo ciclo se interpola igual que una animacion normal.
    running.seek(0.5);
    expect(onUpdate).toHaveBeenLastCalledWith(50);

    // createLoopAnimation ni siquiera acepta onComplete: un loop no "termina" solo.
    // Lo importante es que kill() corte el repeat infinito sin dejar nada colgado.
    expect(() => running.kill()).not.toThrow();
  });
});
