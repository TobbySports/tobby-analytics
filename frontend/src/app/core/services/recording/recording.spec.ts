import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecordingService, recordingBitrate } from './recording.service';
import { invoke } from '@tauri-apps/api/core';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

class FakeMediaRecorder {
  static isTypeSupported = (_mime: string) => true;
  static last: FakeMediaRecorder | null = null;
  state: RecordingState = 'inactive';
  private listeners = new Map<string, ((event: unknown) => void)[]>();
  constructor(_stream: MediaStream, readonly options: MediaRecorderOptions) { FakeMediaRecorder.last = this; }
  addEventListener(name: string, listener: (event: unknown) => void): void {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }
  start(): void { this.state = 'recording'; }
  stop(): void {
    this.state = 'inactive';
    const bytes = new Uint8Array([1, 2, 3]);
    for (const listener of this.listeners.get('dataavailable') ?? []) listener({ data: { size: 3, arrayBuffer: async () => bytes.buffer } });
    for (const listener of this.listeners.get('stop') ?? []) listener({});
  }
}
type RecordingState = 'inactive' | 'recording';

describe('RecordingService', () => {
  beforeEach(() => {
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    vi.mocked(invoke).mockImplementation(async (command) => command === 'recording_finish' ? 'clip.webm' : undefined);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

  it('escribe el último bloque antes de cerrar el archivo', async () => {
    const service = TestBed.inject(RecordingService);
    const stream = { getVideoTracks: () => [{ readyState: 'live' }] } as unknown as MediaStream;
    await service.start(stream, 'clip.webm');
    expect(service.state()).toBe('recording');
    expect(await service.stop()).toBe('clip.webm');
    const calls = vi.mocked(invoke).mock.calls.map(([command]) => command);
    expect(calls).toEqual(['recording_start', 'recording_write', 'recording_finish']);
    // El bloque viaja como bytes crudos con el id en una cabecera.
    const [, body, options] = vi.mocked(invoke).mock.calls[1];
    expect(body).toBeInstanceOf(Uint8Array);
    expect(Array.from(body as Uint8Array)).toEqual([1, 2, 3]);
    expect((options as { headers: Record<string, string> }).headers['x-recording-id']).toBeTruthy();
    expect(service.state()).toBe('idle');
  });

  it('prefiere H.264 (archivo MP4) y usa VP8 en WebM si no hay H.264', () => {
    expect(TestBed.inject(RecordingService).format).toMatchObject({ mimeType: 'video/webm;codecs=h264', extension: 'mp4' });
    FakeMediaRecorder.isTypeSupported = (mime: string) => !mime.includes('h264');
    TestBed.resetTestingModule();
    expect(TestBed.inject(RecordingService).format).toMatchObject({ mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' });
    FakeMediaRecorder.isTypeSupported = () => true;
  });

  it('ajusta el bitrate a lo que entrega la cámara', async () => {
    expect(recordingBitrate({ width: 1920, height: 1080, frameRate: 30 })).toBe(8_087_040);
    expect(recordingBitrate({ width: 1280, height: 720, frameRate: 30 })).toBe(3_594_240);
    expect(recordingBitrate({ width: 320, height: 240, frameRate: 15 })).toBe(1_500_000);
    expect(recordingBitrate({ width: 3840, height: 2160, frameRate: 60 })).toBe(10_000_000);
    const service = TestBed.inject(RecordingService);
    const stream = { getVideoTracks: () => [{ readyState: 'live', getSettings: () => ({ width: 1280, height: 720, frameRate: 30 }) }] } as unknown as MediaStream;
    await service.start(stream, 'clip.mp4');
    expect(FakeMediaRecorder.last?.options).toEqual({ mimeType: 'video/webm;codecs=h264', videoBitsPerSecond: 3_594_240 });
    await service.stop();
  });
});
