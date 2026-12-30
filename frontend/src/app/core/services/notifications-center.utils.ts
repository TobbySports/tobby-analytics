import { NotificationType } from '../components/notifications-center/notification-center.model';
import { errorText } from '../utils/describe-error';
import { classifyDiskError, type NotificationButton, type NotificationsCenterService } from './notifications-center.service';

/** No repetir la misma notificacion de error dentro de esta ventana de tiempo (ms). */
const RepeatedErrorWindow = 5000;

const NoDiskSpaceErrors = ['ENOSPC', 'not enough space', 'no space left', 'disco lleno'];
const IoErrors = ['IO error', 'io:'];

// Ultima vez que se mostro cada mensaje de error.
const history = new Map<string, number>();

/** Para tests. */
export function resetNotificationErrorHistory(): void {
  history.clear();
}

/**
 * Convierte un error en una notificacion (sin disco, I/O o desconocido),
 * evitando repetir el mismo error si llegan muchos seguidos. `saving`: lo que falló fue guardar el proyecto,
 * y entonces lo importante es que el cambio no se ha perdido.
 */
export function displayNotificationFromError(notificationsCenterService: NotificationsCenterService, error: unknown, saving = false): void {
  const errorMessage = (error as { message?: string })?.message || String(error);
  const now = Date.now();
  if (now - (history.get(errorMessage) ?? 0) < RepeatedErrorWindow) {
    return;
  }
  history.set(errorMessage, now);

  let key = classifyDiskError(errorMessage) ?? 'unknownError';
  if (NoDiskSpaceErrors.some((v) => errorMessage.includes(v))) {
    key = 'noDiskSpace';
  } else if (key === 'unknownError' && IoErrors.some((v) => errorMessage.includes(v))) {
    key = 'ioError';
  }
  if (saving) {
    console.error('No se pudo guardar', error);
    notificationsCenterService.addNotification({
      title: 'notifications.saveError.title',
      description: [errorText(error), 'notifications.saveError.description'],
      type: NotificationType.Error,
    });
    return;
  }
  notificationsCenterService.addNotification({
    title: `notifications.${key}.title`,
    description: [`notifications.${key}.description`],
    type: NotificationType.Error,
  });
}

/**
 * Confirma el clic en un botón de notificación: lo desactiva durante la
 * confirmación y, solo si la acción se hizo, cambia el texto (no mostrar
 * «Copiado» si no se copió nada).
 */
export function applyNotificationButtonFeedback(button: NotificationButton, performed: boolean | void, onChange: () => void = () => {}): void {
  const feedback = button.onActionFeedback;
  if (!feedback) return;
  if (performed !== false && feedback.label) button.activeLabel = feedback.label;
  button.disabled = true;
  onChange();
  setTimeout(() => {
    button.disabled = false;
    button.activeLabel = undefined;
    onChange();
  }, feedback.durationMs);
}
