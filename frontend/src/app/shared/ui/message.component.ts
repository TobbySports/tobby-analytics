import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { describeError } from '../../core/utils/describe-error';
import { IconComponent } from './icon.component';
import type { IconName } from './icons';

export type MessageKind = 'error' | 'warning' | 'info' | 'busy';

const Icons: Record<Exclude<MessageKind, 'busy'>, IconName> = { error: 'warning', warning: 'warning', info: 'check' };

/**
 * Un mensaje dentro de un panel: error, aviso, resultado o espera. Todos iguales en toda la app. Un error se
 * dice en palabras y su texto original queda en «Detalle». Con `closable` se puede quitar.
 */
@Component({
  selector: 'tb-message',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[hidden]': '!text()' },
  template: `
    @if (text()) {
      <div class="message" [attr.data-kind]="kind()" [attr.role]="kind() === 'error' || kind() === 'warning' ? 'alert' : 'status'">
        @if (kind() === 'busy') { <span class="tb-spinner" aria-hidden="true"></span> } @else { <tb-icon [name]="icon()"/> }
        <div>
          <p>{{ shown().text }}</p>
          @if (shown().detail; as detail) { <details><summary>Detalle</summary><code>{{ detail }}</code></details> }
        </div>
        @if (closable()) { <button type="button" aria-label="Quitar el mensaje" title="Quitar el mensaje" (click)="closed.emit()"><tb-icon name="close"/></button> }
      </div>
    }
  `,
  styles: `
    :host { display:block; min-width:0 }
    :host([hidden]) { display:none }
    .message { --tone:var(--mint,#0d8173); display:flex; align-items:flex-start; gap:8px; margin:6px 0; padding:7px 9px; border:1px solid color-mix(in srgb, var(--tone) 45%, transparent); border-radius:var(--radius,6px);
      background:color-mix(in srgb, var(--tone) 12%, transparent); font-size:var(--label,.85rem); line-height:1.4; --icon:16px }
    [data-kind=error] { --tone:var(--danger,#b42318) }
    [data-kind=warning] { --tone:#e5a63a }
    .message > :is(tb-icon,.tb-spinner) { margin-top:1px; color:var(--tone) }
    div > div { flex:1; min-width:0; max-height:9rem; overflow:auto; overflow-wrap:anywhere }
    p { margin:0; white-space:pre-line }
    summary { width:max-content; cursor:pointer; opacity:.8; font-size:var(--caption,.78rem) }
    code { display:block; padding-top:2px; font:var(--caption,.78rem)/1.4 ui-monospace,Consolas,monospace; opacity:.85; user-select:text }
    button { flex:none; display:grid; place-items:center; width:22px; height:22px; margin:-1px -3px 0 0; padding:0; border:0; border-radius:4px; background:none; color:inherit; cursor:pointer; --icon:14px }
    button:hover { background:color-mix(in srgb, var(--tone) 25%, transparent) }
  `,
})
export class MessageComponent {
  readonly text = input<string | null | undefined>('');
  readonly kind = input<MessageKind>('error');
  readonly closable = input(false);
  readonly closed = output<void>();
  protected readonly icon = computed(() => Icons[this.kind() as Exclude<MessageKind, 'busy'>]);
  protected readonly shown = computed(() => (this.kind() === 'error' ? describeError(this.text()) : { text: this.text() ?? '', detail: null }));
}
