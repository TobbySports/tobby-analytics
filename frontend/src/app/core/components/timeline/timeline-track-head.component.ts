import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { IconComponent } from '../../../shared/ui/icon.component';
import type { TimelineTrackEvent, TimelineTrackHead } from './timeline.component';

/** Columna de una pista: su ojo, su candado, su nombre y su menú. Se queda a la vista al desplazar. */
@Component({
  selector: 'tb-track-head',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  host: { '(pointerdown)': '$event.stopPropagation()', '(contextmenu)': 'openMenu($event)' },
  template: `
    @let eye = (head().visible ? 'Ocultar ' : 'Mostrar ') + head().eye;
    @let lock = (head().locked ? 'Desbloquear ' : 'Bloquear ') + head().lock;
    <button type="button" [class.off]="!head().visible" [title]="eye" [attr.aria-label]="eye" (click)="act.emit({ id: head().id, action: 'eye', x: 0, y: 0 })"><tb-icon [name]="head().visible ? 'eye' : 'hidden'"/></button>
    <button type="button" class="lock" [class.on]="head().locked" [title]="lock" [attr.aria-label]="lock" (click)="act.emit({ id: head().id, action: 'lock', x: 0, y: 0 })"><tb-icon [name]="head().locked ? 'lock' : 'unlock'"/></button>
    <span class="name" [title]="head().hint ?? head().label">{{ head().label }}</span>
    <button type="button" class="more" [title]="'Opciones de ' + head().label" [attr.aria-label]="'Opciones de ' + head().label" aria-haspopup="menu" (click)="openMenu($event)"><tb-icon name="dots"/></button>
  `,
  styles: `
    :host { position:sticky; left:0; z-index:4; display:flex; align-items:center; gap:2px; width:var(--gutter); padding:0 3px 0 9px; box-sizing:border-box; border-right:1px solid var(--edge,#343a44); background:var(--base,#101216); cursor:default }
    button { display:grid; place-items:center; flex:none; width:25px; height:min(23px, 100%); margin:0; padding:0; border:0; border-radius:5px; background:none; color:inherit; cursor:pointer; --icon:15px }
    button:hover { background:var(--hover,#303640) }
    button:focus-visible { outline:2px solid var(--focus,#89f8ca); outline-offset:-2px }
    .off, .lock:not(.on), .more { color:var(--muted,#adb6c5) }
    .lock:not(.on), .more { opacity:.7 }
    :host(:hover) :is(.lock, .more) { opacity:1 }
    .lock.on { color:var(--favorite,#ffda62) }
    .name { flex:1; min-width:0; padding-left:3px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; font-size:var(--label,12px) }
  `,
})
export class TimelineTrackHeadComponent {
  readonly head = input.required<TimelineTrackHead>();
  readonly act = output<TimelineTrackEvent>();

  /** El menú se abre bajo el botón o, con clic derecho, donde se hizo. */
  protected openMenu(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    const { left, bottom } = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const right = event.type === 'contextmenu';
    this.act.emit({ id: this.head().id, action: 'menu', x: right ? event.clientX : left, y: right ? event.clientY : bottom });
  }
}
