import { Injectable, signal } from '@angular/core';

/** Ventanitas del Explorador, como las de la referencia (crear y renombrar sesión, guardar cambios, cerrar). */
export type ExplorerDialog =
  | { kind: 'create-session'; name: string; resolve: (result: { name: string; copySettings: boolean } | null) => void }
  | { kind: 'rename-session'; name: string; resolve: (name: string | null) => void }
  | { kind: 'name'; title: string; name: string; resolve: (name: string | null) => void }
  | { kind: 'save-session'; resolve: (role: 'save' | 'discard' | 'cancel') => void }
  | { kind: 'confirm-close'; resolve: (result: { close: boolean; dontShowAgain: boolean }) => void };

@Injectable({ providedIn: 'root' })
export class ExplorerDialogsService {
  readonly current = signal<ExplorerDialog | null>(null);

  createSession(name: string): Promise<{ name: string; copySettings: boolean } | null> {
    return new Promise((resolve) => this._show({ kind: 'create-session', name, resolve }));
  }

  renameSession(name: string): Promise<string | null> {
    return new Promise((resolve) => this._show({ kind: 'rename-session', name, resolve }));
  }

  /** Pedir un nombre (ej. «Crear Lista de Reproducción»). */
  askName(title: string, name: string): Promise<string | null> {
    return new Promise((resolve) => this._show({ kind: 'name', title, name, resolve }));
  }

  /** «Cambios de sesión sin guardar»: guardar, descartar o cancelar. */
  saveSession(): Promise<'save' | 'discard' | 'cancel'> {
    return new Promise((resolve) => this._show({ kind: 'save-session', resolve }));
  }

  confirmClose(): Promise<{ close: boolean; dontShowAgain: boolean }> {
    return new Promise((resolve) => this._show({ kind: 'confirm-close', resolve }));
  }

  /** La respuesta cierra la ventanita. */
  done(): void {
    this.current.set(null);
  }

  private _show(dialog: ExplorerDialog): void {
    // Si había otra abierta, se cancela (una sola a la vez, como la referencia).
    this._cancel(this.current());
    this.current.set(dialog);
  }

  private _cancel(dialog: ExplorerDialog | null): void {
    if (!dialog) return;
    switch (dialog.kind) {
      case 'create-session': return dialog.resolve(null);
      case 'rename-session': return dialog.resolve(null);
      case 'name': return dialog.resolve(null);
      case 'save-session': return dialog.resolve('cancel');
      case 'confirm-close': return dialog.resolve({ close: false, dontShowAgain: false });
    }
  }
}
