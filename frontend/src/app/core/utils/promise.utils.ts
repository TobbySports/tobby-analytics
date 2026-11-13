// Portado de Metrica Nexus: core/utils/promise.utils.ts
// Encadena `callback` despues de `previousPromise`: asi las escrituras a la
// base se aplican en el mismo orden en que se pidieron.
export function waitForPreviousPromise<T>(previousPromise: Promise<unknown>, callback: () => Promise<T> | T): Promise<T> {
  return previousPromise.then(callback);
}
