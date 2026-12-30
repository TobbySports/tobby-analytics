/**
 * Lecturas del disco de las que solo cuenta la última. Entre pedir un archivo y recibirlo puede
 * empezar otra lectura, o borrarse o corregirse lo que se lee: una respuesta vieja que llega tarde
 * no debe volver a ponerse en pantalla.
 */
export class LatestRead<T> {
  private readonly _running = new Map<string, { promise: Promise<T | null> }>();

  /** `current`: lo que vale ahora, para quien esperaba una lectura que quedó vieja. */
  constructor(private readonly _current: (key: string) => T | null) {}

  /** Lee y, si nadie la dejó vieja mientras tanto, publica. Devuelve siempre lo que vale. */
  async run(key: string, read: () => Promise<T | null>, publish: (value: T | null) => void): Promise<T | null> {
    const own: { promise: Promise<T | null> } = { promise: Promise.resolve(null) };
    this._running.set(key, own);
    own.promise = (async (): Promise<T | null> => {
      try {
        const value = await read();
        if (this._running.get(key) !== own) return this._newer(key);
        publish(value);
        return value;
      } catch (error) {
        // El fallo de una lectura que ya no cuenta no le importa a nadie.
        if (this._running.get(key) !== own) return this._newer(key);
        throw error;
      } finally {
        if (this._running.get(key) === own) this._running.delete(key);
      }
    })();
    return own.promise;
  }

  /** Lo que se esté leyendo ya no vale (se borró o se cambió). */
  discard(key: string): void {
    this._running.delete(key);
  }

  private _newer(key: string): Promise<T | null> {
    return this._running.get(key)?.promise ?? Promise.resolve(this._current(key));
  }
}
