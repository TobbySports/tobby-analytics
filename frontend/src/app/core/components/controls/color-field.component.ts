import { Component, computed, input, output, signal } from '@angular/core';
import { ColorValue, EditEvent, colorToCss } from './edit-event';
import { NumberFieldComponent } from './number-field.component';

let nextId = 0;

/**
 * Color con transparencia: el selector del sistema para el tono y un número
 * con deslizador para la opacidad (0–100 %). Sigue el mismo protocolo que el
 * resto de los controles: vista previa mientras se elige y un solo guardado
 * al cerrar el selector o soltar el deslizador.
 */
@Component({
  selector: 'app-color-field',
  imports: [NumberFieldComponent],
  template: `
    <div class="field">
      @if (label()) { <label class="label" [for]="id">{{ label() }}</label> }
      <div class="row">
        <span class="swatch" aria-hidden="true"><span [style.background]="css()"></span></span>
        <input type="color" [id]="id" [attr.aria-label]="label() ? null : ariaLabel()" [value]="current().color" [disabled]="disabled()"
          (input)="onColor($any($event.target).value)" (change)="endColor($any($event.target).value)">
        @if (showOpacity()) {
          <app-number-field [ariaLabel]="(label() || ariaLabel()) + ': opacidad'" [value]="current().opacity" [min]="0" [max]="100" [step]="1" unit="%" [slider]="true" [disabled]="disabled()"
            (edit)="onOpacity($event)" />
        }
      </div>
    </div>
  `,
  styles: `
    :host { display: inline-block; }
    .field { display: flex; flex-direction: column; gap: .15rem; }
    .label { font-size: .9em; }
    .row { display: flex; align-items: center; gap: .35rem; flex-wrap: wrap; }
    input[type=color] { margin: 0; width: 2.6rem; height: 2rem; padding: .1rem; }
    /* Cuadriculado para que se note la transparencia. */
    .swatch { width: 1.6rem; height: 1.6rem; border: 1px solid #8a9599; border-radius: .25rem; overflow: hidden;
      background: repeating-conic-gradient(#cfd6d8 0 25%, #ffffff 0 50%) 0 0 / .6rem .6rem; }
    .swatch span { display: block; width: 100%; height: 100%; }
  `,
})
export class ColorFieldComponent {
  readonly value = input.required<ColorValue>();
  readonly label = input('');
  readonly ariaLabel = input('Color');
  readonly showOpacity = input(true);
  readonly disabled = input(false);
  readonly edit = output<EditEvent<ColorValue>>();

  protected readonly id = `color-field-${++nextId}`;
  private readonly _draft = signal<ColorValue | null>(null);
  private _origin: ColorValue | null = null;
  protected readonly current = computed(() => this._draft() ?? this.value());
  protected readonly css = computed(() => colorToCss(this.current()));

  protected onColor(color: string): void {
    this._begin();
    this._preview({ ...this.current(), color: color.toLowerCase() });
  }

  protected endColor(color: string): void {
    this._begin();
    this._draft.set({ ...this.current(), color: color.toLowerCase() });
    this._end();
  }

  protected onOpacity(event: EditEvent<number>): void {
    switch (event.phase) {
      case 'start':
        this._begin();
        break;
      case 'preview':
        this._preview({ ...this.current(), opacity: event.value });
        break;
      case 'end':
        this._begin();
        this._draft.set({ ...this.current(), opacity: event.value });
        this._end();
        break;
      case 'cancel':
        this._cancel();
        break;
    }
  }

  private _begin(): void {
    if (this._origin) return;
    this._origin = this.value();
    this.edit.emit({ phase: 'start', value: this._origin });
  }

  private _preview(value: ColorValue): void {
    this._draft.set(value);
    this.edit.emit({ phase: 'preview', value });
  }

  private _end(): void {
    const value = this.current();
    this._origin = null;
    this._draft.set(null);
    this.edit.emit({ phase: 'end', value });
  }

  private _cancel(): void {
    if (!this._origin) return;
    const origin = this._origin;
    this._origin = null;
    this._draft.set(null);
    this.edit.emit({ phase: 'cancel', value: origin });
  }
}
