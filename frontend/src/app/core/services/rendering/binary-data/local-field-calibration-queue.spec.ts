import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalFieldCalibrationQueue, validateCalibrationFile } from './local-field-calibration-queue.class';
import type { FieldCalibrationEvent, LocalFieldCalibration } from './local-field-calibration.model';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

const Id = 'field-media-1';

it('admite calibraciones anteriores, la revisión con ajuste por pintura y la de planos seguidos', () => {
  const file = { frames: [], fps: 12.5, videoWidth: 1280, videoHeight: 720 } as unknown as LocalFieldCalibration;
  for (const version of [1, 2, 3, 4]) {
    expect(() => validateCalibrationFile({ ...file, version })).not.toThrow();
  }
  expect(() => validateCalibrationFile({ ...file, version: 5 })).toThrow(/incompatible/);
});

function evento(status: FieldCalibrationEvent['status'], progress: number, message: string | null = null): FieldCalibrationEvent {
  return { id: Id, status, progress, message, outputPath: 'tracking/media-1.cancha.json' } as FieldCalibrationEvent;
}

describe('cola de calibración: retomar tras recargar la ventana', () => {
  let emitir: (event: FieldCalibrationEvent) => void;

  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    vi.mocked(listen).mockReset();
    vi.mocked(listen).mockImplementation(async (_name, handler) => {
      emitir = (payload) => (handler as (e: { payload: FieldCalibrationEvent }) => void)({ payload });
      return () => undefined;
    });
    TestBed.resetTestingModule();
  });

  it('vuelve a mostrar el progreso de un trabajo que sigue en Rust y entrega su final', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => (command === 'field_calibration_status' ? evento('running', 0.3, '2 anclas') : null));
    const queue = TestBed.inject(LocalFieldCalibrationQueue);
    const final = queue.resume(Id);
    await vi.waitFor(() => expect(queue.job(Id)?.status).toBe('running'));
    expect(queue.job(Id)?.progress).toBe(0.3);
    emitir(evento('running', 0.6));
    expect(queue.job(Id)?.progress).toBe(0.6);
    emitir(evento('finished', 1, '10 anclas'));
    expect((await final)?.status).toBe('finished');
    expect(queue.job(Id)?.status).toBe('finished');
  });

  it('el trabajo retomado se puede cancelar', async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === 'field_calibration_status') return evento('running', 0.1);
      if (command === 'field_calibration_cancel') return true;
      return null;
    });
    const queue = TestBed.inject(LocalFieldCalibrationQueue);
    void queue.resume(Id);
    await vi.waitFor(() => expect(queue.job(Id)?.status).toBe('running'));
    expect(await queue.cancel(Id)).toBe(true);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith('field_calibration_cancel', { id: Id });
  });

  it('sin nada en curso no inventa un trabajo; un error de esta sesión sí queda visible', async () => {
    vi.mocked(invoke).mockResolvedValueOnce(null);
    const queue = TestBed.inject(LocalFieldCalibrationQueue);
    expect(await queue.resume(Id)).toBeNull();
    expect(queue.job(Id)).toBeNull();
    vi.mocked(invoke).mockResolvedValueOnce(evento('error', 0, 'no se encontro el modelo'));
    expect(await queue.resume(Id)).toBeNull();
    expect(queue.job(Id)).toMatchObject({ status: 'error', message: 'no se encontro el modelo' });
  });
});
