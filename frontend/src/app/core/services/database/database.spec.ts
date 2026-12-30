import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeTauri, FakeTauri } from '../../testing/fake-tauri';

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', async () => ({ invoke: tauri.invoke, Channel: (await import('../../testing/fake-tauri')).FakeChannel }));

import { colorToCss } from '../../components/controls/edit-event';
import { TrackRoleColors } from '../../constants/tracking-data.constants';
import { DatabaseIndexName } from '../../models/database/database-index.model';
import { DatabaseType } from '../../models/database/database-type.model';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { AnnotationDatabase } from './annotation-database';
import { CodingCodeDatabase, CodingEventDatabase } from './coding-databases';
import { ContainerDatabase } from './container-database';
import { framesToMilliseconds, millisecondsToFrames } from '../../utils/time.utils';
import { TimelineDatabase } from './timeline-database';
import { SaveRetryMs, WorkspaceDatabases } from './workspace-databases';

let fake: FakeTauri;

beforeEach(() => {
  fake = createFakeTauri();
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(fake.invoke);
  fake.openWorkspaces.add('ws1');
});

async function openContainers(onError?: (e: unknown) => void): Promise<ContainerDatabase> {
  const db = new ContainerDatabase('ws1', 'Partido', onError);
  await db.open();
  return db;
}

describe('AnnotationDatabase: radares guardados con los colores de la referencia', () => {
  const teams = (a: string, b: string, c: string) => ({ teamAColor: { color: a }, teamBColor: { color: b }, teamCColor: { color: c }, lineColor: { color: '#fff' } });
  const saved = (id: string, innerType: VideoComponentType, colors: ReturnType<typeof teams>) =>
    ({ ...AnnotationDatabase.GetDefaultDocument(id, 'ws1'), timelineId: 't1', innerType, options: colors, originalOptions: colors });

  it('se abren con los de los recuadros, sin reescribir el proyecto y respetando los elegidos a mano', async () => {
    const reference = teams('#2354FF', '#ff3333', 'rgba(0, 235, 0, 0)');
    const boxes = teams(TrackRoleColors.team0, TrackRoleColors.team1, TrackRoleColors.referee);
    const documents = [
      saved('annotation|radar', VideoComponentType.FieldRadar, reference),
      saved('annotation|con-arbitros', VideoComponentType.FieldRadar, { ...reference, teamCColor: { color: '#00ff00' } }),
      saved('annotation|a-mano', VideoComponentType.FieldRadar, { ...reference, teamBColor: { color: '#00ff00' } }),
      saved('annotation|otro-dibujo', VideoComponentType.TeamSize, reference),
      { ...saved('annotation|area', VideoComponentType.ShapePlanar, reference), options: { color: { color: 'rgba(255, 0, 0, 0.6)' } }, presetId: 'builtin|field-radar-2d-team-size' },
      { ...saved('annotation|rectangulo', VideoComponentType.ShapePlanar, reference), options: { color: { color: 'rgba(255, 0, 0, 0.6)' } } },
    ];
    fake.workspaces.set('ws1', new Map([['annotation', new Map(documents.map((d) => [d._id, d]))]]));
    const db = new AnnotationDatabase('ws1', 'Partido');
    await db.open();

    expect(db.getById('annotation|radar')).toEqual({ ...documents[0], options: boxes, originalOptions: boxes });
    expect(db.getById('annotation|con-arbitros')!.options).toEqual({ ...boxes, teamCColor: { color: '#00ff00' } });
    expect(db.getById('annotation|a-mano')).toEqual(documents[2]);
    expect(db.getById('annotation|otro-dibujo')).toEqual(documents[3]);
    expect(db.getById('annotation|area')!.options).toEqual({ color: { color: colorToCss({ color: TrackRoleColors.team1, opacity: 60 }) } });
    expect(db.getById('annotation|rectangulo')).toEqual(documents[5]);
    await db.flush();
    expect(fake.calls.map((c) => c.command)).toEqual(['workspace_db_get_all']);
  });
});

