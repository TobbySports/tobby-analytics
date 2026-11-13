// Portado de Metrica Nexus: core/models/utils/mutable-immutable.model.ts
// En Metrica `Immutable<T>` es un tipo de solo lectura profundo y `AsImmutable`
// solo cambia el tipo (en runtime devuelve el mismo objeto).
export type Immutable<T> = T extends (...args: any[]) => any
  ? T
  : T extends Map<infer K, infer V>
    ? ReadonlyMap<Immutable<K>, Immutable<V>>
    : T extends Set<infer V>
      ? ReadonlySet<Immutable<V>>
      : T extends object
        ? { readonly [P in keyof T]: Immutable<T[P]> }
        : T;

export function AsImmutable<T>(v: T): Immutable<T> {
  return v as Immutable<T>;
}
