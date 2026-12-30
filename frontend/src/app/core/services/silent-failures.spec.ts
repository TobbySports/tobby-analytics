import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AutomatedTrackingDataService } from './automated-tracking-data.service';
import { FieldTrackingService } from './field-tracking.service';
import { LocalFieldCalibrationQueue } from './rendering/binary-data/local-field-calibration-queue.class';
import { NotificationsCenterService } from './notifications-center.service';
import type { WorkspaceTimeline } from './organizer/organizer-bridges';
import { SlideRenderer } from './rendering/media/image.renderers';
import { RenderEngine, type GpuRenderer } from './rendering/render-engine';
import { RendererAnimationEngine } from './rendering/animations/renderer-animation-engine';
import { RenderingCanvasType } from './rendering/rendering.model';
import { ImageLoads } from './rendering/media/image-loading';
import { imagePathsOf, requireImages } from './export/export-frame-renderer';
import { requireAnalysis } from './export/required-analysis';
import { worthRetrying } from './export/export-video.service';
import type { AnnotationDocument } from './database/annotation-database';
import { createSlideOptions } from '../factories/rendering/slide-options.factory';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
const target = { workspace: { id: 'audit', folderPath: 'audit' }, timeline: { medias: [{ id: 'm', video: { filePath: 'video.mp4' } }] } } as unknown as WorkspaceTimeline;
const tracking = JSON.stringify({ version: 1, segmentStartMs: 0, tracks: { fps: 25, width: 1280, height: 720, stats: {}, tracks: [{ id: 1, role: 'team0', review: [], frames: [{ frame: 0, bbox: { x1: 10, y1: 20, x2: 30, y2: 50 }, interpolated: false }] }] } });

describe('Borrar la calibración o los jugadores', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: LocalFieldCalibrationQueue, useValue: { resume: async () => null, job: () => null } }] });
  });
  it('borrar calibración informa si el disco rechaza el borrado', async () => {
    vi.mocked(invoke).mockRejectedValue(new Error('Access denied'));
    await expect(TestBed.inject(FieldTrackingService).remove(target)).rejects.toThrow('Access denied');
  });
  it('borrar jugadores informa si el disco rechaza el borrado', async () => {
    vi.mocked(invoke).mockRejectedValue(new Error('Access denied'));
    await expect(TestBed.inject(AutomatedTrackingDataService).remove(target)).rejects.toThrow('Access denied');
  });
  it('borrar jugadores elimina el tramo pendiente para que no reaparezca al cargar', async () => {
    const service = TestBed.inject(AutomatedTrackingDataService);
    const media = target.timeline.medias[0];
    const main = service.trackingPath(target, media);
    const segment = service.segmentPath(target, media);
    const files = new Map([[main, tracking], [segment, tracking]]);
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const { path, content } = (args ?? {}) as { path: string; content: string };
      if (command === 'path_exists') return files.has(path);
      if (command === 'read_text_file') return files.get(path);
      if (command === 'write_text_file') files.set(path, content);
      if (command === 'remove_path') files.delete(path);
      return null;
    });
    await service.remove(target);
    expect(files.has(main)).toBe(false);
    await service.load(target);
    expect(files.has(main)).toBe(false);
    expect(service.result('m')).toBeNull();
  });
  it('si el resultado no se puede borrar, los jugadores siguen en pantalla', async () => {
    const service = TestBed.inject(AutomatedTrackingDataService);
    const main = service.trackingPath(target, target.timeline.medias[0]);
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const { path } = (args ?? {}) as { path: string };
      if (command === 'path_exists') return path === main;
      if (command === 'read_text_file') return tracking;
      if (command === 'remove_path' && path === main) throw 'Acceso denegado. (os error 5)';
      return null;
    });
    await service.load(target);
    await expect(service.remove(target)).rejects.toThrow('No se pudieron borrar los jugadores');
    expect(service.result('m')).not.toBeNull();
  });
  it('borrar mientras se suma un tramo espera a que termine y lo borra también', async () => {
    const service = TestBed.inject(AutomatedTrackingDataService);
    const media = target.timeline.medias[0];
    const main = service.trackingPath(target, media);
    const segment = service.segmentPath(target, media);
    const files = new Map([[main, tracking], [segment, tracking]]);
    let write!: () => void;
    let writing = false;
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const { path, content } = (args ?? {}) as { path: string; content: string };
      if (command === 'path_exists') return files.has(path);
      if (command === 'read_text_file') return files.get(path);
      if (command === 'write_text_file') { writing = true; await new Promise<void>((done) => { write = done; }); files.set(path, content); }
      if (command === 'remove_path') files.delete(path);
      return null;
    });
    const loading = service.load(target);
    await vi.waitFor(() => expect(writing).toBe(true));
    const removing = service.remove(target);
    write();
    await Promise.all([loading, removing]);
    expect([...files.keys()]).toEqual([]);
    expect(service.result('m')).toBeNull();
  });
  it('una lectura de jugadores pendiente no repone lo eliminado', async () => {
    const service = TestBed.inject(AutomatedTrackingDataService);
    const main = service.trackingPath(target, target.timeline.medias[0]);
    let resolve!: (value: string) => void;
    let reading = false;
    let exists = true;
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const { path } = (args ?? {}) as { path: string };
      if (command === 'path_exists') return path === main && exists;
      if (command === 'remove_path' && path === main) exists = false;
      if (command === 'read_text_file' && path === main) {
        reading = true;
        return new Promise<string>(done => { resolve = done; });
      }
      return null;
    });
    const pending = service.load(target);
    await vi.waitFor(() => expect(reading).toBe(true));
    await service.remove(target);
    resolve(tracking); await pending;
    expect(service.result('m')).toBeNull();
  });
});

