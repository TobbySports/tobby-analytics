import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { CommunicationService, type RoomEvent } from './communication.service';
import { NotificationsCenterService } from '../notifications-center.service';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const listeners: ((event: { payload: unknown }) => void)[] = [];
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (_name: string, callback: (event: { payload: unknown }) => void) => {
    listeners.push(callback);
    return () => {};
  }),
}));

const roomInfo = (extra: Record<string, unknown> = {}) => ({ roomId: 'r1', name: 'PC', port: 12345, httpPort: 2, code: 'AABBCCDDEEFF', address: '192.168.1.2', clients: 0, devices: [], ...extra });
const emit = (payload: RoomEvent) => listeners.forEach((listener) => listener({ payload }));

describe('CommunicationService', () => {
  beforeEach(() => listeners.splice(0));
  afterEach(() => vi.clearAllMocks());

  it('comparte eventos solo mientras el usuario mantiene abierta la sala', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => command === 'local_room_start' ? roomInfo() : undefined);
    const service = TestBed.inject(CommunicationService);
    const event = { type: 'coding-event' as const, timelineId: 't1', codeId: 'c1', codeName: 'Presión', startTime: 100, endTime: 100 };
    service.publish(event);
    await service.send({ type: 'update-data', timelineId: 't1' });
    expect(invoke).not.toHaveBeenCalled();
    await service.start();
    service.publish(event);
    expect(invoke).toHaveBeenCalledWith('local_room_publish', { event });
    await service.send({ type: 'update-data', timelineId: 't1' }, { except: 'tel-1' });
    expect(invoke).toHaveBeenCalledWith('local_room_send', { message: { type: 'update-data', timelineId: 't1' }, to: null, except: 'tel-1' });
    await service.stop();
    vi.mocked(invoke).mockClear();
    service.publish(event);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('avisa «conectado» al entrar y «desconectado» solo cuando el celular no volvió en 60 s', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => command === 'local_room_start' ? roomInfo() : undefined);
    const service = TestBed.inject(CommunicationService);
    const titles = () => (TestBed.inject(NotificationsCenterService) as any)._notifications$.value.map((n: { title: string }) => n.title);
    const seen: RoomEvent[] = [];
    service.events$.subscribe((event) => seen.push(event));
    await service.start();
    emit({ kind: 'device', state: 'connected', deviceId: 'tel-1', name: 'Pixel' });
    expect(service.clients()).toBe(1);
    // Corte breve y vuelta: sigue en la lista, sin avisos nuevos.
    emit({ kind: 'device', state: 'disconnected', deviceId: 'tel-1', name: 'Pixel' });
    expect(service.clients()).toBe(0);
    expect(service.devices()).toEqual([{ deviceId: 'tel-1', name: 'Pixel', connected: false }]);
    emit({ kind: 'device', state: 'reconnected', deviceId: 'tel-1', name: 'Pixel' });
    expect(service.clients()).toBe(1);
    expect(titles()).toEqual(['notifications.userConnected.title']);
    emit({ kind: 'device', state: 'disconnected', deviceId: 'tel-1', name: 'Pixel' });
    emit({ kind: 'device', state: 'lost', deviceId: 'tel-1', name: 'Pixel' });
    expect(service.devices()).toEqual([]);
    expect(titles()).toEqual(['notifications.userDisconnected.title', 'notifications.userConnected.title']);
    expect(seen.map((event) => event.kind === 'device' && event.state)).toEqual(['connected', 'disconnected', 'reconnected', 'disconnected', 'lost']);
    await service.stop();
  });

  it('un error pasajero al leer la sala no la da por cerrada', async () => {
    let fail = false;
    let open = true;
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'local_room_info') {
        if (fail) throw new Error('IPC ocupado');
        return open ? roomInfo({ devices: [{ deviceId: 'a', name: 'A', connected: true }] }) : null;
      }
      return command === 'local_room_start' ? roomInfo() : undefined;
    });
    const service = TestBed.inject(CommunicationService);
    await service.start();
    fail = true;
    await service.refresh();
    expect(service.room()).not.toBeNull();
    fail = false;
    await service.refresh();
    expect(service.clients()).toBe(1);
    open = false;
    await service.refresh();
    expect(service.room()).toBeNull();
  });

  it('Live requiere activación explícita; Rust toma la vista previa del grabador', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => command === 'local_room_start' ? roomInfo() : undefined);
    const service = TestBed.inject(CommunicationService);
    const source = { width: 1280, height: 720, fps: 30, input: { kind: 'device' } };
    expect(service.shouldStreamVideo()).toBe(false);
    await service.start();
    await service.publishLiveStart(source, 'live');
    expect(invoke).not.toHaveBeenCalledWith('local_room_live_start', expect.anything());
    expect(service.shouldStreamVideo()).toBe(false);
    await service.setLiveSharing(true, source, 'live');
    expect(invoke).toHaveBeenCalledWith('local_room_live_start', { source, sourceId: 'live' });
    expect(service.shouldStreamVideo()).toBe(true);
    await service.startVideo('t1', 'live');
    expect(invoke).toHaveBeenCalledWith('local_room_video_start', { timelineId: 't1', sourceId: 'live' });
    await service.stopVideo('t1');
    expect(invoke).toHaveBeenCalledWith('local_room_video_stop', { timelineId: 't1' });
    await service.setLiveSharing(false);
    expect(invoke).toHaveBeenCalledWith('local_room_live_stop');
  });
});
