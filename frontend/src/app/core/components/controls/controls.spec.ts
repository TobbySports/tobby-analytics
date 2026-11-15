import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ColorFieldComponent } from './color-field.component';
import { colorToCss, normalizeNumber, stepDecimals, type ColorValue, type EditEvent, type PositionValue } from './edit-event';
import { NumberFieldComponent, WheelCommitDelayMs } from './number-field.component';
import { PositionFieldComponent } from './position-field.component';
import { SelectFieldComponent, type SelectOption } from './select-field.component';

@Component({
  imports: [NumberFieldComponent, ColorFieldComponent, PositionFieldComponent, SelectFieldComponent],
  template: `
    <app-number-field label="Grosor" unit="%" [slider]="true" [value]="number()" [min]="0" [max]="100" [step]="0.5" (edit)="onNumber($event)" />
    <app-color-field label="Color" [value]="color()" (edit)="colors.push($event)" />
    <app-position-field [value]="position()" (edit)="positions.push($event)" />
    <app-select-field label="Calidad" [options]="options" [value]="choice()" [(favorites)]="favorites" (edit)="choices.push($event)" />
  `,
})
class HostComponent {
  readonly number = signal(10);
  readonly color = signal<ColorValue>({ color: '#ff0000', opacity: 100 });
  readonly position = signal<PositionValue>({ x: 0.5, y: 0.25 });
  readonly choice = signal('high');
  favorites: readonly string[] | null = [];
  readonly options: SelectOption[] = [
    { value: 'high', label: 'Alta' },
    { value: 'medium', label: 'Media' },
    { value: 'low', label: 'Baja' },
  ];
  numbers: EditEvent<number>[] = [];
  colors: EditEvent<ColorValue>[] = [];
  positions: EditEvent<PositionValue>[] = [];
  choices: EditEvent<string>[] = [];

  onNumber(event: EditEvent<number>): void {
    this.numbers.push(event);
    // Quien escucha guarda al terminar, como el inspector.
    if (event.phase === 'end') this.number.set(event.value);
  }
}

function setup() {
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, host: fixture.componentInstance, root };
}

const type = (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event('input'));
};

afterEach(() => vi.useRealTimers());

describe('utilidades de los controles', () => {
  it('ajusta al rango y a los decimales del paso', () => {
    expect(normalizeNumber(12.345, 0, 10, 1)).toBe(10);
    expect(normalizeNumber(3.14159, 0, 10, 2)).toBe(3.14);
    expect(stepDecimals(0.005)).toBe(3);
    expect(stepDecimals(1)).toBe(0);
    expect(stepDecimals(1e-7)).toBe(7);
    expect(colorToCss({ color: '#336699', opacity: 50 })).toBe('rgba(51, 102, 153, 0.5)');
  });
});

describe('número', () => {
  it('escribir previsualiza y salir del campo guarda una sola vez, ajustado al rango', () => {
    const { fixture, host, root } = setup();
    const box = root.querySelector('app-number-field input[type=number]') as HTMLInputElement;
    expect(box.value).toBe('10');
    box.focus();
    type(box, '20');
    type(box, '250');
    box.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(host.numbers.map((e) => e.phase)).toEqual(['start', 'preview', 'preview', 'end']);
    expect(host.numbers.at(-1)!.value).toBe(100);
    expect(box.value).toBe('100');
    // Salir otra vez sin cambios no guarda de nuevo.
    box.dispatchEvent(new Event('blur'));
    expect(host.numbers).toHaveLength(4);
  });

  it('Escape descarta y un texto que no es número no se aplica', () => {
    const { fixture, host, root } = setup();
    const box = root.querySelector('app-number-field input[type=number]') as HTMLInputElement;
    type(box, '33');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(host.numbers.at(-1)).toEqual({ phase: 'cancel', value: 10 });
    expect(box.value).toBe('10');
    type(box, '');
    box.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(host.numbers.at(-1)!.phase).toBe('cancel');
    expect(host.number()).toBe(10);
  });

  it('el deslizador previsualiza al arrastrar y guarda al soltar', () => {
    const { host, root } = setup();
    const range = root.querySelector('app-number-field input[type=range]') as HTMLInputElement;
    range.dispatchEvent(new Event('pointerdown'));
    type(range, '40');
    type(range, '42.5');
    range.dispatchEvent(new Event('change'));
    expect(host.numbers.map((e) => [e.phase, e.value])).toEqual([['start', 10], ['preview', 40], ['preview', 42.5], ['end', 42.5]]);
  });

  it('la rueda cambia de a un paso y guarda al dejar de girar', () => {
    vi.useFakeTimers();
    const { host, root } = setup();
    const box = root.querySelector('app-number-field input[type=number]') as HTMLInputElement;
    box.focus();
    box.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, cancelable: true }));
    box.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, cancelable: true }));
    expect(host.numbers.map((e) => e.phase)).toEqual(['start', 'preview', 'preview']);
    vi.advanceTimersByTime(WheelCommitDelayMs + 10);
    expect(host.numbers.at(-1)).toEqual({ phase: 'end', value: 11 });
  });
});

