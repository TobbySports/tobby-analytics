/** El archivo trae los cuadros girados: los celulares graban de lado y lo anotan. */
export function isTurned(video: { rotation?: number } | null | undefined): boolean {
  return (video?.rotation ?? 0) % 360 !== 0;
}
