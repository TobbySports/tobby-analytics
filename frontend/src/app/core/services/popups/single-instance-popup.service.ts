import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';
import { SingleInstancePopupLayerTree } from '../../models/single-instance-popup/single-instance-popup-layer.constants';
import { SingleInstancePopupType } from '../../models/single-instance-popup/single-instance-popup.model';

export interface SingleInstancePopupResult<T = unknown> {
  data?: T;
  role?: string;
}

/** Un popup abierto (lo dibuja el componente anfitrion de popups). */
export interface SingleInstancePopupEntry {
  type: SingleInstancePopupType;
  data: unknown;
  cssClass: string[];
}

interface StackEntry extends SingleInstancePopupEntry {
  willDismiss: Promise<SingleInstancePopupResult>;
  resolveWillDismiss: (result: SingleInstancePopupResult) => void;
  didDismiss: Promise<SingleInstancePopupResult>;
  resolveDidDismiss: (result: SingleInstancePopupResult) => void;
}

type LayerTree = { [type: string]: LayerTree };

function deferred(): [Promise<SingleInstancePopupResult>, (value: SingleInstancePopupResult) => void] {
  let resolve!: (value: SingleInstancePopupResult) => void;
  const promise = new Promise<SingleInstancePopupResult>((r) => (resolve = r));
  return [promise, resolve];
}

/**
 * Popups de "instancia unica" con jerarquia (`SingleInstancePopupLayerTree`):
 * abrir un popup que es hijo del que esta arriba lo apila encima (ej.
 * "exportar" -> "descripcion del clip"); abrir cualquier otro cierra toda la
 * pila y lo abre solo. Este servicio maneja la pila; un componente anfitrion
 * la dibuja (`stack$`) y avisa cuando el popup ya esta en pantalla.
 */
@Injectable({ providedIn: 'root' })
export class SingleInstancePopupService {
  private readonly _stack: StackEntry[] = [];
  private readonly _stack$ = new BehaviorSubject<readonly SingleInstancePopupEntry[]>([]);

  get stack$(): Observable<readonly SingleInstancePopupEntry[]> {
    return this._stack$.asObservable();
  }

  /** Esta arriba de todo (visible y con foco). */
  isPopupShown(type: SingleInstancePopupType): boolean {
    return this._stack[this._stack.length - 1]?.type === type;
  }

  /** Esta en la pila (aunque tenga otro encima). */
  isPopupActive(type: SingleInstancePopupType): boolean {
    return this._stack.some((v) => v.type === type);
  }

  /** Promesa que se resuelve cuando ese popup empieza a cerrarse. */
  getOnWillDismissByType(type: SingleInstancePopupType): Promise<SingleInstancePopupResult> | null {
    return this._stack.find((v) => v.type === type)?.willDismiss ?? null;
  }

  /**
   * Abre el popup. Resuelve cuando se cierra, con lo que devolvio.
   * `onPresented` se llama cuando ya esta en la pila (y el anfitrion lo dibuja).
   */
  async showPopup<T = unknown>(type: SingleInstancePopupType, data: unknown = null, cssClass: string | null = null, onPresented?: () => void): Promise<SingleInstancePopupResult<T>> {
    const isChild = type in this._resolveCurrentSubtree();
    if (!isChild) {
      while (this._stack.length > 0) {
        await this.closePopup();
      }
    }
    const [willDismiss, resolveWillDismiss] = deferred();
    const [didDismiss, resolveDidDismiss] = deferred();
    const entry: StackEntry = {
      type,
      data,
      cssClass: cssClass !== null ? ['single-instance-popup', cssClass] : ['single-instance-popup'],
      willDismiss,
      resolveWillDismiss,
      didDismiss,
      resolveDidDismiss,
    };
    this._stack.push(entry);
    this._emit();
    onPresented?.();
    return didDismiss as Promise<SingleInstancePopupResult<T>>;
  }

  /** Cierra el popup de arriba con el resultado dado. */
  async closePopup<T = unknown>(data?: T, role?: string): Promise<SingleInstancePopupResult<T> | null> {
    const entry = this._stack.pop();
    if (!entry) {
      return null;
    }
    const result = { data, role };
    entry.resolveWillDismiss(result);
    this._emit();
    entry.resolveDidDismiss(result);
    return entry.didDismiss as Promise<SingleInstancePopupResult<T>>;
  }

  /** Lugar del arbol de capas en el que esta parada la pila. */
  private _resolveCurrentSubtree(): LayerTree {
    let subtree = SingleInstancePopupLayerTree as LayerTree;
    for (const entry of this._stack) {
      subtree = subtree[entry.type] ?? {};
    }
    return subtree;
  }

  private _emit(): void {
    this._stack$.next(this._stack.map(({ type, data, cssClass }) => ({ type, data, cssClass })));
  }
}
