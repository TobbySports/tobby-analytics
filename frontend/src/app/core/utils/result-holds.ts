/** Margen antes de soltar un resultado: volver a la secuencia o guardar un cambio no lo descarga. */
export const ReleaseDelayMs = 10_000;

/**
 * Quién está usando cada resultado pesado (tracking, cancha). Cuando nadie lo usa se suelta: antes
 * quedaban en memoria todas las secuencias abiertas hasta cerrar la app, aun con el proyecto cerrado.
 */
export class ResultHolds {
  private readonly _counts = new Map<string, number>();
  private readonly _timers = new Map<string, ReturnType<typeof setTimeout>>();

  /** `busy`: hay un proceso que todavía lo necesita (se vuelve a mirar más tarde). */
  constructor(private readonly _drop: (id: string) => void, private readonly _busy: (id: string) => boolean = () => false) {}

  /** Lo mantiene cargado hasta llamar a lo que devuelve. */
  hold(id: string | null | undefined): () => void {
    if (!id) return () => undefined;
    this._counts.set(id, (this._counts.get(id) ?? 0) + 1);
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      const left = (this._counts.get(id) ?? 1) - 1;
      if (left > 0) this._counts.set(id, left);
      else {
        this._counts.delete(id);
        this._schedule(id);
      }
    };
  }

  private _schedule(id: string): void {
    clearTimeout(this._timers.get(id));
    this._timers.set(id, setTimeout(() => {
      this._timers.delete(id);
      if (this._counts.has(id)) return;
      if (this._busy(id)) this._schedule(id);
      else this._drop(id);
    }, ReleaseDelayMs));
  }
}
