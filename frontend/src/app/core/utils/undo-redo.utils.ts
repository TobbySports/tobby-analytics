import { generateObjectId } from './object-id.utils';

// Ids de grupo para deshacer/rehacer: los comandos con el mismo id se
// deshacen juntos (ej. todo lo que hace un "pegar").

export function getUndoRedoId(prefix: string): string {
  return `${prefix}|${generateObjectId()}`;
}

/** Usa el id del elemento o, si no tiene, su tipo (o `fallback`). */
function getUndoRedoIdByElement(prefix: string, element: { _id?: string; type?: string; innerType?: string } | null | undefined, fallback: string, useInnerType = false): string {
  const elementId = element ? element._id || (useInnerType ? element.innerType : element.type) : '';
  return getUndoRedoId(`${prefix}|${elementId || fallback}`);
}

export function getUndoRedoIdByAnnotation(prefix: string, annotation: { _id?: string; innerType?: string } | null | undefined): string {
  return getUndoRedoIdByElement(prefix, annotation, 'annotation', true);
}

export function getUndoRedoIdByOrganizer(prefix: string, element: { _id?: string; type?: string } | null | undefined): string {
  return getUndoRedoIdByElement(prefix, element, 'organizer');
}

export function getUndoRedoIdByTimeline(prefix: string, timeline: { _id?: string; type?: string } | null | undefined): string {
  return getUndoRedoIdByElement(prefix, timeline, 'timeline');
}

export function getUndoRedoIdByContainer(prefix: string, container: { _id?: string; type?: string } | null | undefined): string {
  return getUndoRedoIdByElement(prefix, container, 'container');
}

export function getUndoRedoIdByDataId(prefix: string, id: string): string {
  return getUndoRedoId(`${prefix}|${id}`);
}
