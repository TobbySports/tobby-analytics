import { Injectable, signal } from '@angular/core';
import { emit } from '@tauri-apps/api/event';
import { EmptyShowcaseList, ShowcaseWindowEvents, type ShowcaseListState, type ShowcaseWindowCommand } from './showcase-window.model';

/**
 * Lado de la ventana del Showcase: la lista de clips que manda la principal y
 * los pedidos que se le devuelven (abrir un clip, entrar o salir de una carpeta).
 * En la ventana principal no se usa (`active` queda en `false`).
 */
@Injectable({ providedIn: 'root' })
export class ShowcaseWindowClientService {
  /** Esta ventana es la del Showcase. */
  readonly active = signal(false);
  readonly list = signal<ShowcaseListState>(EmptyShowcaseList);
  /** Para las pruebas: a dónde se mandan los pedidos. */
  private _send: (command: ShowcaseWindowCommand) => void = (command) => void emit(ShowcaseWindowEvents.command, command);

  send(command: ShowcaseWindowCommand): void {
    this._send(command);
  }

  /** Solo para pruebas. */
  setSender(send: (command: ShowcaseWindowCommand) => void): void {
    this._send = send;
  }
}
