import { effect } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { describe, expect, it, vi } from 'vitest';
import { AutomatedTrackingDataService } from './automated-tracking-data.service';
import type { WorkspaceTimeline } from './organizer/organizer-bridges';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));

describe('AutomatedTrackingDataService: tras cancelar una detección', () => {
  it('volver a cargar la secuencia no cambia su estado, así quien lo mira no la carga sin parar', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => (command === 'player_tracking_status' ? { id: 'm', status: 'canceled', progress: 0, message: null, outputPath: 'x' } : false));
    const service = TestBed.inject(AutomatedTrackingDataService);
    const target = { workspace: { id: 'ws', folderPath: 'C:/p' }, timeline: { _id: 't', medias: [{ id: 'm', video: { filePath: 'v.mp4' } }] } } as unknown as WorkspaceTimeline;
    await service.load(target);
    expect(service.job('m')?.status).toBe('canceled');
    let seen = 0;
    TestBed.runInInjectionContext(() => effect(() => { service.jobs(); seen++; }));
    TestBed.tick();
    for (let i = 0; i < 3; i++) await service.load(target);
    TestBed.tick();
    expect(seen).toBe(1);
  });
});
