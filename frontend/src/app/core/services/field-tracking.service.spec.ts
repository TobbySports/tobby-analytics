import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FieldCalibrationMarginMs, FieldTrackingService, LongFieldCalibrationMs, fieldCalibrationRange, fieldCalibrationSequenceMs,
  fieldCalibrationTimestamp,
} from './field-tracking.service';
import type { WorkspaceTimeline } from './organizer/organizer-bridges';
import { LocalFieldCalibrationQueue } from './rendering/binary-data/local-field-calibration-queue.class';
import { FieldCalibrationPlayer } from './rendering/binary-data/field-calibration-player';
import type { FieldCalibrationFrame, LocalFieldCalibration } from './rendering/binary-data/local-field-calibration.model';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

function frame(timestamp: number, source: FieldCalibrationFrame['source'], observations: FieldCalibrationFrame['observations'] = []): FieldCalibrationFrame {
  return {
    frame_index: Math.round((timestamp - 1_000) / 40), timestamp_ms: timestamp, scene_id: 0,
    source, state: source === 'propagated' ? 'propagated' : 'confirmed',
    observations, field_to_video_homography: [1, 0, 0, 0, 1, 0, 0, 0, 1], camera: null, quality: null,
  };
}

function calibration(frames: FieldCalibrationFrame[]): LocalFieldCalibration {
  return {
    version: 1, videoPath: 'video.mp4', videoWidth: 1280, videoHeight: 720, fps: 25,
    startMs: 1_000, endMs: 21_000, fieldLengthM: 105, fieldWidthM: 68,
    proposalModel: 'small', refinementModel: 'w18', seconds: 20,
    confirmedAnchors: 1, candidateFrames: 0, propagatedFrames: 1, gaps: 0, frames,
  };
}

describe('field calibration editing time', () => {
  it('does not add fromTime twice to an absolute timeline cursor', () => {
    expect(fieldCalibrationTimestamp({ startMs: 1_000, endMs: 21_000 }, 11_000, 1_000)).toBe(11_000);
  });

  it('adds fromTime to a cursor relative to the clip', () => {
    expect(fieldCalibrationTimestamp({ startMs: 1_000, endMs: 21_000 }, 500, 1_000)).toBe(1_500);
  });

  it('empieza con los puntos medidos en ese cuadro o, si no hay, con los de la cancha que se ve', () => {
    const observation = [{ landmark: 'center-circle-left' as const, position_px: [640, 360] as [number, number], confidence: 0.9, source: 'automatic' as const }];
    const file = calibration([frame(19_000, 'automatic', observation), frame(19_040, 'propagated')]);
    const service = TestBed.inject(FieldTrackingService);
    const target = { timeline: { medias: [{ id: 'm' }] } } as unknown as WorkspaceTimeline;
    expect(service.editAt(target, 19_000)).toBeNull();
    (service as unknown as { _setResult: (id: string, value: unknown) => void })._setResult('m', { file, player: new FieldCalibrationPlayer(file) });
    const measured = service.editAt(target, 19_010)!;
    expect(measured.sample).toEqual({ index: 450, timeMs: 19_000 });
    expect(measured.frame?.observations).toHaveLength(1);
    expect(measured.suggested).toEqual([]);
    // Antes se cargaban los puntos de otro cuadro, corridos por el movimiento de la cámara.
    const seen = service.editAt(target, 19_040)!;
    expect(seen.frame?.source).toBe('propagated');
    expect(seen.suggested).toContainEqual({ landmark: 'halfway-bottom', x: 52.5, y: 68 });
    expect(service.editAt(target, 20_500)).toMatchObject({ sample: { index: 488 }, frame: null, suggested: [] });
  });
});

describe('Dos copias del mismo proyecto', () => {
  it('una calibración empezada en una no aparece en la otra; para exportar, cada una usa la suya', async () => {
    const copy = (folderPath: string) => ({ workspace: { folderPath }, timeline: { start: 1_000, end: 21_000, medias: [{ id: 'm', field: {}, video: { filePath: 'v.mp4', length: 60_000 } }] } }) as unknown as WorkspaceTimeline;
    const [a, b] = [copy('A'), copy('B')];
    let finish!: (event: unknown) => void;
    const running = new Set<string>();
    const queue = {
      job: (id: string) => (running.has(id) ? { status: 'running' } : null),
      resume: async () => null,
      start: (request: { id: string }) => { running.add(request.id); return new Promise((resolve) => (finish = (event) => { running.delete(request.id); resolve(event); })); },
      read: async (path: string) => ({ ...calibration([]), videoPath: path }),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: LocalFieldCalibrationQueue, useValue: queue }] });
    const service = TestBed.inject(FieldTrackingService);
    const has = new Set(['B']);
    vi.mocked(invoke).mockImplementation(async (command, args) => command === 'path_exists' && has.has(((args as { path: string }).path)[0]) && (args as { path: string }).path.endsWith('.cancha.json'));
    const work = service.start(a);
    await vi.waitFor(() => expect(service.isRunning('m')).toBe(true));
    await service.load(b);
    expect([service.isRunning('m'), service.result('m')?.videoPath[0]]).toEqual([false, 'B']);
    has.add('A');
    finish({ status: 'finished' });
    await work;
    expect(service.result('m')?.videoPath[0]).toBe('B');
    expect([service.playerOf(a)?.file.videoPath[0], service.playerOf(b)?.file.videoPath[0]]).toEqual(['A', 'B']);
  });
});

