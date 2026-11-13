import { invoke } from '@tauri-apps/api/core';

/** Donde se guardan los documentos de local-storage (un JSON por store). */
export interface LocalStorageBackend {
  get(id: string): Promise<unknown | null>;
  put(id: string, data: unknown): Promise<void>;
  remove(id: string): Promise<void>;
}

// Algunos stores guardan `Map` (ej. visualizaciones). JSON no los soporta,
// asi que se guardan como `{ __map__: [[k, v], ...] }` y se reconstruyen al leer.
const MAP_KEY = '__map__';

// Sin `instanceof`: un Map que viene de `structuredClone` puede ser de otro
// realm (pasa en los tests con jsdom) y `instanceof Map` daria false.
function isMap(value: unknown): value is Map<unknown, unknown> {
  return Object.prototype.toString.call(value) === '[object Map]';
}

export function serializeStorageData(data: unknown): unknown {
  return JSON.parse(JSON.stringify(data, (_key, value) => (isMap(value) ? { [MAP_KEY]: Array.from(value.entries()) } : value)));
}

export function deserializeStorageData(data: unknown): unknown {
  return JSON.parse(JSON.stringify(data), (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 1 && Array.isArray(value[MAP_KEY])
      ? new Map(value[MAP_KEY])
      : value,
  );
}

/** Backend real: SQLite en Rust (`services/local_storage/storage.rs`). */
export class TauriLocalStorageBackend implements LocalStorageBackend {
  async get(id: string): Promise<unknown | null> {
    const data = await invoke<unknown | null>('local_storage_get', { id });
    return data === null ? null : deserializeStorageData(data);
  }

  put(id: string, data: unknown): Promise<void> {
    return invoke('local_storage_put', { id, data: serializeStorageData(data) });
  }

  remove(id: string): Promise<void> {
    return invoke('local_storage_remove', { id });
  }
}
