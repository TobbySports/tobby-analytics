import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AutomatedTrackingDataService } from './automated-tracking-data.service';
import { FieldTrackingService } from './field-tracking.service';
import { LocalFieldCalibrationQueue } from './rendering/binary-data/local-field-calibration-queue.class';
import type { WorkspaceTimeline } from './organizer/organizer-bridges';
import { SlideRenderer } from './rendering/media/image.renderers';
import { RenderEngine, type GpuRenderer } from './rendering/render-engine';
import { RendererAnimationEngine } from './rendering/animations/renderer-animation-engine';
import { RenderingCanvasType } from './rendering/rendering.model';
import { createSlideOptions } from '../factories/rendering/slide-options.factory';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
const target = { workspace: { id: 'audit', folderPath: 'audit' }, timeline: { medias: [{ id: 'm', video: { filePath: 'video.mp4' } }] } } as unknown as WorkspaceTimeline;
const tracking = JSON.stringify({ version: 1, segmentStartMs: 0, tracks: { fps: 25, width: 1280, height: 720, stats: {}, tracks: [{ id: 1, role: 'team0', review: [], frames: [{ frame: 0, bbox: { x1: 10, y1: 20, x2: 30, y2: 50 }, interpolated: false }] }] } });

describe('Auditoría de borrado de análisis', () => {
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

describe('Auditoría de imagen ausente', () => {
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
