import { describe, expect, it } from 'vitest';
import { RecoveryWriter } from './recovery-writer';

function fixture() {
  const storage = new Map<string, unknown>();
  const rows = new Map<string, unknown>();
  let fail = false;
  const calls: string[] = [];
  const call = async (command: string, args: any): Promise<unknown> => {
    calls.push(command);
    if (command === 'local_storage_get') return structuredClone(storage.get(args.id) ?? null);
    if (command === 'local_storage_put') return void storage.set(args.id, structuredClone(args.data));
    if (command === 'local_storage_remove') return void storage.delete(args.id);
    if (fail) throw new Error('disco inaccesible');
    if (JSON.stringify(args).includes('veneno')) throw new Error('Tipo de documento desconocido');
    if (command === 'workspace_db_put') for (const doc of args.documents) rows.set(doc._id, doc);
    if (command === 'workspace_db_remove') for (const id of args.ids) rows.delete(id);
    if (command === 'workspace_db_remove_all') rows.clear();
    return undefined;
  };
  return { storage, rows, calls, call, fail: (value: boolean) => { fail = value; } };
}
const args = (value: number) => ({ workspaceId: 'w', dbType: 'container', documents: [{ _id: 'a', value }] });

describe('registro durable de recuperación', () => {
  it('un fallo desconocido no se clasifica como datos irrecuperables', async () => {
    const f = fixture();
    f.fail(true);
    await new RecoveryWriter('w', 'p', f.call).write('workspace_db_put', args(7)).catch(() => {});
    f.fail(false);
    const next = new RecoveryWriter('w', 'p', async (command, data) => {
      if (command === 'workspace_db_put') throw new Error('IPC timeout');
      return f.call(command, data);
    });
    await expect(next.recover()).rejects.toThrow('IPC timeout');
    expect([...f.storage.keys()].some(key => key.includes('|aparte|'))).toBe(false);
    await new RecoveryWriter('w', 'p', f.call).recover();
    expect(f.rows.get('a')).toEqual({ _id: 'a', value: 7 });
  });
  it('recupera operaciones fallidas en una nueva instancia y conserva la versión más reciente', async () => {
    const f = fixture();
    const writer = new RecoveryWriter('w', 'C:/proyecto', f.call);
    f.fail(true);
    await expect(writer.write('workspace_db_put', args(1))).rejects.toThrow();
    await expect(writer.write('workspace_db_put', args(2))).rejects.toThrow();
    f.fail(false);
    await new RecoveryWriter('w', 'C:/proyecto', f.call).recover();
    expect(f.rows.get('a')).toEqual({ _id: 'a', value: 2 });
    expect(f.storage.size).toBe(0);
  });

  it('serializa creación, eliminación y recreación', async () => {
    const f = fixture(), writer = new RecoveryWriter('w', 'C:/proyecto', f.call);
    await Promise.all([
      writer.write('workspace_db_put', args(1)),
      writer.write('workspace_db_remove', { workspaceId: 'w', ids: ['a'] }),
      writer.write('workspace_db_put', args(3)),
    ]);
    expect(f.rows.get('a')).toEqual({ _id: 'a', value: 3 });
  });

  it('cada guardado normal son tres llamadas: anotar, escribir y borrar la nota', async () => {
    const f = fixture(), writer = new RecoveryWriter('w', 'p', f.call);
    await writer.write('workspace_db_put', args(1));
    f.calls.length = 0;
    await writer.write('workspace_db_put', args(2));
    expect(f.calls).toEqual(['local_storage_put', 'workspace_db_put', 'local_storage_remove']);
  });

  it('escribe aunque el almacén no devuelva lo anotado: nunca da por guardado lo que no se escribió', async () => {
    const f = fixture();
    const writer = new RecoveryWriter('w', 'p', async (command, a) => (command === 'local_storage_get' ? null : f.call(command, a)));
    await writer.write('workspace_db_put', args(7));
    expect(f.rows.get('a')).toEqual({ _id: 'a', value: 7 });
  });

  it('un cambio que nunca se podrá aplicar se aparta y no impide abrir ni recuperar los demás', async () => {
    const f = fixture();
    f.fail(true);
    const writer = new RecoveryWriter('w', 'p', f.call);
    await writer.write('workspace_db_put', { workspaceId: 'w', documents: [{ _id: 'veneno' }] }).catch(() => undefined);
    await writer.write('workspace_db_put', args(4)).catch(() => undefined);
    const [key] = [...f.storage.keys()];
    f.storage.set(key, [{ version: 99 }, ...(f.storage.get(key) as unknown[])]);
    f.fail(false);
    const next = new RecoveryWriter('w', 'p', f.call);
    expect(await next.recover()).toBe(2);
    expect(f.rows.get('a')).toEqual({ _id: 'a', value: 4 });
    expect([...f.storage.values()]).toEqual([[{ version: 99 }, expect.objectContaining({ command: 'workspace_db_put' })]]);
    await next.write('workspace_db_put', args(5));
    expect(f.rows.get('a')).toEqual({ _id: 'a', value: 5 });
    expect(await new RecoveryWriter('w', 'p', f.call).recover()).toBe(0);
  });

  it('con el disco lleno no aparta nada: avisa y se recupera al volver a abrir', async () => {
    const f = fixture();
    f.fail(true);
    await new RecoveryWriter('w', 'p', f.call).write('workspace_db_put', args(6)).catch(() => undefined);
    await expect(new RecoveryWriter('w', 'p', f.call).recover()).rejects.toThrow('espacio y los permisos');
    f.fail(false);
    expect(await new RecoveryWriter('w', 'p', f.call).recover()).toBe(0);
    expect(f.rows.get('a')).toEqual({ _id: 'a', value: 6 });
  });

  it('no aplica el registro de una copia distinta del proyecto', async () => {
    const f = fixture();
    f.fail(true);
    await expect(new RecoveryWriter('w', 'C:/original', f.call).write('workspace_db_put', args(1))).rejects.toThrow();
    f.fail(false);
    await new RecoveryWriter('w', 'C:/copia', f.call).recover();
    expect(f.rows.size).toBe(0);
    expect(f.storage.size).toBe(1);
  });

  it('si falla el registro durable no escribe el proyecto', async () => {
    const f = fixture();
    const writer = new RecoveryWriter('w', 'p', async (cmd, a) => {
      if (cmd === 'local_storage_put') throw new Error('sin espacio');
      return f.call(cmd, a);
    });
    await expect(writer.write('workspace_db_put', args(1))).rejects.toThrow('sin espacio');
    expect(f.rows.size).toBe(0);
  });
});
