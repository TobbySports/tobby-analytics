import { NotificationType } from './notification-center.model';

/** Cuánto se ve cada aviso (ms). Los errores se quedan hasta cerrarlos. */
export const NotificationTimeoutByType: Record<NotificationType, number> = {
  [NotificationType.Info]: 5_000,
  [NotificationType.Warning]: 10_000,
  [NotificationType.Error]: 0,
};
