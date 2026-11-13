import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';
import type { Translation } from './language.service';

// NOTE: tiene que coincidir con la altura de la barra de estado en CSS.
const StatusBarHeight = 20;

/** Id de un elemento que solo dibuja una línea separadora. */
export const ContextMenuSeparator = 'separator';

export interface ContextMenuElement {
  id: string;
  label: Translation;
  /** Carácter o emoji corto a la izquierda. */
  icon?: string;
  color?: string;
  /** Deshabilitado (se ve pero no se puede elegir). */
  disabled?: boolean;
  /** Marca de verificación. */
  checked?: boolean;
  /**
   * No cierra el menú al elegirlo: alterna `checked`. Si todos los hermanos
   * lo tienen, funcionan como opciones excluyentes.
   */
  keepOpen?: boolean;
  /** Acción de atajo cuyo atajo (configurable) se muestra a la derecha. */
  shortcut?: string;
  /** Texto fijo del atajo, para teclas que no son configurables (ej. «Supr»). */
  shortcutLabel?: string;
  tooltip?: Translation;
  children?: ContextMenuElement[];
  [key: string]: unknown;
}

export type ContextMenuHandler = (id: string, event?: Event) => void;

export interface ContextMenuState {
  xPosition: number;
  yPosition: number;
  element: ContextMenuElement;
  handle: ContextMenuHandler;
}

/** Menu contextual unico de la app: quien lo abre pasa los items y que hacer con cada uno. */
@Injectable({ providedIn: 'root' })
export class ContextMenuService {
  private readonly _isOpen$ = new BehaviorSubject(false);
  private readonly _menu$ = new BehaviorSubject<ContextMenuState>({ xPosition: 0, yPosition: 0, element: { id: '', label: '' }, handle: () => {} });

  get isOpen$(): Observable<boolean> {
    return this._isOpen$.asObservable();
  }

  get menu$(): Observable<ContextMenuState> {
    return this._menu$.asObservable();
  }

  /** Abre el menu en (x, y) sin tapar la barra de estado. */
  open(xPosition: number, yPosition: number, element: ContextMenuElement, handler: ContextMenuHandler): void {
    const clampedY = Math.min(yPosition, window.innerHeight - StatusBarHeight);
    this._menu$.next({ xPosition, yPosition: clampedY, element, handle: handler });
    // Se abre en el siguiente ciclo para que el click que lo abrio no lo cierre.
    setTimeout(() => this._isOpen$.next(true));
  }

  close(): void {
    this._isOpen$.next(false);
  }

  /** El menu avisa que se eligio una opcion. */
  action(id: string, event?: Event): void {
    this._menu$.value.handle(id, event);
  }
}
