import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { describe, expect, it, vi } from 'vitest';
import { FieldTrackingService } from './field-tracking.service';
import { LocalFieldCalibrationQueue } from './rendering/binary-data/local-field-calibration-queue.class';
import type { LocalFieldCalibration } from './rendering/binary-data/local-field-calibration.model';
import type { WorkspaceTimeline } from './organizer/organizer-bridges';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const target = { workspace: { id: 'audit', folderPath: 'audit' }, timeline: { medias: [{ id: 'm', video: { filePath: 'video.mp4' } }] } } as unknown as WorkspaceTimeline;
const file = (videoPath: string) => ({ version: 1, videoPath, videoWidth: 1280, videoHeight: 720, fps: 25, startMs: 0, endMs: 1000, fieldLengthM: 105, fieldWidthM: 68, frames: [] }) as unknown as LocalFieldCalibration;
function setup() {
  const reads: ((value: LocalFieldCalibration) => void)[] = [];
  TestBed.configureTestingModule({ providers: [{ provide: LocalFieldCalibrationQueue, useValue: {
    resume: async () => null, job: () => null,
    read: () => new Promise<LocalFieldCalibration>(resolve => reads.push(resolve)),
  } }] });
  vi.mocked(invoke).mockImplementation(async (command, args) => command === 'path_exists' && String((args as { path: string }).path).endsWith('.cancha.json'));
  return { service: TestBed.inject(FieldTrackingService), reads };
}
describe('Lecturas de calibración que llegan tarde', () => {
  it('una lectura anterior no debe reponer una calibración eliminada', async () => {
    const { service, reads } = setup();
    const pending = service.load(target);
    await vi.waitFor(() => expect(reads.length).toBe(1));
    await service.remove(target);
    reads[0](file('anterior'));
    await pending;
    expect(service.result('m')).toBeNull();
  });
  it('una lectura antigua no debe reemplazar el resultado de una lectura posterior', async () => {
    const { service, reads } = setup();
    const first = service.load(target);
    await vi.waitFor(() => expect(reads.length).toBe(1));
    const second = service.load(target);
    await vi.waitFor(() => expect(reads.length).toBe(2));
    reads[1](file('nueva')); await second;
    reads[0](file('anterior')); await first;
    expect(service.result('m')?.videoPath).toBe('nueva');
  });

  it('quien esperaba la lectura vieja recibe la que vale', async () => {
    const { service, reads } = setup();
    const first = service.load(target);
    await vi.waitFor(() => expect(reads.length).toBe(1));
    const second = service.load(target);
    await vi.waitFor(() => expect(reads.length).toBe(2));
    reads[0](file('anterior'));
    reads[1](file('nueva'));
    expect([(await first)?.videoPath, (await second)?.videoPath]).toEqual(['nueva', 'nueva']);
  });
});
