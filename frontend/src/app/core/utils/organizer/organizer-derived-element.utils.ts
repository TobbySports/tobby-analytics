import { TimelineType } from '../../models/database/timeline.model';
import { NavigationDirection } from '../../models/navigation-direction.model';
import { hasError, isTimelineElement, OrganizerElement } from './organizer-item.utils';

interface TreeElement {
  _id: string;
  parentId: string | null;
  order?: number;
}

/** El elemento y sus ancestros, de la raiz hacia abajo. */
export function getAncestors<T extends TreeElement>(id: string, elements: readonly T[]): T[] {
  const ancestors: T[] = [];
  const seen = new Set<string>();
  let item = elements.find((v) => v._id === id);
  while (item && !seen.has(item._id)) {
    seen.add(item._id);
    ancestors.unshift(item);
    const parentId = item.parentId;
    item = elements.find((v) => v._id === parentId);
  }
  return ancestors;
}

/** Todos los descendientes de `parentId` (null = todo el arbol). */
export function findAllDescendants<T extends TreeElement>(nodeList: readonly T[], parentId: string | null = null): T[] {
  const result: T[] = [];
  const stack: T[] = [];
  for (const node of nodeList) {
    if (node.parentId === parentId) {
      result.push(node);
      stack.push(node);
    }
  }
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const node of nodeList) {
      if (node.parentId === current._id && !result.includes(node)) {
        result.push(node);
        stack.push(node);
      }
    }
  }
  return result;
}

export function findChildren<T extends TreeElement>(parentId: string | null, elements: readonly T[]): T[] {
  return elements.filter((element) => element.parentId === parentId);
}

/**
 * Proximo timeline abrible en la lista (dando la vuelta), saltando carpetas,
 * timelines con error y (opcional) los de codificacion.
 */
export function findAdjacentTimelineElement(elements: readonly OrganizerElement[], startIndex: number, direction: NavigationDirection, excludeCodingTimelines = true): OrganizerElement | null {
  if (elements.length === 0) {
    return null;
  }
  const increment = direction === NavigationDirection.Next ? 1 : -1;
  const step = (i: number) => (i + increment + elements.length) % elements.length;
  for (let index = step(startIndex); index !== startIndex; index = step(index)) {
    const element = elements[index];
    if (isTimelineElement(element) && !hasError(element) && (!excludeCodingTimelines || element.timelineType !== TimelineType.Coding)) {
      return element;
    }
  }
  return null;
}

export function hasAdjacentTimelineElement(elementIndex: number, elements: readonly OrganizerElement[], excludeCodingTimelines = true): boolean {
  return !!findAdjacentTimelineElement(elements, elementIndex, NavigationDirection.Next, excludeCodingTimelines);
}

export function getFirstTimelineElement(elements: readonly OrganizerElement[]): OrganizerElement | null {
  return [...elements].sort((a, b) => a.order - b.order).find(isTimelineElement) ?? null;
}

export function getRootElements<T extends TreeElement>(elements: readonly T[]): T[] {
  return elements.filter((v) => v.parentId === null);
}
