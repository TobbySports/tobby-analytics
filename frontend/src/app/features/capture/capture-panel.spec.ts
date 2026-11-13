import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { CaptureService } from '../../core/services/capture/capture.service';
import { FileDialogService } from '../../core/services/file-dialog.service';
import { RecordingService } from '../../core/services/recording/recording.service';
import { CapturePanelComponent } from './capture-panel.component';

describe('línea de tiempo de captura', () => {
  it('muestra la grabación y entrega el archivo terminado para incorporarlo al proyecto', async () => {
    const state = signal<'idle' | 'recording'>('idle');
    const stream = signal({ getVideoTracks: () => [] } as unknown as MediaStream);
    const recording = {
      state, error: signal(null), supported: true,
      format: { label: 'MP4', extension: 'mp4' },
      start: vi.fn(async () => { state.set('recording'); }),
      stop: vi.fn(async () => { state.set('idle'); return 'grabacion.mp4'; }),
      cancel: vi.fn(async () => undefined),
    };
    const capture = { stream, sources: signal([]), error: signal(null), supported: true, refresh: vi.fn(async () => undefined), stop: vi.fn() };
    const dialogs = { showSaveDialog: vi.fn(async () => 'grabacion.mp4') };
    TestBed.configureTestingModule({ providers: [
      { provide: CaptureService, useValue: capture },
      { provide: RecordingService, useValue: recording },
      { provide: FileDialogService, useValue: dialogs },
    ] });
    const fixture = TestBed.createComponent(CapturePanelComponent);
    fixture.detectChanges();
    const paths: string[] = [];
    fixture.componentInstance.recorded.subscribe((path) => paths.push(path));
    await (fixture.componentInstance as any).startRecording();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Grabando cámara');
    await (fixture.componentInstance as any).stopRecording();
    fixture.detectChanges();
    expect(paths).toEqual(['grabacion.mp4']);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Grabación terminada');
    fixture.destroy();
  });
});
