import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';
import { NotificationTimeoutByType } from '../components/notifications-center/notification-center.constants';
import { NotificationType } from '../components/notifications-center/notification-center.model';
import { generateObjectId } from '../utils/object-id.utils';
import type { Translation } from './language.service';

/** Botón de una notificación (ej. «Abrir carpeta»). */
export interface NotificationButton {
  label: Translation;
  /** Devuelve si la acción se hizo (para mostrar la confirmación). */
  action: () => boolean | void;
  /** Tras pulsarlo se desactiva un rato y, si la acción se hizo, cambia el texto (ej. «Copiado»). */
  onActionFeedback?: { label?: Translation; durationMs: number };
  activeLabel?: Translation;
  disabled?: boolean;
}

export interface NotificationData {
  title: Translation;
  description?: Translation[];
  buttons?: NotificationButton[];
  type: NotificationType;
  /** ms hasta que deja de estar "nueva"; 0 = queda nueva hasta abrir el centro. Por defecto segun tipo. */
  timeout?: number;
  [key: string]: unknown;
}

export interface AppNotification extends NotificationData {
  id: string;
  timeout: number;
  /** Nueva = todavia no se vio (el centro estaba cerrado cuando llego). */
  isNew: boolean;
}

/** Centro de notificaciones: lista (la mas nueva primero) y visibilidad del panel. */
@Injectable({ providedIn: 'root' })
export class NotificationsCenterService {
  private readonly _notifications$ = new BehaviorSubject<AppNotification[]>([]);
  private readonly _isVisible$ = new BehaviorSubject(false);

  get notifications$(): Observable<AppNotification[]> {
    return this._notifications$.asObservable();
  }

  get isVisible$(): Observable<boolean> {
    return this._isVisible$.asObservable();
  }

  addNotification(notificationData: NotificationData): AppNotification {
    const timeout = notificationData.timeout === undefined ? NotificationTimeoutByType[notificationData.type] : notificationData.timeout;
    const notification: AppNotification = { ...notificationData, timeout, id: generateObjectId(), isNew: !this._isVisible$.value };
    this._notifications$.next([notification, ...this._notifications$.value]);
    if (notification.timeout) {
      setTimeout(() => {
        const notifications = this._notifications$.value;
        if (!notifications.some((v) => v.id === notification.id)) {
          return;
        }
        this._notifications$.next(notifications.map((v) => (v.id === notification.id ? { ...v, isNew: false } : v)));
      }, notification.timeout);
    }
    return notification;
  }

  removeNotification(id: string): void {
    this._notifications$.next(this._notifications$.value.filter((v) => v.id !== id));
  }

  clearNotifications(): void {
    this._notifications$.next([]);
  }

  /** Abrir el centro marca todas como vistas. */
  toggleVisibility(): void {
    const willBeVisible = !this._isVisible$.value;
    if (willBeVisible) {
      this._notifications$.next(this._notifications$.value.map((v) => ({ ...v, isNew: false })));
    }
    this._isVisible$.next(willBeVisible);
  }
}
