import { Component, ElementRef, OnDestroy, input, output, signal, viewChild } from '@angular/core';

/** Un clic sobre una fila ya elegida espera esto antes de editar (un doble clic no edita). */
export const RenameClickDelayMs = 300;

/**
 * Texto de una celda que se edita en el lugar (como en Metrica): clic sobre
 * la fila ya elegida (sin que sea doble clic) abre el campo; Enter o salir
 * guarda, Escape cancela. Solo avisa si el texto cambió.
 */
@Component({
  selector: 'app-inline-text-edit',
  template: `
    @if (editing()) {
      <input #field class="edit" [value]="draft()" aria-label="Nuevo nombre" (input)="draft.set($any($event.target).value)"
        (keydown.enter)="commit()" (keydown.escape)="$event.stopPropagation(); cancel()" (blur)="commit()" (click)="$event.stopPropagation()" (dblclick)="$event.stopPropagation()">
    } @else {
      <span class="text" [title]="hint() || display()" (click)="onClick()">{{ display() }}</span>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; width: 100%; }
    .text { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .edit { width: 100%; box-sizing: border-box; margin: 0; padding: 0 .2rem; font: inherit; }
  `,
})
export class InlineTextEditComponent implements OnDestroy {
  readonly value = input<unknown>(null);
  /** Texto emergente; sin él, el propio texto (puede salir recortado). */
  readonly hint = input('');
  /** Si la fila está elegida (solo entonces un clic edita). */
  readonly isRowSelected = input<(() => boolean) | null>(null);
  readonly committed = output<string>();
  protected readonly editing = signal(false);
  protected readonly draft = signal('');
  private readonly _field = viewChild<ElementRef<HTMLInputElement>>('field');
  private _pendingEdit: ReturnType<typeof setTimeout> | null = null;
  private _lastClickTime = 0;

  protected display(): string {
    const value = this.value();
    return value === null || value === undefined ? '' : String(value);
  }

  ngOnDestroy(): void {
    this._cancelPending();
  }

  startEditing(): void {
    this.draft.set(this.display());
    this.editing.set(true);
    setTimeout(() => {
      const field = this._field()?.nativeElement;
      field?.focus();
      field?.select();
    });
  }

  protected onClick(): void {
    const now = Date.now();
    const selected = this.isRowSelected()?.() ?? false;
    const quick = now - this._lastClickTime <= RenameClickDelayMs;
    this._lastClickTime = now;
    this._cancelPending();
    // El primer clic elige la fila; un segundo clic rápido es doble clic.
    if (!selected || quick) return;
    this._pendingEdit = setTimeout(() => {
      this._pendingEdit = null;
      this.startEditing();
    }, RenameClickDelayMs);
  }

  protected commit(): void {
    if (!this.editing()) return;
    this.editing.set(false);
    if (this.draft() !== this.display()) this.committed.emit(this.draft());
  }

  protected cancel(): void {
    this.editing.set(false);
  }

  private _cancelPending(): void {
    if (this._pendingEdit) clearTimeout(this._pendingEdit);
    this._pendingEdit = null;
  }
}
