import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { describe, expect, it, vi } from 'vitest';
import { ContextMenuService } from '../../services/context-menu.service';
import { LaneColumnWidth, TimelineComponent, type TimelineIntervalEdit, type TimelineItem, type TimelineMenuEvent, type TimelineStrip, type TimelineTrackEvent, type TimelineTrackHead } from './timeline.component';

@Component({
  imports: [TimelineComponent],
  template: `<app-timeline [items]="items()" [showTrackTabs]="tabs()" [start]="0" [end]="10000" [time]="2000" (seek)="seeks.push($event)" (edit)="edits.push($event)" />`,
})
class Host {
  readonly items = signal<readonly TimelineItem[]>([{ id: 'event-1', kind: 'event', label: 'Pase', start: 1000, end: 3000, color: '#08788a' }]);
  readonly tabs = signal(false);
  seeks: number[] = [];
  edits: TimelineIntervalEdit[] = [];
}

function pointer(type: string, x: number): Event {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  return event;
}

const TrackLabels = { video: 'Vídeo', event: 'Eventos', drawing: 'Dibujos', field: 'Calibración', players: 'Jugadores' };
const head = (id: keyof typeof TrackLabels, extra: Partial<TimelineTrackHead> = {}): TimelineTrackHead =>
  ({ id, label: TrackLabels[id], visible: true, locked: false, eye: 'la pista', lock: 'la pista', ...extra });