describe('Lo que se guarda a medias se dice', () => {
  it('una detección que no se pudo guardar', async () => {
    const service = TestBed.inject(AutomatedTrackingDataService);
    const detected = service.detectedPath(target, target.timeline.medias[0]);
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === 'path_exists') return (args as { path: string }).path === detected;
      if (command === 'read_text_file') return tracking;
      if (command === 'write_text_file') throw 'No hay espacio en el disco';
      return null;
    });
    await service.load(target);
    expect(service.job('m')).toMatchObject({ status: 'error', message: expect.stringContaining('No hay espacio en el disco') });
  });

  it('una corrección de la cancha que no se pudo extender al clip', async () => {
    const file = { version: 1, videoPath: 'video.mp4', videoWidth: 1280, videoHeight: 720, fps: 25, startMs: 0, endMs: 1000, fieldLengthM: 105, fieldWidthM: 68, frames: [], scenes: [] };
    let job: unknown = null;
    const clip = { ...target, timeline: { start: 0, end: 1000, medias: [{ ...target.timeline.medias[0], field: {} }] } } as unknown as WorkspaceTimeline;
    TestBed.configureTestingModule({ providers: [{ provide: LocalFieldCalibrationQueue, useValue: {
      resume: async () => null, job: () => job, read: async () => file,
      saveManual: async () => ({ state: 'confirmed' }),
      start: async () => { job = { status: 'error', message: 'el modelo está dañado' }; return job; },
    } }] });
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === 'field_calibration_repropagate') throw 'sin movimientos guardados';
      return command === 'path_exists' && String((args as { path: string }).path).endsWith('.cancha.json');
    });
    const notify = vi.spyOn(TestBed.inject(NotificationsCenterService), 'addNotification');
    const service = TestBed.inject(FieldTrackingService);
    await service.load(clip);
    await service.saveManualAt(clip, { index: 0, timeMs: 0 }, []);
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    expect(notify.mock.calls[0][0].description).toEqual([expect.stringContaining('el modelo está dañado')]);
  });

  it('una imagen que no carga, una vez por imagen', async () => {
    const failed = vi.fn();
    const loads = new ImageLoads(failed);
    const fail = () => loads.track('logo.png', async () => { throw new Error('404'); }).catch(() => undefined);
    await fail();
    await fail();
    expect(failed.mock.calls).toEqual([['logo.png']]);
    await loads.track('logo.png', async () => 1);
    await fail();
    expect(failed).toHaveBeenCalledTimes(2);
  });
});

