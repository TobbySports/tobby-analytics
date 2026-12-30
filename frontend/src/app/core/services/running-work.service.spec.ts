import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { ExportStatus } from '../models/export/base-export.model';
import { AutomatedTrackingDataService } from './automated-tracking-data.service';
import { LiveCaptureService } from './capture/live-capture.service';
import { ExportVideoService } from './export/export-video.service';
import { VideoConversionService } from './export/video-conversion.service';
import { LocalFieldCalibrationQueue } from './rendering/binary-data/local-field-calibration-queue.class';
import { RunningWorkService } from './running-work.service';

describe('lo que está en marcha al cerrar la app', () => {
  const create = (exports: { id: string; name: string; status: ExportStatus }[], tracking = 'finished', field = 'finished', capturing = false, following = 'finished', converting: string[] = []) => {
    const cancelAll = vi.fn(async () => { converting = []; });
    let jobs = exports;
    const cancel = vi.fn(async (id: string) => { jobs = jobs.map((job) => (job.id === id ? { ...job, status: ExportStatus.Canceled } : job)); });
    const stop = vi.fn(async () => null);
    TestBed.configureTestingModule({ providers: [
      { provide: ExportVideoService, useValue: { jobs: () => jobs, cancel } },
      { provide: AutomatedTrackingDataService, useValue: { jobs: () => new Map([['m', { status: tracking }]]), follows: () => new Map([['m', { status: following }]]) } },
      { provide: LocalFieldCalibrationQueue, useValue: { jobs: () => new Map([['m', { status: field }]]) } },
      { provide: LiveCaptureService, useValue: { isCapturing: () => capturing, stop } },
      { provide: VideoConversionService, useValue: { active: () => converting, cancelAll } },
    ] });
    return { cancelAll, work: TestBed.inject(RunningWorkService), cancel, stop };
  };

  it('sin nada en marcha no hay nada que preguntar', () => {
    expect(create([{ id: 'a', name: 'A', status: ExportStatus.Finished }]).work.describe()).toEqual([]);
  });

  it('nombra cada trabajo y cancela solo las exportaciones sin terminar', async () => {
    const { work, cancel, stop } = create([{ id: 'a', name: 'Gol', status: ExportStatus.Running }, { id: 'b', name: 'B', status: ExportStatus.Finished }], 'running', 'running', true);
    expect(work.describe()).toHaveLength(4);
    expect(work.describe()[1]).toContain('«Gol»');
    await work.stop();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(cancel.mock.calls).toEqual([['a']]);
    expect(work.describe().join()).not.toContain('Gol');
  });

  it('también avisa de los seguimientos y de los videos que se convierten, y cancela estos', async () => {
    const { work, cancelAll } = create([], 'finished', 'finished', false, 'running', ['a.avi']);
    expect(work.describe()).toHaveLength(2);
    await work.stop();
    expect(cancelAll).toHaveBeenCalledTimes(1);
  });
});
