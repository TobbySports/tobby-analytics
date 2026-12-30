import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NotificationType } from '../../core/components/notifications-center/notification-center.model';
import { CommunicationService } from '../../core/services/communication/communication.service';
import { FlexibleLayoutService } from '../../core/services/flexible-layout.service';
import { NotificationsCenterService } from '../../core/services/notifications-center.service';
import { IconComponent } from '../../shared/ui/icon.component';

/** Lo que pide atención, sólo mientras lo hay: que se está compartiendo en vivo y las notificaciones guardadas. */
@Component({
  selector: 'tb-header-notices',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (room(); as r) {
      <button type="button" tbButton="quiet" class="live" [title]="'Compartiendo en vivo: ' + r.address + ':' + r.port + ' · código ' + r.code" (click)="layout.reveal('communication')">En vivo</button>
    }
    @if (count() || open()) {
      <button type="button" tbButton="icon" class="bell" [class.alert]="hasNewErrors()" title="Notificaciones" aria-controls="notifications-panel"
        [attr.aria-expanded]="open()" [attr.aria-label]="'Notificaciones: ' + count()" (click)="notifications.toggleVisibility()"><tb-icon name="bell" /><span>{{ count() }}</span></button>
    }
  `,
  styles: `
    :host { display: contents; }
    button.live { gap: .5em; color: var(--mint, #177a5d); }
    .live::before { content: ''; width: .5em; height: .5em; border-radius: 50%; background: currentColor; }
    .bell { position: relative; }
    .bell span { position: absolute; top: 1px; right: 1px; min-width: 15px; padding: 0 4px; box-sizing: border-box; border-radius: 8px; background: var(--mint, #177a5d); color: var(--on-mint, #fff); font-size: 10px; font-weight: 700; line-height: 15px; }
    .bell.alert span { background: #c2410c; color: #fff; }
  `,
})
export class HeaderNoticesComponent {
  protected readonly notifications = inject(NotificationsCenterService);
  protected readonly layout = inject(FlexibleLayoutService);
  private readonly _list = toSignal(this.notifications.notifications$, { initialValue: [] });
  protected readonly open = toSignal(this.notifications.isVisible$, { initialValue: false });
  protected readonly room = inject(CommunicationService).room;
  protected readonly count = computed(() => this._list().length);
  protected readonly hasNewErrors = computed(() => this._list().some((n) => n.isNew && n.type === NotificationType.Error));
}
