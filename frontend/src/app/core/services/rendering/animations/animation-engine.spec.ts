import gsap from 'gsap';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDisposableAnimation, createLoopAnimation } from '../../../factories/rendering/animation.factory';
import { runAnimation as startAnimation, type RunningAnimation } from './animation-engine';

/** Animaciones creadas en la prueba, para borrarlas al terminar y que no sigan corriendo en otras. */
const started: RunningAnimation[] = [];
const runAnimation: typeof startAnimation = (recipe) => {
  const running = startAnimation(recipe);
  started.push(running);
  return running;
};

// Con el equipo muy cargado (p. ej. compilando Rust a la vez) la primera prueba llegó a 10 s solo por cargar GSAP.
describe('runAnimation', { timeout: 30_000 }, () => {
  // Las pruebas mueven la animación con seek(): el reloj real de GSAP queda en pausa para que
  // ningún cuadro se cuele entre un seek y su comprobación cuando el equipo va cargado.
  // Con llaves: pause() devuelve la línea de tiempo global, que tiene then(); si el hook la
  // devolviera, Vitest la esperaría como una promesa hasta que «termine» (nunca, si hay
  // algo pendiente en GSAP) y se cortaría a los 10 s.
  beforeEach(() => {
    gsap.globalTimeline.pause();
  });
  afterEach(() => {
    started.splice(0).forEach((running) => running.kill());
    gsap.globalTimeline.resume();
  });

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

  it('con keyframes, el valor llega en el mismo seek aunque GSAP haya avanzado de cuadro', () => {
    const valores: number[] = [];
    const running = runAnimation(createDisposableAnimation('test', [100, 0], 1000, (v) => valores.push(v)));

    // Con el equipo cargado el ticker avanza entre crear la animación y moverla: GSAP posponía
    // entonces el primer valor de cada tramo al cuadro siguiente y se veía el de partida.
    gsap.ticker.tick();
    running.seek(0.125);
    expect(valores.at(-1)).toBeCloseTo(25);
    gsap.ticker.tick();
    running.seek(0.875);
    expect(valores.at(-1)).toBeCloseTo(25);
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
