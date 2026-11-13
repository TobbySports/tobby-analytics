// Utilidades de objetos (igualdad profunda, pick, uniq...) sin sumar lodash.

/** Igualdad profunda (como `_.isEqual`) para datos planos, arrays, Map y Set. */
export function isEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }
  // Tipo por `toString` y no `instanceof`: un Map/Set copiado con
  // `structuredClone` puede venir de otro realm.
  const tagA = Object.prototype.toString.call(a);
  const tagB = Object.prototype.toString.call(b);
  if (tagA === '[object Map]' || tagB === '[object Map]') {
    if (tagA !== tagB) {
      return false;
    }
    const mapA = a as Map<unknown, unknown>;
    const mapB = b as Map<unknown, unknown>;
    if (mapA.size !== mapB.size) {
      return false;
    }
    for (const [key, value] of mapA) {
      if (!mapB.has(key) || !isEqual(value, mapB.get(key))) {
        return false;
      }
    }
    return true;
  }
  if (tagA === '[object Set]' || tagB === '[object Set]') {
    if (tagA !== tagB) {
      return false;
    }
    const setA = a as Set<unknown>;
    const setB = b as Set<unknown>;
    if (setA.size !== setB.size) {
      return false;
    }
    for (const value of setA) {
      if (!setB.has(value)) {
        return false;
      }
    }
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  return keysA.every((key) => Object.prototype.hasOwnProperty.call(b, key) && isEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

/** Como `_.pick`: solo las claves pedidas que existen en el objeto. */
export function pick<T extends object>(object: T, keys: readonly string[]): Partial<T> {
  const result: Partial<T> = {};
  for (const key of keys) {
    if (key in object) {
      (result as Record<string, unknown>)[key] = (object as Record<string, unknown>)[key];
    }
  }
  return result;
}

/** Como `_.uniq`. */
export function uniq<T>(values: readonly T[]): T[] {
  return Array.from(new Set(values));
}

/** Como `_.uniqBy`: se queda con el primero de cada clave. */
export function uniqBy<T>(values: readonly T[], key: (value: T) => unknown): T[] {
  const seen = new Set<unknown>();
  return values.filter((value) => {
    const k = key(value);
    if (seen.has(k)) {
      return false;
    }
    seen.add(k);
    return true;
  });
}

/** Como `_.uniqWith`. */
export function uniqWith<T>(values: readonly T[], equals: (a: T, b: T) => boolean): T[] {
  const result: T[] = [];
  for (const value of values) {
    if (!result.some((v) => equals(v, value))) {
      result.push(value);
    }
  }
  return result;
}

/** Partes de una ruta tipo lodash: 'medias[0].calibration' -> ['medias', '0', 'calibration']. */
function pathParts(path: string): string[] {
  return path.replace(/\[(\w+)\]/g, '.$1').split('.').filter(Boolean);
}

/** Como `_.get`. */
export function getByPath(object: unknown, path: string): any {
  let node: any = object;
  for (const part of pathParts(path)) {
    if (node === null || node === undefined) {
      return undefined;
    }
    node = node[part];
  }
  return node;
}

/** Como `_.set`: crea objetos (o arrays si la clave es un numero) en el camino. */
export function setByPath(object: any, path: string, value: unknown): void {
  const parts = pathParts(path);
  let node = object;
  parts.forEach((part, i) => {
    if (i === parts.length - 1) {
      node[part] = value;
      return;
    }
    if (node[part] === null || typeof node[part] !== 'object') {
      node[part] = /^\d+$/.test(parts[i + 1]) ? [] : {};
    }
    node = node[part];
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Merge profundo de `src` en `dst` (lo modifica), pero los arrays se reemplazan enteros. */
export function mergeButArrays(dst: any, src: any): any {
  if (!isPlainObject(dst) && !Array.isArray(dst)) {
    return src;
  }
  if (!isPlainObject(src)) {
    return src === undefined ? dst : src;
  }
  const target = dst as Record<string, any>;
  for (const [key, value] of Object.entries(src)) {
    if (Array.isArray(value)) {
      target[key] = value;
    } else if (isPlainObject(value) && isPlainObject(target[key])) {
      mergeButArrays(target[key], value);
    } else if (value !== undefined) {
      target[key] = value;
    }
  }
  return target;
}
