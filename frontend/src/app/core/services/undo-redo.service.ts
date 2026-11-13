import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable, Subscription, distinctUntilChanged } from 'rxjs';
import { blurActiveElement } from '../utils/ui.utils';
import { UndoRedoCommand, UndoRedoManager } from './undo-redo-manager';

export interface UndoRedoAvailability {
  canUndo: boolean;
  canRedo: boolean;
}

/** Otro deshacer/rehacer (ej. el de un editor de texto) que toma el control mientras esta activo. */
export interface UndoRedoDelegate {
  changes$: Observable<unknown>;
  undo(): void;
  redo(): void;
  hasUndo(): boolean;
  hasRedo(): boolean;
}

/** Deshacer/rehacer global de la app. */
@Injectable({ providedIn: 'root' })
export class UndoRedoService {
  private readonly _manager = new UndoRedoManager();
  private readonly _availability$ = new BehaviorSubject<UndoRedoAvailability>({ canUndo: false, canRedo: false });
  private _delegate: UndoRedoDelegate | null = null;
  private _delegateChangesSubscription: Subscription | null = null;

  constructor() {
    this._manager.setCallback(() => this._emitAvailability());
  }

  /** Se emite solo cuando cambia si se puede deshacer o rehacer. */
  get availability$(): Observable<UndoRedoAvailability> {
    return this._availability$.pipe(distinctUntilChanged((a, b) => a.canUndo === b.canUndo && a.canRedo === b.canRedo));
  }

  setup(): void {}

  tearDown(): void {
    this.clear();
  }

  /** Mientras haya delegado, deshacer/rehacer (menu, atajos) van a el. `null` vuelve a la pila global. */
  setDelegate(delegate: UndoRedoDelegate | null): void {
    this._delegateChangesSubscription?.unsubscribe();
    this._delegateChangesSubscription = null;
    this._delegate = delegate;
    if (delegate) {
      this._delegateChangesSubscription = delegate.changes$.subscribe(() => this._emitAvailability());
    }
    this._emitAvailability();
  }

  add(command: UndoRedoCommand): void {
    this._manager.add(command);
  }

  async undo(): Promise<void> {
    if (this._delegate) {
      this._delegate.undo();
      return;
    }
    await this._manager.undo();
    blurActiveElement();
  }

  async redo(): Promise<void> {
    if (this._delegate) {
      this._delegate.redo();
      return;
    }
    await this._manager.redo();
    blurActiveElement();
  }

  clear(): void {
    this._manager.clear();
  }

  hasUndo(): boolean {
    return this._delegate ? this._delegate.hasUndo() : this._manager.hasUndo();
  }

  hasRedo(): boolean {
    return this._delegate ? this._delegate.hasRedo() : this._manager.hasRedo();
  }

  getCommands(groupId?: string): readonly UndoRedoCommand[] {
    return this._manager.getCommands(groupId);
  }

  getIndex(): number {
    return this._manager.getIndex();
  }

  setLimit(max: number): void {
    this._manager.setLimit(max);
  }

  private _emitAvailability(): void {
    this._availability$.next({ canUndo: this.hasUndo(), canRedo: this.hasRedo() });
  }
}