describe('línea de tiempo', () => {
  it('muestra el intervalo, mueve la aguja y guarda el arrastre una sola vez al soltar', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const host = fixture.componentInstance;
    const root = fixture.nativeElement as HTMLElement;
    const bar = root.querySelector('.bar') as HTMLElement;
    bar.setPointerCapture = vi.fn();
    expect((bar.style.left)).toBe('24px');
    expect(bar.style.width).toBe('48px');
    bar.dispatchEvent(pointer('pointerdown', 100));
    bar.dispatchEvent(pointer('pointermove', 124));
    fixture.detectChanges();
    expect(bar.style.left).toBe('48px');
    expect(host.edits).toHaveLength(0);
    bar.dispatchEvent(pointer('pointerup', 124));
    expect(host.edits).toMatchObject([{ start: 2000, end: 4000 }]);
    const ruler = root.querySelector('.ruler') as HTMLElement;
    vi.spyOn(ruler, 'getBoundingClientRect').mockReturnValue({ left: 0 } as DOMRect);
    ruler.dispatchEvent(pointer('pointerdown', 48));
    expect(host.seeks).toEqual([2000]);
  });

  it('recorta un borde sin invertir el intervalo y respeta el bloqueo', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const host = fixture.componentInstance;
    const root = fixture.nativeElement as HTMLElement;
    const bar = root.querySelector('.bar') as HTMLElement;
    bar.setPointerCapture = vi.fn();
    const end = bar.querySelectorAll('.handle')[1] as HTMLElement;
    end.dispatchEvent(pointer('pointerdown', 100));
    bar.dispatchEvent(pointer('pointermove', 1000));
    bar.dispatchEvent(pointer('pointerup', 1000));
    expect(host.edits).toMatchObject([{ start: 1000, end: 10000 }]);
    host.items.set([{ ...host.items()[0], locked: true }]);
    fixture.detectChanges();
    bar.dispatchEvent(pointer('pointerdown', 100));
    bar.dispatchEvent(pointer('pointermove', 124));
    bar.dispatchEvent(pointer('pointerup', 124));
    expect(host.edits).toHaveLength(1);
  });

  it('arrastrar algo bloqueado no lo mueve, pero lo dice una vez; un clic no dice nada', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.items.update(([item]) => [{ ...item, locked: true }]);
    fixture.detectChanges();
    const timeline = fixture.debugElement.query(By.directive(TimelineComponent)).componentInstance as TimelineComponent;
    const tried: string[] = [];
    timeline.lockedDrag.subscribe((item) => tried.push(item.id));
    const bar = (fixture.nativeElement as HTMLElement).querySelector('.bar') as HTMLElement;
    bar.dispatchEvent(pointer('pointerdown', 100));
    bar.dispatchEvent(pointer('pointerup', 100));
    bar.dispatchEvent(pointer('pointermove', 200));
    expect(tried).toEqual([]);
    bar.dispatchEvent(pointer('pointerdown', 100));
    for (const x of [102, 120, 160]) bar.dispatchEvent(pointer('pointermove', x));
    bar.dispatchEvent(pointer('pointerup', 160));
    expect(tried).toEqual(['event-1']);
    expect(fixture.componentInstance.edits).toEqual([]);
  });

  it('mantiene pocos carriles en el DOM con muchos eventos', () => {
    const fixture = TestBed.createComponent(Host);
    const host = fixture.componentInstance;
    host.items.set(Array.from({ length: 2000 }, (_, index) => ({
      id: `event-${index}`, kind: 'event' as const, label: `Evento ${index}`,
      start: index, end: index + 1000, color: '#08788a',
    })));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('.lane').length).toBeLessThan(20);
    const viewport = root.querySelector('.viewport') as HTMLElement;
    viewport.scrollTop = 32 * 500;
    viewport.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    expect(root.querySelectorAll('.lane').length).toBeLessThan(20);
    expect(parseInt((root.querySelector('.lane') as HTMLElement).style.top, 10)).toBeGreaterThan(15_000);
  });

  it('la fila del video es sólo la barra con el nombre (sin miniaturas ni onda)', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('showMedia', true);
    fixture.componentRef.setInput('mediaLabel', 'PSG v BARCELONA');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.media-bar')?.textContent?.trim()).toBe('PSG v BARCELONA');
    expect(root.querySelectorAll('.media img, .waveform')).toHaveLength(0);
  });

  it('en «Pistas» van juntos eventos y dibujos, con las pausas sobre el vídeo; en «Códigos», una fila por código', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('end', 10_000);
    fixture.componentRef.setInput('showMedia', true);
    fixture.componentRef.setInput('tracks', [head('video'), head('event'), head('drawing')]);
    fixture.componentRef.setInput('lanes', [{ id: 'c-pase', label: 'Pase', color: '#08788a' }]);
    fixture.componentRef.setInput('items', [
      { id: 'draw-1', kind: 'drawing', label: 'Flecha', start: 1000, end: 6000, color: '#663399' },
      { id: 'pause-1', kind: 'pause', label: 'Pausa', start: 4000, end: 5000, color: '#c97a1e', locked: true },
      { id: 'event-1', kind: 'event', label: '1', name: 'Pase', laneId: 'c-pase', start: 1000, end: 6000, color: '#08788a' },
    ]);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const texts = (selector: string) => [...root.querySelectorAll(selector)].map(el => el.textContent?.trim());
    const tabs = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map(t => [t.textContent?.trim(), t.getAttribute('aria-selected')])).toEqual([['Pistas', 'true'], ['Dibujos', 'false'], ['Códigos', 'false']]);
    expect(texts('tb-track-head .name')).toEqual(['Vídeo', 'Eventos', 'Dibujos']);
    expect(texts('.media .pause')).toEqual(['Pausa']);
    expect(texts('.bar-label')).toEqual(['Pase', 'Flecha']);
    tabs[2].click();
    fixture.detectChanges();
    expect(texts('.lane-name')).toEqual(['Pase']);
    // En la fila de su código, el evento lleva su número.
    expect(texts('.bar-label')).toEqual(['1']);
  });

  it('dice que en el tramo a la vista no hay dibujos y lleva la aguja al siguiente', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('end', 6_000_000);
    fixture.componentRef.setInput('showMedia', true);
    fixture.componentRef.setInput('tracks', [head('video'), head('drawing')]);
    fixture.componentRef.setInput('items', [{ id: 'd', kind: 'drawing', label: 'Flecha', start: 1_348_720, end: 1_353_720, color: '#663399' }]);
    const seeks: number[] = [];
    fixture.componentInstance.seek.subscribe(time => seeks.push(time));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('tb-timeline-gap')?.textContent).toContain('Sin dibujos en este tramo');
    root.querySelector<HTMLButtonElement>('tb-timeline-gap button')!.click();
    root.querySelector<HTMLButtonElement>('[aria-label="Dibujo siguiente"]')!.click();
    expect(seeks).toEqual([1_348_720, 1_348_720]);
    expect(root.querySelector<HTMLButtonElement>('[aria-label="Dibujo anterior"]')!.disabled).toBe(true);
  });

  it('el ojo, el candado y los tres puntos de cada pista piden su acción', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('tracks', [head('event'), head('drawing', { visible: false, locked: true })]);
    fixture.componentRef.setInput('items', [{ id: 'e', kind: 'event', label: 'Pase', start: 0, end: 1000, color: '#08788a' }]);
    const acts: TimelineTrackEvent[] = [];
    fixture.componentInstance.trackAct.subscribe((act) => acts.push(act));
    fixture.detectChanges();
    const drawing = (fixture.nativeElement as HTMLElement).querySelectorAll('tb-track-head')[1];
    drawing.querySelectorAll('button').forEach((button) => button.click());
    expect(acts.map(({ id, action }) => [id, action])).toEqual([['drawing', 'eye'], ['drawing', 'lock'], ['drawing', 'menu']]);
  });

  it('lo que está en marcha o falló sale en la cabecera y abre su menú', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('chips', [
      { id: 'live', label: 'En vivo', badge: '● Grabando' },
      { id: 'export', label: 'Exportación', badge: 'Error', error: true },
    ]);
    const opened: string[] = [];
    fixture.componentInstance.chipMenu.subscribe(({ id }) => opened.push(id));
    fixture.detectChanges();
    const chips = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.chips button')];
    expect(chips.map((chip) => chip.textContent?.trim().replace(/\s+/g, ' '))).toEqual(['En vivo ● Grabando', 'Exportación Error']);
    expect(chips.map((chip) => chip.classList.contains('error'))).toEqual([false, true]);
    chips[1].click();
    expect(opened).toEqual(['export']);
  });

  it('la barra dice cuánto duran su entrada y su salida, y si está bloqueada u oculta, sin tapar el nombre', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('showTrackTabs', false);
    fixture.componentRef.setInput('end', 10_000);
    fixture.componentRef.setInput('items', [{
      id: 'draw', kind: 'drawing', label: 'Lupa', start: 1000, end: 5000, color: '#639', transitionIn: 1000, transitionOut: 500, locked: true, hidden: true,
    }]);
    fixture.detectChanges();
    const bar = (fixture.nativeElement as HTMLElement).querySelector('.bar') as HTMLElement;
    expect([bar.style.getPropertyValue('--in'), bar.style.getPropertyValue('--out')]).toEqual(['25%', '12.5%']);
    expect(bar.querySelectorAll('.state')).toHaveLength(2);
    expect(bar.classList.contains('off')).toBe(true);
    expect(bar.querySelector('.bar-label')?.textContent?.trim()).toBe('Lupa');
  });

  it('si el nombre no cabe en la barra se escribe al lado, y solo si hay sitio', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('showTrackTabs', false);
    const bar = (id: string, start: number, end: number) => ({ id, kind: 'drawing', label: 'Trayecto futuro', start, end, color: '#639' });
    fixture.componentRef.setInput('items', [bar('a', 1000, 2000), bar('b', 2500, 3500), bar('c', 20_000, 30_000)]);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    // «a» tiene a «b» pegada; «b», sitio de sobra; en «c» cabe dentro.
    expect(root.querySelectorAll('.bar')).toHaveLength(3);
    expect(root.querySelectorAll('.aside')).toHaveLength(1);
    expect(root.querySelectorAll('.bar-label')).toHaveLength(1);
  });

  it('la regla dice mm:ss y los minutos siguen después de la hora', async () => {
    const { formatRulerTime } = await import('./timeline.component');
    expect(formatRulerTime(600_000)).toBe('10:00');
    expect(formatRulerTime(5_400_000)).toBe('90:00');
    expect(formatRulerTime(0)).toBe('00:00');
    expect(formatRulerTime(1250, 500)).toBe('00:01,25');
  });

  it('ajusta el tramo de reproducción sin mover el cabezal al arrastrar sus límites', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('start', 0);
    fixture.componentRef.setInput('end', 10_000);
    fixture.componentRef.setInput('focusStart', 1000);
    fixture.componentRef.setInput('focusEnd', 8000);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const edits: { start: number; end: number }[] = [];
    const seeks: number[] = [];
    component.focusEdit.subscribe(value => edits.push(value));
    component.seek.subscribe(value => seeks.push(value));
    const root = fixture.nativeElement as HTMLElement;
    const start = root.querySelector('.focus-handle') as HTMLElement;
    start.setPointerCapture = vi.fn();
    start.dispatchEvent(pointer('pointerdown', 100));
    start.dispatchEvent(pointer('pointermove', 124));
    fixture.detectChanges();
    expect(start.style.left).toBe('48px');
    expect(edits).toHaveLength(0);
    start.dispatchEvent(pointer('pointerup', 124));
    expect(edits).toEqual([{ start: 2000, end: 8000 }]);
    expect(seeks).toEqual([]);
  });

  it('impide extender el tramo de reproducción más allá del video', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('start', 0);
    fixture.componentRef.setInput('end', 10_000);
    fixture.componentRef.setInput('focusStart', 1000);
    fixture.componentRef.setInput('focusEnd', 5000);
    fixture.componentRef.setInput('focusMax', 6000);
    fixture.detectChanges();
    const edits: { start: number; end: number }[] = [];
    fixture.componentInstance.focusEdit.subscribe(value => edits.push(value));
    const end = fixture.nativeElement.querySelector('.focus-handle.end') as HTMLElement;
    end.setPointerCapture = vi.fn();
    end.dispatchEvent(pointer('pointerdown', 100));
    end.dispatchEvent(pointer('pointermove', 500));
    end.dispatchEvent(pointer('pointerup', 500));
    expect(edits).toEqual([{ start: 1000, end: 6000 }]);
  });
});

