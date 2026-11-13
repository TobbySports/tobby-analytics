import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { CAPTURE_MEDIA_DEVICES, CaptureService } from './capture.service';

function stream() {
  const stop = vi.fn();
  return { getTracks: () => [{ stop }], stop } as unknown as MediaStream & { stop: ReturnType<typeof vi.fn> };
}

describe('CaptureService', () => {
  it('detecta cámaras y libera la anterior al cambiar o detener la captura', async () => {
    const first = stream();
    const second = stream();
    const getUserMedia = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const devices = {
      enumerateDevices: vi.fn().mockResolvedValue([{ kind: 'videoinput', deviceId: 'cam-1', label: 'Cámara USB' }, { kind: 'audioinput', deviceId: 'mic-1' }]),
      getUserMedia,
    } as unknown as MediaDevices;
    TestBed.configureTestingModule({ providers: [{ provide: CAPTURE_MEDIA_DEVICES, useValue: devices }] });
    const capture = TestBed.inject(CaptureService);
    await capture.refresh();
    expect(capture.sources()).toEqual([{ id: 'cam-1', name: 'Cámara USB' }]);
    await capture.start('cam-1');
    expect(getUserMedia).toHaveBeenCalledWith({ video: { deviceId: { exact: 'cam-1' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } }, audio: false });
    await capture.start();
    // Sin cámara elegida también pide la resolución preferida, sin exigirla.
    expect(getUserMedia).toHaveBeenLastCalledWith({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } }, audio: false });
    expect(first.stop).toHaveBeenCalledOnce();
    capture.stop();
    expect(second.stop).toHaveBeenCalledOnce();
    expect(capture.stream()).toBeNull();
  });

  it('detiene una cámara que llega después de cancelar la solicitud', async () => {
    let resolve!: (value: MediaStream) => void;
    const devices = {
      enumerateDevices: vi.fn().mockResolvedValue([]),
      getUserMedia: vi.fn().mockReturnValue(new Promise<MediaStream>((done) => { resolve = done; })),
    } as unknown as MediaDevices;
    TestBed.configureTestingModule({ providers: [{ provide: CAPTURE_MEDIA_DEVICES, useValue: devices }] });
    const capture = TestBed.inject(CaptureService);
    const pending = capture.start();
    capture.stop();
    const late = stream();
    resolve(late);
    await expect(pending).rejects.toThrow('cancelada');
    expect(late.stop).toHaveBeenCalledOnce();
    expect(capture.stream()).toBeNull();
  });
});
