import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CaptureDevicesService } from './capture-devices.service';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

describe('dispositivos DirectShow (fase 1 de Live)', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    TestBed.resetTestingModule();
  });

  it('lista las cámaras reales y separa las de vídeo de los micrófonos', async () => {
    vi.mocked(invoke).mockResolvedValue([
      { name: 'USB2.0 HD UVC WebCam', alternativeName: '', kind: 'video', isDeckLink: false },
      { name: 'Micrófono (Realtek)', alternativeName: '', kind: 'audio', isDeckLink: false },
    ]);
    const service = TestBed.inject(CaptureDevicesService);
    await service.refresh();
    expect(invoke).toHaveBeenCalledWith('capture_device_list');
    expect(service.videoDevices().map((d) => d.name)).toEqual(['USB2.0 HD UVC WebCam']);
    expect(service.error()).toBeNull();
  });

  it('pide los formatos de una cámara con su nombre exacto', async () => {
    vi.mocked(invoke).mockResolvedValue([{ label: 'Cam (1280x720@30fps)', minFramerate: 30, maxFramerate: 30, width: 1280, height: 720, pixelFormat: '', codec: 'mjpeg', hasVideo: true, hasAudio: false }]);
    const service = TestBed.inject(CaptureDevicesService);
    const formats = await service.settings('Cam');
    expect(invoke).toHaveBeenCalledWith('capture_device_settings', { name: 'Cam', hasAudio: false });
    expect(formats[0].label).toBe('Cam (1280x720@30fps)');
  });

  it('si FFmpeg no responde, deja el error visible y la lista vacía', async () => {
    vi.mocked(invoke).mockRejectedValue('no se pudo ejecutar FFmpeg');
    const service = TestBed.inject(CaptureDevicesService);
    await service.refresh();
    expect(service.devices()).toEqual([]);
    expect(service.error()).toContain('no se pudo ejecutar FFmpeg');
  });
});