describe('Una imagen que no carga', () => {
  it('una diapositiva con imagen fallida no debe declarar los recursos listos para exportar', async () => {
    const gpu = { setPixelRatio() {}, setSize() {}, setViewport() {}, getRenderTarget: () => null, setRenderTarget() {}, setClearAlpha() {}, clear() {}, clearDepth() {}, render() {}, dispose() {} } as unknown as GpuRenderer;
    const engine = new RenderEngine({ gpuRendererFactory: () => gpu });
    engine.setup({ width: 1280, height: 720 } as HTMLCanvasElement);
    const media = { id: 'm' } as any;
    const options = createSlideOptions({}, media, 's', null);
    options.image.path = 'ausente.png';
    const renderer = new SlideRenderer({ renderEngine: engine, animationEngine: new RendererAnimationEngine(), canvasType: RenderingCanvasType.Annotation, allowEdition: false, timeCode: null, getMedia: () => null, loadImageTexture: async () => { throw new Error('Archivo ausente'); } }, 's', options);
    await renderer.setImagePath('ausente.png');
    expect(renderer.image.mesh.visible).toBe(false);
    expect(renderer.areResourcesReady).toBe(false);
  });
});

describe('Exportar con una imagen que falta', () => {
  const item = (id: string, path: string, extra: object = {}) => ({ _id: id, parentId: null, options: { isVisible: { checked: true }, image: { path } }, ...extra }) as unknown as AnnotationDocument;
  const broken = async (path: string) => { const loads = new ImageLoads(); await loads.track(path, async () => { throw new Error('404'); }).catch(() => null); return loads; };

  it('falla y dice cuál es', async () => {
    await expect(requireImages(await broken('C:\\logos\\club.png'), imagePathsOf([item('a', 'C:\\logos\\club.png')]), () => false)).rejects.toThrow('«club.png»');
  });
  it('no la detiene la de un dibujo oculto, ni la de un grupo oculto', async () => {
    const hidden = { isVisible: { checked: false } };
    const items = [item('a', 'x.png', { options: { ...hidden, image: { path: 'x.png' } } }), item('g', '', { options: hidden }), item('b', 'x.png', { parentId: 'g' })];
    await expect(requireImages(await broken('x.png'), imagePathsOf(items), () => false)).resolves.toBeUndefined();
  });
  it('si después carga, ya no cuenta como fallida', async () => {
    const loads = await broken('x.png');
    await loads.track('x.png', async () => 'textura');
    expect(loads.settled).toBe(true);
  });
  it('una que nunca termina también detiene la exportación', async () => {
    const loads = new ImageLoads();
    void loads.track('x.png', () => new Promise(() => {}));
    await expect(requireImages(loads, new Set(['x.png']), () => false, 20)).rejects.toThrow('«x.png»');
  });
  it('no se repite con otro motor', () => {
    expect(worthRetrying('Error: No se pudo cargar la imagen «x.png» de un dibujo. Quita ese dibujo, y exporta otra vez.', { fast: true, hardware: true }, { fast: false, hardware: true })).toBe(false);
  });
});

describe('Exportar con el archivo de jugadores o de cancha dañado', () => {
  const broken = () => Promise.reject(new SyntaxError('Unexpected end of JSON input'));
  const ring = (options: object = {}) => ({ _id: 'a', parentId: null, name: 'Anillo', options: { isVisible: { checked: true }, trackIds: { values: ['7'] }, ...options } }) as unknown as AnnotationDocument;
  const zone = { _id: 'z', parentId: null, name: 'Zona 14', options: { is3d: { checked: true } } } as unknown as AnnotationDocument;

  it('falla y nombra los dibujos que faltarían, sin repetir con otro motor', async () => {
    const error = await requireAnalysis(broken, [ring(), zone], 'players', 'Gol').catch((e: Error) => e.message);
    expect(error).toContain('los jugadores de «Gol» y no se verían: «Anillo».');
    expect(worthRetrying(`Error: ${error}`, { fast: true, hardware: true }, { fast: false, hardware: true })).toBe(false);
    await expect(requireAnalysis(broken, [ring(), zone], 'field', 'Gol')).rejects.toThrow('«Zona 14»');
  });
  it('si ningún dibujo visible lo necesita, exporta', async () => {
    await expect(requireAnalysis(broken, [zone, ring({ isVisible: { checked: false } })], 'players', 'Gol')).resolves.toBeUndefined();
  });
  it('un clip que nunca se analizó no es un error', async () => {
    await expect(requireAnalysis(async () => null, [ring()], 'players', 'Gol')).resolves.toBeUndefined();
  });
});
