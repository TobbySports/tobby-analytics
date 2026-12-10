import { describe, expect, it } from 'vitest';
import { canvasDisplayScale, canvasPixelSize, MaxCanvasDisplayScale } from './display-scale';
import { RenderEngine, type GpuRenderer } from './render-engine';

function fakeGpu(): GpuRenderer & { sizes: [number, number][] } {
  const sizes: [number, number][] = [];
  return {
    sizes,
    autoClear: true,
    outputColorSpace: '',
    setPixelRatio: () => {},
    setSize: (w: number, h: number) => sizes.push([w, h]),
    setViewport: () => {},
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    setClearAlpha: () => {},
    clear: () => {},
    clearDepth: () => {},
    render: () => {},
    dispose: () => {},
  };
}

describe('lienzo en píxeles de pantalla', () => {
  it('usa la escala de Windows, con tope y 1 si no es válida', () => {
    expect(canvasDisplayScale(1.5)).toBe(1.5);
    expect(canvasDisplayScale(1)).toBe(1);
    expect(canvasDisplayScale(3)).toBe(MaxCanvasDisplayScale);
    expect(canvasDisplayScale(0)).toBe(1);
    expect(canvasDisplayScale(Number.NaN)).toBe(1);
  });

  it('al 150 % un lienzo de 560×315 de interfaz mide 840×473', () => {
    expect(canvasPixelSize(560, 315, 1.5)).toEqual({ width: 840, height: 473 });
    // Con el tamaño exacto en pantalla, se usa ese.
    expect(canvasPixelSize(560.3, 315, 1.5, { width: 841, height: 472 }, 1.5)).toEqual({ width: 841, height: 472 });
    // Con tope, el tamaño exacto no sirve (es de la escala real).
    expect(canvasPixelSize(500, 300, 2, { width: 1500, height: 900 }, 3)).toEqual({ width: 1000, height: 600 });
    expect(canvasPixelSize(0, 0, 1.5)).toEqual({ width: 1, height: 1 });
  });

  it('el motor avisa como un cambio de tamaño cuando cambia la escala', () => {
    const gpu = fakeGpu();
    const engine = new RenderEngine({ gpuRendererFactory: () => gpu });
    engine.setup({ width: 840, height: 473 } as HTMLCanvasElement);
    engine.render();
    const resizes: number[][] = [];
    engine.on('resize', (w, h) => resizes.push([w, h]));
    expect(engine.getDisplayScale()).toBe(1);
    engine.setDisplayScale(1.5);
    engine.render();
    expect(engine.getDisplayScale()).toBe(1.5);
    expect(resizes).toEqual([[840, 473]]);
    // La misma escala no vuelve a avisar.
    engine.setDisplayScale(1.5);
    engine.render();
    expect(resizes.length).toBe(1);
  });
});