describe('línea de tiempo: ratón y selección (como Metrica)', () => {
  function setup(items: TimelineItem[]) {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('items', items);
    fixture.componentRef.setInput('start', 0);
    fixture.componentRef.setInput('end', 10_000);
    fixture.detectChanges();
    const c = fixture.componentInstance;
    const out = { choose: [] as string[], toggle: [] as string[], clear: 0, seek: [] as number[], scrub: [] as number[], edit: [] as TimelineIntervalEdit[], many: [] as TimelineIntervalEdit[][] };
    c.choose.subscribe(v => out.choose.push(v.id));
    c.itemToggle.subscribe(v => out.toggle.push(v.id));
    c.clearSelection.subscribe(() => out.clear++);
    c.seek.subscribe(v => out.seek.push(v));
    c.scrub.subscribe(v => out.scrub.push(v));
    c.edit.subscribe(v => out.edit.push(v));
    c.editMany.subscribe(v => out.many.push(v));
    const root = fixture.nativeElement as HTMLElement;
    const bars = [...root.querySelectorAll('.bar')] as HTMLElement[];
    bars.forEach(bar => (bar.setPointerCapture = vi.fn()));
    return { fixture, out, root, bars };
  }
  const press = (type: string, x: number, init: MouseEventInit = {}) => {
    const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, ...init });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    return event;
  };
  const a: TimelineItem = { id: 'a', kind: 'drawing', label: 'A', start: 1000, end: 2000, color: '#639' };
  const b: TimelineItem = { id: 'b', kind: 'drawing', label: 'B', start: 3000, end: 4000, color: '#639' };

  it('Shift+clic suma a la selección y mueve todas las seleccionadas juntas', () => {
    const { out, bars } = setup([{ ...a, selected: true }, b]);
    bars[1].dispatchEvent(press('pointerdown', 100, { shiftKey: true }));
    expect(out.toggle).toEqual(['b']);
    bars[1].dispatchEvent(press('pointermove', 124));
    bars[1].dispatchEvent(press('pointerup', 124));
    expect(out.many[0].map(e => [e.item.id, e.start, e.end])).toEqual([['a', 2000, 3000], ['b', 4000, 5000]]);
  });

  it('un movimiento menor a 5 px es un clic: no mueve y deja sólo esa seleccionada', () => {
    const { out, bars } = setup([{ ...a, selected: true }, { ...b, selected: true }]);
    bars[0].dispatchEvent(press('pointerdown', 100));
    bars[0].dispatchEvent(press('pointermove', 103));
    bars[0].dispatchEvent(press('pointerup', 103));
    expect(out.edit).toHaveLength(0);
    expect(out.many).toHaveLength(0);
    expect(out.choose).toEqual(['a']);
  });

  it('ajusta a cuadros y muestra el cuadro del borde mientras se arrastra', () => {
    const { out, root, bars } = setup([a]);
    const end = bars[0].querySelectorAll('.handle')[1] as HTMLElement;
    end.dispatchEvent(press('pointerdown', 100));
    bars[0].dispatchEvent(press('pointermove', 110.5)); // 437,5 ms → cuadro de 40 ms más cercano
    expect(out.scrub).toEqual([2440]);
    bars[0].dispatchEvent(press('pointerup', 110.5));
    expect(out.edit).toMatchObject([{ start: 1000, end: 2440 }]);
    expect(root.querySelector('.playhead')).not.toBeNull();
  });

  it('doble clic va al inicio; clic en vacío deselecciona o salta al tiempo', () => {
    const { out, root, bars } = setup([{ ...a, selected: true }]);
    bars[0].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(out.seek).toEqual([1000]);
    const content = root.querySelector('.content') as HTMLElement;
    content.dispatchEvent(press('pointerdown', 48));
    content.dispatchEvent(press('pointerup', 48));
    expect(out.clear).toBe(1);
    const free = setup([a]);
    const empty = free.root.querySelector('.content') as HTMLElement;
    empty.dispatchEvent(press('pointerdown', 48));
    empty.dispatchEvent(press('pointerup', 48));
    expect(free.out.seek).toEqual([2000]);
  });

  it('la aguja se puede arrastrar', () => {
    const { out, root } = setup([a]);
    const needle = root.querySelector('.playhead') as HTMLElement;
    needle.setPointerCapture = vi.fn();
    needle.dispatchEvent(press('pointerdown', 24));
    needle.dispatchEvent(press('pointermove', 72));
    needle.dispatchEvent(press('pointerup', 72));
    expect(out.seek).toEqual([1000, 3000]);
  });
});

describe('línea de tiempo: rueda, zoom y tramo (como Metrica)', () => {
  function setup(end = 10_000) {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('start', 0);
    fixture.componentRef.setInput('end', end);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const viewport = root.querySelector('.viewport') as HTMLElement;
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({ left: 0 } as DOMRect);
    return { fixture, c: fixture.componentInstance, root, viewport };
  }
  const wheel = (init: WheelEventInit) => new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });

  it('Ctrl+rueda hace zoom dejando quieto el tiempo bajo el ratón', () => {
    const { c, viewport } = setup(600_000);
    viewport.scrollLeft = 240; // 10 s a 24 px/s
    const event = wheel({ ctrlKey: true, deltaY: -100, clientX: 120 }); // ratón sobre el segundo 15
    viewport.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(c.zoom()).toBeCloseTo(26.4);
    expect((viewport.scrollLeft + 120) / c.zoom()).toBeCloseTo(15, 0);
  });

  it('Shift+rueda desplaza en el tiempo y la rueda sola no cambia el zoom', () => {
    const { c, viewport } = setup(600_000);
    viewport.dispatchEvent(wheel({ shiftKey: true, deltaY: 100 }));
    expect(viewport.scrollLeft).toBe(100);
    viewport.dispatchEvent(wheel({ deltaY: 100 }));
    expect(c.zoom()).toBe(24);
  });

  it('Zoom 100% muestra todo el video y los atajos (como Metrica) sólo actúan con el ratón encima', () => {
    const { fixture, c, root } = setup(5_400_000); // 90 minutos
    (root.querySelector('[aria-label="Más opciones de la línea de tiempo"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    TestBed.inject(ContextMenuService).action('zoom-reset');
    const whole = c.zoom();
    expect(whole).toBeLessThan(1);
    fixture.detectChanges();
    expect(root.querySelectorAll('.tick').length).toBeLessThan(30);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '+' }));
    expect(c.zoom()).toBe(whole);
    root.querySelector('.timeline')!.dispatchEvent(new Event('pointerenter'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '+', cancelable: true }));
    expect(c.zoom()).toBeGreaterThan(whole);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '=', code: 'Digit0', shiftKey: true, cancelable: true }));
    expect(c.zoom()).toBe(whole);
  });

  it('Mayús+1 ajusta el zoom al tramo con 1 s de margen', () => {
    const { fixture, c, root, viewport } = setup(600_000);
    Object.defineProperty(viewport, 'clientWidth', { value: 600 });
    fixture.componentRef.setInput('focusStart', 10_000);
    fixture.componentRef.setInput('focusEnd', 20_000);
    fixture.detectChanges();
    root.querySelector('.timeline')!.dispatchEvent(new Event('pointerenter'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '!', code: 'Digit1', shiftKey: true, cancelable: true }));
    expect(c.zoom()).toBeCloseTo(50); // 600 px / 12 s
    expect(viewport.scrollLeft).toBeCloseTo(450); // 9 s
  });

  it('Mayús+2 ajusta el zoom a las barras elegidas; sin ninguna, no se mueve', () => {
    const { fixture, c, root, viewport } = setup(600_000);
    Object.defineProperty(viewport, 'clientWidth', { value: 600 });
    root.querySelector('.timeline')!.dispatchEvent(new Event('pointerenter'));
    const press = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: '"', code: 'Digit2', shiftKey: true, cancelable: true }));
    const before = c.zoom();
    press();
    expect(c.zoom()).toBe(before);
    const bar = (id: string, start: number, end: number, selected: boolean) => ({ id, kind: 'drawing', label: id, start, end, color: '#639', selected });
    fixture.componentRef.setInput('items', [bar('a', 10_000, 12_000, true), bar('b', 15_000, 20_000, true), bar('c', 90_000, 95_000, false)]);
    fixture.detectChanges();
    press();
    expect(c.zoom()).toBeCloseTo(50); // 600 px / 12 s
    expect(viewport.scrollLeft).toBeCloseTo(450); // 9 s
  });

  it('al reproducir, la vista pasa de página cuando la aguja sale', () => {
    const { fixture, viewport } = setup(600_000);
    Object.defineProperty(viewport, 'clientWidth', { value: 480 });
    viewport.dispatchEvent(new Event('scroll')); // en la app avisa el ResizeObserver
    fixture.componentRef.setInput('playing', true);
    fixture.componentRef.setInput('time', 30_000); // 720 px, fuera de una vista de 480 px
    fixture.detectChanges();
    expect(viewport.scrollLeft).toBe(720 - 48);
  });

  it('arrastrar la franja del tramo lo mueve completo sin cambiar su largo', () => {
    const { fixture, c, root } = setup();
    fixture.componentRef.setInput('focusStart', 1000);
    fixture.componentRef.setInput('focusEnd', 3000);
    fixture.detectChanges();
    const edits: { start: number; end: number }[] = [];
    c.focusEdit.subscribe(v => edits.push(v));
    const grip = root.querySelector('.focus-grip') as HTMLElement;
    grip.setPointerCapture = vi.fn();
    const ev = (type: string, x: number) => { const e = new MouseEvent(type, { bubbles: true, button: 0, clientX: x }); Object.defineProperty(e, 'pointerId', { value: 1 }); return e; };
    grip.dispatchEvent(ev('pointerdown', 100));
    grip.dispatchEvent(ev('pointermove', 148));
    grip.dispatchEvent(ev('pointerup', 148));
    expect(edits).toEqual([{ start: 3000, end: 5000 }]);
  });
});

