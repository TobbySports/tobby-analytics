import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseType } from '../../models/database/database-type.model';
import { LiveCaptureService } from '../capture/live-capture.service';
import { CodingElementsService } from '../coding/coding-elements.service';
import { CommunicationService, type RoomEvent } from './communication.service';
import { CodingStreamService, MaxRemoteMessagesPerSecond, StreamBatchSize, diffStreamable, streamableData } from './coding-stream.service';

const code = (id: string, streamable: boolean, extra: Record<string, unknown> = {}) => ({
  _id: `${DatabaseType.CodingCode}|${id}`, type: DatabaseType.CodingCode, name: id, timelineIds: ['tl'], workspaceId: 'ws', importId: null,
  tagGroupIds: [], options: { isStreamable: { checked: streamable }, eventColor: { color: '#ff0000' }, hasPreTime: { checked: false }, hasPostTime: { checked: false } },
  dateCreation: 1, dateUpdate: 1, ...extra,
}) as any;
const event = (id: string, codeId: string, extra: Record<string, unknown> = {}) => ({
  _id: `${DatabaseType.CodingEvent}|${id}`, type: DatabaseType.CodingEvent, codeId: `${DatabaseType.CodingCode}|${codeId}`, timelineId: 'tl', workspaceId: 'ws',
  tagIds: [], importId: null, options: { color: { color: '#000' }, notes: { text: '' } }, startTime: 1000, eventTime: 1500, endTime: 2000,
  dateCreation: 10, dateUpdate: 10, ...extra,
}) as any;

describe('streamableData / diffStreamable', () => {
  it('como la referencia: solo los códigos transmitibles y lo que cuelga de ellos', () => {
    const shared = code('ataque', true, { tagGroupIds: ['g1'], importId: 'imp1' });
    const hidden = code('defensa', false, { tagGroupIds: ['g2'] });
    const data = streamableData({
      codes: [shared, hidden],
      events: [event('1', 'ataque'), event('2', 'defensa')],
      tagGroups: [{ _id: 'g1' } as any, { _id: 'g2' } as any],
      tags: [{ _id: 't1', groupId: 'g1' } as any, { _id: 't2', groupId: 'g2' } as any],
      imports: [{ _id: 'imp1' } as any, { _id: 'imp2' } as any],
    });
    expect(data.codes.map((c) => c._id)).toEqual([shared._id]);
    expect(data.events.map((e) => e._id)).toEqual([`${DatabaseType.CodingEvent}|1`]);
    expect(data.tagGroups.map((g) => g._id)).toEqual(['g1']);
    expect(data.tags.map((t) => t._id)).toEqual(['t1']);
    expect(data.imports.map((i) => i._id)).toEqual(['imp1']);
  });

  it('la diferencia es por objeto: nuevos y cambiados con su documento, quitados con null', () => {
    const a = event('a', 'x');
    const b = event('b', 'x');
    const changed = { ...b, endTime: 9 };
    const c = event('c', 'x');
    const changes = diffStreamable(new Map([[a._id, a], [b._id, b]]), new Map([[a._id, a], [b._id, changed], [c._id, c]]));
    expect(changes).toEqual([
      { dbType: DatabaseType.CodingEvent, id: b._id, document: changed },
      { dbType: DatabaseType.CodingEvent, id: c._id, document: c },
    ]);
    expect(diffStreamable(new Map([[a._id, a]]), new Map())).toEqual([{ dbType: DatabaseType.CodingEvent, id: a._id, document: null }]);
  });
});

