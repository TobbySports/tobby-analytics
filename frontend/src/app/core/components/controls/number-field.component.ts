import { Component, ElementRef, OnDestroy, computed, effect, input, output, signal, viewChild } from '@angular/core';
import { EditEvent, normalizeNumber, stepDecimals } from './edit-event';

/** Tras este tiempo sin girar la rueda, el cambio se guarda. */
export const WheelCommitDelayMs = 400;

let nextId = 0;

/**
 * Número con unidad y, opcionalmente, deslizador. Mientras se arrastra, se
 * escribe o se gira la rueda avisa `preview`; al soltar, pulsar Enter, salir
 * del campo o dejar de girar avisa `end` (un paso de deshacer). Escape vuelve
 * al valor de antes (`cancel`). Lo que no es un número no se aplica.
 */
@Component({
  selector: 'app-number-field',
  template: `
    <div class="field" [class.invalid]="invalid()">
      @if (label()) { <label class="label" [for]="id">{{ label() }}</label> }
      <div class="row">
        @if (slider()) {
          <input type="range" [attr.aria-label]="label() || ariaLabel()" [min]="min()" [max]="max()" [step]="step()" [value]="current()" [disabled]="disabled()"
            (pointerdown)="begin()" (keydown)="onSliderKey($event)" (input)="preview(+$any($event.target).value, 'slider')" (change)="end()" (blur)="end()">
        }
        <span class="box">
          <input #box type="number" [id]="id" [attr.aria-label]="label() ? null : ariaLabel()" [attr.aria-invalid]="invalid()"
            [min]="min()" [max]="max()" [step]="step()" [disabled]="disabled()"
            (input)="onType($any($event.target))" (change)="end()" (blur)="end()" (keydown)="onKey($event)" (wheel)="onWheel($event)">
          @if (unit()) { <span class="unit" aria-hidden="true">{{ unit() }}</span> }
          @if (stepper()) {
            <span class="stepper" aria-hidden="true">
              <button type="button" tabindex="-1" [disabled]="disabled()" (click)="bump(1)"></button>
              <button type="button" tabindex="-1" [disabled]="disabled()" (click)="bump(-1)"></button>
            </span>
          }
        </span>
      </div>
    </div>
  `,
  styles: `
    :host { display: inline-block; }
    .field { display: flex; flex-direction: column; gap: .15rem; }
    .label { font-size: .9em; }
    /* En paneles angostos el deslizador se achica y, si no alcanza, el número baja de línea (salvo que se pida una sola). */
    .row { display: flex; align-items: center; gap: .35rem; flex-wrap: var(--number-row-wrap, wrap); }
    .box { display: inline-flex; align-items: center; gap: .2rem; }
    input[type=number] { width: var(--number-field-width, 4.5rem); margin: 0; }
    input[type=range] { margin: 0; flex: 1 1 var(--number-slider, 5rem); min-width: var(--number-slider, 4rem); }
    .box { flex: none; }
    .unit { opacity: .75; font-size: .9em; }
    .stepper { display: inline-grid; }
    .stepper button { padding: 0; margin: 0; border: 0; background: none; color: inherit; line-height: 0; cursor: pointer; }
    .stepper button::before { content: ''; display: inline-block; border: 4px solid transparent; border-top-width: 0; border-bottom: 5px solid currentColor; }
    .stepper button:last-child::before { transform: rotate(180deg); }
    .invalid input[type=number] { outline: 2px solid #c2410c; }
  `,
})
export class NumberFieldComponent implements OnDestroy {
  readonly value = input.required<number>();
  readonly label = input('');
  /** Nombre para lectores de pantalla cuando no hay `label` visible. */
  readonly ariaLabel = input('');
  readonly min = input(-Infinity);
  readonly max = input(Infinity);
  readonly step = input(1);
  /** Decimales del valor; por defecto, los del paso. */
  readonly decimals = input<number | null>(null);
  readonly unit = input('');
  readonly slider = input(false);
  /** Flechas propias para subir y bajar un paso, después de la unidad. */
  readonly stepper = input(false);
  readonly disabled = input(false);
  readonly edit = output<EditEvent<number>>();

