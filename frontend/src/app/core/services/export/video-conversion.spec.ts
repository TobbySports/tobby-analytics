import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BlockingPopupService } from '../blocking-popup.service';
import { DatabaseService } from '../database/database-service/database.service';
import { FileDialogService } from '../file-dialog.service';
import { NotificationsCenterService } from '../notifications-center.service';
import type { WorkspaceTimeline } from '../organizer/organizer-bridges';
import { OrganizerService } from '../organizer/organizer.service';
import { MediaProcessService } from './media-process.service';
import { VideoConversionService } from './video-conversion.service';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

describe('VideoConversionService: cambiar de proyecto a mitad', () => {
  const timeline = { _id: 't', start: 0, end: 5000, startOffset: 0, endOffset: 0, medias: [{ id: 'm', video: { filePath: 'C:/v/partido.avi', length: 5000, fps: 25, width: 640, height: 360 } }] };
  const target = { workspace: { id: 'ws', folderPath: 'C:/a' }, timeline } as unknown as WorkspaceTimeline;
  const probe = { hasVideo: true, hasAudio: true, width: 640, height: 360, rotation: 0, fps: 25, durationMs: 5000 };
  const applyChanges = vi.fn();
  const addNotification = vi.fn();
  let open: string | null;
  let service: VideoConversionService;

  beforeEach(() => {
    applyChanges.mockReset();
    addNotification.mockReset();
    vi.mocked(invoke).mockImplementation(async (command) => (command === 'probe_media' ? probe : null));
    const database = () => open && { workspace: { id: 'ws', folderPath: open }, getAll: () => [structuredClone(timeline)], getById: () => structuredClone(timeline), applyChanges };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [
      { provide: DatabaseService, useValue: { get: database } },
      { provide: NotificationsCenterService, useValue: { addNotification } },
      { provide: BlockingPopupService, useValue: {} },
      { provide: FileDialogService, useValue: {} },
      { provide: OrganizerService, useValue: { getElementsByWorkspaceId: () => [] } },
      { provide: MediaProcessService, useValue: { run: async () => ({ status: 'finished' }) } },
    ] });
    service = TestBed.inject(VideoConversionService);
  });

  const title = () => addNotification.mock.calls[0][0].title;

  it('con el proyecto abierto, la secuencia pasa a usar el video nuevo', async () => {
    open = 'C:/a';
    await service.convertTimelineVideo(target);
    expect(applyChanges.mock.calls[0][0][0].document.medias[0].video.filePath).toBe('C:/v/partido-convertido.mp4');
    expect(title()).toBe('Video convertido');
  });

  it.each([['cerrado', null], ['con una copia abierta que tiene el mismo identificador', 'C:/b']])('con el proyecto %s no toca nada, y lo dice', async (_, folder) => {
    open = folder;
    await service.convertTimelineVideo(target);
    await service.trimTimelineVideo(target);
    expect(applyChanges).not.toHaveBeenCalled();
    expect(addNotification.mock.calls.map(([n]) => n.title)).toEqual(['Video convertido, sin aplicar', 'Video recortado, sin aplicar']);
  });
});
