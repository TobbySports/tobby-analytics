// Lo minimo que las factories de codificacion necesitan del timeline.
export interface CodingTimelineRef {
  _id: string;
  workspaceId: string;
}

/** Copia profunda de las opciones, para guardar las "originales". */
export function cloneOptions<T>(options: T): T {
  return structuredClone(options);
}
