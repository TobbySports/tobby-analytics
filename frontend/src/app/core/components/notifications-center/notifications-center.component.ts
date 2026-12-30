import { NgTemplateOutlet } from '@angular/common';
import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Z_INDEX } from '../../constants/z-index.constants';
import { LanguageService, type Translation } from '../../services/language.service';
import { NotificationsCenterService, type AppNotification, type NotificationButton } from '../../services/notifications-center.service';
import { StudioState } from '../../services/studio-state';
import { applyNotificationButtonFeedback } from '../../services/notifications-center.utils';
import { NotificationType } from './notification-center.model';

const TypeLabels: Record<NotificationType, string> = {
  [NotificationType.Info]: 'Información',
  [NotificationType.Warning]: 'Aviso',
  [NotificationType.Error]: 'Error',
};

/**
 * Notificaciones de Tobby (como el centro de Metrica): las nuevas aparecen
 * apiladas abajo a la derecha hasta que vencen o se ven; el panel guarda el
 * historial y se abre con la campana de la cabecera. Cada una se puede quitar y
 * puede traer botones de acción.
 */
@Component({
  selector: 'app-notifications-center',
  imports: [NgTemplateOutlet],
  template: `
    @if (visible()) {
      <section id="notifications-panel" class="panel" [class.studio-shell]="studio.enabled()" role="dialog" aria-label="Centro de notificaciones" [style.z-index]="zIndex">
        <header>
          <h2>Notificaciones</h2>
          <button type="button" [disabled]="!all().length" (click)="service.clearNotifications()">Borrar todas</button>
          <button type="button" aria-label="Cerrar el centro de notificaciones" (click)="service.toggleVisibility()">✕</button>
        </header>
        <ul>
          @for (item of all(); track item.id) {
            <li [attr.data-type]="item.type"><ng-container *ngTemplateOutlet="body; context: { $implicit: item }" /></li>
          } @empty {
            <li class="empty">No hay notificaciones.</li>
          }
        </ul>
      </section>
    }
    @if (fresh().length) {
      <section class="toasts" [class.studio-shell]="studio.enabled()" aria-live="polite" aria-label="Notificaciones nuevas" [style.z-index]="zIndex">
        @for (item of fresh(); track item.id) {
          <div class="toast" [attr.data-type]="item.type" [attr.role]="item.type === types.Error ? 'alert' : 'status'">
            <ng-container *ngTemplateOutlet="body; context: { $implicit: item }" />
          </div>
        }
      </section>
    }
    <ng-template #body let-item>
      <div class="text">
        <!-- «Información» no añade nada a la vista; los lectores de pantalla sí lo dicen. -->
        <strong><span class="type" [class.unseen]="item.type === types.Info">{{ typeLabel(item.type) }}: </span>{{ t(item.title, item) }}</strong>
        @for (line of item.description ?? []; track $index) { <p>{{ t(line, item) }}</p> }
        @if (item.buttons?.length) {
          <div class="buttons">
            @for (button of item.buttons; track $index) {
              <button type="button" [disabled]="!!button.disabled" (click)="press(button)">{{ t(button.activeLabel ?? button.label, item) }}</button>
            }
          </div>
        }
      </div>
      <button type="button" class="close" [attr.aria-label]="'Quitar notificación: ' + t(item.title, item)" (click)="service.removeNotification(item.id)">✕</button>
    </ng-template>
  `,
  styles: `
    :host { display: contents; }
    .panel { position: fixed; right: .75rem; top: 3.25rem; width: min(26rem, calc(100vw - 1.5rem)); max-height: 70vh; overflow: auto; background: #fff; color: #1d2933;
      border: 1px solid #acc7c0; border-radius: .4rem; box-shadow: 0 8px 24px #0003; }
    header { display: flex; align-items: center; gap: .3rem; padding: .4rem .6rem; border-bottom: 1px solid #dce4e3; position: sticky; top: 0; background: #fff; }
    h2 { flex: 1; margin: 0; font-size: 1rem; }
    ul { list-style: none; margin: 0; padding: .3rem; display: flex; flex-direction: column; gap: .3rem; }
    li, .toast { display: flex; gap: .5rem; align-items: flex-start; padding: .45rem .55rem; border-radius: .3rem; border-left: 4px solid #2f7d6d; background: #f4faf8; }
    [data-type=warning] { border-left-color: #b7791f; background: #fdf7ec; }
    [data-type=error] { border-left-color: #c2410c; background: #fdf0ea; }
    .empty { border: none; background: none; opacity: .7; }
    .text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .type { font-weight: 600; }
    .unseen { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    p { margin: .2rem 0 0; font-size: .9em; }
    .buttons { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: .3rem; margin-top: .4rem; }
    .buttons button { margin: 0; padding: .25rem .55rem; }
    .close { margin: 0; padding: 0 .3rem; border: none; background: none; color: inherit; }
    /* Apiladas desde abajo, como en Metrica: la más nueva queda abajo. */
    .toasts { position: fixed; right: .75rem; bottom: .75rem; width: min(24rem, calc(100vw - 1.5rem)); max-height: 60vh; overflow: auto; display: flex; flex-direction: column-reverse; gap: .3rem; }
    .toast { box-shadow: 0 6px 18px #0003; }
    /* En el estudio, con sus colores. */
    .studio-shell {
      font: 400 var(--label)/1.45 var(--font-ui); color: var(--ink);
      &.panel { background: #1b1f26; border-color: #4a515d; border-radius: var(--radius-panel); box-shadow: 0 18px 48px #000a; }
      & header { background: #1b1f26; border-color: var(--edge); }
      & h2 { font-size: var(--body); font-weight: 600; }
      & :is(li, .toast):where(:not(.empty)) { background: var(--raised); border-left-color: var(--mint); border-radius: var(--radius); }
      & .toast { box-shadow: 0 10px 28px #0008; }
      & :is(li, .toast)[data-type=warning] { background: #352b19; border-left-color: #e5a63a; }
      & :is(li, .toast)[data-type=error] { background: #3c2424; border-left-color: var(--danger); }
      & button { min-height: var(--compact); padding: 0 var(--space-3); border: 1px solid var(--edge); border-radius: var(--radius); background: transparent; color: var(--ink); font: 500 var(--label)/1.2 var(--font-ui); cursor: pointer; }
      & button:enabled:hover { background: var(--hover); }
      & button:disabled { opacity: .45; cursor: default; }
      & .close { min-height: 0; padding: 2px 6px; border: 0; }
    }
  `,
})
export class NotificationsCenterComponent {
  protected readonly service = inject(NotificationsCenterService);
  protected readonly studio = inject(StudioState);
  private readonly _language = inject(LanguageService);
  protected readonly types = NotificationType;
  protected readonly zIndex = Z_INDEX.overlayBase + Z_INDEX.notificationsOffset;
  protected readonly all = toSignal(this.service.notifications$, { initialValue: [] as AppNotification[] });
  protected readonly visible = toSignal(this.service.isVisible$, { initialValue: false });
  /** Cambia cuando un botón entra o sale de su confirmación (se modifica en el lugar). */
  private readonly _buttons = signal(0);
  /** Las que todavía no se vieron. Con el panel abierto no hay nuevas. */
  protected readonly fresh = computed(() => {
    this._buttons();
    return this.all().filter((n) => n.isNew);
  });

  protected typeLabel(type: NotificationType): string {
    return TypeLabels[type] ?? '';
  }

  /** Texto o clave de traducción; una clave sin parámetros propios usa los de la notificación. */
  protected t(value: Translation, item: AppNotification): string {
    this._buttons();
    if (typeof value !== 'string') return this._language.translate(value);
    return this._language.translate({ key: value, params: item['params'] as Record<string, unknown> | undefined });
  }

  protected press(button: NotificationButton): void {
    applyNotificationButtonFeedback(button, button.action(), () => this._buttons.update((v) => v + 1));
  }

  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    if (this.visible()) this.service.toggleVisibility();
  }
}
