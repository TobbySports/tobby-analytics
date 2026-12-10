import { describe, expect, it } from 'vitest';
import { BrowserConflictAccelerators, browserConflictAction } from './menu-bar.service';

function tecla(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true, ...init });
}

describe('teclas del menú que el navegador también usa', () => {
  it('cada una existe en el menú con la misma acción', async () => {
    // Las pruebas corren en Node: se lee el código del menú tal como se publica.
    const fs: any = await import('node:' + 'fs');
    const cwd = (globalThis as any).process.cwd();
    const source: string = fs.readFileSync(`${cwd}/src/app/core/services/menu-bar/menu-bar.service.ts`, 'utf8');
    for (const [accelerator, action] of Object.entries(BrowserConflictAccelerators)) {
      expect(source).toContain(`accelerator: '${accelerator}', action: actions.${action}`);
    }
  });

  it('Ctrl+P abre el Showcase desde la página, en vez del diálogo de imprimir', () => {
    expect(browserConflictAction(tecla('p'), { trusted: true, isMac: false })).toBe('openShowcase');
    expect(browserConflictAction(tecla('P'), { trusted: true, isMac: false })).toBe('openShowcase');
  });

  it('no toca otras teclas, otras combinaciones ni las teclas sintéticas', () => {
    expect(browserConflictAction(tecla('d'), { trusted: true, isMac: false })).toBeNull();
    expect(browserConflictAction(tecla('c'), { trusted: true, isMac: false })).toBeNull();
    expect(browserConflictAction(tecla('p', { ctrlKey: false }), { trusted: true, isMac: false })).toBeNull();
    expect(browserConflictAction(tecla('p', { shiftKey: true }), { trusted: true, isMac: false })).toBeNull();
    expect(browserConflictAction(tecla('p'), { trusted: false, isMac: false })).toBeNull();
  });
});
