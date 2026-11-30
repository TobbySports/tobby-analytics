import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VisualizationsLocalStorage } from './local-storage/settings-local-storages';
import { LocalStorageService } from './local-storage/local-storage.service';
import { AnnotationEditorService } from './rendering/annotation-editor.service';
import { FileDialogService } from './file-dialog.service';
import { FieldTrackingService } from './field-tracking.service';
import { AutomatedTrackingDataService } from './automated-tracking-data.service';
import { VisualizationService } from './visualization.service';

describe('contexto real del catálogo de visualizaciones', () => {
  let calibration: unknown;
  let tracking: unknown;
  let service: VisualizationService;

  beforeEach(() => {
    calibration = null;
    tracking = null;
    const data = VisualizationsLocalStorage.GetDefaultData();
    TestBed.configureTestingModule({ providers: [
      VisualizationService,
      { provide: LocalStorageService, useValue: { ready$: of(true), visualizations: { data$: of(data) } } },
      { provide: AnnotationEditorService, useValue: {} },
      { provide: FileDialogService, useValue: {} },
      { provide: FieldTrackingService, useValue: { player: () => calibration } },
      { provide: AutomatedTrackingDataService, useValue: { result: () => tracking } },
    ] });
    service = TestBed.inject(VisualizationService);
  });

  afterEach(async () => { await service.builtinsReady; });

  it('solo habilita cancha y seguimiento cuando el primer video tiene los datos cargados', () => {
    const target = { timeline: { medias: [{ id: 'video-1' }] } } as any;
    expect(service.sceneContext(target)).toEqual({ hasCalibration: false, hasTracking: false });
    calibration = {};
    expect(service.sceneContext(target)).toEqual({ hasCalibration: true, hasTracking: false });
    tracking = {};
    expect(service.sceneContext(target)).toEqual({ hasCalibration: true, hasTracking: true });
  });

  it('no inventa disponibilidad sin secuencia', () => {
    calibration = {};
    tracking = {};
    expect(service.sceneContext(null)).toEqual({ hasCalibration: false, hasTracking: false });
  });
});
