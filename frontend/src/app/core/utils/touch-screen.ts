import { signal } from '@angular/core';

const query = globalThis.matchMedia?.('(pointer: coarse)');
const state = signal(!!query?.matches);
query?.addEventListener?.('change', (event) => state.set(event.matches));

/** Se maneja con el dedo (una tableta, o un portátil plegado en modo tableta). */
export const touchScreen = state.asReadonly();
