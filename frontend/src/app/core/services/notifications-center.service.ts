import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';
import { NotificationTimeoutByType } from '../components/notifications-center/notification-center.constants';
import { NotificationType } from '../components/notifications-center/notification-center.model';
import { plainLine } from '../utils/describe-error';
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

/** Avisos del catálogo (`notifications.<clave>` en i18n), como los de la referencia. */
export type NotificationKey =
  | 'workspaceRequired' | 'fileNoLongerExists' | 'containerExport' | 'videoExport' | 'videoShare' | 'videoConversion'
  | 'captureVideoFileReferenced' | 'captureVideoFileInUse' | 'captureConnectionError' | 'captureError' | 'captureInactivity' | 'captureFinished'
  | 'cameraAccessDenied' | 'microphoneAccessDenied' | 'importXmlError' | 'exportXmlError' | 'exportCsvError'
  | 'importCodingTemplateError' | 'exportCodingTemplateError' | 'userConnected' | 'userDisconnected'
  | 'noDiskSpace' | 'ioError' | 'unknownError' | 'createWorkspaceError';

/**
 * Qué tipo de error de disco es, como la referencia (sin espacio, lectura/escritura) o `null`
 * si no es de disco. Reconoce los mensajes del sistema (Windows y Unix) que llegan desde Rust.
 */
export function classifyDiskError(error: unknown): 'noDiskSpace' | 'ioError' | null {
  const text = String(error instanceof Error ? error.message : error);
  if (/ENOSPC|no space left|not enough space|espacio (insuficiente|en (el )?disco)|os error 112\b|disk (is )?full/i.test(text)) return 'noDiskSpace';
  if (/EACCES|EPERM|EBUSY|EIO\b|access is denied|acceso denegado|permission denied|being used by another process|otro proceso|os error (5|13|32|33)\b/i.test(text)) return 'ioError';
  return null;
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
    // Un error del sistema se dice en palabras también aquí.
    const description = notificationData.type === NotificationType.Error ? notificationData.description?.map((line) => (typeof line === 'string' ? plainLine(line) : line)) : notificationData.description;
    const notification: AppNotification = { ...notificationData, ...(description ? { description } : {}), timeout, id: generateObjectId(), isNew: !this._isVisible$.value };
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

  /** Un aviso del catálogo: título y texto (`description` u otra clave, ej. `error`) con sus valores. */
  notify(key: NotificationKey, type: NotificationType, params: Record<string, unknown> = {}, descriptionKey = 'description', extra: string[] = []): AppNotification {
    return this.addNotification({ type, title: `notifications.${key}.title`, description: [`notifications.${key}.${descriptionKey}`, ...extra], params });
  }

  /**
   * Un error: si es de disco, el aviso de la referencia (sin espacio, lectura/escritura); si no,
   * el aviso dado (o «error inesperado»). El mensaje original va debajo, para saber qué pasó.
   */
  notifyError(error: unknown, key: NotificationKey = 'unknownError', params: Record<string, unknown> = {}, descriptionKey = 'description'): AppNotification {
    const detail = String(error instanceof Error ? error.message : error);
    const disk = classifyDiskError(error);
    return disk ? this.notify(disk, NotificationType.Error, params, 'description', [detail]) : this.notify(key, NotificationType.Error, params, descriptionKey, [detail]);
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
