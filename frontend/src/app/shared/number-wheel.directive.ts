import { Directive, ElementRef, HostListener, inject } from '@angular/core';

/** Cambia un número enfocado con la rueda; respeta paso y límites del campo. */
@Directive({ selector: 'input[type=number]' })
export class NumberWheelDirective {
  private readonly element = inject(ElementRef<HTMLInputElement>).nativeElement;

  @HostListener('wheel', ['$event'])
  onWheel(event: WheelEvent): void {
    const input = this.element;
    if (document.activeElement !== input || event.deltaY === 0 || input.disabled || input.readOnly) return;
    const step = Number(input.step);
    const amount = Number.isFinite(step) && step > 0 ? step : 1;
    const current = Number(input.value);
    if (!Number.isFinite(current)) return;
    const min = input.min === '' ? -Infinity : Number(input.min);
    const max = input.max === '' ? Infinity : Number(input.max);
    const next = Math.min(max, Math.max(min, current + (event.deltaY < 0 ? amount : -amount)));
    event.preventDefault();
    if (next === current) return;
    input.value = String(Number(next.toFixed(6)));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
}