describe('línea de tiempo: filas y grupos (como Metrica)', () => {
  const d = (id: string, start: number, end: number, extra: Partial<TimelineItem> = {}): TimelineItem =>
    ({ id, kind: 'drawing', label: id, start, end, color: '#639', ...extra });

  it('los dibujos que no se superponen comparten fila', async () => {
    const { packTimelineRows } = await import('./timeline.component');
    const rows = packTimelineRows([d('a', 0, 1000), d('b', 500, 1500), d('c', 1000, 2000), d('e', 2000, 3000)], 'drawing');
    expect(rows.map(r => r.items.map(i => i.id))).toEqual([['a', 'c', 'e'], ['b']]);
  });

  it('un grupo plegado oculta a sus hijos; desplegado los muestra debajo, un nivel adentro', async () => {
    const { packTimelineRows } = await import('./timeline.component');
    const items = [d('g', 0, 4000, { hasChildren: true }), d('h1', 0, 1000, { parentId: 'g' }), d('h2', 2000, 3000, { parentId: 'g' }), d('x', 5000, 6000)];
    expect(packTimelineRows(items, 'drawing').map(r => r.items.map(i => i.id))).toEqual([['g', 'x']]);
    items[0] = { ...items[0], expanded: true };
    const open = packTimelineRows(items, 'drawing');
    expect(open.map(r => [r.depth, r.items.map(i => i.id)])).toEqual([[0, ['g']], [1, ['h1', 'h2']], [0, ['x']]]);
  });

  it('en un grupo corto la flecha va al lado (la barra se puede elegir) o se quita si otra barra lo impide', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('start', 0);
    fixture.componentRef.setInput('end', 60_000);
    const show = (items: TimelineItem[]) => { fixture.componentRef.setInput('items', items); fixture.detectChanges(); };
    const root = fixture.nativeElement as HTMLElement;
    const group = d('Zona 14', 1000, 2000, { hasChildren: true });

    show([group]);
    const arrow = root.querySelector('.expand') as HTMLButtonElement;
    expect(arrow.closest('.bar')).toBeNull();
    const chosen: string[] = [];
    const toggles: string[] = [];
    fixture.componentInstance.choose.subscribe(v => chosen.push(v.id));
    fixture.componentInstance.toggleExpand.subscribe(v => toggles.push(v.id));
    arrow.click();
    expect([chosen, toggles]).toEqual([[], ['Zona 14']]);

    show([group, d('pegada', 2000, 3000)]);
    expect(root.querySelector('.expand')).toBeNull();

    show([d('Zona 14', 1000, 9000, { hasChildren: true })]);
    expect(root.querySelector('.expand')!.closest('.bar')).not.toBeNull();
  });

  it('mover un grupo mueve a sus hijos (aunque estén plegados) en un solo cambio', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('start', 0);
    fixture.componentRef.setInput('end', 10_000);
    fixture.componentRef.setInput('items', [d('g', 1000, 4000, { hasChildren: true }), d('h1', 1000, 2000, { parentId: 'g', locked: true })]);
    fixture.detectChanges();
    const many: TimelineIntervalEdit[][] = [];
    const toggles: string[] = [];
    fixture.componentInstance.editMany.subscribe(v => many.push(v));
    fixture.componentInstance.toggleExpand.subscribe(v => toggles.push(v.id));
    const root = fixture.nativeElement as HTMLElement;
    const bars = root.querySelectorAll('.bar');
    expect(bars).toHaveLength(1);
    (root.querySelector('.expand') as HTMLButtonElement).click();
    expect(toggles).toEqual(['g']);
    const bar = bars[0] as HTMLElement;
    bar.setPointerCapture = vi.fn();
    const ev = (type: string, x: number) => { const e = new MouseEvent(type, { bubbles: true, button: 0, clientX: x }); Object.defineProperty(e, 'pointerId', { value: 1 }); return e; };
    bar.dispatchEvent(ev('pointerdown', 100));
    bar.dispatchEvent(ev('pointermove', 124));
    bar.dispatchEvent(ev('pointerup', 124));
    expect(many[0].map(e => [e.item.id, e.start, e.end])).toEqual([['g', 2000, 5000], ['h1', 2000, 3000]]);
  });

  it('al recortar un grupo desplegado, sus piezas se acomodan mientras se arrastra', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('start', 0);
    fixture.componentRef.setInput('end', 10_000);
    fixture.componentRef.setInput('items', [d('g', 1000, 5000, { hasChildren: true, expanded: true }), d('entera', 1000, 5000, { parentId: 'g' }), d('corta', 1500, 2500, { parentId: 'g' })]);
    fixture.detectChanges();
    const one: TimelineIntervalEdit[] = [];
    fixture.componentInstance.edit.subscribe(v => one.push(v));
    const c = fixture.componentInstance as unknown as { dragState: { set(v: unknown): void }; dragTo(e: PointerEvent): void; endDrag(e: PointerEvent): void; preview(): Map<string, { start: number; end: number }>; items(): readonly { id: string }[]; zoom(): number };
    const item = c.items().find(i => i.id === 'g');
    const at = (x: number) => { const e = new MouseEvent('pointermove', { clientX: x }); Object.defineProperty(e, 'pointerId', { value: 1 }); return e as PointerEvent; };
    c.dragState.set({ item, mode: 'end', x: 0, y: 0, scroll: 0, start: 1000, end: 5000, pointerId: 1, magnets: [], members: [{ item, start: 1000, end: 5000 }], started: true, collapseOnClick: false });
    c.dragTo(at(-c.zoom()));
    expect(c.preview().get('g')).toEqual({ start: 1000, end: 4000 });
    expect(c.preview().get('entera')).toEqual({ start: 1000, end: 4000 });
    expect(c.preview().get('corta')).toEqual({ start: 1500, end: 2500 });
    // Al soltar solo se pide el cambio del grupo: las piezas lo siguen al guardar.
    c.endDrag(at(-c.zoom()));
    expect(one.map(e => [e.item.id, e.start, e.end])).toEqual([['g', 1000, 4000]]);
  });
});

