import { invoke } from '@tauri-apps/api/core';

type Call = (command: string, args: Record<string, unknown>) => Promise<unknown>;
interface PendingWrite {
  version: 1;
  command: string;
  args: Record<string, unknown>;
}
const commands = new Set(['workspace_db_put', 'workspace_db_remove', 'workspace_db_remove_all', 'workspace_db_apply']);

/** Fallos del equipo, no del registro: se arreglan solos o los arregla el usuario, y el cambio sigue valiendo. */
const temporary = /disk|full|\bio:|os error|i\/o|no est[aá] abiert|read-?only|locked|busy|unable to open|denied|space|disco|espacio|permiso|acceso/i;
/** Solo se apartan incompatibilidades conocidas; un error desconocido conserva la operación. */
const incompatible = /tipo de (?:documento|base) desconocido|documento no tiene.*_id|documento pertenece a otro workspace/i;

/**
 * Un registro durable antes de escribir el proyecto. Solo se borra tras confirmar SQLite.
 * Las operaciones son idempotentes y se recuperan en orden antes de cargar el proyecto.
 */
export class RecoveryWriter {
  private tail: Promise<unknown> = Promise.resolve();
  private readonly key: string;
  private readonly asideKey: string;
  /** Lo pendiente, igual que en disco: solo este objeto lo escribe, así que se lee una vez. */
  private pending: PendingWrite[] | null = null;

  constructor(private readonly workspaceId: string, path: string, private readonly call: Call = invoke) {
    const id = JSON.stringify([workspaceId, path.replaceAll('\\', '/')]);
    this.key = 'recovery-v1|' + id;
    this.asideKey = 'recovery-v1|aparte|' + id;
  }

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const result = this.tail.catch(() => {}).then(action);
    this.tail = result.catch(() => {});
    return result;
  }

  /**
   * Aplica lo que quedó pendiente. Devuelve cuántos cambios no sirven (de otra versión, dañados): se
   * apartan sin borrarlos, porque uno solo impediría abrir el proyecto para siempre. Si lo que falla
   * es el equipo (disco lleno, sin permiso), no se aparta nada y se puede volver a intentar.
   */
  recover(): Promise<number> {
    return this.serialize(async () => {
      this.pending = null;
      const invalid: unknown[] = [];
      const records = await this.load(invalid);
      while (records.length) {
        try {
          await this.replay(records);
        } catch (error) {
          if (temporary.test(String(error)) || !incompatible.test(String(error))) {
            throw new Error(`Hay cambios de una sesión anterior que no se pudieron escribir (${error}). Revisa el espacio y los permisos del disco y vuelve a abrir el proyecto.`);
          }
          invalid.push(records.shift());
          await this.setAside(invalid.slice(-1), records);
        }
      }
      return invalid.length;
    });
  }

  write(command: string, args: Record<string, unknown>): Promise<unknown> {
    const pending: PendingWrite = { version: 1, command, args: structuredClone(args) };
    return this.serialize(async () => {
      if (!this.isValid(pending)) throw new Error('El cambio no es de este proyecto');
      const records = await this.load();
      // Al reintentar tras un fallo, el mismo cambio ya está anotado.
      const repeated = records.length > 0 && JSON.stringify(records.at(-1)) === JSON.stringify(pending);
      if (!repeated) {
        await this.call('local_storage_put', { id: this.key, data: [...records, pending] });
        records.push(pending);
      }
      await this.replay(records);
    });
  }

  /** Solo al descartar explícitamente el trabajo pendiente. */
  discard(): Promise<void> {
    return this.serialize(async () => {
      await this.call('local_storage_remove', { id: this.key });
      await this.call('local_storage_remove', { id: this.asideKey });
      this.pending = [];
    });
  }

  private isValid(record: unknown): record is PendingWrite {
    const pending = record as PendingWrite | null;
    return pending?.version === 1 && commands.has(pending.command) && pending.args?.['workspaceId'] === this.workspaceId;
  }

  private async replay(records: PendingWrite[]): Promise<void> {
    while (records.length) {
      await this.call(records[0].command, records[0].args);
      if (records.length > 1) await this.call('local_storage_put', { id: this.key, data: records.slice(1) });
      else await this.call('local_storage_remove', { id: this.key });
      records.shift();
    }
  }

  private async load(invalid: unknown[] = []): Promise<PendingWrite[]> {
    if (this.pending) return this.pending;
    const saved = await this.call('local_storage_get', { id: this.key });
    const all: unknown[] = saved == null ? [] : Array.isArray(saved) ? saved : [saved];
    const records = all.filter((record): record is PendingWrite => this.isValid(record));
    const useless = all.filter((record) => !this.isValid(record));
    if (useless.length) await this.setAside(useless, records);
    invalid.push(...useless);
    this.pending = records;
    return records;
  }

  /** Primero la copia y después se quitan de la fila: si se corta en medio, no se pierden. */
  private async setAside(useless: readonly unknown[], rest: readonly PendingWrite[]): Promise<void> {
    const before = await this.call('local_storage_get', { id: this.asideKey });
    await this.call('local_storage_put', { id: this.asideKey, data: [...(Array.isArray(before) ? before : []), ...useless] });
    if (rest.length) await this.call('local_storage_put', { id: this.key, data: rest });
    else await this.call('local_storage_remove', { id: this.key });
  }
}
