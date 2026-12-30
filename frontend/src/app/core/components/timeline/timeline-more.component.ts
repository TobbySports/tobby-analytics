import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { IconComponent } from '../../../shared/ui/icon.component';
import type { TimelineItem } from './timeline.component';

/** Cuántos dibujos de este tramo quedan en filas de arriba o de abajo que no caben; al pulsarlo, las muestra. */
@Component({
  selector: 'tb-timeline-more',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    @if (above().length) { <button type="button" [class.chosen]="chosen(above())" [attr.aria-label]="text(above(), 'arriba')" [title]="text(above(), 'arriba')" (click)="go.emit(-1)"><tb-icon name="up"/>{{ above().length }}</button> }
    @if (below().length) { <button type="button" [class.chosen]="chosen(below())" [attr.aria-label]="text(below(), 'abajo')" [title]="text(below(), 'abajo')" (click)="go.emit(1)"><tb-icon name="down"/>{{ below().length }} más</button> }
  `,
  styles: `
    :host { position:absolute; z-index:8; display:flex; gap:4px }
    button { display:flex; align-items:center; gap:3px; height:20px; margin:0; padding:0 8px 0 5px; border:1px solid var(--edge,#343a44); border-radius:20px; background:var(--raised,#23272f); box-shadow:0 2px 8px #0008; color:var(--mint,#63edb0); font:inherit; font-size:var(--caption,11px); line-height:1; font-variant-numeric:tabular-nums; cursor:pointer; --icon:12px }
    button.chosen { border-color:currentColor }
    button:hover { background:var(--hover,#303640) }
    button:focus-visible { outline:2px solid var(--focus,#89f8ca); outline-offset:-1px }
  `,
})
export class TimelineMoreComponent {
  readonly above = input<readonly TimelineItem[]>([]);
  readonly below = input<readonly TimelineItem[]>([]);
  readonly go = output<1 | -1>();
  protected chosen(items: readonly TimelineItem[]): boolean { return items.some(item => item.selected); }
  protected text(items: readonly TimelineItem[], where: string): string {
    const names = items.slice(0, 5).map(item => item.name || item.label);
    return `${items.length === 1 ? 'Un dibujo' : items.length + ' dibujos'} más ${where} · ${names.join(', ')}${items.length > 5 ? '…' : ''}`;
  }
}