describe('BaseDatabase', () => {
  it('crear hace merge sobre el documento por defecto y lo persiste', async () => {
    const db = await openContainers();
    const { from, to } = db.updateById('c1', { name: 'Primer tiempo', order: 2 });

    expect(from).toBeNull();
    expect(to).toMatchObject({ _id: 'c1', workspaceId: 'ws1', type: 'container', name: 'Primer tiempo', order: 2, color: '#71CAF5', expanded: true });
    // La lectura es inmediata (en memoria), antes de que se escriba en Rust.
    expect(db.getById('c1')?.name).toBe('Primer tiempo');

    await db.flush();
    expect(fake.workspaces.get('ws1')!.get('container')!.get('c1').name).toBe('Primer tiempo');
  });

  it('actualizar hace merge superficial sobre el existente y devuelve el anterior', async () => {
    const db = await openContainers();
    db.updateById('c1', { name: 'A', notes: 'x' });
    const { from, to } = db.updateById('c1', { name: 'B' });

    expect(from?.name).toBe('A');
    expect(to).toMatchObject({ name: 'B', notes: 'x' });
  });

  it('los datos de afuera se clonan: mutarlos despues no cambia la base', async () => {
    const db = await openContainers();
    const payload = { tags: ['ataque'] };
    db.updateById('c1', payload);
    payload.tags.push('defensa');
    expect(db.getById('c1')?.tags).toEqual(['ataque']);
  });

  it('open carga lo que ya habia guardado, en orden', async () => {
    fake.workspaces.set('ws1', new Map([['container', new Map([['b', { _id: 'b', workspaceId: 'ws1' }], ['a', { _id: 'a', workspaceId: 'ws1' }]])]]));
    const db = await openContainers();
    expect(db.getAll().map((v) => v._id)).toEqual(['b', 'a']);
  });

  it('getMany devuelve null para los que no existen', async () => {
    const db = await openContainers();
    db.updateMany(['a', 'b'], [{}, {}]);
    expect(db.getMany(['a', 'x', 'b']).map((v) => v?._id ?? null)).toEqual(['a', null, 'b']);
  });

  it('removeMany y removeAll borran en memoria y en Rust', async () => {
    const db = await openContainers();
    db.updateMany(['a', 'b', 'c'], [{}, {}, {}]);
    expect(db.removeMany(['a', 'no-existe']).map((v) => v._id)).toEqual(['a']);
    expect(db.getAll().map((v) => v._id)).toEqual(['b', 'c']);
    expect(db.removeById('b')?._id).toBe('b');
    db.removeAll();
    expect(db.getAll()).toEqual([]);
    await db.flush();
    expect(fake.workspaces.get('ws1')!.get('container')!.size).toBe(0);
  });

  it('valida: otro workspace o ser su propio padre es invalido', async () => {
    const db = await openContainers();
    expect(() => db.updateById('c1', { workspaceId: 'otro' })).toThrow("Invalid document 'c1'");
    expect(() => db.updateById('c1', { parentId: 'c1' })).toThrow();
    expect(db.getById('c1')).toBeNull();
  });

  it('updateMany exige un payload por id', async () => {
    const db = await openContainers();
    expect(() => db.updateMany(['a', 'b'], [{}])).toThrow('2 ids but 1 payloads');
  });

  it('un error al escribir llega a onError y no corta las escrituras siguientes', async () => {
    const onError = vi.fn();
    const db = await openContainers(onError);
    fake.failures.set('workspace_db_put', 'disco lleno');
    db.updateById('a', {});
    await expect(db.flush()).rejects.toBe('disco lleno');
    expect(onError).toHaveBeenCalledWith('disco lleno');

    fake.failures.clear();
    db.updateById('b', {});
    await db.flush();
    expect(fake.workspaces.get('ws1')!.get('container')!.has('a')).toBe(true);
    expect(fake.workspaces.get('ws1')!.get('container')!.has('b')).toBe(true);
  });

  it('un cierre fallido conserva los datos y permite reintentar en orden', async () => {
    const db = await openContainers();
    fake.failures.set('workspace_db_put', 'disco lleno');
    db.updateById('a', { name: 'primero' });
    db.removeById('a');
    db.updateById('a', { name: 'final' });
    await expect(db.close()).rejects.toBe('disco lleno');
    expect(db.getById('a')?.name).toBe('final');
    fake.failures.clear();
    await db.close();
    const reopened = await openContainers();
    expect(reopened.getById('a')?.name).toBe('final');
  });

  it('las escrituras se aplican en el orden pedido', async () => {
    const db = await openContainers();
    db.updateById('a', { name: '1' });
    db.removeById('a');
    db.updateById('a', { name: '2' });
    await db.flush();
    expect(fake.workspaces.get('ws1')!.get('container')!.get('a').name).toBe('2');
  });

  it('cerrada no lee ni escribe', async () => {
    const db = await openContainers();
    db.updateById('a', {});
    await db.close();
    expect(db.getAll()).toEqual([]);
    expect(db.getById('a')).toBeNull();
    expect(db.updateById('b', {})).toEqual({ from: null, to: undefined });
  });
});

