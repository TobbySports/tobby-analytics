export type AnnotationType = 'video' | 'audio' | 'group' | 'pause';

// Orden de dibujado: mas bajo se dibuja primero (queda atras).
export const ANNOTATION_ORDER = {
  pause: -100,
  media: -50,
} as const;
