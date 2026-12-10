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
    const validate = vi.fn(async () => []);
    const plan = vi.fn(() => [{ width: 640, height: 360, fps: 25 }]);
    TestBed.configureTestingModule({ providers: [
      { provide: LocalStorageService, useValue: { exportVideo: { data$: values, data: values.value, update } } },
      { provide: ExportVideoService, useValue: { requestedTimelineIds: signal<readonly string[] | null>(null), requestedEventItems: signal(null), jobs: signal([]), plan, validate, export: exportJob } },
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
    await fixture.whenStable();
    expect(validate).toHaveBeenCalledOnce();
    expect(exportJob).toHaveBeenCalledOnce();
    expect(exportJob.mock.calls[0][0].map((item: any) => item.timeline._id)).toEqual(['tl']);
    expect(exportJob.mock.calls[0][1].location.path).toBe('C:\\salida');
    expect(root.textContent).toContain('1 secuencia');
  });

  it('exporta solo los eventos pedidos desde la codificación (como Metrica), sin la secuencia abierta', async () => {
    const timeline = TimelineDatabase.GetDefaultDocument('tl', 'ws');
    timeline.name = 'Partido';
    timeline.end = 60_000;
    timeline.medias = [{ type: MediaType.Video, id: 'video', name: 'Partido', timelineId: 'tl', workspaceId: 'ws',
      video: { filePath: 'videos/partido.mp4', width: 640, height: 360, fps: 25, hasVideo: true, hasAudio: false } } as any];
    const event = (n: number, start: number, end: number) => ({ ...timeline, _id: `tl#evento-${n}`, name: `Gol - ${n}`, startOffset: start, endOffset: 60_000 - end });
    const workspace = { workspace: { id: 'ws', name: 'Prueba', folderPath: 'C:\\prueba' }, getAll: () => [timeline] };
    const values = new BehaviorSubject({ ...ExportVideoLocalStorage.GetDefaultData(), location: { path: 'C:\\salida' } });
    const exportJob = vi.fn();
    const requestedEventItems = signal<any>(null);
    TestBed.configureTestingModule({ providers: [
      { provide: LocalStorageService, useValue: { exportVideo: { data$: values, data: values.value, update: vi.fn() } } },
      { provide: ExportVideoService, useValue: { requestedTimelineIds: signal(null), requestedEventItems, jobs: signal([]), plan: () => [{ width: 640, height: 360, fps: 25 }], validate: vi.fn(async () => []), export: exportJob } },
      { provide: TimelineThumbnailService, useValue: { get: () => null } },
      { provide: FileDialogService, useValue: {} },
    ] });
    const fixture = TestBed.createComponent(ExportPanelComponent);
    fixture.componentRef.setInput('workspace', workspace);
    fixture.componentRef.setInput('currentTimelineId', 'tl');
    fixture.detectChanges();
    requestedEventItems.set({ title: 'Gol', items: [event(1, 6000, 8000), event(2, 20_000, 22_000)].map((t) => ({ workspace: workspace.workspace, timeline: t, sourceTimelineId: 'tl' })) });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Eventos de «Gol»');
    expect(requestedEventItems()).toBeNull();
    // Quitar el segundo y exportar: solo el primero, con su secuencia de origen para los dibujos.
    (root.querySelectorAll('fieldset')[0].querySelectorAll('input[type="checkbox"]')[1] as HTMLInputElement).click();
    fixture.detectChanges();
    [...root.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Exportar')!.click();
    await fixture.whenStable();
    expect(exportJob.mock.calls[0][0].map((item: any) => [item.timeline.name, item.sourceTimelineId])).toEqual([['Gol - 1', 'tl']]);
    expect(exportJob.mock.calls[0][2]).toBe('Gol');
  });

  it('muestra estado y progreso de un trabajo terminado', () => {
    const values = new BehaviorSubject(ExportVideoLocalStorage.GetDefaultData());
    const origin = { workspaceId: 'ws', timelineId: 'tl', name: 'Partido', start: 6000, end: 8000 };
    const job = { id: '1', name: 'Ataque', outputPath: 'C:\\salida\\Ataque.mp4', status: ExportStatus.Finished, progress: 1, detail: 'Listo', message: null, createdAt: 0, timelines: 1, origins: [origin] };
    const remove = vi.fn();
    TestBed.configureTestingModule({ providers: [
      { provide: LocalStorageService, useValue: { exportVideo: { data$: values, data: values.value } } },
      { provide: ExportVideoService, useValue: { requestedTimelineIds: signal<readonly string[] | null>(null), requestedEventItems: signal(null), jobs: signal([job]), plan: () => [], remove, openFolder: vi.fn(), clearFinished: vi.fn() } },
      { provide: TimelineThumbnailService, useValue: { get: () => null } },
      { provide: FileDialogService, useValue: {} },
    ] });
    const fixture = TestBed.createComponent(ExportPanelComponent);
    fixture.componentRef.setInput('workspace', { workspace: { id: 'ws' }, getAll: () => [] });
    const opened: unknown[] = [];
    fixture.componentInstance.openOrigin.subscribe((value) => opened.push(value));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Ataque');
    expect(root.textContent).toContain('Ir a Partido · 0:06–0:08');
    [...root.querySelectorAll('button')].find((button) => button.textContent?.includes('Ir a Partido'))!.click();
    expect(opened).toEqual([origin]);
    [...root.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Quitar')!.click();
    expect(remove).toHaveBeenCalledWith('1');
  });
});