describe('línea de tiempo: clic derecho y atajos (como Metrica)', () => {
  it('los atajos sólo actúan con el ratón encima y fuera de un campo de texto', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.detectChanges();
    const commands: string[] = [];
    fixture.componentInstance.shortcutCommand.subscribe(v => commands.push(v));
    const root = fixture.nativeElement as HTMLElement;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }));
    expect(commands).toEqual([]);
    root.querySelector('.timeline')!.dispatchEvent(new Event('pointerenter'));
    // Atajos por defecto de Metrica: Mayús+I ajusta, Ctrl+Mayús+O alinea, Ctrl+R renombra, Ctrl+Alt+T oculta vacíos, C código nuevo.
    for (const init of [{ key: 'Delete' }, { key: 'c', ctrlKey: true }, { key: 'G', ctrlKey: true, shiftKey: true }, { key: 'I', shiftKey: true },
      { key: 'O', ctrlKey: true, shiftKey: true }, { key: 'F2' }, { key: 'r', ctrlKey: true }, { key: 't', ctrlKey: true, altKey: true }, { key: 'c' }, { key: 'i' }])
      document.dispatchEvent(new KeyboardEvent('keydown', { ...init, cancelable: true }));
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    input.remove();
    expect(commands).toEqual(['delete', 'copy', 'ungroup', 'snapIn', 'alignOut', 'rename', 'rename', 'toggleEmptyCodes', 'addCode']);
  });

  it('Ctrl+L y Ctrl+Mayús+S son de los dibujos elegidos, antes que las acciones generales; si no hay, se las deja', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    const c = fixture.componentInstance;
    const show = (...selected: boolean[]) => {
      fixture.componentRef.setInput('items', selected.map((v, i) => ({ id: `d${i}`, kind: 'drawing', label: 'D', start: 1000, end: 2000, color: '#639', selected: v })));
      fixture.detectChanges();
    };
    const commands: string[] = [];
    c.shortcutCommand.subscribe(v => commands.push(v));
    // Como los atajos generales: escuchan en el documento desde antes.
    const general = vi.fn();
    const listener = (event: KeyboardEvent) => general(event.key);
    document.addEventListener('keydown', listener);
    const press = () => {
      commands.length = 0;
      general.mockClear();
      for (const init of [{ key: 'l', ctrlKey: true }, { key: 'S', ctrlKey: true, shiftKey: true }])
        document.body.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }));
      return [[...commands], general.mock.calls.length];
    };
    try {
      show(true, true);
      expect(press()).toEqual([[], 2]);
      (fixture.nativeElement as HTMLElement).querySelector('.timeline')!.dispatchEvent(new Event('pointerenter'));
      expect(press()).toEqual([['group-parental', 'preset'], 0]);
      show(true, false);
      expect(press()).toEqual([['preset'], 1]);
      show(false, false);
      expect(press()).toEqual([[], 2]);
      // En la secuencia de codificación los dibujos no se ven: Ctrl+Mayús+S guarda el clip.
      show(true, true);
      fixture.componentRef.setInput('showTrackTabs', true);
      c.track.set('event');
      expect(press()).toEqual([[], 2]);
    } finally {
      document.removeEventListener('keydown', listener);
    }
  });

  it('las teclas de Metrica para desplegar, croma, cancha y seguimiento piden su acción', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.detectChanges();
    const commands: string[] = [];
    fixture.componentInstance.shortcutCommand.subscribe(v => commands.push(v));
    (fixture.nativeElement as HTMLElement).querySelector('.timeline')!.dispatchEvent(new Event('pointerenter'));
    for (const init of [{ key: 'ArrowUp', shiftKey: true }, { key: 'ArrowDown', shiftKey: true }, { key: 'k', ctrlKey: true }, { key: 'F', shiftKey: true }, { key: 'f', altKey: true },
      { key: 'F', ctrlKey: true, shiftKey: true }, { key: 'P', shiftKey: true }, { key: 'f' }, { key: 'k' }])
      document.dispatchEvent(new KeyboardEvent('keydown', { ...init, cancelable: true }));
    expect(commands).toEqual(['expand', 'collapse', 'chroma', 'field-automatic', 'field-manual', 'field-improve', 'follow-players']);
  });

  it('Mayús con las flechas mueve juntas las barras elegidas, sin pasar del borde ni tocar las bloqueadas', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    const bar = (id: string, start: number, end: number, extra = {}) => ({ id, kind: 'drawing', label: id, start, end, color: '#639', selected: true, ...extra });
    const show = (...items: object[]) => { fixture.componentRef.setInput('items', items); fixture.detectChanges(); };
    fixture.componentRef.setInput('end', 60_000);
    fixture.componentRef.setInput('fps', 25);
    show(bar('a', 20_000, 22_000), bar('b', 30_000, 31_000), bar('hijo', 30_000, 30_500, { parentId: 'b', selected: false }), bar('fija', 1000, 2000, { locked: true }), bar('otra', 5000, 6000, { selected: false }));
    let moved: (string | number)[][] = [];
    const note = (edits: TimelineIntervalEdit[]) => (moved = edits.map(e => [e.item.id, e.start, e.end]));
    fixture.componentInstance.editMany.subscribe(note);
    fixture.componentInstance.edit.subscribe(edit => note([edit]));
    const press = (key: string, init = {}) => {
      moved = [];
      document.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: true, cancelable: true, ...init }));
      return moved;
    };
    expect(press('ArrowRight')).toEqual([]);
    (fixture.nativeElement as HTMLElement).querySelector('.timeline')!.dispatchEvent(new Event('pointerenter'));
    expect(press('ArrowRight')).toEqual([['a', 25_000, 27_000], ['b', 35_000, 36_000], ['hijo', 35_000, 35_500]]);
    expect(press('ArrowRight', { ctrlKey: true })[0]).toEqual(['a', 21_000, 23_000]);
    expect(press('ArrowRight', { ctrlKey: true, altKey: true })[0]).toEqual(['a', 20_040, 22_040]);
    expect(press('ArrowLeft', { altKey: true })[0]).toEqual(['a', 5000, 7000]);
    show(bar('a', 3000, 4000), bar('b', 50_000, 58_000));
    expect(press('ArrowLeft')).toEqual([['a', 0, 1000], ['b', 47_000, 55_000]]);
    expect(press('ArrowRight', { altKey: true })).toEqual([['a', 5000, 6000], ['b', 52_000, 60_000]]);
    show(bar('a', 0, 1000));
    expect(press('ArrowLeft')).toEqual([]);
    expect(press('ArrowRight')).toEqual([['a', 5000, 6000]]);
  });

  it('clic derecho elige la barra y pide el menú con el tiempo del clic', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('items', [{ id: 'a', kind: 'drawing', label: 'A', start: 1000, end: 2000, color: '#639' }]);
    fixture.componentRef.setInput('end', 10_000);
    fixture.detectChanges();
    const chosen: string[] = [];
    const menus: { item: string | null; time: number }[] = [];
    fixture.componentInstance.choose.subscribe(v => chosen.push(v.id));
    fixture.componentInstance.menu.subscribe(v => menus.push({ item: v.item?.id ?? null, time: v.time }));
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector('.bar')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 36 }));
    (root.querySelector('.content') as HTMLElement).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 96 }));
    expect(chosen).toEqual(['a']);
    expect(menus).toEqual([{ item: 'a', time: 1520 }, { item: null, time: 4000 }]);
  });
});