describe('color y posición', () => {
  it('el color con opacidad previsualiza y guarda al cerrar el selector', () => {
    const { root, host } = setup();
    const picker = root.querySelector('app-color-field input[type=color]') as HTMLInputElement;
    type(picker, '#00ff00');
    picker.dispatchEvent(new Event('change'));
    expect(host.colors.map((e) => e.phase)).toEqual(['start', 'preview', 'end']);
    expect(host.colors.at(-1)!.value).toEqual({ color: '#00ff00', opacity: 100 });
    const opacity = root.querySelector('app-color-field input[type=number]') as HTMLInputElement;
    type(opacity, '40');
    opacity.dispatchEvent(new Event('change'));
    expect(host.colors.at(-1)).toEqual({ phase: 'end', value: { color: '#ff0000', opacity: 40 } });
  });

  it('la posición avisa X e Y juntas', () => {
    const { root, host } = setup();
    const [x] = [...root.querySelectorAll('app-position-field input[type=number]')] as HTMLInputElement[];
    type(x, '0.8');
    x.dispatchEvent(new Event('change'));
    expect(host.positions.at(-1)).toEqual({ phase: 'end', value: { x: 0.8, y: 0.25 } });
  });
});

describe('lista desplegable', () => {
  const open = (root: HTMLElement, fixture: ReturnType<typeof setup>['fixture']) => {
    (root.querySelector('app-select-field button[role=combobox]') as HTMLButtonElement).click();
    fixture.detectChanges();
    return [...root.querySelectorAll('app-select-field li[role=option]')] as HTMLElement[];
  };

  it('previsualiza al pasar por las opciones y Escape vuelve atrás', () => {
    const { fixture, host, root } = setup();
    const options = open(root, fixture);
    options[1].dispatchEvent(new Event('pointerenter'));
    options[2].dispatchEvent(new Event('pointerenter'));
    root.querySelector('app-select-field button[role=combobox]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(host.choices.map((e) => [e.phase, e.value])).toEqual([['start', 'high'], ['preview', 'medium'], ['preview', 'low'], ['cancel', 'high']]);
    expect(root.querySelector('[role=listbox]')).toBeNull();
  });

  it('con el teclado elige y las favoritas van primero', () => {
    const { fixture, host, root } = setup();
    const button = root.querySelector('app-select-field button[role=combobox]') as HTMLButtonElement;
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(host.choices.at(-1)).toEqual({ phase: 'end', value: 'medium' });
    fixture.detectChanges();
    const options = open(root, fixture);
    (options[2].querySelector('button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(host.favorites).toEqual(['low']);
    const reordered = [...root.querySelectorAll('app-select-field li[role=option]')].map((li) => li.textContent?.trim().replace(/[★☆]/g, '').trim());
    expect(reordered).toEqual(['Baja', 'Alta', 'Media']);
  });
});
