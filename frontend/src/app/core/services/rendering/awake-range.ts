import type { AnnotationDocument } from '../database/annotation-database';

export interface AwakeRange { start: number; end: number }

/** Despierta algo antes de entrar: los textos y las superficies tardan unos cuadros en prepararse. */
export const AwakeBeforeMs = 1000;
/** Y duerme algo después de salir, para que su último cambio quede puesto. */
export const AwakeAfterMs = 200;

/**
 * Un dibujo se ve desde su primer milisegundo hasta el último, los dos incluidos (como la referencia).
 * Reproduciendo, el tiempo trae decimales: sin quitarlos, entre las dos mitades de un dibujo
 * cortado (…999 y 1000…) habría un instante sin ninguna.
 */
export function isShownAt(item: { startTime: number; endTime: number }, time: number): boolean {
  const at = Math.floor(time);
  return at >= item.startTime && at <= item.endTime;
}

type TimedItem = Pick<AnnotationDocument, '_id' | 'startTime' | 'endTime'> & { parentId?: string | null; options?: AnnotationDocument['options'] };

/**
 * Cuándo hace falta actualizar cada dibujo. Las piezas de un grupo (fuera de juego, enlaces, radares)
 * se leen entre sí: toda la familia está despierta mientras se pueda ver alguna. Las que el usuario
 * ocultó no cuentan. `null`: la familia no se ve nunca.
 */
export function awakeRanges(items: readonly TimedItem[]): Map<string, AwakeRange | null> {
  const byId = new Map(items.map((item) => [item._id, item]));
  const familyOf = (item: TimedItem): string => {
    let id = item._id;
    let parent = item.parentId;
    for (let depth = 0; parent && depth < 32; depth++) {
      id = parent;
      parent = byId.get(parent)?.parentId;
    }
    return id;
  };
  const families = new Map<string, AwakeRange | null>();
  const keys = items.map(familyOf);
  items.forEach((item, i) => {
    const range = families.get(keys[i]) ?? null;
    if (item.options?.['isVisible']?.checked === false) {
      families.set(keys[i], range);
      return;
    }
    families.set(keys[i], {
      start: Math.min(range?.start ?? Infinity, item.startTime - AwakeBeforeMs),
      end: Math.max(range?.end ?? -Infinity, item.endTime + AwakeAfterMs),
    });
  });
  return new Map(items.map((item, i) => [item._id, families.get(keys[i]) ?? null]));
}