describe('línea de tiempo: calibración y jugadores', () => {
  function setup(strip: Partial<TimelineStrip>) {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('end', 10_000);
    fixture.componentRef.setInput('tracks', [head('drawing'), head('field')]);
    fixture.componentRef.setInput('strips', [{ id: 'field', label: 'Calibración', ...strip }]);
    const runs: string[] = [];
    fixture.componentInstance.bandRun.subscribe((id) => runs.push(id));
    fixture.detectChanges();
    return { band: (fixture.nativeElement as HTMLElement).querySelector('tb-timeline-band') as HTMLElement, runs };
  }

  it('sin resultado ofrece hacerlo; en marcha dice por dónde va', () => {
    const { band, runs } = setup({ action: 'Calibrar el clip' });
    const button = band.querySelector('button')!;
    expect(button.textContent?.trim()).toBe('Calibrar el clip');
    button.click();
    expect(runs).toEqual(['field']);
    TestBed.resetTestingModule();
    const running = setup({ progress: 0.42, running: 'Calibrando la cancha · 42 %', action: 'Calibrar el clip' }).band;
    expect(running.querySelector('button')).toBeNull();
    expect((running.querySelector('.fill') as HTMLElement).style.width).toBe('42%');
    expect(running.querySelector('.note')?.textContent?.trim()).toBe('Calibrando la cancha · 42 %');
  });

  it('dibuja por separado tramos, huecos, anclas y cortes de una calibración', () => {
    const { band } = setup({
      segments: [
        { start: 0, end: 4000, kind: 'propagated', label: 'Propagada' },
        { start: 4000, end: 6000, kind: 'gap', label: 'Hueco' },
      ],
      markers: [
        { time: 0, kind: 'anchor', label: 'Ancla automática' },
        { time: 6000, kind: 'cut', label: 'Corte' },
      ],
    });
    expect([...band.querySelectorAll<HTMLElement>('.segment')].map((el) => [el.title, el.style.width])).toEqual([['Propagada', '96px'], ['Hueco', '48px']]);
    expect(band.querySelector('.segment.gap')).not.toBeNull();
    expect([...band.querySelectorAll<HTMLElement>('.marker')].map((el) => el.title)).toEqual(['Ancla automática', 'Corte']);
  });

  it('de lejos no amontona los puntos: deja el corte y lo corregido a mano antes que las anclas', () => {
    const { band } = setup({
      segments: [{ start: 0, end: 10_000, kind: 'propagated', label: 'Propagada' }],
      markers: [
        { time: 1000, kind: 'anchor', label: 'Ancla' }, { time: 1100, kind: 'manual', label: 'A mano' },
        { time: 5000, kind: 'cut', label: 'Corte' }, { time: 5200, kind: 'anchor', label: 'Ancla' },
      ],
    });
    expect([...band.querySelectorAll<HTMLElement>('.marker')].map((el) => el.title)).toEqual(['A mano', 'Corte']);
  });
});

describe('línea de tiempo: imán', () => {
  it('al arrastrar, el borde se pega a la aguja solo con el imán puesto', () => {
    const drag = (magnet: boolean) => {
      const fixture = TestBed.createComponent(TimelineComponent);
      fixture.componentRef.setInput('end', 60_000);
      fixture.componentRef.setInput('time', 10_000); // 240 px
      fixture.componentRef.setInput('magnet', magnet);
      fixture.componentRef.setInput('items', [{ id: 'a', kind: 'drawing', label: 'A', start: 1000, end: 5000, color: '#639' }]);
      const edits: TimelineIntervalEdit[] = [];
      fixture.componentInstance.edit.subscribe((edit) => edits.push(edit));
      fixture.detectChanges();
      const end = (fixture.nativeElement as HTMLElement).querySelector('.handle.end') as HTMLElement; // 5 s = 120 px
      end.dispatchEvent(pointer('pointerdown', 120));
      document.dispatchEvent(pointer('pointermove', 237));
      document.dispatchEvent(pointer('pointerup', 237));
      return edits[0].end;
    };
    expect(drag(true)).toBe(10_000);
    expect(drag(false)).toBe(9880);
  });
});

describe('línea de tiempo vinculada al video', () => {
  it('si el video salta con los botones (sin reproducir), la vista muestra la aguja', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('end', 600_000);
    fixture.detectChanges();
    const viewport = (fixture.nativeElement as HTMLElement).querySelector('.viewport') as HTMLElement;
    Object.defineProperty(viewport, 'clientWidth', { value: 480 });
    viewport.dispatchEvent(new Event('scroll')); // en la app avisa el ResizeObserver
    fixture.componentRef.setInput('time', 60_000); // 1440 px
    fixture.detectChanges();
    expect(viewport.scrollLeft).toBe(1440 - 48);
    // Dentro de la vista no se mueve.
    fixture.componentRef.setInput('time', 62_000);
    fixture.detectChanges();
    expect(viewport.scrollLeft).toBe(1440 - 48);
  });
});

describe('línea de tiempo: barra de zoom inferior', () => {
  it('muestra lo visible y al arrastrarla desplaza; sus círculos acercan', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('end', 600_000); // 10 min a 24 px/s = 14 400 px
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const viewport = root.querySelector('.viewport') as HTMLElement;
    const bar = root.querySelector('.zoombar') as HTMLElement;
    Object.defineProperty(viewport, 'clientWidth', { value: 960 });
    Object.defineProperty(bar, 'clientWidth', { value: 960 });
    viewport.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    const thumb = root.querySelector('.zoom-thumb') as HTMLElement;
    expect(parseFloat(thumb.style.width)).toBeCloseTo(960 / (14_400 + 24) * 100, 1);
    thumb.setPointerCapture = vi.fn();
    const ev = (type: string, x: number, target: HTMLElement) => { const e = new MouseEvent(type, { bubbles: true, button: 0, clientX: x }); Object.defineProperty(e, 'pointerId', { value: 1 }); target.dispatchEvent(e); };
    ev('pointerdown', 10, thumb); ev('pointermove', 106, thumb); ev('pointerup', 106, thumb);
    expect(viewport.scrollLeft).toBeCloseTo(96 / 960 * (14_400 + 24), 0);
    const zoom = fixture.componentInstance.zoom();
    const knob = root.querySelector('.zoom-knob.end') as HTMLElement;
    ev('pointerdown', 200, knob); ev('pointermove', 150, thumb); ev('pointerup', 150, thumb);
    expect(fixture.componentInstance.zoom()).toBeGreaterThan(zoom);
  });
});

