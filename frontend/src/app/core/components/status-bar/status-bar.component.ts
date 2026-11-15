import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { getVersion } from '@tauri-apps/api/app';
import { CommunicationService } from '../../services/communication/communication.service';
import { LanguageService, type Translation } from '../../services/language.service';
import { NotificationsCenterService } from '../../services/notifications-center.service';
import { StatusBarService } from '../../services/status-bar.service';
import { NotificationType } from '../notifications-center/notification-center.model';

/**
 * Barra de estado inferior (como la de Metrica): a la izquierda el mensaje
 * que deja quien tenga el ratón encima (ruta de un archivo, nombre de un
 * botón…); a la derecha la versión, el estado de «Compartir en vivo» y el
 * botón del centro de notificaciones con la cantidad.
 */
@Component({
  selector: 'app-status-bar',
  template: `
    <footer class="bar">
      <span class="message" role="status" aria-live="polite">{{ message() }}</span>
      <div class="right">
        <span class="version">Tobby Analytics{{ version() ? ' v' + version() : '' }}</span>
        @if (room(); as r) {
          <span class="live" [title]="'Compartiendo en vivo: ' + r.address + ':' + r.port + ' · código ' + r.code">● En vivo</span>
        }
        <button type="button" class="bell" [class.alert]="hasNewErrors()" aria-controls="notifications-panel"
          [attr.aria-expanded]="notificationsVisible()" [title]="'Abrir el centro de notificaciones'"
          [attr.aria-label]="'Notificaciones: ' + count()" (click)="notifications.toggleVisibility()">
          <span aria-hidden="true">🔔</span><span>{{ count() }}</span>
        </button>
      </div>
    </footer>
  `,
  styles: `
    :host { position: fixed; left: 0; right: 0; bottom: 0; z-index: 1000; }
    .bar { display: flex; align-items: center; justify-content: space-between; gap: 1rem; height: 24px; padding: 0 .75rem; box-sizing: border-box;
      background: #1d2933; color: #e7eeec; font-size: .8rem; }
    .message { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .right { display: flex; align-items: center; gap: 1rem; white-space: nowrap; }
    .version { opacity: .75; }
    .live { color: #5eead4; }
    .bell { display: inline-flex; align-items: center; gap: .25rem; margin: 0; padding: 0 .35rem; border: none; border-radius: .2rem; background: none; color: inherit; font-size: .8rem; line-height: 20px; }
    .bell:hover, .bell:focus-visible { background: #ffffff1f; }
    .bell.alert { background: #c2410c; color: #fff; }
  `,
})
export class StatusBarComponent {
  private readonly _statusBar: StatusBarService<Translation> = inject(StatusBarService);
  private readonly _language = inject(LanguageService);
  private readonly _communication = inject(CommunicationService);
  protected readonly notifications = inject(NotificationsCenterService);
  private readonly _tooltip = toSignal(this._statusBar.tooltip$, { initialValue: null });
  private readonly _list = toSignal(this.notifications.notifications$, { initialValue: [] });
  protected readonly notificationsVisible = toSignal(this.notifications.isVisible$, { initialValue: false });
  protected readonly message = computed(() => {
    const tooltip = this._tooltip();
    return tooltip ? this._language.translate(tooltip) : '';
  });
  protected readonly count = computed(() => this._list().length);
  protected readonly hasNewErrors = computed(() => this._list().some((n) => n.isNew && n.type === NotificationType.Error));
  protected readonly room = this._communication.room;
  protected readonly version = signal('');

  constructor() {
    getVersion().then((v) => this.version.set(v)).catch(() => undefined);
  }
}
