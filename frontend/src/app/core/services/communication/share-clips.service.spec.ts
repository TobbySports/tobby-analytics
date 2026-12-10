import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { describe, expect, it, vi } from 'vitest';
import { ExportStatus } from '../../models/export/base-export.model';
import { TimelineDatabase } from '../database/timeline-database';
import { ExportVideoService } from '../export/export-video.service';
import { LocalStorageService } from '../local-storage/local-storage.service';
import { ExportVideoLocalStorage } from '../local-storage/settings-local-storages';
import { NotificationsCenterService } from '../notifications-center.service';
import { CommunicationService } from './communication.service';
import { shareSettings, sharedClip, ShareClipsService } from './share-clips.service';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

describe('compartir al móvil', () => {
  const event = (n: number, start: number, end: number) => {
    const t = TimelineDatabase.GetDefaultDocument(`tl#evento-${n}`, 'ws');
    Object.assign(t, { name: `Gol - ${n}`, end: 60_000, startOffset: start, endOffset: 60_000 - end, notes: 'nota', tags: ['Derecha'] });
    return t;
  };

  it('ajustes como la referencia: con dibujos, H.264, sin audio, un archivo por clip', () => {
    const settings = shareSettings(ExportVideoLocalStorage.GetDefaultData(), 'C:/tmp/compartir');
    expect(settings).toMatchObject({ layers: { selected: 'video-annotations' }, videoCodec: { selected: 'h264' }, hasAudio: { checked: false },
      singleFile: { checked: false }, location: { path: 'C:/tmp/compartir' } });
  });

  it('lo que se le cuenta al celular de cada clip', () => {
    expect(sharedClip(event(1, 6000, 8000), { id: 'job-1', outputPath: 'C:\\tmp\\Gol - 1.mp4' }, 'Partido')).toEqual({
      fileId: 'job-1', fileName: 'Gol - 1.mp4', name: 'Gol - 1', sequenceName: 'Partido', notes: 'nota', tags: ['Derecha'],
      startTime: 6000, endTime: 8000, durationMs: 2000,
    });
  });

  it('exporta, espera a que terminen y ofrece solo los clips listos', async () => {
    vi.mocked(invoke).mockReset().mockResolvedValue('C:/tmp/compartir');
    const jobs = signal<any[]>([]);
    const exportJob = vi.fn((items: any[]) => {
      const created = items.map((item, i) => ({ id: `job-${i}`, outputPath: `C:/tmp/compartir/${item.timeline.name}.mp4`, status: ExportStatus.Pending }));
      jobs.set(created);
      return created;
    });
    const share = vi.fn(async () => undefined);
    const notify = vi.fn();
    TestBed.configureTestingModule({ providers: [
      { provide: ExportVideoService, useValue: { export: exportJob, jobs } },
      { provide: LocalStorageService, useValue: { exportVideo: { data: ExportVideoLocalStorage.GetDefaultData() } } },
      { provide: CommunicationService, useValue: { room: signal({ port: 1, code: 'x', address: 'a' }), share } },
      { provide: NotificationsCenterService, useValue: { addNotification: notify } },
    ] });
    const service = TestBed.inject(ShareClipsService);
    const source = { workspace: { id: 'ws', name: 'P', folderPath: 'C:/p' }, timeline: { name: 'Partido' } } as any;
    const done = service.share(source, [event(1, 6000, 8000), event(2, 20_000, 22_000)], 'tl');
    await vi.waitFor(() => expect(exportJob).toHaveBeenCalled());
    expect(service.busy()).toBe(true);
    // Uno termina bien y otro con error.
    jobs.set([{ ...jobs()[0], status: ExportStatus.Finished }, { ...jobs()[1], status: ExportStatus.Error }]);
    expect(await done).toBe(1);
    expect(exportJob.mock.calls[0][0].map((item: any) => item.sourceTimelineId)).toEqual(['tl', 'tl']);
    expect(share).toHaveBeenCalledOnce();
    expect((share.mock.calls[0] as any)[0].map((clip: any) => clip.name)).toEqual(['Gol - 1']);
    expect((share.mock.calls[0] as any)[1]).toEqual([{ id: 'job-0', path: 'C:/tmp/compartir/Gol - 1.mp4' }]);
    expect(notify.mock.calls[0][0].type).toBe('warning');
    expect(service.busy()).toBe(false);
  });

  it('sin sala local no prepara nada', async () => {
    TestBed.configureTestingModule({ providers: [
      { provide: ExportVideoService, useValue: { export: vi.fn(), jobs: signal([]) } },
      { provide: LocalStorageService, useValue: {} },
      { provide: CommunicationService, useValue: { room: signal(null), share: vi.fn() } },
      { provide: NotificationsCenterService, useValue: { addNotification: vi.fn() } },
    ] });
    await expect(TestBed.inject(ShareClipsService).share({} as any, [event(1, 0, 1000)], 'tl')).rejects.toThrow('sala local');
  });
});