describe('línea de tiempo: una fila por código (como Metrica)', () => {
  @Component({
    imports: [TimelineComponent],
    template: `<app-timeline [items]="items()" [lanes]="lanes()" [showTrackTabs]="false" [start]="0" [end]="10000" (laneChoose)="chosen.push($event.lane.id + ':' + $event.additive + ':' + !!$event.events)" (laneMenu)="menus.push($event.lane.id)" />`,
  })
  class LanesHost {
    readonly items = signal<readonly TimelineItem[]>([
      { id: 'e1', kind: 'event', label: 'Tiro', start: 1000, end: 2000, color: '#08788a', laneId: 'c-tiro' },
      { id: 'e2', kind: 'event', label: 'Tiro', start: 1500, end: 2500, color: '#08788a', laneId: 'c-tiro' },
      { id: 'e3', kind: 'event', label: 'Pase', start: 3000, end: 4000, color: '#08788a', laneId: 'c-pase' },
    ]);
    readonly lanes = signal([
      { id: 'c-pase', label: 'Pase', color: '#2e4580' },
      { id: 'c-vacio', label: 'Sin eventos', color: '#aa0000' },
      { id: 'c-tiro', label: 'Tiro', color: '#00aa00', selected: true },
    ]);
    chosen: string[] = [];
    menus: string[] = [];
  }

  it('cada código es una fila, en el orden dado, también los vacíos; los eventos solapados se pisan en su fila', () => {
    const fixture = TestBed.createComponent(LanesHost);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const labels = [...root.querySelectorAll('.lane-label .lane-name')].map((el) => el.textContent?.trim());
    expect(labels).toEqual(['Pase', 'Sin eventos', 'Tiro']);
    // Como Metrica: una fila por código, aunque sus eventos se solapen.
    expect(root.querySelectorAll('.lane').length).toBe(3);
    expect(root.querySelectorAll('.bar').length).toBe(3);
    expect(root.querySelector('.group-heading')).toBeNull();
    expect(root.querySelector('.lane-label.selected .lane-name')?.textContent?.trim()).toBe('Tiro');
  });

  it('la columna de códigos corre el tiempo a su derecha', () => {
    const fixture = TestBed.createComponent(LanesHost);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const bar = root.querySelector('.bar') as HTMLElement; // Pase, 3 s a 24 px/s
    // Tras la columna quedan 16 px, para que se vea la primera marca de la regla.
    expect(parseFloat(bar.style.left)).toBe(LaneColumnWidth + 16 + 72);
    expect(root.querySelectorAll('.heads .lane-label')).toHaveLength(3);
  });

  it('clic en el nombre elige el código (Mayús suma, Ctrl pide sus eventos) y el clic derecho pide su menú', () => {
    const fixture = TestBed.createComponent(LanesHost);
    fixture.detectChanges();
    const host = fixture.componentInstance;
    const label = (fixture.nativeElement as HTMLElement).querySelectorAll('.lane-label')[0] as HTMLElement;
    label.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    label.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    label.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    label.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(host.chosen).toEqual(['c-pase:false:false', 'c-pase:true:false', 'c-pase:false:true', 'c-pase:false:false']);
    expect(host.menus).toEqual(['c-pase']);
  });

  it('arrastrar un evento a la fila de otro código lo lleva a ese código (y la barra cambia de fila mientras tanto)', () => {
    const fixture = TestBed.createComponent(LanesHost);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const timeline = fixture.debugElement.query(By.directive(TimelineComponent)).componentInstance as TimelineComponent;
    const edits: TimelineIntervalEdit[] = [];
    timeline.edit.subscribe((v) => edits.push(v));
    const content = root.querySelector('.content') as HTMLElement;
    vi.spyOn(content, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0 } as DOMRect);
    const bar = root.querySelector('.bar') as HTMLElement; // «Pase» (fila 0)
    bar.setPointerCapture = vi.fn();
    const ev = (type: string, x: number, y: number) => { const e = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }); Object.defineProperty(e, 'pointerId', { value: 7 }); return e; };
    // Filas: 32 px de regla; fila 0 = Pase (32–64), fila 1 = Sin eventos (64–96).
    bar.dispatchEvent(ev('pointerdown', 300, 45));
    document.dispatchEvent(ev('pointermove', 300, 80));
    fixture.detectChanges();
    const rows = [...root.querySelectorAll('.lane')];
    expect(rows[1].querySelectorAll('.bar')).toHaveLength(1);
    document.dispatchEvent(ev('pointerup', 300, 80));
    expect(edits).toHaveLength(1);
    expect(edits[0]).toMatchObject({ start: 3000, end: 4000, laneId: 'c-vacio' });
  });

  it('arrastrar el nombre de un código lo cambia de lugar; sin moverse es un clic', () => {
    const fixture = TestBed.createComponent(LanesHost);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const timeline = fixture.debugElement.query(By.directive(TimelineComponent)).componentInstance as TimelineComponent;
    const moves: string[] = [];
    timeline.laneMove.subscribe((v) => moves.push(`${v.lane.id}>${v.beforeId}`));
    const content = root.querySelector('.content') as HTMLElement;
    vi.spyOn(content, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0 } as DOMRect);
    const label = root.querySelectorAll('.lane-label')[2] as HTMLElement; // «Tiro»
    label.setPointerCapture = vi.fn();
    const ev = (type: string, y: number) => { const e = new MouseEvent(type, { bubbles: true, button: 0, clientX: 10, clientY: y }); Object.defineProperty(e, 'pointerId', { value: 3 }); return e; };
    label.dispatchEvent(ev('pointerdown', 110));
    label.dispatchEvent(ev('pointermove', 40)); // arriba de todo
    fixture.detectChanges();
    expect(root.querySelector('.lane-drop')).not.toBeNull();
    label.dispatchEvent(ev('pointerup', 40));
    label.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(moves).toEqual(['c-tiro>c-pase']);
    expect(fixture.componentInstance.chosen).toEqual([]);
  });

  it('los eventos fuera del filtro se ven apagados y los botones de la columna avisan', () => {
    const fixture = TestBed.createComponent(LanesHost);
    fixture.componentInstance.items.update((items) => items.map((item, i) => (i === 0 ? { ...item, dimmed: true } : item)));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('.bar.dimmed')).toHaveLength(1);
    expect(root.querySelector('tb-lane-tools')).toBeNull(); // sin estado no hay botones
  });

  it('con una secuencia abierta: botones de la columna, código nuevo si no hay ninguno y enlazar video', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('showTrackTabs', false);
    fixture.componentRef.setInput('codingActive', true);
    fixture.componentRef.setInput('laneTools', { recording: true, pad: true, filter: false, hideEmpty: false });
    fixture.detectChanges();
    const tools: string[] = [];
    fixture.componentInstance.laneTool.subscribe((v) => tools.push(v.id));
    const root = fixture.nativeElement as HTMLElement;
    const buttons = [...root.querySelectorAll('tb-lane-tools button')] as HTMLButtonElement[];
    // Grabar / Editar (como Metrica), pad, filtro, códigos vacíos y «+».
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'true', 'false', 'false', null]);
    buttons.forEach((b) => b.click());
    (root.querySelector('.lane-empty button') as HTMLButtonElement).click();
    (root.querySelector('.media .offer') as HTMLButtonElement).click();
    expect(tools).toEqual(['record', 'edit', 'pad', 'filter', 'empty', 'add', 'add', 'link-video']);
  });

  it('grabando, cada código muestra su atajo', () => {
    const fixture = TestBed.createComponent(LanesHost);
    fixture.componentInstance.lanes.update((lanes) => lanes.map((lane, i) => (i === 0 ? ({ ...lane, shortcut: 'q' } as unknown as typeof lane) : lane)));
    fixture.detectChanges();
    const shortcuts = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.lane-label kbd')].map((el) => el.textContent?.trim());
    expect(shortcuts).toEqual(['q']);
  });

  it('clic derecho en el hueco de una fila dice de qué código es', () => {
    const fixture = TestBed.createComponent(LanesHost);
    fixture.detectChanges();
    const menus: (string | undefined)[] = [];
    fixture.debugElement.query(By.directive(TimelineComponent)).componentInstance.menu.subscribe((v: TimelineMenuEvent) => menus.push(v.laneId));
    const lane = (fixture.nativeElement as HTMLElement).querySelectorAll('.lane')[1] as HTMLElement;
    lane.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 400 }));
    expect(menus).toEqual(['c-vacio']);
  });
});

