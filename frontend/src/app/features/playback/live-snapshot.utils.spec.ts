import { describe, expect, it } from 'vitest';
import { liveSnapshotUrl, shouldReloadLiveSnapshot } from './live-snapshot.utils';

describe('revisar una captura en curso: cuándo recargar el archivo', () => {
  it('no recarga mientras se revisa lejos del final de lo cargado', () => {
    expect(shouldReloadLiveSnapshot(3000, 10_000, 60_000)).toBe(false);
  });

  it('recarga cuando la reproducción llega al final de lo cargado y hay más grabado', () => {
    expect(shouldReloadLiveSnapshot(9500, 10_000, 18_000)).toBe(true);
  });

  it('recarga si el usuario salta más allá de lo cargado', () => {
    expect(shouldReloadLiveSnapshot(15_000, 10_000, 18_000)).toBe(true);
  });

  it('no recarga si casi no hay material nuevo (evita recargar sin parar junto al borde)', () => {
    expect(shouldReloadLiveSnapshot(9900, 10_000, 11_000)).toBe(false);
  });

  it('no recarga si el vídeo todavía no sabe su duración', () => {
    expect(shouldReloadLiveSnapshot(0, Number.NaN, 5000)).toBe(false);
    expect(shouldReloadLiveSnapshot(0, 0, 5000)).toBe(false);
  });

  it('cada recarga usa una dirección distinta del mismo archivo', () => {
    expect(liveSnapshotUrl('http://asset.localhost/C%3A%5Cpartido.mp4', 3)).toBe('http://asset.localhost/C%3A%5Cpartido.mp4?live=3');
  });
});