describe('Líneas de calibración en el reproductor', () => {
  const editor = { editingPlayer: true, presenting: false };
  beforeEach(() => {
    localStorage.removeItem('tobby.fieldCalibration.linesVisible');
    TestBed.resetTestingModule();
  });

  it('están ocultas por defecto y el interruptor las muestra y se recuerda', () => {
    const service = TestBed.inject(FieldTrackingService);
    expect(service.linesVisible()).toBe(false);
    expect(service.shouldDrawLines(editor)).toBe(false);
    service.setLinesVisible(true);
    expect(service.shouldDrawLines(editor)).toBe(true);
    expect(localStorage.getItem('tobby.fieldCalibration.linesVisible')).toBe('1');
    TestBed.resetTestingModule();
    expect(TestBed.inject(FieldTrackingService).linesVisible()).toBe(true);
  });

  it('se ven al corregir un cuadro a mano aunque estén ocultas', () => {
    const service = TestBed.inject(FieldTrackingService);
    service.requestManual({} as WorkspaceTimeline, 1_000);
    expect(service.shouldDrawLines(editor)).toBe(true);
    service.closeManual();
    expect(service.shouldDrawLines(editor)).toBe(false);
  });

  it('nunca aparecen en presentación, segunda pantalla, Showcase ni vista previa', () => {
    const service = TestBed.inject(FieldTrackingService);
    service.setLinesVisible(true);
    service.requestManual({} as WorkspaceTimeline, 1_000);
    expect(service.shouldDrawLines({ editingPlayer: true, presenting: true })).toBe(false);
    expect(service.shouldDrawLines({ editingPlayer: false, presenting: false })).toBe(false);
  });
});

describe('Tramo que se calibra (como la referencia)', () => {
  function secuencia(start: number, end: number, opciones: { fromTime?: number; length?: number; startOffset?: number; endOffset?: number } = {}) {
    return {
      timeline: {
        start, end, startOffset: opciones.startOffset ?? 0, endOffset: opciones.endOffset ?? 0,
        medias: [{ video: { fromTime: opciones.fromTime ?? 0, length: opciones.length ?? 6_000_000 } }],
      },
    } as unknown as Pick<WorkspaceTimeline, 'timeline'>;
  }

  it('añade 10 s antes y después de la secuencia', () => {
    expect(FieldCalibrationMarginMs).toBe(10_000);
    expect(fieldCalibrationRange(secuencia(60_000, 90_000))).toEqual({ startMs: 50_000, endMs: 100_000 });
  });

  it('respeta los recortes de la secuencia y el inicio del medio en el archivo', () => {
    expect(fieldCalibrationRange(secuencia(60_000, 90_000, { startOffset: 5_000, endOffset: 5_000, fromTime: 1_000_000 })))
      .toEqual({ startMs: 1_055_000, endMs: 1_095_000 });
  });

  it('no se sale del video por el principio ni por el final', () => {
    expect(fieldCalibrationRange(secuencia(3_000, 20_000)).startMs).toBe(0);
    expect(fieldCalibrationRange(secuencia(5_790_000, 5_805_000, { length: 5_810_080 })).endMs).toBe(5_810_080);
  });

  it('una secuencia de más de 3 minutos (sin contar el margen) es una tarea larga', () => {
    expect(LongFieldCalibrationMs).toBe(180_000);
    expect(fieldCalibrationSequenceMs(secuencia(0, 180_000))).toBe(180_000);
    expect(fieldCalibrationSequenceMs(secuencia(0, 180_000)) > LongFieldCalibrationMs).toBe(false);
    expect(fieldCalibrationSequenceMs(secuencia(0, 5_810_080)) > LongFieldCalibrationMs).toBe(true);
  });
});
