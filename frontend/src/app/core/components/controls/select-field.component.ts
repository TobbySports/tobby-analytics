import { Component, DestroyRef, ElementRef, HostListener, computed, inject, input, model, output, signal, viewChild } from '@angular/core';
import { EditEvent } from './edit-event';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  disabled?: boolean;
}

let nextId = 0;

/**
 * Lista desplegable con vista previa: al pasar el ratón o moverse con las
 * flechas por las opciones avisa `preview`; elegir avisa `end` y cerrar sin
 * elegir (Escape o clic afuera) avisa `cancel`. Con `favorites` (no nulo)
 * cada opción tiene una estrella y las favoritas van primero.
 */
@Component({
  selector: 'app-select-field',
  template: `
    <div class="field">
      @if (label()) { <span class="label" [id]="id + '-label'">{{ label() }}</span> }
      <button #button type="button" class="trigger" role="combobox" [disabled]="disabled()"
        [attr.aria-labelledby]="label() ? id + '-label ' + id + '-value' : null" [attr.aria-label]="label() ? null : ariaLabel()"
        aria-haspopup="listbox" [attr.aria-expanded]="open()" [attr.aria-controls]="id + '-list'"
        [attr.aria-activedescendant]="open() && active() >= 0 ? id + '-option-' + active() : null"
        (click)="toggle()" (keydown)="onKey($event)">
        <span [id]="id + '-value'">{{ selectedLabel() }}</span><span class="caret" aria-hidden="true">▾</span>
      </button>
      @if (open()) {
        <ul class="list" role="listbox" [id]="id + '-list'" [attr.aria-label]="label() || ariaLabel()" (pointerleave)="previewActive(-1)"
          [style.top.px]="place()?.top ?? null" [style.bottom.px]="place()?.bottom ?? null" [style.left.px]="place()?.left ?? null"
          [style.min-width.px]="place()?.width ?? null" [style.max-height.px]="place()?.maxHeight ?? null">
          @for (option of ordered(); track option.value; let i = $index) {
            <li role="option" [id]="id + '-option-' + i" [attr.aria-selected]="option.value === value()" [attr.aria-disabled]="option.disabled || null"
              [class.active]="i === active()" [class.selected]="option.value === value()"
              (pointerenter)="previewActive(i)" (pointerdown)="$event.preventDefault()" (click)="choose(i)">
              <span class="text"><span>{{ option.label }}</span>@if (option.description) { <small>{{ option.description }}</small> }</span>
              @if (favorites() !== null) {
                <button type="button" class="star" tabindex="-1" [attr.aria-pressed]="isFavorite(option.value)"
                  [attr.aria-label]="(isFavorite(option.value) ? 'Quitar de favoritas: ' : 'Marcar como favorita: ') + option.label"
                  (click)="toggleFavorite(option.value, $event)">{{ isFavorite(option.value) ? '★' : '☆' }}</button>
              }
            </li>
          }
        </ul>
      }
    </div>
  `,
  styles: `
    :host { display: inline-block; position: relative; }
    .field { display: flex; flex-direction: column; gap: .15rem; }
    .label { font-size: .9em; }
    .trigger { display: inline-flex; justify-content: space-between; align-items: center; gap: .5rem; min-width: 9rem; margin: 0; text-align: left; background: #fff; color: inherit; }
    .caret { opacity: .7; }
    /* Fija sobre la pantalla: no la recortan los paneles o secciones con desplazamiento. */
    .list { position: fixed; z-index: 1000; min-width: 9rem; max-height: 18rem; overflow: auto; margin: 0; padding: .2rem 0;
      list-style: none; background: #fff; color: #1d2933; border: 1px solid #acc7c0; border-radius: .3rem; box-shadow: 0 4px 14px #0002; }
    li { display: flex; align-items: center; justify-content: space-between; gap: .5rem; padding: .3rem .55rem; cursor: pointer; white-space: nowrap; }
    li.active { background: #e3efec; }
    li.selected { font-weight: 600; }
    li[aria-disabled=true] { opacity: .5; cursor: default; }
    .text { display: flex; flex-direction: column; }
    small { opacity: .7; font-weight: normal; }
    .star { margin: 0; padding: 0 .25rem; border: none; background: none; color: #b7791f; font-size: 1.05em; }
  `,
})
export class SelectFieldComponent<T extends string = string> {
  readonly options = input.required<readonly SelectOption<T>[]>();
  readonly value = input.required<T>();
  readonly label = input('');
  readonly ariaLabel = input('');
  readonly disabled = input(false);
  /** Valores favoritos; `null` = sin estrellas. */
  readonly favorites = model<readonly T[] | null>(null);
  readonly edit = output<EditEvent<T>>();

  protected readonly id = `select-field-${++nextId}`;
  private readonly _host = inject(ElementRef<HTMLElement>);
  private readonly _button = viewChild<ElementRef<HTMLButtonElement>>('button');
  protected readonly open = signal(false);

