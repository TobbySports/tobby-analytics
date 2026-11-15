import { DatabaseType } from '../../models/database/database-type.model';
import type { ContainerDocument } from '../../services/database/container-database';
import type { TimelineDocument } from '../../services/database/timeline-database';

/** Un elemento del organizer: carpeta o timeline. */
export type OrganizerElement = ContainerDocument | TimelineDocument;

export function isTimelineElement(element: OrganizerElement): element is TimelineDocument {
  return element.type === DatabaseType.Timeline;
}

export function isContainerElement(element: OrganizerElement): element is ContainerDocument {
  return element.type === DatabaseType.Container;
}

export function isExpandable(element: OrganizerElement): boolean {
  return isContainerElement(element);
}

export function isExpanded(element: OrganizerElement): boolean {
  return isContainerElement(element) && element.expanded;
}

export function isVisible(element: OrganizerElement): boolean {
  return element.visible;
}

/** Timeline cuyo video no existe (y no se esta capturando). */
export function hasError(element: OrganizerElement): boolean {
  if (!isTimelineElement(element)) {
    return false;
  }
  const media = element.medias[0];
  // Una secuencia de codificación sin video (ruta vacía) no es un error.
  return !!media && !!media.video.filePath && !media.video.exists && !media.video.isCapturing;
}

/** Timeline con video que conviene convertir y todavia no se convirtio. */
export function hasWarning(element: OrganizerElement): boolean {
  if (!isTimelineElement(element)) {
    return false;
  }
  const media = element.medias[0];
  return !!media && !!media.video.needsConversion && media.video.warnConversion && !media.video.isConverted;
}

/** Timeline que se esta capturando (no se puede abrir todavia). */
export function isDisabled(element: OrganizerElement): boolean {
  return isTimelineElement(element) && element.medias.some((v) => v.video.isCapturing);
}
