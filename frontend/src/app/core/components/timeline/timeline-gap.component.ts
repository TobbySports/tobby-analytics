import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/** En un tramo sin dibujos, lo dice y ofrece ir al anterior o al siguiente. */
@Component({
  selector: 'tb-timeline-gap',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(pointerdown)': '$event.stopPropagation()' },
  template: `
    <span>Sin dibujos en este tramo</span>
    @for (way of ways(); track way.id) { <button type="button" [title]="'Ir a ' + way.label" (click)="go.emit(way.id)">{{ way.back ? '‹ ' : '' }}{{ way.label }}{{ way.back ? '' : ' ›' }}</button> }
  `,
  styles: `
    :host { position:sticky; left:calc(var(--gutter) + 8px); display:inline-flex; align-items:center; gap:8px; height:100%; color:var(--muted,#adb6c5); font-size:var(--caption,11px); white-space:nowrap }
    button { height:20px; margin:0; padding:0 9px; border:1px solid var(--edge,#343a44); border-radius:5px; background:none; color:var(--mint,#63edb0); font:inherit; line-height:1; font-variant-numeric:tabular-nums; cursor:pointer }
    button:hover { background:var(--hover,#303640) }
    button:focus-visible { outline:2px solid var(--focus,#89f8ca); outline-offset:-1px }
  `,
})
export class TimelineGapComponent {
  readonly ways = input<readonly { id: string; label: string; back: boolean }[]>([]);
  readonly go = output<string>();
}
