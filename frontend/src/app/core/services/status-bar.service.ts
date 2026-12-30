import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';
import { isEqual } from '../utils/object.utils';

/** Mensaje pasajero de estado (`app-status-note`). Lo puede pisar cualquiera; solo lo borra quien lo puso, o el tiempo. */
@Injectable({ providedIn: 'root' })
export class StatusBarService<T = unknown> {
  private _id: string | null = null;
  private readonly _tooltip$ = new BehaviorSubject<T | null>(null);

  get tooltip$(): Observable<T | null> {
    return this._tooltip$.asObservable();
  }

  setMessage(id: string, value: T): void {
    // Mismo emisor y mismo contenido: no se vuelve a emitir.
    if (this._id === id && isEqual(this._tooltip$.value, value)) {
      return;
    }
    this._id = id;
    this._tooltip$.next(value);
  }

  /** Quita el que haya: ya hubo tiempo de leerlo. */
  dismiss(): void {
    this._id = null;
    this._tooltip$.next(null);
  }

  /** Borra el mensaje solo si sigue siendo el de `id` (no uno puesto despues por otro). */
  unsetMessage(id: string): void {
    if (this._id !== id) {
      return;
    }
    this._id = null;
    this._tooltip$.next(null);
  }
}
