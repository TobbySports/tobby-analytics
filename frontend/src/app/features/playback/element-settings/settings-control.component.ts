import { Component, computed, input, output } from '@angular/core';
import { ColorFieldComponent, NumberFieldComponent, SelectFieldComponent, type ColorValue, type EditEvent, type SelectOption } from '../../../core/components/controls';
import { fromDisplay, toDisplay, UnitLabels, type SettingsControl, type SettingsNumberValues } from '../../../core/services/rendering/element-settings/element-settings.model';

/** `#rrggbb` o `rgba(r, g, b, a)` → color y opacidad de los controles. */
export function cssToColorValue(css: string | undefined): ColorValue {
  if (!css) return { color: '#ffffff', opacity: 100 };
  if (/^#[0-9a-f]{6}$/i.test(css)) return { color: css.toLowerCase(), opacity: 100 };
  if (/^#[0-9a-f]{3}$/i.test(css)) return { color: `#${[...css.slice(1)].map((c) => c + c).join('')}`.toLowerCase(), opacity: 100 };
  const m = css.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?/i);
  if (!m) return { color: '#ffffff', opacity: 100 };
  const values = [m[1], m[2], m[3]].map(Number);
  // Hay colores guardados en 0..1 (ej. 'rgba(1.0, 1.0, 1.0, 0.5)').
  const scale = values.every((v) => v <= 1) ? 255 : 1;
  const hex = values.map((v) => Math.round(Math.min(255, v * scale)).toString(16).padStart(2, '0')).join('');
  return { color: `#${hex}`, opacity: m[4] === undefined ? 100 : Math.round(Number(m[4]) * 100) };
}

/** Color y opacidad → lo que se guarda (hex si es opaco, como los dibujos nuevos). */
export function colorValueToCss({ color, opacity }: ColorValue): string {
  if (opacity >= 100) return color;
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16) || 0);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, opacity) / 100})`;
}

/**
 * Un control del panel «Configuración de Elemento», como los de la
 * referencia: etiqueta a la izquierda, el control (deslizador con número y
 * unidad, posición X/Y, color, lista, casilla, texto o archivo) y la estrella
 * de favorito. Recibe y devuelve lo guardado (las unidades se convierten acá).
 */
@Component({
  selector: 'app-settings-control',
  imports: [NumberFieldComponent, ColorFieldComponent, SelectFieldComponent],
  host: { '[class.disabled]': 'disabled()', '(contextmenu)': 'openMenu($event)' },
  template: `
    @let d = def();
    <div class="row" [class.wide]="d.type === 'TextBox'">
      <span class="label" [title]="d.label">{{ d.label }}</span>
      <div class="control">
        @switch (d.type) {
          @case ('Slider') {
            <app-number-field [ariaLabel]="d.label" [value]="sliderValue()" [min]="number().min" [max]="number().max" [step]="number().step"
              [decimals]="number().decimals" [unit]="unitLabel(number())" [slider]="true" [disabled]="disabled()" (edit)="onNumber($event)" />
          }
          @case ('Positional') {
            <span class="axes">
              <span class="axis"><small aria-hidden="true">X</small><app-number-field [ariaLabel]="d.label + ' X'" [value]="axisValue('x')" [min]="axis('x').min" [max]="axis('x').max" [step]="axis('x').step"
                [decimals]="axis('x').decimals" [unit]="axisUnit('x')" [disabled]="disabled()" (edit)="onAxis('x', $event)" /></span>
              <span class="axis"><small aria-hidden="true">Y</small><app-number-field [ariaLabel]="d.label + ' Y'" [value]="axisValue('y')" [min]="axis('y').min" [max]="axis('y').max" [step]="axis('y').step"
                [decimals]="axis('y').decimals" [unit]="axisUnit('y')" [disabled]="disabled()" (edit)="onAxis('y', $event)" /></span>
            </span>
          }
          @case ('Color') {
            <app-color-field [ariaLabel]="d.label" [value]="colorValue()" [showHex]="true" [showOpacity]="!values()?.disableAlpha" [disabled]="disabled()" (edit)="onColor($event)" />
          }
          @case ('Dropdown') {
            <app-select-field [ariaLabel]="d.label" [value]="$any(value())" [options]="dropdownOptions()" [disabled]="disabled()" (edit)="onSelect($event)" />
          }
          @case ('Checkbox') {
            <input type="checkbox" [attr.aria-label]="d.label" [checked]="!!value()" [disabled]="disabled()"
              (change)="edit.emit({ phase: 'end', value: $any($event.target).checked })">
          }
          @case ('TextBox') {
            <textarea rows="2" [attr.aria-label]="d.label" [value]="$any(value())" [disabled]="disabled()"
              (focus)="edit.emit({ phase: 'start', value: value() })" (input)="edit.emit({ phase: 'preview', value: $any($event.target).value })"
              (change)="edit.emit({ phase: 'end', value: $any($event.target).value })"></textarea>
          }
          @case ('Path') {
            <span class="path" [title]="$any(value()) || 'Sin elegir'">{{ fileName() || 'Sin elegir' }}</span>
            <button type="button" [disabled]="disabled()" (click)="choose.emit()">Elegir…</button>
          }
        }
      </div>
      @if (favorite() !== null) {
        <button type="button" class="star" [class.on]="favorite()" [attr.aria-pressed]="favorite()"
          [attr.aria-label]="(favorite() ? 'Quitar de favoritos: ' : 'Añadir a favoritos: ') + d.label" (click)="favoriteChange.emit()">{{ favorite() ? '★' : '☆' }}</button>
      }
    </div>
  `,
  styles: `
    :host { display: block; --number-field-width: 4rem; }
    :host(.disabled) .label { opacity: .5; }
    .row { display: grid; grid-template-columns: 32% minmax(0, 1fr) auto; align-items: center; gap: 5px; min-height: var(--compact,30px); }
    /* En paneles angostos los controles se achican en vez de desbordar sobre la estrella. */
    .control > * { min-width: 0; max-width: 100%; }
    .control app-select-field { flex: 1 1 auto; }
    .control ::ng-deep app-number-field, .control ::ng-deep app-color-field { display: block; width: 100%; min-width: 0; }
    .control ::ng-deep input[type=range] { min-width: 0; }
    .control app-select-field ::ng-deep .trigger { min-width: 0; width: 100%; }
    .control app-select-field ::ng-deep .trigger > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .row.wide { align-items: start; }
    .label { overflow-wrap:anywhere; font-size:var(--label,13px); color:var(--muted,inherit); }
    .control { min-width: 0; display: flex; align-items: center; gap: .35rem; flex-wrap: wrap; }
    .control app-number-field, .control app-color-field { flex: 1 1 auto; }
    .axes { display: grid; gap:4px 7px; grid-template-columns:repeat(auto-fit,minmax(min(60px,100%),1fr)); width:100%; }
    .axis { display: flex; align-items: center; gap: 5px; min-width: 0; }
    .axis small { flex: none; color: var(--muted,inherit); }
    textarea { width: 100%; box-sizing: border-box; resize: vertical; }
    .path { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: .85; font-size: .85rem; }
    .star { border: none; background: none; padding: 0; width:20px; min-height:var(--compact,28px); font-size:16px; color: #8a9599; cursor:pointer; }
    .star.on, .star:hover { color:var(--favorite,#b7791f); }
  `,
})
export class SettingsControlComponent {
  readonly def = input.required<SettingsControl>();
  /** Definición de valores ya completada (opciones, rangos). */
  readonly values = input<any>(null);
  /** Valor leído de lo guardado (número, `{x, y}`, color, opción...). */
  readonly value = input<any>(null);
  readonly disabled = input(false);
  /** `null` = sin estrella. */
  readonly favorite = input<boolean | null>(null);
  readonly edit = output<EditEvent<any>>();
  readonly favoriteChange = output<void>();
  readonly menu = output<MouseEvent>();
  readonly choose = output<void>();

  protected readonly number = computed(() => (this.values() ?? this.def().values) as SettingsNumberValues);
  protected readonly sliderValue = computed(() => toDisplay(Number(this.value()) || 0, this.number()));
  protected readonly colorValue = computed(() => cssToColorValue(this.value() as string));
  protected readonly dropdownOptions = computed<SelectOption[]>(() => ((this.values() ?? this.def().values)?.options ?? []).map((o: { id: string; label: string }) => ({ value: o.id, label: o.label })));
  protected readonly fileName = computed(() => String(this.value() ?? '').split(/[\\/]/).pop() ?? '');

  protected axis(key: 'x' | 'y'): SettingsNumberValues {
    return (this.values() ?? this.def().values)[key] as SettingsNumberValues;
  }

  /** «pt» no dice nada en una posición: ahí basta con la X o la Y. */
  protected axisUnit(key: 'x' | 'y'): string {
    const axis = this.axis(key);
    return axis.label || (axis.unit && axis.unit !== 'NoUnit' ? this.unitLabel(axis) : '');
  }

  protected axisValue(key: 'x' | 'y'): number {
    return toDisplay(Number(this.value()?.[key]) || 0, this.axis(key));
  }

  protected unitLabel(values: SettingsNumberValues): string {
    return UnitLabels[values.unit ?? 'NoUnit'];
  }

  protected onNumber(event: EditEvent<number>): void {
    this.edit.emit({ phase: event.phase, value: fromDisplay(event.value, this.number()) });
  }

  protected onAxis(key: 'x' | 'y', event: EditEvent<number>): void {
    const current = this.value() ?? { x: 0, y: 0 };
    this.edit.emit({ phase: event.phase, value: { ...current, [key]: fromDisplay(event.value, this.axis(key)) } });
  }

  protected onColor(event: EditEvent<ColorValue>): void {
    this.edit.emit({ phase: event.phase, value: colorValueToCss(event.value) });
  }

  protected onSelect(event: EditEvent<string>): void {
    this.edit.emit(event);
  }

  protected openMenu(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.menu.emit(event);
  }
}
