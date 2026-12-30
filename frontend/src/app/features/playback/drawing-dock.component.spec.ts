import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, of } from 'rxjs';
import { DatabaseService } from '../../core/services/database/database-service/database.service';
import { LocalStorageService } from '../../core/services/local-storage/local-storage.service';
import { VisualizationsLocalStorage } from '../../core/services/local-storage/settings-local-storages';
import { DefaultColors, DrawingTrayService } from '../../core/services/rendering/drawing-tray.service';
import { VisualizationToolGroups } from '../../core/services/visualization.service';
import { DrawingDockComponent, fraction } from './drawing-dock.component';

describe('Barra flotante', () => {
  function setup() {
    localStorage.clear();
    const visualizations = { data$: new BehaviorSubject(VisualizationsLocalStorage.GetDefaultData()), update: () => true };
    TestBed.configureTestingModule({ providers: [
      { provide: DatabaseService, useValue: { get: () => null } },
      { provide: LocalStorageService, useValue: { ready$: of(true), visualizations, flexibleLayout: { data$: of(null), update: () => true } } },
    ] });
    const fixture = TestBed.createComponent(DrawingDockComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const click = (label: string) => {
      root.querySelector<HTMLButtonElement>(`.dock [aria-label="${label}"]`)!.click();
      TestBed.tick();
      fixture.detectChanges();
    };
    return { fixture, dock: fixture.componentInstance, tray: TestBed.inject(DrawingTrayService), root, click };
  }

  it('lleva las herramientas del diseño y conserva las demás en «Más»', () => {
    const { fixture, dock, root } = setup();
    for (const label of ['Deshacer', 'Rehacer', 'Lazo', 'Lápiz', 'Resaltador', 'Borrador', 'Puntero láser']) expect(root.querySelector(`.dock [aria-label="${label}"]`), label).toBeTruthy();
    expect(root.querySelectorAll('.dock .family').length).toBe(4);
    const tools = VisualizationToolGroups.flatMap((group) => group.tools);
    expect(root.querySelectorAll('.palette .row').length).toBe(tools.length);
    dock.pin(tools[0]);
    fixture.detectChanges();
    const chosen: unknown[] = [];
    dock.choose.subscribe((tool) => chosen.push(tool));
    root.querySelector<HTMLButtonElement>('.dock .split ~ .family ~ .tool')!.click();
    expect(chosen).toEqual([tools[0]]);
  });

  it('repetir el botón encendido, o Escape, vuelve a seleccionar y mover', () => {
    const { tray, root, click } = setup();
    click('Lápiz');
    expect(tray.active()).toBe('pen');
    expect(root.querySelector('.dock .tool[aria-pressed=true]')?.getAttribute('aria-label')).toBe('Lápiz');
    click('Lápiz');
    expect(tray.active()).toBeNull();
    click('Borrador');
    expect(tray.active()).toBe('eraser');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(tray.active()).toBeNull();
  });

  it('cambia el tono de un color, añade otro, lo quita y vuelve a los originales', () => {
    const { tray } = setup();
    tray.tuneColor(0, '#FF0000', true);
    expect([tray.colors()[0], tray.color()]).toEqual(['#ff0000', '#ff0000']);
    tray.addColor('#123456');
    expect([tray.colors().length, tray.color()]).toEqual([DefaultColors.length + 1, '#123456']);
    tray.removeColor('#123456');
    expect([tray.colors().length, tray.color()]).toEqual([DefaultColors.length, '#ff0000']);
    tray.resetColors();
    expect(tray.colors()).toEqual(DefaultColors);
  });

  it('se pliega desde «Más» y se vuelve a abrir', () => {
    const { fixture, root, click } = setup();
    // jsdom no trae los menús emergentes del navegador.
    const hide = vi.fn();
    root.querySelector<HTMLElement>('.palette')!.hidePopover = hide;
    [...root.querySelectorAll<HTMLButtonElement>('.palette button')].find((button) => button.textContent?.trim() === 'Plegar')!.click();
    fixture.detectChanges();
    expect(hide).toHaveBeenCalled();
    expect(root.querySelector('.dock .family')).toBeNull();
    click('Mostrar herramientas');
    expect(root.querySelectorAll('.dock .family').length).toBe(4);
  });

  it('arrastra solo con el puntero capturado y al soltar deja de mover sin dibujar', () => {
    const { fixture, dock, root } = setup();
    const bar = root.querySelector<HTMLElement>('.dock')!;
    const handle = root.querySelector<HTMLElement>('.handle')!;
    const calls: number[] = [];
    handle.setPointerCapture = id => calls.push(id);
    bar.getBoundingClientRect = () => new DOMRect(100, 200, 300, 44);
    bar.parentElement!.getBoundingClientRect = () => new DOMRect(30, 40, 700, 450);
    Object.defineProperties(bar, {offsetWidth: {value: 300}, offsetHeight: {value: 44}});
    let drawings = 0;
    dock.choose.subscribe(() => drawings++);
    const pointer = (type: string, pointerId: number, xy: number) => {
      handle.dispatchEvent(new PointerEvent(type, {pointerId, clientX: xy, clientY: xy, button: 0}));
      fixture.detectChanges();
    };
    pointer('pointerdown', 4, 200);
    expect(calls).toEqual([4]);
    pointer('pointermove', 5, 900);
    expect(dock.pos()).toEqual({x: 0.5, y: 0});
    pointer('pointermove', 4, 900);
    expect(dock.pos()).toEqual({x: 1, y: 1});
    pointer('pointermove', 4, -20);
    expect(dock.pos()).toEqual({x: 0, y: 0});
    pointer('lostpointercapture', 4, -20);
    pointer('pointermove', 4, 900);
    expect(dock.pos()).toEqual({x: 0, y: 0});
    expect(drawings).toBe(0);
  });

  it('limita la posición en ambos ejes aunque no quede espacio', () => {
    expect([-5, 25, 110].map(x => fraction(x, 100))).toEqual([0, 0.25, 1]);
    expect(fraction(30, 0)).toBe(0.5);
  });
});
