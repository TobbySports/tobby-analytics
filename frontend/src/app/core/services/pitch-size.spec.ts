import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldTrackingService } from './field-tracking.service';
import type { WorkspaceTimeline } from './organizer/organizer-bridges';
import { isValidPitch, parsePitchSize, pitchLabel, pitchOrigin, pitchSizeFileName, type PitchSize } from './pitch-size';
import { LocalFieldCalibrationQueue } from './rendering/binary-data/local-field-calibration-queue.class';
import type { FieldCalibrationRequest } from './rendering/binary-data/local-field-calibration.model';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const measured: PitchSize = { version: 1, lengthM: 105, widthM: 70.9, source: 'survey', seen: [true, true] };

describe('Medidas de la cancha', () => {
  it('se leen con coma y sin ceros de más', () => {
    expect(pitchLabel({ lengthM: 105, widthM: 68 })).toBe('105 × 68 m');
    expect(pitchLabel(measured)).toBe('105 × 70,9 m');
  });

  it('solo valen las de una cancha de fútbol posible', () => {
    expect(isValidPitch(measured)).toBe(true);
    expect(isValidPitch({ lengthM: 105, widthM: 20 })).toBe(false);
    expect(isValidPitch({ lengthM: 90, widthM: 90 })).toBe(false);
    expect(isValidPitch({ lengthM: Number.NaN, widthM: 68 })).toBe(false);
  });

  it('un archivo dañado, de otra versión o con medidas imposibles no cuenta', () => {
    expect(parsePitchSize(JSON.stringify(measured))).toEqual(measured);
    for (const text of ['', '{"version":1,', 'null', JSON.stringify({ ...measured, version: 2 }), JSON.stringify({ ...measured, widthM: 5 })]) {
      expect(parsePitchSize(text)).toBeNull();
    }
  });

  it('todos los clips de un video comparten el archivo, se escriba como se escriba la ruta', () => {
    const name = pitchSizeFileName('C:\\Partidos\\Rosario.mp4');
    expect(name).toMatch(/^cancha-[0-9a-f]{8}\.medidas\.json$/);
    expect(pitchSizeFileName('c:/partidos/rosario.mp4')).toBe(name);
    expect(pitchSizeFileName('C:\\Partidos\\Rosario 2.mp4')).not.toBe(name);
  });

  it('dice de dónde salen y qué lado no se vio', () => {
    expect(pitchOrigin(null)).toContain('Todavía no se ha medido');
    expect(pitchOrigin({ ...measured, source: 'manual' })).toContain('a mano');
    expect(pitchOrigin(measured)).toBe('Se midió con momentos de todo el video.');
    expect(pitchOrigin({ ...measured, seen: [true, false] })).toContain('el ancho es el habitual');
    expect(pitchOrigin({ ...measured, seen: [false, true] })).toContain('el largo es el habitual');
    expect(pitchOrigin({ ...measured, seen: [false, false] })).toContain('no muestra lo suficiente');
  });
});

describe('Medidas de la cancha al calibrar', () => {
  let disk: Map<string, string>;
  let requests: FieldCalibrationRequest[];
  let finish: () => void;

  const clip = (id: string, filePath: string) => ({
    workspace: { folderPath: 'C:/proyecto' },
    timeline: { start: 0, end: 10_000, medias: [{ id, field: {}, video: { filePath, isInWorkspaceFolder: false, fromTime: 0, length: 60_000 } }] },
  }) as unknown as WorkspaceTimeline;
  const [first, second, other] = [clip('a', 'D:/rosario.mp4'), clip('b', 'D:/rosario.mp4'), clip('c', 'D:/madrid.mp4')];
  const calibration = (size: Partial<Record<'fieldLengthM' | 'fieldWidthM', number>> & { requestedSize?: [number, number] }) => JSON.stringify({
    version: 4, videoPath: 'D:/rosario.mp4', startMs: 0, endMs: 20_000, fps: 12.5, videoWidth: 1280, videoHeight: 720,
    fieldLengthM: 105, fieldWidthM: 68, frames: [], ...size,
  });

  beforeEach(() => {
    disk = new Map();
    requests = [];
    finish = () => undefined;
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const { path, content } = args as { path: string; content: string };
      if (command === 'path_exists') return disk.has(path);
      if (command === 'read_text_file') return disk.get(path);
      if (command === 'write_text_file') disk.set(path, content);
      return null;
    });
    const queue = {
      job: () => null, resume: async () => null,
      read: async (path: string) => JSON.parse(disk.get(path)!),
      start: async (request: FieldCalibrationRequest) => {
        requests.push(request);
        finish();
        return { status: 'finished' };
      },
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: LocalFieldCalibrationQueue, useValue: queue }] });
  });

  it('la primera calibración mide la cancha, y los demás clips del video ya la conocen', async () => {
    const service = TestBed.inject(FieldTrackingService);
    expect(service.pitchSize(first)).toBeNull();
    expect(pitchLabel(service.pitchDimensions(first))).toBe('105 × 68 m');
    // Lo que hace Rust: recorre el partido, guarda las medidas y calibra con ellas.
    finish = () => {
      disk.set(requests[0].pitchSizePath!, JSON.stringify(measured));
      disk.set('C:/proyecto/tracking/a.cancha.json', calibration({ fieldWidthM: 70.9 }));
    };
    await service.start(first);
    expect(requests[0]).toMatchObject({ fieldLengthM: 105, fieldWidthM: 68, remeasure: false });
    expect(requests[0].pitchSizePath).toMatch(/^C:\/proyecto\/tracking\/cancha-/);
    expect(service.pitchSize(second)).toEqual(measured);
    expect(service.pitchSize(other)).toBeNull();
    await service.start(second, true);
    expect(requests[1]).toMatchObject({ pitchSizePath: requests[0].pitchSizePath, remeasure: true });
    // Al volver a abrir el proyecto.
    await service.load(other);
    expect(service.pitchSize(other)).toBeNull();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: LocalFieldCalibrationQueue, useValue: { resume: async () => null, read: async (path: string) => JSON.parse(disk.get(path)!) } }] });
    const reopened = TestBed.inject(FieldTrackingService);
    await reopened.load(second);
    expect(reopened.pitchDimensions(first)).toEqual(measured);
  });

  it('las puestas a mano se guardan para todo el video y avisan si el clip se calibró con otras', async () => {
    const service = TestBed.inject(FieldTrackingService);
    // Sin calibrar todavía: no hay nada que rehacer.
    expect(await service.savePitchSize(first, { lengthM: 105, widthM: 71 })).toBe(false);
    expect(service.pitchSize(second)).toEqual({ version: 1, lengthM: 105, widthM: 71, source: 'manual' });
    disk.set('C:/proyecto/tracking/a.cancha.json', calibration({}));
    disk.set('C:/proyecto/tracking/b.cancha.json', calibration({ fieldLengthM: 104.2, fieldWidthM: 70.8, requestedSize: [105, 71] }));
    await service.load(first);
    await service.load(second);
    expect(await service.savePitchSize(first, { lengthM: 105, widthM: 71 })).toBe(true);
    expect(await service.savePitchSize(second, { lengthM: 105, widthM: 71 })).toBe(false);
    expect(await service.savePitchSize(second, { lengthM: 104, widthM: 71 })).toBe(true);
  });
});