  constructor() {
    // El desplazamiento de un panel no burbujea: se escucha en captura.
    const onScroll = (event: Event) => this.onMove(event);
    document.addEventListener('scroll', onScroll, true);
    // En «capture»: hay zonas (la línea de tiempo) que se quedan con sus clics y la lista no se cerraba.
    const onPointer = (event: PointerEvent) => this.onDocumentPointer(event);
    document.addEventListener('pointerdown', onPointer, true);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('pointerdown', onPointer, true);
    });
  }
  /** Dónde se abre la lista (debajo del botón, o arriba si abajo no entra). */
  protected readonly place = signal<{ top: number | null; bottom: number | null; left: number; width: number; maxHeight: number } | null>(null);
  protected readonly active = signal(-1);
  private _previewed: T | null = null;

  /** Favoritas primero (en su orden), después el resto. */
  protected readonly ordered = computed(() => {
    const favorites = this.favorites() ?? [];
    const options = this.options();
    if (!favorites.length) return options;
    return [...options.filter((o) => favorites.includes(o.value)), ...options.filter((o) => !favorites.includes(o.value))];
  });
  protected readonly selectedLabel = computed(() => this.options().find((o) => o.value === this.value())?.label ?? String(this.value() ?? ''));

  protected isFavorite(value: T): boolean {
    return this.favorites()?.includes(value) ?? false;
  }

  protected toggleFavorite(value: T, event: Event): void {
    event.stopPropagation();
    const favorites = this.favorites() ?? [];
    this.favorites.set(favorites.includes(value) ? favorites.filter((v) => v !== value) : [...favorites, value]);
  }

  protected toggle(): void {
    if (this.open()) this.close();
    else this.show();
  }

  show(): void {
    if (this.open() || this.disabled()) return;
    this._place();
    this.open.set(true);
    this.active.set(this.ordered().findIndex((o) => o.value === this.value()));
    this._previewed = null;
    this.edit.emit({ phase: 'start', value: this.value() });
  }

  /** Cierra sin elegir: lo previsualizado vuelve atrás. */
  close(): void {
    if (!this.open()) return;
    this.open.set(false);
    this.active.set(-1);
    this._previewed = null;
    this.edit.emit({ phase: 'cancel', value: this.value() });
  }

  protected previewActive(index: number): void {
    this.active.set(index);
    const option = this.ordered()[index];
    const value = option && !option.disabled ? option.value : this.value();
    if (value === (this._previewed ?? this.value())) return;
    this._previewed = value;
    this.edit.emit({ phase: 'preview', value });
  }

  protected choose(index: number): void {
    const option = this.ordered()[index];
    if (!option || option.disabled) return;
    this.open.set(false);
    this.active.set(-1);
    this._previewed = null;
    this.edit.emit({ phase: 'end', value: option.value });
    this._button()?.nativeElement.focus();
  }

  protected onKey(event: KeyboardEvent): void {
    const count = this.ordered().length;
    // El índice se calcula después de abrir (al abrir, la activa es la elegida).
    const move = (next: (active: number) => number) => {
      event.preventDefault();
      if (!this.open()) this.show();
      this.previewActive(Math.min(count - 1, Math.max(0, next(this.active()))));
      document.getElementById(`${this.id}-option-${this.active()}`)?.scrollIntoView({ block: 'nearest' });
    };
    switch (event.key) {
      case 'ArrowDown':
        move((a) => a + 1);
        break;
      case 'ArrowUp':
        move((a) => (a < 0 ? count - 1 : a - 1));
        break;
      case 'Home':
        move(() => 0);
        break;
      case 'End':
        move(() => count - 1);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (this.open() && this.active() >= 0) this.choose(this.active());
        else this.toggle();
        break;
      case 'Escape':
        if (this.open()) {
          event.preventDefault();
          event.stopPropagation();
          this.close();
        }
        break;
      case 'Tab':
        this.close();
        break;
    }
  }

  private _place(): void {
    const button = this._button()?.nativeElement;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const gap = 3;
    const below = window.innerHeight - rect.bottom - gap - 8;
    const above = rect.top - gap - 8;
    const wanted = Math.min(288, this.ordered().length * 32 + 8);
    const up = below < wanted && above > below;
    this.place.set({
      top: up ? null : rect.bottom + gap,
      bottom: up ? window.innerHeight - rect.top + gap : null,
      left: Math.max(4, Math.min(rect.left, window.innerWidth - Math.max(rect.width, 144) - 4)),
      width: rect.width,
      maxHeight: Math.max(96, Math.min(288, up ? above : below)),
    });
  }

  /** Si se desplaza el panel o cambia la ventana, la lista fija quedaría suelta: se cierra. */
  @HostListener('window:resize')
  protected onMove(event?: Event): void {
    if (!this.open()) return;
    const list = document.getElementById(`${this.id}-list`);
    if (event && list && event.target instanceof Node && list.contains(event.target)) return;
    this.close();
  }

  protected onDocumentPointer(event: PointerEvent): void {
    if (this.open() && !this._host.nativeElement.contains(event.target as Node)) this.close();
  }
}
