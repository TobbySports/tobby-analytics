/** Margen antes del final de lo cargado en el que ya conviene recargar (ms). */
export const LiveSnapshotEdgeMs = 800;
/** Mínimo de material nuevo que justifica recargar (ms): el archivo va ~1 s por detrás de la captura. */
export const LiveSnapshotMinGainMs = 1500;

/**
 * Un archivo que se está capturando se lee como estaba al cargarlo. Hay que volver a cargarlo
 * cuando la reproducción llega al final de lo cargado (o el usuario salta más allá) y la
 * captura ya tiene bastante más grabado.
 */
export function shouldReloadLiveSnapshot(playbackMs: number, loadedMs: number, capturedMs: number): boolean {
  if (!Number.isFinite(loadedMs) || loadedMs <= 0) return false;
  return playbackMs > loadedMs - LiveSnapshotEdgeMs && capturedMs - loadedMs > LiveSnapshotMinGainMs;
}

/** Dirección de un archivo capturado: el número fuerza a leer el archivo de nuevo (Tauri ignora el parámetro). */
export function liveSnapshotUrl(url: string, snapshot: number): string {
  return `${url}?live=${snapshot}`;
}