describe('indices', () => {
  it('getByIndex sigue a los documentos al crear, mover de timeline y borrar', async () => {
    const db = new AnnotationDatabase('ws1', 'P');
    await db.open();
    db.updateMany(['a1', 'a2', 'a3'], [{ timelineId: 't1' }, { timelineId: 't1' }, { timelineId: 't2' }]);
    expect(db.getByIndex(DatabaseIndexName.TimelineId, 't1').map((v) => v._id)).toEqual(['a1', 'a2']);

    db.updateById('a2', { timelineId: 't2' });
    expect(db.getByIndex(DatabaseIndexName.TimelineId, 't1').map((v) => v._id)).toEqual(['a1']);
    expect(db.getByIndex(DatabaseIndexName.TimelineId, 't2').map((v) => v._id).sort()).toEqual(['a2', 'a3']);

    db.removeById('a1');
    expect(db.getByIndex(DatabaseIndexName.TimelineId, 't1')).toEqual([]);
    expect(() => db.getByIndex('no-existe', 'x')).toThrow("Index 'no-existe' does not exist");
  });

  it('una anotacion sin timeline es invalida', async () => {
    const db = new AnnotationDatabase('ws1', 'P');
    await db.open();
    expect(() => db.updateById('a', {})).toThrow();
  });
});

describe('bases de codificacion', () => {
  it('exigen que el id empiece con el tipo', async () => {
    const codes = new CodingCodeDatabase('ws1', 'P');
    await codes.open();
    expect(() => codes.updateById('x1', {})).toThrow();
    expect(codes.updateById('coding-code|1', { name: 'Ataque' }).to).toMatchObject({ innerType: 'coding-pad-element', tagGroupIds: [] });
  });

  it('un evento necesita timeline y se indexa por timeline', async () => {
    const events = new CodingEventDatabase('ws1', 'P');
    await events.open();
    expect(() => events.updateById('coding-event|1', {})).toThrow();
    events.updateById('coding-event|1', { timelineId: 't1', codeId: 'c' });
    expect(events.getByIndex(DatabaseIndexName.TimelineId, 't1')).toHaveLength(1);
  });
});

describe('timeline', () => {
  it('por defecto dura 1s a 25fps y termina en el ultimo frame', () => {
    const doc = TimelineDatabase.GetDefaultDocument('t', 'ws');
    expect(millisecondsToFrames(1000, 25)).toBe(25);
    expect(doc.end).toBe(framesToMilliseconds(24, 25));
    expect(doc.end).toBe(960);
  });
});

