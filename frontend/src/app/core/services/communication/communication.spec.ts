import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { CommunicationService } from './communication.service';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

describe('CommunicationService', () => {
  afterEach(() => vi.clearAllMocks());

  it('comparte eventos solo mientras el usuario mantiene abierta la sala', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => command === 'local_room_start'
      ? { port: 12345, code: 'AABBCCDDEEFF', address: '192.168.1.2' } : undefined);
    const service = TestBed.inject(CommunicationService);
    const event = { type: 'coding-event' as const, timelineId: 't1', codeId: 'c1', codeName: 'Presión', startTime: 100, endTime: 100 };
    service.publish(event);
    expect(invoke).not.toHaveBeenCalled();
    await service.start();
    service.publish(event);
    expect(invoke).toHaveBeenCalledWith('local_room_publish', { event });
    await service.stop();
    vi.mocked(invoke).mockClear();
    service.publish(event);
    expect(invoke).not.toHaveBeenCalled();
  });
});
