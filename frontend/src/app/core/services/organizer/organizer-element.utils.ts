import { isContainerElement, isTimelineElement, OrganizerElement } from '../../utils/organizer/organizer-item.utils';
import { framesToMilliseconds } from '../../utils/time.utils';
import type { TreeAccessors } from '../../utils/tree.utils';

export const organizerOrderAccessors: TreeAccessors<OrganizerElement, Partial<OrganizerElement>> = {
  getId: (element) => element._id,
  getParentId: (element) => element.parentId,
  getOrder: (element) => element.order,
  setParentId: (parentId) => ({ parentId }),
  setOrder: (order) => ({ order }),
};

/** Para cada carpeta, todos sus descendientes (a cualquier profundidad). Tolera cadenas de padres rotas. */
export function buildDescendantsByParentId<T extends { _id: string; parentId: string | null }>(elements: readonly T[]): Map<string, T[]> {
  const parentIdById = new Map(elements.map((element) => [element._id, element.parentId]));
  const descendantsByParentId = new Map<string, T[]>();
  const seen = new Set<string>();
  for (const element of elements) {
    seen.clear();
    let ancestorId = element.parentId;
    while (ancestorId !== null && ancestorId !== undefined && !seen.has(ancestorId)) {
      seen.add(ancestorId);
      const descendants = descendantsByParentId.get(ancestorId);
      if (descendants) {
        descendants.push(element);
      } else {
        descendantsByParentId.set(ancestorId, [element]);
      }
      ancestorId = parentIdById.get(ancestorId) ?? null;
    }
  }
  return descendantsByParentId;
}

/** Duracion visible de un clip (recortado), incluyendo el ultimo frame. */
export function editableLength(clip: { start: number; end: number; startOffset: number; endOffset: number; fps: number }): number {
  return clip.end - clip.endOffset - (clip.start + clip.startOffset) + framesToMilliseconds(1, clip.fps);
}

/** Duracion de un timeline o la suma de los timelines dentro de una carpeta. */
export function getEditableLength(element: OrganizerElement, childrenByParentId: Map<string, OrganizerElement[]>): number {
  return isTimelineElement(element) ? editableLength(element) : getEditableContainerLength(element._id, childrenByParentId);
}

export function getEditableContainerLength(containerId: string, childrenByParentId: Map<string, OrganizerElement[]>): number {
  let sum = 0;
  for (const child of childrenByParentId.get(containerId) ?? []) {
    if (isTimelineElement(child)) {
      sum += editableLength(child);
    } else if (isContainerElement(child)) {
      sum += getEditableContainerLength(child._id, childrenByParentId);
    }
  }
  return sum;
}
