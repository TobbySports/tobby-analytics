import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalysisPacingService, GiveWayEveryMs } from './analysis-pacing.service';
import { AutomatedTrackingDataService } from './automated-tracking-data.service';
import { MetaPlaybackService } from './playback/meta-playback.service';
import { LocalFieldCalibrationQueue } from './rendering/binary-data/local-field-calibration-queue.class';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve()), isTauri: () => true, convertFileSrc: (path: string) => path }));

describe('AnalysisPacingService', () => {
  const jobs = signal(new Map<string, { status: string }>());
  const playback = { isPlaying: false };
  let service: AnalysisPacingService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(invoke).mockClear();
    jobs.set(new Map());
    playback.isPlaying = false;
    TestBed.configureTestingModule({ providers: [
      { provide: MetaPlaybackService, useValue: { getInstances: () => [playback] } },
      { provide: AutomatedTrackingDataService, useValue: { jobs: signal(new Map()) } },
      { provide: LocalFieldCalibrationQueue, useValue: { jobs } },
    ] });
    service = TestBed.inject(AnalysisPacingService);
    service.start();
  });
  afterEach(() => { service.stop(); vi.useRealTimers(); });

  it('solo avisa si hay un análisis y se está reproduciendo', () => {
    playback.isPlaying = true;
    vi.advanceTimersByTime(GiveWayEveryMs * 3);
    expect(invoke).not.toHaveBeenCalled();
    jobs.set(new Map([['field-m', { status: 'running' }]]));
    vi.advanceTimersByTime(GiveWayEveryMs * 3);
    expect(invoke).toHaveBeenCalledTimes(3);
    expect(invoke).toHaveBeenCalledWith('analysis_give_way');
    playback.isPlaying = false;
    vi.advanceTimersByTime(GiveWayEveryMs * 3);
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it('avisa al editar, sin repetirlo en cada movimiento, y no por pasar el ratón', () => {
    jobs.set(new Map([['field-m', { status: 'running' }]]));
    vi.advanceTimersByTime(GiveWayEveryMs);
    window.dispatchEvent(new MouseEvent('pointermove'));
    expect(invoke).not.toHaveBeenCalled();
    for (let i = 0; i < 20; i++) window.dispatchEvent(new MouseEvent('pointermove', { buttons: 1 }));
    window.dispatchEvent(new KeyboardEvent('keydown'));
    expect(invoke).toHaveBeenCalledTimes(1);
    service.stop();
    vi.advanceTimersByTime(GiveWayEveryMs * 5);
    window.dispatchEvent(new KeyboardEvent('keydown'));
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
