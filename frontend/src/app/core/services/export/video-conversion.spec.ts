import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BlockingPopupService } from '../blocking-popup.service';
import { DatabaseService } from '../database/database-service/database.service';
import { FileDialogService } from '../file-dialog.service';
import { NotificationsCenterService } from '../notifications-center.service';
import { ORGANIZER_ANNOTATION_BRIDGE, type WorkspaceTimeline } from '../organizer/organizer-bridges';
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

  it('un video grabado de lado que se copia sin recodificar conserva su giro y las medidas con que se ve', async () => {
    open = 'C:/a';
    vi.mocked(invoke).mockImplementation(async (command) => (command === 'probe_media' ? { ...probe, width: 720, height: 1280, rotation: 270 } : null));
    await service.convertTimelineVideo(target);
    expect(applyChanges.mock.calls[0][0][0].document.medias[0].video).toMatchObject({ width: 1280, height: 720, rotation: 270 });
  });

  it.each([['cerrado', null], ['con una copia abierta que tiene el mismo identificador', 'C:/b']])('con el proyecto %s no toca nada, y lo dice', async (_, folder) => {
    open = folder;
    await service.convertTimelineVideo(target);
    await service.trimTimelineVideo(target);
    expect(applyChanges).not.toHaveBeenCalled();
    expect(addNotification.mock.calls.map(([n]) => n.title)).toEqual(['Video convertido, sin aplicar', 'Video recortado, sin aplicar']);
  });
});

describe('VideoConversionService: recortar con el análisis', () => {
  it('cancha y jugadores pasan al archivo nuevo con sus horas, en otro medio', async () => {
    const files = new Map([['C:/a/tracking/m.jugadores.json', JSON.stringify({ videoPath: 'x', requestedStartMs: 0, requestedEndMs: 9000, segmentStartMs: 1000, tracks: { tracks: [] } })]]);
    const calls: [string, any][] = [];
    vi.mocked(invoke).mockImplementation(async (command, args: any) => {
      calls.push([command, args]);
      const key = args?.path?.replaceAll('\\', '/');
      if (command === 'probe_media') return { hasVideo: true, hasAudio: true, width: 640, height: 360, rotation: 0, fps: 25, durationMs: 4000 };
      if (command === 'path_exists') return files.has(key);
      if (command === 'read_text_file') return files.get(key);
      if (command === 'write_text_file') files.set(key, args.content);
      return null;
    });
    const timeline = { _id: 't', start: 0, end: 9000, startOffset: 3000, endOffset: 2000, medias: [{ id: 'm', video: { filePath: 'C:/v/partido.mp4', length: 9000, fps: 25, width: 640, height: 360, fromTime: 0 } }] };
    const applyChanges = vi.fn();
    const changeMedia = vi.fn();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [
      { provide: DatabaseService, useValue: { get: () => ({ workspace: { id: 'ws', folderPath: 'C:/a' }, getById: () => structuredClone(timeline), applyChanges }) } },
      { provide: NotificationsCenterService, useValue: { addNotification: vi.fn() } },
      { provide: BlockingPopupService, useValue: {} },
      { provide: FileDialogService, useValue: {} },
      { provide: OrganizerService, useValue: { getElementsByWorkspaceId: () => [] } },
      { provide: MediaProcessService, useValue: { run: async () => ({ status: 'finished' }) } },
      { provide: ORGANIZER_ANNOTATION_BRIDGE, useValue: { changeMedia } },
    ] });
    await TestBed.inject(VideoConversionService).trimTimelineVideo({ workspace: { id: 'ws', folderPath: 'C:/a' }, timeline } as unknown as WorkspaceTimeline);
    const media = applyChanges.mock.calls[0][0][0].document.medias[0];
    expect(media.id).not.toBe('m');
    expect(changeMedia).toHaveBeenCalledWith('ws', 't', media.id, expect.any(String));
    // Lo que estaba en el segundo 4 del archivo viejo está en el 1 del nuevo.
    expect(JSON.parse(files.get(`C:/a/tracking/${media.id}.jugadores.json`)!).segmentStartMs).toBe(-2000);
    expect(calls.find(([command]) => command === 'field_calibration_trim')?.[1]).toMatchObject({ shiftMs: 3000, lengthMs: 4000, videoPath: media.video.filePath.startsWith('videos/') ? `C:/a/${media.video.filePath}` : media.video.filePath });
    // El análisis de antes no se toca: deshacer vuelve a él.
    expect(JSON.parse(files.get('C:/a/tracking/m.jugadores.json')!).segmentStartMs).toBe(1000);
  });
});
