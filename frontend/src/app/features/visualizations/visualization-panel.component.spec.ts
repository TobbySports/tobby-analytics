import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingSessionService } from '../../core/services/rendering/drawing-session.service';
import { ShowcaseService } from '../../core/services/showcase.service';
import { VisualizationService } from '../../core/services/visualization.service';
import { VisualizationThumbnailService } from '../../core/services/visualization-thumbnail.service';
import { VisualizationPanelComponent } from './visualization-panel.component';

const preset = (id: string) => ({ id, name: id, groupId: null, items: [{ options: {} }] });

describe('panel de visualizaciones: teclas (como Metrica)', () => {
  const general = vi.fn();
  const listener = () => general();
  beforeEach(() => { general.mockClear(); document.addEventListener('keydown', listener); });
  afterEach(() => document.removeEventListener('keydown', listener));

  function setup() {
    const presets = signal([preset('presion'), preset('salida')]);
    const scene = signal({ hasCalibration: false, hasTracking: false });
    const visualizations = {
      observeScene: () => scene,
      builtins: signal([]), presets, groups: signal([]), favoriteIds: signal(new Set()), recentIds: signal<string[]>([]), showcaseIds: signal(new Set()),
      find: (id: string) => presets().find((v) => v.id === id), measureNotice: () => null, drawingToolFor: (): string | null => null,
      insertPresetInteractive: vi.fn(async (): Promise<string[]> => []), toggleFavorite: vi.fn(), exportPresets: vi.fn(async () => 2), importPresets: vi.fn(async () => 0),
    };
    const target = { workspace: { id: 'ws' }, timeline: { _id: 't', medias: [] } };
    TestBed.configureTestingModule({ providers: [
      { provide: VisualizationService, useValue: visualizations },
      { provide: DrawingSessionService, useValue: { target: () => target, currentTime: () => 1200, aspect: () => 16 / 9, selection: signal([]), select: vi.fn(), startPresetDrawing: vi.fn() } },
      { provide: ShowcaseService, useValue: {} },
      { provide: VisualizationThumbnailService, useValue: { images: signal(new Map()), prioritize: vi.fn() } },
    ] });
    const fixture = TestBed.createComponent(VisualizationPanelComponent);
    const root = fixture.nativeElement as HTMLElement;
    document.body.appendChild(root);
    fixture.detectChanges();
    const press = (from: string, key: string, init = {}) =>
      root.querySelector(from)!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
    return { fixture, root, press, visualizations, target };
  }

  it('encuentra Enlace + Anillo sin exigir el orden, los signos ni las tildes', () => {
    const { fixture, root, visualizations } = setup();
    visualizations.presets.set([preset('Enlace + Anillo 01'), preset('Anillo 01'), preset('Línea')]);
    fixture.detectChanges();
    const input = root.querySelector<HTMLInputElement>('.search')!;
    for (const [value, name] of [['anillo enlace', 'Enlace + Anillo 01'], ['LINEA', 'Línea']]) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect([...root.querySelectorAll('.name')].map(el => el.textContent)).toEqual([name]);
    }
    fixture.destroy();
  });

  it('abre Propiedades solo después de insertar, sin duplicar la petición ni cambiar de secuencia', async () => {
    const { fixture, root, visualizations, target } = setup();
    const session = TestBed.inject(DrawingSessionService);
    const inserted = vi.fn();
    fixture.componentInstance.inserted.subscribe(inserted);
    root.querySelector<HTMLButtonElement>('.thumb')!.click();
    fixture.detectChanges();
    const button = root.querySelector<HTMLButtonElement>('.insert')!;
    visualizations.insertPresetInteractive.mockResolvedValue(['ring']);
    button.click();
    button.click();
    await fixture.whenStable();
    expect(visualizations.insertPresetInteractive).toHaveBeenCalledTimes(1);
    expect(session.select).toHaveBeenCalledWith(['ring']);
    expect(inserted).toHaveBeenCalledTimes(1);
    button.click();
    target.timeline._id = 'cambio';
    await fixture.whenStable();
    expect(visualizations.insertPresetInteractive).toHaveBeenCalledTimes(2);
    expect(inserted).toHaveBeenCalledTimes(1);
    fixture.destroy();
  });

  it('no activa un preset mientras falten datos del campo o del jugador', () => {
    const { fixture, root, visualizations } = setup();
    const scene = visualizations.observeScene();
    const builtin = { ...preset('Tamaño de equipo'), builtin: true, requiresTracking: true };
    visualizations.presets.set([builtin]);
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('.thumb')!.click();
    fixture.detectChanges();
    const insert = root.querySelector<HTMLButtonElement>('.insert')!;
    expect(insert.disabled).toBe(true);
    expect(root.querySelector('.badge')?.textContent).toContain('Seguimiento');
    scene.set({ hasCalibration: true, hasTracking: false });
    fixture.detectChanges();
    expect(insert.disabled).toBe(true);
    scene.set({ hasCalibration: true, hasTracking: true });
    fixture.detectChanges();
    expect(insert.disabled).toBe(false);
    fixture.destroy();
  });

  it('activa un trazado sin insertar en el centro ni abrir aún sus propiedades', () => {
    const { fixture, root, visualizations } = setup();
    vi.spyOn(visualizations, 'drawingToolFor').mockReturnValue('arrow');
    const inserted = vi.fn();
    fixture.componentInstance.inserted.subscribe(inserted);
    root.querySelector<HTMLButtonElement>('.thumb')!.click();
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('.insert')!.click();
    expect(TestBed.inject(DrawingSessionService).startPresetDrawing).toHaveBeenCalledWith('presion', 'arrow');
    expect(visualizations.insertPresetInteractive).not.toHaveBeenCalled();
    expect(inserted).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('V añade y F marca el favorito de la elegida, sin que llegue la F de pantalla completa', () => {
    const { fixture, root, press, visualizations, target } = setup();
    press('.thumb', 'v');
    press('.thumb', 'f');
    // Sin elegir ninguna no hacen nada: la tecla sigue su camino.
    expect(general).toHaveBeenCalledTimes(2);
    (root.querySelectorAll('.thumb')[1] as HTMLButtonElement).click();
    fixture.detectChanges();
    press('.thumb', 'v');
    press('.thumb', 'f');
    expect(visualizations.insertPresetInteractive).toHaveBeenCalledExactlyOnceWith('salida', target, 1200, 16 / 9);
    expect(visualizations.toggleFavorite).toHaveBeenCalledExactlyOnceWith('salida');
    expect(general).toHaveBeenCalledTimes(2);
    // Escribiendo en el buscador son letras.
    press('.search', 'v');
    press('.search', 'f');
    expect(visualizations.insertPresetInteractive).toHaveBeenCalledTimes(1);
    fixture.destroy();
  });

  it('Ctrl+Mayús+N lleva al nombre del grupo nuevo, I importa y E exporta', () => {
    const { fixture, root, press, visualizations } = setup();
    const files = root.querySelector('details') as HTMLDetailsElement;
    expect(files.open).toBe(false);
    press('.thumb', 'N', { ctrlKey: true, shiftKey: true });
    expect(files.open).toBe(true);
    expect(document.activeElement).toBe(root.querySelector('[name="groupName"]'));
    press('.thumb', 'I', { ctrlKey: true, shiftKey: true });
    press('.thumb', 'E', { ctrlKey: true, shiftKey: true });
    expect(visualizations.importPresets).toHaveBeenCalledTimes(1);
    expect(visualizations.exportPresets).toHaveBeenCalledExactlyOnceWith(null);
    expect(general).not.toHaveBeenCalled();
    fixture.destroy();
  });
});