describe('CodingStreamService', () => {
  let store: Map<string, any>;
  let changes$: Subject<{ workspaceId: string; origin: string | null }>;
  let events$: Subject<RoomEvent>;
  let send: any;
  let save: any;
  const room = signal<object | null>(null);
  const timelineId = signal<string | null>(null);
  const capturing = signal(false);
  const sent = (type: string) => send.mock.calls.filter(([message]: [any]) => message.type === type) as [any, any][];

  beforeEach(() => {
    store = new Map();
    for (const item of [code('ataque', true, { tagGroupIds: ['g'] }), code('defensa', false, { tagGroupIds: ['otro'] }), event('1', 'ataque'), event('2', 'defensa'),
      { _id: 'g', type: DatabaseType.CodingTagGroup, timelineIds: ['tl'] }, { _id: 'otro', type: DatabaseType.CodingTagGroup, timelineIds: ['tl'] },
      { _id: 'tag-1', type: DatabaseType.CodingTag, groupId: 'g', timelineIds: ['tl'] }, { _id: 'tag-2', type: DatabaseType.CodingTag, groupId: 'otro', timelineIds: ['tl'] }]) store.set(item._id, item);
    changes$ = new Subject();
    events$ = new Subject();
    send = vi.fn(async () => undefined);
    // Guarda como la base real: reemplaza los objetos y avisa el cambio.
    save = vi.fn((workspaceId: string, items: any[], removed: any[], _undo: unknown, origin: string | null) => {
      for (const item of items) store.set(item._id, structuredClone(item));
      for (const item of removed) store.delete(item._id);
      changes$.next({ workspaceId, origin });
    });
    room.set(null);
    timelineId.set(null);
    capturing.set(false);
    TestBed.configureTestingModule({
      providers: [
        { provide: CommunicationService, useValue: { room, send, events$ } },
        { provide: LiveCaptureService, useValue: { timelineId, isCapturing: () => capturing(), captureWorkspaceId: () => 'ws', elapsed: signal(65_000) } },
        {
          provide: CodingElementsService,
          useValue: {
            changes$,
            save,
            items: (_ws: string, tl: string, kind: DatabaseType) => [...store.values()].filter((item) => item.type === kind && (item.timelineId === tl || item.timelineIds?.includes(tl))),
            workspace: () => ({ getById: (type: DatabaseType, id: string) => (type === DatabaseType.Timeline ? { name: 'Partido', fps: 30, width: 1280, height: 720 } : store.get(id) ?? null) }),
          },
        },
      ],
    });
  });
  afterEach(() => vi.useRealTimers());

  async function streaming(): Promise<CodingStreamService> {
    const service = TestBed.inject(CodingStreamService);
    room.set({});
    timelineId.set('tl');
    capturing.set(true);
    TestBed.tick();
    await Promise.resolve();
    return service;
  }

  it('solo transmite mientras hay una captura con la sala abierta', async () => {
    const service = TestBed.inject(CodingStreamService);
    timelineId.set('tl');
    capturing.set(true);
    TestBed.tick();
    expect(send).not.toHaveBeenCalled();
    room.set({});
    TestBed.tick();
    expect(service.streamingTimelineId()).toBe('tl');
    const [[start]] = sent('start-data-streaming');
    expect(start.timeline).toEqual({ name: 'Partido', fps: 30, width: 1280, height: 720, duration: 65_000 });
    expect(start.data.codes.map((c: any) => c.name)).toEqual(['ataque']);
    expect(start.data.events.map((e: any) => e._id)).toEqual([`${DatabaseType.CodingEvent}|1`]);
    capturing.set(false);
    TestBed.tick();
    expect(sent('stop-data-streaming')).toEqual([[{ type: 'stop-data-streaming', timelineId: 'tl' }]]);
    expect(service.streamingTimelineId()).toBeNull();
  });

  it('manda solo lo que cambia y no le devuelve el eco al celular que lo originó', async () => {
    const service = await streaming();
    // Un evento nuevo de este equipo: a todos.
    save('ws', [event('3', 'ataque')], [], 'u', null);
    await Promise.resolve();
    let [[update, options]] = sent('update-data');
    expect(update.changes.map((c: any) => c.id)).toEqual([`${DatabaseType.CodingEvent}|3`]);
    expect(options).toEqual({});
    // Un evento de un código no transmitible no sale.
    send.mockClear();
    save('ws', [event('4', 'defensa')], [], 'u', null);
    await Promise.resolve();
    expect(sent('update-data')).toEqual([]);
    // Lo que llega de un celular sale a los demás, no a él.
    expect(service.applyRemote('tel-1', { timelineId: 'tl', transactionId: 'm1', changes: [{ dbType: DatabaseType.CodingEvent, id: `${DatabaseType.CodingEvent}|5`, document: event('5', 'ataque') }] })).toBe(1);
    await Promise.resolve();
    [[update, options]] = sent('update-data');
    expect(update.changes.map((c: any) => c.id)).toEqual([`${DatabaseType.CodingEvent}|5`]);
    expect(options).toEqual({ except: 'tel-1' });
    // Se guardó sin Deshacer y con el celular como origen.
    expect(save).toHaveBeenLastCalledWith('ws', expect.any(Array), [], null, 'tel-1');
  });

  it('un celular que entra recibe todo lo transmitible, solo él', async () => {
    await streaming();
    send.mockClear();
    events$.next({ kind: 'device', state: 'reconnected', deviceId: 'tel-2', name: 'iPhone' });
    const [[start, options]] = sent('start-data-streaming');
    expect(options).toEqual({ to: 'tel-2' });
    expect(start.data.events).toHaveLength(1);
    events$.next({ kind: 'device', state: 'disconnected', deviceId: 'tel-2', name: 'iPhone' });
    expect(sent('start-data-streaming')).toHaveLength(1);
  });

  it('de un celular solo acepta eventos válidos de códigos transmitibles de la captura', async () => {
    const service = await streaming();
    const id = (n: string) => `${DatabaseType.CodingEvent}|${n}`;
    const change = (document: any, n = document?._id) => ({ dbType: DatabaseType.CodingEvent, id: n, document });
    const apply = (changes: unknown[], transactionId?: string) => service.applyRemote('tel-1', { timelineId: 'tl', transactionId, changes });
    expect(service.applyRemote('tel-1', { timelineId: 'otra', changes: [change(event('9', 'ataque'))] })).toBe(0);
    expect(apply([change(event('9', 'defensa'))])).toBe(0);
    expect(apply([change(event('9', 'ataque', { startTime: 5000, endTime: 1000 }))])).toBe(0);
    expect(apply([change(event('9', 'ataque', { startTime: Number.NaN }))])).toBe(0);
    expect(apply([{ dbType: DatabaseType.CodingCode, id: 'coding-code|x', document: code('x', true) }])).toBe(0);
    expect(apply([change(event('9', 'ataque'), id('otro'))])).toBe(0);
    // Sin fecha, con una del futuro o pasado el final de la captura: no.
    expect(apply([change(event('9', 'ataque', { dateUpdate: undefined }))])).toBe(0);
    expect(apply([change(event('9', 'ataque', { dateUpdate: Date.now() + 3_600_000 }))])).toBe(0);
    expect(apply([change(event('9', 'ataque', { startTime: 1000, endTime: 65_000 + 61_000 }))])).toBe(0);
    expect(apply([change(event('x/../y', 'ataque'))])).toBe(0);
    expect(apply([change(event('', 'ataque'))])).toBe(0);
    // La etiqueta de un grupo que no se transmite (tag-2) no se cuela.
    expect(apply([change(event('9', 'ataque', { timelineId: 'tl', tagIds: ['tag-1', 'tag-2', 'no-existe'], options: { notes: { text: 'x'.repeat(5000) } } }))])).toBe(1);
    const saved = store.get(id('9'));
    expect(saved).toMatchObject({ workspaceId: 'ws', timelineId: 'tl', tagIds: ['tag-1'], startTime: 1000, endTime: 2000 });
    expect(saved.options.notes.text).toHaveLength(2000);
    expect(saved.options.color).toEqual({ color: '#ff0000' });
    // Gana el más nuevo: un cambio más viejo no pisa al guardado.
    store.set(id('1'), { ...store.get(id('1')), dateUpdate: 500, endTime: 3000 });
    expect(apply([change(event('1', 'ataque', { dateUpdate: 100, endTime: 9000 }))])).toBe(0);
    expect(apply([change(event('1', 'ataque', { dateUpdate: 900, endTime: 9000 }))])).toBe(1);
    expect(store.get(id('1')).endTime).toBe(9000);
    // Quitar: solo eventos de códigos transmitibles, con la fecha del borrado.
    const removal = (n: string, dateUpdate?: number) => ({ dbType: DatabaseType.CodingEvent, id: id(n), document: null, dateUpdate });
    expect(apply([removal('2', 950)])).toBe(0);
    // Sin fecha, o anterior a la última edición de la PC (900), no se borra.
    expect(apply([removal('1')])).toBe(0);
    expect(apply([removal('1', 800)])).toBe(0);
    expect(store.has(id('1'))).toBe(true);
    expect(apply([removal('1', 950)], 'tx-1')).toBe(1);
    expect(store.has(id('1'))).toBe(false);
    // La misma transacción repetida se ignora.
    store.set(id('1'), event('1', 'ataque'));
    expect(apply([removal('1', 950)], 'tx-1')).toBe(0);
  });

  it('un partido largo sale en lotes y, si un envío falla, se manda todo de nuevo', async () => {
    vi.useFakeTimers();
    for (let i = 0; i < StreamBatchSize * 2 + 200; i++) store.set(`${DatabaseType.CodingEvent}|n${i}`, event(`n${i}`, 'ataque'));
    await streaming();
    const [[start]] = sent('start-data-streaming');
    expect(start.data.events).toHaveLength(StreamBatchSize);
    const rest = sent('update-data');
    expect(rest.map(([m]) => m.changes.length)).toEqual([StreamBatchSize, 201]);
    // Falla un envío de cambios: al segundo siguiente, otra vez todo.
    send.mockClear();
    send.mockRejectedValueOnce(new Error('la sala rechazó el mensaje'));
    save('ws', [event('nuevo', 'ataque')], [], 'u', null);
    await Promise.resolve();
    await Promise.resolve();
    expect(sent('start-data-streaming')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent('start-data-streaming')).toHaveLength(1);
  });

  it('un celular no puede mandar más de N mensajes por segundo', async () => {
    const service = await streaming();
    const applied = vi.spyOn(service, 'applyRemote');
    for (let i = 0; i < MaxRemoteMessagesPerSecond + 5; i++) {
      events$.next({ kind: 'message', deviceId: 'tel-1', message: { type: 'update-data', timelineId: 'tl', transactionId: `t${i}`, changes: [] } });
    }
    expect(applied).toHaveBeenCalledTimes(MaxRemoteMessagesPerSecond);
    // Otro celular tiene su propio cupo.
    events$.next({ kind: 'message', deviceId: 'tel-2', message: { type: 'update-data', timelineId: 'tl', changes: [] } });
    expect(applied).toHaveBeenCalledTimes(MaxRemoteMessagesPerSecond + 1);
  });

  it('al parar, lo último que cambió sale antes del cierre', async () => {
    await streaming();
    send.mockClear();
    // Cambio que no pasó por el guardado de codificación (sin aviso), justo antes de parar.
    store.set(`${DatabaseType.CodingEvent}|ultimo`, event('ultimo', 'ataque'));
    capturing.set(false);
    TestBed.tick();
    const types = send.mock.calls.map(([message]: [any]) => message.type);
    expect(types).toEqual(['update-data', 'stop-data-streaming']);
  });

  it('cada segundo manda la duración de la captura', async () => {
    vi.useFakeTimers();
    await streaming();
    send.mockClear();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent('update-timeline')).toEqual([[{ type: 'update-timeline', timelineId: 'tl', duration: 65_000 }]]);
  });
});
