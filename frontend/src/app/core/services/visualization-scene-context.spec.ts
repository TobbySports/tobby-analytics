import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VisualizationsLocalStorage } from './local-storage/settings-local-storages';
import { LocalStorageService } from './local-storage/local-storage.service';
import { AnnotationEditorService } from './rendering/annotation-editor.service';
import { FileDialogService } from './file-dialog.service';
import { FieldTrackingService } from './field-tracking.service';
import { AutomatedTrackingDataService } from './automated-tracking-data.service';
import { VisualizationService } from './visualization.service';
import { TimelineService } from './organizer/timeline.service';

const tauri = vi.hoisted(() => ({ invoke: vi.fn(async (..._args: unknown[]) => ({ frames: 1 })) }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke, convertFileSrc: (path: string) => path }));

describe('contexto real del catálogo de visualizaciones', () => {
  let calibration: unknown;
  let tracking: unknown;
  let service: VisualizationService;
  let chosenJson: string | null;
  let updates: { previous: any[]; payloads: any[] }[];

  beforeEach(() => {
    calibration = null;
    tracking = null;
    chosenJson = null;
    updates = [];
    tauri.invoke.mockClear();
    const data = VisualizationsLocalStorage.GetDefaultData();
    TestBed.configureTestingModule({ providers: [
      VisualizationService,
      { provide: LocalStorageService, useValue: { ready$: of(true), visualizations: { data$: of(data) } } },
      { provide: AnnotationEditorService, useValue: { items: () => [], sequencePauses: () => [], create: () => ({ options: { timelineId: 't', workspaceId: 'w', mediaId: 'video-1' } }) } },
      { provide: FileDialogService, useValue: { showOpenDialog: async () => chosenJson } },
      { provide: TimelineService, useValue: { getItemFromDb: () => null, updateItems: (previous: any[], payloads: any[]) => updates.push({ previous, payloads }) } },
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

  it('no habilita visualizaciones de cancha fuera del tramo calibrado', () => {
    const target = { timeline: { medias: [{ id: 'video-1', video: { fromTime: 1000 } }] } } as any;
    calibration = { frameAt: (time: number) => time === 3000 ? { frame_index: 75 } : null };
    tracking = {};

    expect(service.sceneContext(target, 2000)).toEqual({ hasCalibration: true, hasTracking: true });
    expect(service.sceneContext(target, 2500)).toEqual({ hasCalibration: false, hasTracking: true });
  });

  it('«Distancia» y «Velocidad» se pueden poner sin cancha, pero avisan que todavía no miden', async () => {
    await service.builtinsReady;
    const target = { timeline: { medias: [{ id: 'video-1', video: { fromTime: 0 } }] } } as any;
    const measuring = service.builtins().filter((v) => ['Distancia', 'Velocidad'].includes(v.name));
    expect(measuring).toHaveLength(2);
    for (const { id } of measuring) {
      expect(service.unavailableReason(id, target, 0)).toBeNull();
      expect(service.measureNotice(id, target, 0)).toContain('cancha calibrada');
    }
    expect(service.measureNotice('builtin|ring-1', target, 0)).toBeNull();
    calibration = { frameAt: () => ({ frame_index: 0 }) };
    for (const { id } of measuring) expect(service.measureNotice(id, target, 0)).toBeNull();
  });

  it('actualiza los huecos de calibración al buscar en un clip sin releer las pausas en cada cuadro', () => {
    const frameTime = signal(0);
    const target = signal({ timeline: { medias: [{ id: 'video-1', video: { fromTime: 5000 } }] } } as any);
    const pauses = vi.spyOn(TestBed.inject(AnnotationEditorService), 'sequencePauses');
    calibration = { frameAt: (ms: number) => ms >= 5100 && ms <= 5500 ? {} : null };
    const scene = service.observeScene({ frameTime, target });
    expect(scene().hasCalibration).toBe(false);
    frameTime.set(100);
    const valid = scene();
    expect(valid.hasCalibration).toBe(true);
    frameTime.set(120);
    expect(scene()).toBe(valid);
    frameTime.set(720);
    expect(scene().hasCalibration).toBe(false);
    expect(pauses).toHaveBeenCalledTimes(1);
  });

  it('no inventa disponibilidad sin secuencia', () => {
    calibration = {};
    tracking = {};
    expect(service.sceneContext(null)).toEqual({ hasCalibration: false, hasTracking: false });
  });

  it('Superficie se puede usar con la cancha calibrada (como la referencia, pide 3D)', async () => {
    await service.builtinsReady;
    const target = { timeline: { medias: [{ id: 'video-1', video: { fromTime: 0 } }] } } as any;
    expect(service.unavailableReason('builtin|surface', target, 0)).not.toBeNull();
    calibration = { frameAt: () => ({ frame_index: 0 }) };
    expect(service.unavailableReason('builtin|surface', target, 0)).toBeNull();
  });

  it('al insertar Superficie en un video sin superficies pide el JSON y lo importa', async () => {
    await service.builtinsReady;
    calibration = { frameAt: () => ({ frame_index: 0 }) };
    const media = { id: 'video-1', video: { fps: 50, fromTime: 0 }, surfaces: [] };
    const target = { workspace: { id: 'w', folderPath: 'C:/proyecto' }, timeline: { _id: 't', medias: [media] } } as any;

    // Cancelar el diálogo no inserta nada.
    expect(await service.buildPresetInteractive('builtin|surface', target, 0, 16 / 9)).toEqual([]);
    expect(tauri.invoke).not.toHaveBeenCalled();

    chosenJson = 'C:/datos/presion.json';
    const documents = await service.buildPresetInteractive('builtin|surface', target, 0, 16 / 9);
    expect(documents.length).toBe(1);
    const [command, args] = tauri.invoke.mock.calls[0] as [string, { jsonPath: string; outputPath: string; targetFps: number }];
    expect(command).toBe('surface_import_json');
    expect(args.jsonPath).toBe('C:/datos/presion.json');
    expect(args.targetFps).toBe(50);
    expect(args.outputPath).toMatch(/^C:[\\/]proyecto[\\/]files[\\/]Superficie 1-video-1-.*\.srf$/);
    const surfaces = updates[0].payloads[0].medias[0].surfaces;
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]).toMatchObject({ name: 'Superficie 1', id: expect.stringMatching(/^surface\|/) });
    expect(args.outputPath.replace(/\\/g, '/')).toContain(surfaces[0].filePath.replace(/\\/g, '/'));
  });

  it('si el video ya tiene una superficie no vuelve a pedir el archivo', async () => {
    await service.builtinsReady;
    calibration = { frameAt: () => ({ frame_index: 0 }) };
    const media = { id: 'video-1', video: { fps: 50, fromTime: 0 }, surfaces: [{ id: 'surface|a', name: 'A', filePath: 'files/a.srf', dateUpdate: 1 }] };
    const target = { workspace: { id: 'w', folderPath: 'C:/proyecto' }, timeline: { _id: 't', medias: [media] } } as any;
    expect((await service.buildPresetInteractive('builtin|surface', target, 0, 16 / 9)).length).toBe(1);
    expect(tauri.invoke).not.toHaveBeenCalled();
  });

  it('«ID + Anillo»: la etiqueta muestra el nombre y sale a la medida del jugador, sea cual sea el zoom', async () => {
    await service.builtinsReady;
    const target = { workspace: { id: 'w' }, timeline: { _id: 't', medias: [{ id: 'video-1', video: { fps: 50, fromTime: 0 }, surfaces: [] }] } } as any;
    const insert = async (pixelsPerMeter: number) => {
      calibration = {
        file: { fieldLengthM: 105, videoWidth: 1280, videoHeight: 720 },
        frameAt: () => ({ frame_index: 0 }),
        unproject: (x: number, y: number) => ({ x: x / pixelsPerMeter, y: y / pixelsPerMeter }),
      };
      return (await service.buildPresetInteractive('builtin|id-ring-1', target, 0, 16 / 9)) as any[];
    };
    const [far, near] = [await insert(8), await insert(30)];
    const text = (docs: any[]) => docs.find((d) => d.innerType === 'text')!.options;
    const ring = (docs: any[]) => docs.find((d) => d.innerType === 'ring')!.options;
    expect(text(far).text.text).toBe('%name%');
    expect(text(near).fontSize.value).toBeCloseTo(text(far).fontSize.value, 9);
    expect(ring(near).radius.value).toBeCloseTo(ring(far).radius.value, 9);
  });
});
