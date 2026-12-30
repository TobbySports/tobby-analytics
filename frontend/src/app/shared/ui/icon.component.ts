import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { icons, type IconName } from './icons';

/** El control padre aporta el nombre accesible y el estado. */
@Component({
  selector: 'tb-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  template: '<svg viewBox="0 0 24 24" focusable="false"><path [attr.d]="paths[name()]"/></svg>',
  styles: `
    :host {display:inline-flex;flex:none;vertical-align:middle;pointer-events:none}
    svg {width:var(--icon,18px);height:var(--icon,18px);fill:none;stroke:currentColor;
      stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
  `,
})
export class IconComponent {
  readonly name = input.required<IconName>();
  protected readonly paths = icons;
}
