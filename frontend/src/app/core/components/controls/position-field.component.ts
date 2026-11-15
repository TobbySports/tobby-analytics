import { Component, input, output } from '@angular/core';
import { EditEvent, PositionValue } from './edit-event';
import { NumberFieldComponent } from './number-field.component';

/** Posición X/Y escrita a mano (con rueda y vista previa como cualquier número). */
@Component({
  selector: 'app-position-field',
  imports: [NumberFieldComponent],
  template: `
    <fieldset class="position" [disabled]="disabled()">
      <legend>{{ label() }}</legend>
      <app-number-field label="X" [value]="value().x" [min]="min()" [max]="max()" [step]="step()" [disabled]="disabled()" (edit)="onAxis('x', $event)" />
      <app-number-field label="Y" [value]="value().y" [min]="min()" [max]="max()" [step]="step()" [disabled]="disabled()" (edit)="onAxis('y', $event)" />
    </fieldset>
  `,
  styles: `
    :host { display: inline-block; }
    .position { display: flex; gap: .5rem; margin: 0; padding: .2rem .4rem .35rem; border: 1px solid #cbd4d7; border-radius: .3rem; }
    legend { font-size: .9em; font-weight: normal; padding: 0 .2rem; }
  `,
})
export class PositionFieldComponent {
  readonly value = input.required<PositionValue>();
  readonly label = input('Posición');
  readonly min = input(-Infinity);
  readonly max = input(Infinity);
  readonly step = input(0.001);
  readonly disabled = input(false);
  readonly edit = output<EditEvent<PositionValue>>();

  protected onAxis(axis: 'x' | 'y', event: EditEvent<number>): void {
    this.edit.emit({ phase: event.phase, value: { ...this.value(), [axis]: event.value } });
  }
}
