import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { RenderEngine } from '../render-engine';
import { rememberGlyphSheet } from './shared-glyphs';

/** Un motor que, como three.js, deja un aviso en cada textura que dibuja y no lo quita al apagarse. */
function engineDrawing(sheet: THREE.Texture) {
  const freed = vi.fn();
  const onDispose = () => {
    sheet.removeEventListener('dispose', onDispose);
    freed();
  };
  const draw = () => sheet.addEventListener('dispose', onDispose);
  const gpu = { setPixelRatio: vi.fn(), setSize: vi.fn(), dispose: vi.fn() };
  const engine = new RenderEngine({ gpuRendererFactory: () => gpu as never });
  engine.setup({ width: 160, height: 90 } as HTMLCanvasElement);
  draw();
  return { engine, gpu, draw, freed };
}

const pending = (sheet: THREE.Texture) => (sheet as unknown as { _listeners?: { dispose?: unknown[] } })._listeners?.dispose?.length ?? 0;

describe('letras compartidas entre motores', () => {
  it('abrir y cerrar muchas veces no deja ningún motor sujeto a ellas', () => {
    const sheet = new THREE.Texture();
    rememberGlyphSheet({ textRenderInfo: { sdfTexture: sheet } });
    for (let i = 0; i < 5; i++) {
      const { engine, gpu, freed } = engineDrawing(sheet);
      engine.tearDown();
      expect(freed).toHaveBeenCalledTimes(1);
      // Las letras se sueltan con la gráfica todavía encendida.
      expect(freed.mock.invocationCallOrder[0]).toBeLessThan(gpu.dispose.mock.invocationCallOrder[0]);
    }
    expect(pending(sheet)).toBe(0);
  });

  it('cerrar un motor no estropea las letras del que sigue abierto', () => {
    const sheet = new THREE.Texture();
    rememberGlyphSheet({ textRenderInfo: { sdfTexture: sheet } });
    const image = (sheet.image = { width: 2048, height: 128 } as never);
    const open = engineDrawing(sheet);
    const closed = engineDrawing(sheet);
    closed.engine.tearDown();
    expect(open.gpu.dispose).not.toHaveBeenCalled();
    expect(sheet.image).toBe(image);
    // Las vuelve a subir en su siguiente cuadro.
    open.draw();
    expect(pending(sheet)).toBe(1);
    open.engine.tearDown();
    expect(pending(sheet)).toBe(0);
  });

  it('un texto sin armar no molesta', () => {
    expect(() => rememberGlyphSheet({ textRenderInfo: null })).not.toThrow();
  });
});
