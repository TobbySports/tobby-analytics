import { Component, TemplateRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FlexibleLayoutService } from '../../core/services/flexible-layout.service';
import { StudioState, studioModes } from '../../core/services/studio-state';
import { of } from 'rxjs';
import { MetaPlaybackService } from '../../core/services/playback/meta-playback.service';
import { StudioComponent } from './studio.component';
import { drawingIcons } from '../../shared/ui/icons';
import { VisualizationToolGroups } from '../../core/services/visualization.service';

@Component({
  imports: [StudioComponent],
  template: `
    <ng-template #video><canvas></canvas></ng-template>
    <ng-template #pad><input aria-label="Borrador"></ng-template>
    <app-studio [templates]="panels(video, pad)" />
  `,
})
class Host {
  panels(video: TemplateRef<unknown>, pad: TemplateRef<unknown>) {
    return new Map([['player', video], ['coding', pad]]);
  }
}

const playbacks = { provide: MetaPlaybackService, useValue: { getOrCreateFocusedPlaybackByType: () => ({ id: 'p', resolutionFactor$: of(1) }), getBridge: () => null } };

describe('Estudio', () => {
  beforeEach(() => localStorage.removeItem('tobby.studio.timeline.v2'));

  it('pliega cada panel sin desmontar el vídeo ni perder la edición', () => {
    const studio = new StudioState();
    studio.reveal('coding');
    TestBed.configureTestingModule({ providers: [playbacks, { provide: FlexibleLayoutService, useValue: { studio, title: (id: string) => id, focus: () => undefined } }] });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const canvas = root.querySelector('canvas');
    root.querySelector('input')!.value = 'Salida';
    for (const [selector, panel, shown] of [
      ['button[aria-label="Mostrar el proyecto"]', '[data-panel-id=organizer]', studio.project],
      ['button[aria-label="Mostrar propiedades y herramientas"]', 'aside.tools', studio.inspector],
      ['button.time', '[data-panel-id=timeline]', studio.timeline],
    ] as const) {
      for (const hidden of [true, false]) {
        if (hidden) shown.set(false);
        else root.querySelector<HTMLButtonElement>(selector)!.click();
        fixture.detectChanges();
        expect(root.querySelector<HTMLElement>(panel)!.hidden).toBe(hidden);
        expect(root.querySelector('canvas')).toBe(canvas);
        expect(root.querySelector('input')!.value).toBe('Salida');
      }
    }
  });

  it('amplía el vídeo y al volver deja los paneles que había', () => {
    const studio = new StudioState();
    studio.close('organizer');
    studio.toggleWide();
    expect([studio.project(), studio.inspector(), studio.timeline(), studio.wide()]).toEqual([false, false, false, true]);
    studio.toggleWide();
    expect([studio.project(), studio.inspector(), studio.timeline(), studio.wide()]).toEqual([false, true, true, false]);
  });

  it('recuerda el alto de la línea de tiempo dentro de sus límites', () => {
    const studio = new StudioState();
    studio.resizeTimeline(45);
    expect(new StudioState().timelineShare()).toBe(45);
    studio.resizeTimeline(99);
    expect(studio.timelineShare()).toBe(62);
    studio.resizeTimeline(1);
    expect(studio.timelineShare()).toBe(18);
    studio.resizeTimeline();
    expect(new StudioState().timelineShare()).toBeNull();
  });

  it('mantiene el lienzo y el borrador al alternar entre espacios', () => {
    const studio = new StudioState();
    TestBed.configureTestingModule({ providers: [playbacks, { provide: FlexibleLayoutService, useValue: { studio, title: (id: string) => id, focus: () => undefined } }] });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const player = root.querySelector('canvas');
    expect(player).toBeTruthy();
    expect(root.querySelector('[data-panel-id=player] nav')).toBeTruthy();
    expect(root.querySelector('tb-icon svg path')?.getAttribute('d')).toBeTruthy();
    expect(root.querySelector('tb-icon')?.getAttribute('aria-hidden')).toBe('true');
    for (const [index, label] of ['Codificación','En vivo','Exportar','Codificación'].entries()) {
      if (label === 'Exportar') studio.reveal('export');
      else Array.from(root.querySelectorAll('button')).find(b => b.textContent.trim() === label)!.click();
      fixture.detectChanges();
      expect(studio.mode().label).toBe(label);
      expect(root.querySelector('canvas')).toBe(player);
      const draft = root.querySelector('input')!;
      if (index === 0) draft.value = 'Presión';
      expect(draft.value).toBe('Presión');
    }
  });

  it('vuelve a abrir los paneles solicitados por otros módulos sin duplicarlos', () => {
    const studio = new StudioState();
    for (const mode of studioModes) {
      for (const id of mode.panels) {
        studio.reveal(id);
        studio.close(id);
        expect(studio.inspector()).toBe(false);
        studio.reveal(id);
        expect(studio.inspector()).toBe(true);
        expect(studio.mode()).toBe(mode);
        expect(studio.visited().filter(value => value === id)).toHaveLength(1);
      }
    }
    studio.close('timeline');
    expect(studio.timeline()).toBe(false);
    studio.reveal('timeline');
    expect(studio.timeline()).toBe(true);
  });

  it('muestra las propiedades tras insertar sin interrumpir otro panel ni abrir uno que se plegó', () => {
    const studio = new StudioState();
    studio.reveal('presets');
    studio.inspectInserted();
    expect(studio.active()).toBe('inspector');
    studio.reveal('coding');
    studio.inspectInserted();
    expect(studio.active()).toBe('coding');
    studio.reveal('presets');
    studio.close('presets');
    studio.inspectInserted();
    expect(studio.inspector()).toBe(false);
  });

  it('tiene un icono para cada herramienta de dibujo registrada', () => {
    for (const group of VisualizationToolGroups) {
      for (const tool of group.tools) expect(drawingIcons[tool]).toBeTruthy();
    }
  });
});