describe('línea de tiempo: LT-6 y LT-7', () => {
  it('Escape cancela un arrastre sin confirmar ni persistir', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('showTrackTabs', false);
    fixture.componentRef.setInput('end', 60_000);
    fixture.componentRef.setInput('items', [{ id: 'a', kind: 'event', label: 'Pase', start: 1000, end: 5000, color: '#08788a' }]);
    const edits: TimelineIntervalEdit[] = [];
    fixture.componentInstance.edit.subscribe((edit) => edits.push(edit));
    fixture.detectChanges();
    const bar = (fixture.nativeElement as HTMLElement).querySelector('.bar') as HTMLElement;
    bar.setPointerCapture = vi.fn();
    const pointer = (type: string, x: number) => {
      const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: 50 });
      Object.defineProperty(event, 'pointerId', { value: 11 });
      return event;
    };
    bar.dispatchEvent(pointer('pointerdown', 100));
    document.dispatchEvent(pointer('pointermove', 150));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    document.dispatchEvent(pointer('pointerup', 150));
    expect(edits).toEqual([]);
  });

  it('pestañas, aguja y barras se operan por teclado', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('time', 1000);
    fixture.componentRef.setInput('items', [{ id: 'a', kind: 'event', label: 'Pase', start: 1000, end: 5000, color: '#08788a' }]);
    const seeks: number[] = [];
    const edits: TimelineIntervalEdit[] = [];
    fixture.componentInstance.seek.subscribe((value) => seeks.push(value));
    fixture.componentInstance.edit.subscribe((value) => edits.push(value));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const tabs = [...root.querySelectorAll<HTMLElement>('[role="tab"]')];
    tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(fixture.componentInstance.track()).toBe('event');
    fixture.detectChanges();
    root.querySelector<HTMLElement>('.playhead')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(seeks.at(-1)).toBeGreaterThan(1000);
    root.querySelector<HTMLElement>('.bar')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(edits.at(-1)?.start).toBeGreaterThan(1000);
  });

  it('virtualiza horizontalmente miles de eventos fuera de pantalla', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('showTrackTabs', false);
    fixture.componentRef.setInput('end', 3_600_000);
    fixture.componentRef.setInput('lanes', [{ id: 'code', label: 'Pase', color: '#246', selected: false }]);
    fixture.componentRef.setInput('items', Array.from({ length: 5000 }, (_, index) => ({
      id: `e${index}`, kind: 'event' as const, label: String(index), laneId: 'code',
      start: index * 700, end: index * 700 + 500, color: '#08788a',
    })));
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('.bar').length).toBeLessThan(250);
  });
});

describe('línea de tiempo: editar varias barras a la vez', () => {
  // Una barra por fila: se solapan.
  const bar = (id: string, start: number, end: number, more: Partial<TimelineItem> = {}): TimelineItem => ({ id, kind: 'drawing', label: id, start, end, color: '#639', ...more });
  function setup(items: TimelineItem[]) {
    const fixture = TestBed.createComponent(TimelineComponent);
    for (const [key, value] of Object.entries({ items, start: 0, end: 10_000 })) fixture.componentRef.setInput(key, value);
    fixture.detectChanges();
    const c = fixture.componentInstance;
    const out = { box: [] as { ids: string[]; additive: boolean }[], clear: 0, seek: [] as number[], edit: [] as TimelineIntervalEdit[], many: [] as TimelineIntervalEdit[][] };
    c.chooseMany.subscribe(({ items: chosen, additive }) => out.box.push({ ids: chosen.map(v => v.id), additive }));
    c.clearSelection.subscribe(() => out.clear++);
    c.seek.subscribe(v => out.seek.push(v));
    c.edit.subscribe(v => out.edit.push(v));
    c.editMany.subscribe(v => out.many.push(v));
    const root = fixture.nativeElement as HTMLElement;
    root.querySelectorAll<HTMLElement>('.bar').forEach(el => (el.setPointerCapture = vi.fn()));
    const barOf = (id: string) => root.querySelector<HTMLElement>(`.bar[aria-label^="${id},"]`)!;
    return { fixture, out, root, barOf };
  }
  const press = (type: string, x: number, y = 0, init: MouseEventInit = {}) => {
    const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y, ...init });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    return event;
  };
  // 24 px por segundo y filas de 32 px.
  const three = [bar('A', 1000, 5000), bar('B', 2000, 6000), bar('C', 7000, 9000)];

  it('arrastrar en un hueco elige lo que toca el recuadro, sin mover la aguja, y se ve antes de soltar', () => {
    const { fixture, out, root, barOf } = setup(three);
    const lane = root.querySelector('.lane')!;
    lane.dispatchEvent(press('pointerdown', 10, 2));
    document.dispatchEvent(press('pointermove', 60, 60));
    fixture.detectChanges();
    expect(root.querySelector('.box')).not.toBeNull();
    expect(barOf('A').classList).toContain('selected');
    expect(barOf('C').classList).not.toContain('selected');
    document.dispatchEvent(press('pointerup', 60, 60));
    fixture.detectChanges();
    expect(out.box).toEqual([{ ids: ['A', 'B'], additive: false }]);
    expect(out.seek).toEqual([]);
    expect(root.querySelector('.box')).toBeNull();
  });

  it('solo la fila que toca; con Mayús suma; vacío deselecciona; Escape lo corta', () => {
    const { out, root } = setup([{ ...three[0], selected: true }, three[1], three[2]]);
    const lane = root.querySelector('.lane')!;
    const drag = (from: [number, number], to: [number, number], init: MouseEventInit = {}, end = true) => {
      lane.dispatchEvent(press('pointerdown', ...from, init));
      document.dispatchEvent(press('pointermove', ...to));
      if (end) document.dispatchEvent(press('pointerup', ...to));
    };
    drag([130, 40], [30, 58], { shiftKey: true });
    expect(out.box).toEqual([{ ids: ['B'], additive: true }]);
    drag([225, 40], [235, 60]);
    expect(out.clear).toBe(1);
    drag([10, 2], [60, 60], {}, false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.dispatchEvent(press('pointerup', 60, 60));
    expect(out.box).toHaveLength(1);
  });

  it('recortar una de las elegidas recorta todas lo mismo, sin invertir la más corta ni tocar las bloqueadas', () => {
    const { out, barOf } = setup([bar('A', 1000, 5000, { selected: true }), bar('B', 2000, 3000, { selected: true }), bar('C', 1000, 9000, { selected: true, locked: true }), bar('D', 1000, 9000)]);
    const trim = (dx: number) => {
      barOf('A').querySelectorAll('.handle')[1].dispatchEvent(press('pointerdown', 100));
      document.dispatchEvent(press('pointermove', 100 + dx));
      document.dispatchEvent(press('pointerup', 100 + dx));
    };
    trim(24);
    expect(out.many[0].map(e => [e.item.id, e.start, e.end])).toEqual([['A', 1000, 6000], ['B', 2000, 4000]]);
    trim(-72);
    expect(out.many[1].map(e => [e.item.id, e.start, e.end])).toEqual([['A', 1000, 4040], ['B', 2000, 2040]]);
  });

  it('mientras se arrastra dice de cuándo a cuándo queda y cuántas van con ella', () => {
    const { fixture, root, barOf } = setup([bar('A', 1000, 2000, { selected: true }), bar('B', 3000, 4000, { selected: true })]);
    barOf('A').dispatchEvent(press('pointerdown', 100));
    document.dispatchEvent(press('pointermove', 124));
    fixture.detectChanges();
    const tip = root.querySelector('tb-timeline-tip')!;
    expect(tip.textContent).toContain('y 1 más');
    document.dispatchEvent(press('pointerup', 124));
    fixture.detectChanges();
    expect(root.querySelector('tb-timeline-tip')).toBeNull();
  });

  it('las flechas mueven y recortan todas las elegidas, y repetir la tecla es un solo paso', () => {
    const { out, barOf } = setup([bar('A', 1000, 2000, { selected: true }), bar('B', 3000, 4000, { selected: true }), bar('C', 5000, 6000)]);
    const key = (el: Element, name: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
    key(barOf('A'), 'ArrowRight');
    key(barOf('A'), 'ArrowRight');
    expect(out.many.map(edits => edits.map(e => [e.item.id, e.start, e.end]))[0]).toEqual([['A', 1040, 2040], ['B', 3040, 4040]]);
    expect(out.many[0][0].step).toBe(out.many[1][0].step);
    key(barOf('A').querySelector('.handle')!, 'ArrowLeft');
    expect(out.many[2].map(e => [e.item.id, e.start, e.end])).toEqual([['A', 960, 2000], ['B', 2960, 4000]]);
    expect(out.many[2][0].step).not.toBe(out.many[0][0].step);
    key(barOf('C'), 'ArrowRight');
    expect(out.edit.map(e => e.item.id)).toEqual(['C']);
  });
});
