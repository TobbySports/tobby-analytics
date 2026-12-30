import { describe, expect, it } from 'vitest';
import { PlaybackCanvasController } from './playback-canvas.controller';

function state(loads: Promise<void>[], failed = false) {
  return {
    _surfaceLoads: new Set(loads),
    _surfaceRetries: new Map(failed ? [['missing.srf', 1]] : []),
  } as unknown as PlaybackCanvasController;
}

describe('superficies antes de exportar', () => {
  it('espera la lectura aunque los otros recursos del cuadro estén listos', async () => {
    let finish!: () => void;
    const reading = new Promise<void>(resolve => { finish = resolve; });
    let ready = false;
    const waiting = PlaybackCanvasController.prototype.waitForSurfaces.call(state([reading])).then(() => { ready = true; });
    await Promise.resolve();
    expect(ready).toBe(false);
    finish();
    await waiting;
    expect(ready).toBe(true);
  });

  it('no permite exportar silenciosamente una superficie que no se pudo leer', async () => {
    await expect(PlaybackCanvasController.prototype.waitForSurfaces.call(state([], true))).rejects.toThrow('No se pudo leer');
  });

  it('una lectura atascada termina con un error en vez de bloquear la cola', async () => {
    await expect(PlaybackCanvasController.prototype.waitForSurfaces.call(state([new Promise(() => {})]), 5)).rejects.toThrow('no terminó a tiempo');
  });
});
