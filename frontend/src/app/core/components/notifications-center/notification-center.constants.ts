// Portado de Metrica Nexus: core/components/notifications-center/notification-center.constants.ts
import { NotificationType } from './notification-center.model';
export { NotificationTimeoutByType };
const NotificationTimeoutByType = {
  [NotificationType.Info]: 5000,
  [NotificationType.Warning]: 10000,
  [NotificationType.Error]: 0
};