describe('WorkspaceDatabases', () => {
  it('recupera el registro de una instancia interrumpida antes de cargar documentos', async () => {
    vi.useFakeTimers();
    try {
      const first = new WorkspaceDatabases('ws1', 'P', 'C:/p/p.tobbyworkspace');
      await first.open();
      fake.failures.set('workspace_db_put', 'disco desconectado');
      first.updateMany(DatabaseType.Container, ['c1'], [{ name: 'recuperado' }]);
      await expect(first.flush()).rejects.toBe('disco desconectado');
      fake.failures.clear();
      const reopened = new WorkspaceDatabases('ws1', 'P', 'C:/p/p.tobbyworkspace');
      await reopened.open();
      expect(reopened.getById(DatabaseType.Container, 'c1')?.name).toBe('recuperado');
      await reopened.close();
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
  it('open abre la base en Rust con la carpeta del archivo y carga todo', async () => {
    fake.openWorkspaces.clear();
    const dbs = new WorkspaceDatabases('ws2', 'Final', 'C:/datos/Final/Final.tobbyworkspace');
    await dbs.open();

    expect(fake.calls[0]).toEqual({ command: 'open_workspace_databases', args: { workspaceId: 'ws2', folderPath: 'C:/datos/Final' } });
    expect(fake.calls.filter((c) => c.command === 'workspace_db_get_all')).toHaveLength(10);
    expect(dbs.workspace).toMatchObject({ id: 'ws2', name: 'Final', folderPath: 'C:/datos/Final' });
  });

  it('acceso por tipo, purge y close', async () => {
    const dbs = new WorkspaceDatabases('ws1', 'P', 'C:/p/p.tobbyworkspace');
    await dbs.open();
    dbs.updateMany(DatabaseType.Timeline, ['t1'], [{ name: 'T' }]);
    dbs.updateMany(DatabaseType.Container, ['c1'], [{}]);
    expect(dbs.getById(DatabaseType.Timeline, 't1')?.name).toBe('T');
    expect(dbs.getAll(DatabaseType.Container)).toHaveLength(1);

    await dbs.purge();
    expect(dbs.getAll(DatabaseType.Timeline)).toEqual([]);
    await dbs.close();
    expect(fake.openWorkspaces.has('ws1')).toBe(false);
  });

  it('un reintento no pisa con lo viejo lo que otra via guardo despues', async () => {
    const dbs = new WorkspaceDatabases('ws1', 'P', 'C:/p/p.tobbyworkspace');
    await dbs.open();
    const saved = () => fake.workspaces.get('ws1')!.get('container')!.get('c1');
    const lote = (name: string) => dbs.applyChanges([{ dbType: DatabaseType.Container, id: 'c1', document: { ...dbs.getById(DatabaseType.Container, 'c1')!, name } }]);

    // Falla la escritura suelta y despues entra un lote.
    fake.failures.set('workspace_db_put', 'disco lleno');
    dbs.updateMany(DatabaseType.Container, ['c1'], [{ name: 'viejo' }]);
    await expect(dbs.flush()).rejects.toBe('disco lleno');
    lote('nuevo');
    await expect(dbs.flush()).rejects.toBe('disco lleno');
    fake.failures.clear();
    await dbs.flush();
    expect(saved().name).toBe('nuevo');

    // Y al reves: falla el lote y despues entra una escritura suelta.
    fake.failures.set('workspace_db_apply', 'disco lleno');
    lote('viejo');
    await expect(dbs.flush()).rejects.toBe('disco lleno');
    dbs.updateMany(DatabaseType.Container, ['c1'], [{ name: 'final' }]);
    fake.failures.clear();
    await dbs.flush();
    expect(saved().name).toBe('final');
    await dbs.close();
  });

  it('vaciar un tipo que fallo no borra lo creado despues en un lote', async () => {
    const dbs = new WorkspaceDatabases('ws1', 'P', 'C:/p/p.tobbyworkspace');
    await dbs.open();
    dbs.updateMany(DatabaseType.Container, ['c1', 'c2'], [{}, {}]);
    const document = structuredClone(dbs.getById(DatabaseType.Container, 'c1')!);
    await dbs.flush();
    fake.failures.set('workspace_db_remove_all', 'disco lleno');
    dbs.removeAll(DatabaseType.Container);
    dbs.applyChanges([{ dbType: DatabaseType.Container, id: 'c1', document }]);
    await expect(dbs.flush()).rejects.toBe('disco lleno');
    fake.failures.clear();
    await dbs.close();
    expect([...fake.workspaces.get('ws1')!.get('container')!.keys()]).toEqual(['c1']);
  });

  it('tras un fallo reintenta solo, avisando una vez', async () => {
    vi.useFakeTimers();
    try {
      const onError = vi.fn();
      const dbs = new WorkspaceDatabases('ws1', 'P', 'C:/p/p.tobbyworkspace', onError);
      await dbs.open();
      fake.failures.set('workspace_db_put', 'disco lleno');
      dbs.updateMany(DatabaseType.Container, ['c1'], [{}]);
      await vi.advanceTimersByTimeAsync(SaveRetryMs * 2 + 100);
      expect(onError).toHaveBeenCalledTimes(1);
      fake.failures.clear();
      await vi.advanceTimersByTimeAsync(SaveRetryMs);
      expect(fake.workspaces.get('ws1')!.get('container')!.has('c1')).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
