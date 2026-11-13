// Portado de Metrica Nexus: core/utils/mutable-immutable.utils.ts
// (`_.cloneDeep` de lodash -> `structuredClone`, que tambien clona Map/Set.)
import type { Immutable } from '../models/utils/mutable-immutable.model';

export function createMutableObject<T>(immutableObject: Immutable<T> | T): T {
  return structuredClone(immutableObject) as T;
}

// TODO: allow receiving patch with nested partials to avoid cloning the patch.
export function patchImmutableObject<T extends object>(immutableObject: Immutable<T>, patch: Partial<T>): Immutable<T> {
  return { ...immutableObject, ...structuredClone(patch) } as Immutable<T>;
}
