import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Nombre completo de una barra que no lo muestra entero, junto a ella y sin esperar. */
@Component({
  selector: 'tb-timeline-tip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  template: `<strong>{{ name() }}</strong><span>{{ detail() }}</span>`,
  styles: `
    :host { position:absolute; z-index:12; display:grid; gap:1px; max-width:min(340px, 60%); padding:5px 9px; box-sizing:border-box; border:1px solid var(--edge,#343a44); border-radius:6px; background:var(--raised,#23272f); box-shadow:0 4px 14px #0009; color:var(--ink,#fff); font-size:var(--label,12px); line-height:16px; pointer-events:none }
    span { color:var(--muted,#adb6c5); font-size:var(--caption,11px) }
  `,
})
export class TimelineTipComponent {
  readonly name = input.required<string>();
  readonly detail = input('');
}
