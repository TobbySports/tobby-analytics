import { afterEach, describe, expect, it } from 'vitest';
import { PendingTexts } from '../rendering/text/text-mesh';
import { TextWaiter } from './export-frame-renderer';

afterEach(() => { PendingTexts.count = 0; });

describe('TextWaiter', () => {
  it('espera a que el texto que cambió esté armado', async () => {
    const texts = new TextWaiter();
    expect(texts.pending).toBe(false);
    PendingTexts.count = 1;
    expect(texts.pending).toBe(true);
    setTimeout(() => PendingTexts.count--, 20);
    await texts.ready(1000);
    expect(PendingTexts.count).toBe(0);
  });

  it('un texto que no termina se espera una sola vez, no en cada cuadro', async () => {
    const texts = new TextWaiter();
    PendingTexts.count = 1;
    await texts.ready(10);
    expect(texts.pending).toBe(false);
    PendingTexts.count = 2;
    expect(texts.pending).toBe(true);
    PendingTexts.count = 0;
    expect(texts.pending).toBe(false);
    PendingTexts.count = 1;
    expect(texts.pending).toBe(true);
  });
});
