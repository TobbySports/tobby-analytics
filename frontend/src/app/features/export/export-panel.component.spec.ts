import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { MediaType } from '../../core/models/database/media.model';
import { ExportStatus } from '../../core/models/export/base-export.model';
import { TimelineDatabase } from '../../core/services/database/timeline-database';
import { ExportVideoService } from '../../core/services/export/export-video.service';
import { TimelineThumbnailService } from '../../core/services/export/timeline-thumbnail.service';
import { FileDialogService } from '../../core/services/file-dialog.service';
import { LocalStorageService } from '../../core/services/local-storage/local-storage.service';
import { ExportVideoLocalStorage } from '../../core/services/local-storage/settings-local-storages';
import { ExportPanelComponent } from './export-panel.component';

describe('panel Exportar', () => {
  it('elige la secuencia abierta y envía el plan con la carpeta seleccionada', async () => {
    const timeline = TimelineDatabase.GetDefaultDocument('tl', 'ws');
    timeline.name = 'Ataque';
    timeline.start = 0;
    timeline.end = 2000;
    timeline.medias = [{
      type: MediaType.Video,
      id: 'video', name: 'Partido', timelineId: 'tl', workspaceId: 'ws',
      video: { filePath: 'videos/partido.mp4', width: 640, height: 360, fps: 25, hasVideo: true, hasAudio: false },
    } as any];
    const workspace = { workspace: { id: 'ws', name: 'Prueba', folderPath: 'C:\\prueba' }, getAll: () => [timeline] };
    const values = new BehaviorSubject(ExportVideoLocalStorage.GetDefaultData());
    const update = vi.fn((changes) => { values.next({ ...values.value, ...changes }); return true; });
    const exportJob = vi.fn();
    const plan = vi.fn(() => [{ width: 640, height: 360, fps: 25 }]);
    TestBed.configureTestingModule({ providers: [
      { provide: LocalStorageService, useValue: { exportVideo: { data$: values, data: values.value, update } } },
      { provide: ExportVideoService, useValue: { requestedTimelineIds: signal<readonly string[] | null>(null), jobs: signal([]), plan, export: exportJob } },
      { provide: TimelineThumbnailService, useValue: { get: () => null } },
      { provide: FileDialogService, useValue: { showOpenDialog: vi.fn(async () => 'C:\\salida') } },
    ] });
    const fixture = TestBed.createComponent(ExportPanelComponent);
    fixture.componentRef.setInput('workspace', workspace);
    fixture.componentRef.setInput('currentTimelineId', 'tl');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect((root.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true);
    const exportButton = [...root.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Exportar')!;
    expect(exportButton.disabled).toBe(true);
    [...root.querySelectorAll('button')].find((button) => button.textContent?.includes('Elegir carpeta'))!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(exportButton.disabled).toBe(false);
    exportButton.click();
    expect(exportJob).toHaveBeenCalledOnce();
    expect(exportJob.mock.calls[0][0].map((item: any) => item.timeline._id)).toEqual(['tl']);
    expect(exportJob.mock.calls[0][1].location.path).toBe('C:\\salida');
    expect(root.textContent).toContain('1 secuencia');
  });

  it('muestra estado y progreso de un trabajo terminado', () => {
    const values = new BehaviorSubject(ExportVideoLocalStorage.GetDefaultData());
    const job = { id: '1', name: 'Ataque', outputPath: 'C:\\salida\\Ataque.mp4', status: ExportStatus.Finished, progress: 1, detail: 'Listo', message: null, createdAt: 0, timelines: 1 };
    TestBed.configureTestingModule({ providers: [
      { provide: LocalStorageService, useValue: { exportVideo: { data$: values, data: values.value } } },
      { provide: ExportVideoService, useValue: { requestedTimelineIds: signal<readonly string[] | null>(null), jobs: signal([job]), plan: () => [] } },
      { provide: TimelineThumbnailService, useValue: { get: () => null } },
      { provide: FileDialogService, useValue: {} },
    ] });
    const fixture = TestBed.createComponent(ExportPanelComponent);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Ataque');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Abrir carpeta');
  });
});