  protected readonly id = `number-field-${++nextId}`;
  private readonly _box = viewChild<ElementRef<HTMLInputElement>>('box');
  private readonly _draft = signal<number | null>(null);
  /** El texto lo está escribiendo el usuario: no se le pisa. */
  private readonly _typing = signal(false);
  protected readonly invalid = signal(false);
  private _origin: number | null = null;
  private _wheelTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly _decimals = computed(() => this.decimals() ?? stepDecimals(this.step()));
  protected readonly current = computed(() => this._draft() ?? this.value());

  constructor() {
    // El texto del campo se escribe a mano: mientras el usuario escribe no se toca,
    // y al terminar se muestra el valor real aunque no haya cambiado.
    effect(() => {
      const box = this._box()?.nativeElement;
      const typing = this._typing();
      const text = String(this._format(this.current()));
      if (box && !typing && box.value !== text) box.value = text;
    });
  }

  /** Hay un gesto en curso. */
  get editing(): boolean {
    return this._origin !== null;
  }

  ngOnDestroy(): void {
    // Lo que quedó a medias (rueda, escritura) se guarda.
    this.end();
  }

  protected begin(): void {
    if (this._origin !== null || this.disabled()) return;
    this._origin = this.value();
    this.edit.emit({ phase: 'start', value: this._origin });
  }

  protected preview(raw: number, source: 'slider' | 'text' | 'wheel'): void {
    if (this.disabled()) return;
    if (!Number.isFinite(raw)) {
      this.invalid.set(true);
      return;
    }
    this.begin();
    this.invalid.set(false);
    const value = source === 'text' ? raw : this._format(raw);
    if (value === this._draft()) return;
    this._draft.set(value);
    // Al escribir, el número fuera de rango se muestra tal cual y se ajusta al guardar.
    this.edit.emit({ phase: 'preview', value: this._format(value) });
  }

  protected onType(target: HTMLInputElement): void {
    this._typing.set(true);
    // `valueAsNumber` es NaN mientras el texto no es un número completo.
    if (target.value === '' || Number.isNaN(target.valueAsNumber)) {
      this.begin();
      this.invalid.set(true);
      return;
    }
    this.preview(target.valueAsNumber, 'text');
  }

  protected onKey(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      this.end();
    } else if (event.key === 'Escape' && this._origin !== null) {
      event.preventDefault();
      event.stopPropagation();
      this.cancel();
    }
  }

  protected onSliderKey(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this._origin !== null) {
      event.preventDefault();
      event.stopPropagation();
      this.cancel();
    } else {
      this.begin();
    }
  }

  /** La rueda cambia el número enfocado y guarda al dejar de girar. */
  protected onWheel(event: WheelEvent): void {
    const box = this._box()?.nativeElement;
    if (!box || document.activeElement !== box || event.deltaY === 0 || this.disabled()) return;
    event.preventDefault();
    const step = this.step() > 0 ? this.step() : 1;
    this._typing.set(false);
    this.preview(this.current() + (event.deltaY < 0 ? step : -step), 'wheel');
    if (this._wheelTimer) clearTimeout(this._wheelTimer);
    this._wheelTimer = setTimeout(() => this.end(), WheelCommitDelayMs);
  }

  /** Un paso arriba o abajo con las flechas: cada clic es un cambio. */
  protected bump(direction: 1 | -1): void {
    this.end();
    this.preview(this.current() + direction * this.step(), 'wheel');
    this.end();
  }

  /** Termina el gesto: guarda el valor (ajustado al rango) o, si no es válido, vuelve al de antes. */
  end(): void {
    if (this._wheelTimer) clearTimeout(this._wheelTimer);
    this._wheelTimer = null;
    if (this._origin === null) return;
    if (this.invalid()) {
      this.cancel();
      return;
    }
    const value = this._format(this._draft() ?? this._origin);
    this._finish();
    this.edit.emit({ phase: 'end', value });
  }

  cancel(): void {
    if (this._origin === null) return;
    const origin = this._origin;
    this._finish();
    this.edit.emit({ phase: 'cancel', value: origin });
  }

  private _finish(): void {
    this._origin = null;
    this._draft.set(null);
    this._typing.set(false);
    this.invalid.set(false);
  }

  private _format(value: number): number {
    return normalizeNumber(value, this.min(), this.max(), this._decimals());
  }
}
