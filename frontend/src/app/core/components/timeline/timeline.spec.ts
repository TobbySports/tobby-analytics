import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { TimelineComponent, type TimelineIntervalEdit, type TimelineItem } from './timeline.component';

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
    expect(root.querySelectorAll('.media-lane img, .waveform')).toHaveLength(0);
  });

  it('separa medios y codificación en dos pestañas, como Metrica', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.tabs.set(true);
    fixture.componentInstance.items.set([
      { id: 'draw-1', kind: 'drawing', label: 'Flecha', start: 1000, end: 3000, color: '#663399' },
      { id: 'pause-1', kind: 'pause', label: 'Pausa', start: 4000, end: 5000, color: '#c97a1e', locked: true },
      { id: 'event-1', kind: 'event', label: 'Pase', start: 1000, end: 3000, color: '#08788a' },
    ]);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const tabs = [...root.querySelectorAll('.tab')] as HTMLButtonElement[];
    expect(tabs.map(t => t.textContent?.trim())).toEqual(['Línea de Tiempo de Medios', 'Secuencia de Codificación']);
    // Medios: pausas arriba y dibujos.
    expect([...root.querySelectorAll('.group-heading')].map(el => el.textContent?.trim())).toEqual(['Pausas', 'Dibujos']);
    expect([...root.querySelectorAll('.bar-label')].map(el => el.textContent?.trim())).toEqual(['Pausa', 'Flecha']);
    tabs[1].click();
    fixture.detectChanges();
    expect([...root.querySelectorAll('.bar-label')].map(el => el.textContent?.trim())).toEqual(['Pase']);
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
    c.toggle.subscribe(v => out.toggle.push(v.id));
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
    expect(out.clear).toBe(1);
    const free = setup([a]);
    (free.root.querySelector('.content') as HTMLElement).dispatchEvent(press('pointerdown', 48));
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

  it('Ajustar muestra todo el video y los atajos sólo actúan con el ratón encima', () => {
    const { fixture, c, root } = setup(5_400_000); // 90 minutos
    (root.querySelector('.menu-button') as HTMLButtonElement).click();
    fixture.detectChanges();
    ([...root.querySelectorAll('.view-menu button')] as HTMLButtonElement[]).find(b => b.textContent?.includes('Ver todo'))!.click();
    expect(c.zoom()).toBeLessThan(1);
    fixture.detectChanges();
    expect(root.querySelectorAll('.tick').length).toBeLessThan(30);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '0', ctrlKey: true }));
    expect(c.zoom()).toBeLessThan(1);
    root.querySelector('.timeline')!.dispatchEvent(new Event('pointerenter'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '0', ctrlKey: true }));
    expect(c.zoom()).toBe(24);
  });

  it('al reproducir, la vista pasa de página cuando la aguja sale', () => {
    const { fixture, viewport } = setup(600_000);
    Object.defineProperty(viewport, 'clientWidth', { value: 480 });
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
});

describe('línea de tiempo: clic derecho y atajos (como Metrica)', () => {
  it('los atajos sólo actúan con el ratón encima y fuera de un campo de texto', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.detectChanges();
    const commands: string[] = [];
    fixture.componentInstance.command.subscribe(v => commands.push(v));
    const root = fixture.nativeElement as HTMLElement;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }));
    expect(commands).toEqual([]);
    root.querySelector('.timeline')!.dispatchEvent(new Event('pointerenter'));
    for (const init of [{ key: 'Delete' }, { key: 'c', ctrlKey: true }, { key: 'G', ctrlKey: true, shiftKey: true }, { key: 'i' }, { key: 'F2' }])
      document.dispatchEvent(new KeyboardEvent('keydown', { ...init, cancelable: true }));
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    input.remove();
    expect(commands).toEqual(['delete', 'copy', 'ungroup', 'snapIn', 'rename']);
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

describe('línea de tiempo: franjas de croma y tracking', () => {
  it('pinta sólo las franjas activas y abre el menú de cualquiera, también las deshabilitadas', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('strips', [
      { id: 'chroma', label: 'Croma', color: '#c3e64b', active: true },
      { id: 'field-tracking', label: 'Tracking de campo', color: '#ff4fc4', active: true, disabled: true },
    ]);
    fixture.detectChanges();
    const menus: string[] = [];
    fixture.componentInstance.stripMenu.subscribe(v => menus.push(v.strip.id));
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('.strip-bar')).toHaveLength(1);
    const buttons = [...root.querySelectorAll('.strip-button')] as HTMLButtonElement[];
    expect(buttons.map(b => b.classList.contains('off'))).toEqual([false, true]);
    buttons.forEach(b => b.click());
    expect(menus).toEqual(['chroma', 'field-tracking']);
  });
});

describe('línea de tiempo vinculada al video', () => {
  it('si el video salta con los botones (sin reproducir), la vista muestra la aguja', () => {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('end', 600_000);
    fixture.detectChanges();
    const viewport = (fixture.nativeElement as HTMLElement).querySelector('.viewport') as HTMLElement;
    Object.defineProperty(viewport, 'clientWidth', { value: 480 });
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
    expect(parseFloat(thumb.style.width)).toBeCloseTo(960 / (14_400 + 80) * 100, 1);
    thumb.setPointerCapture = vi.fn();
    const ev = (type: string, x: number, target: HTMLElement) => { const e = new MouseEvent(type, { bubbles: true, button: 0, clientX: x }); Object.defineProperty(e, 'pointerId', { value: 1 }); target.dispatchEvent(e); };
    ev('pointerdown', 10, thumb); ev('pointermove', 106, thumb); ev('pointerup', 106, thumb);
    expect(viewport.scrollLeft).toBeCloseTo(96 / 960 * (14_400 + 80), 0);
    const zoom = fixture.componentInstance.zoom();
    const knob = root.querySelector('.zoom-knob.end') as HTMLElement;
    ev('pointerdown', 200, knob); ev('pointermove', 150, thumb); ev('pointerup', 150, thumb);
    expect(fixture.componentInstance.zoom()).toBeGreaterThan(zoom);
  });
});

describe('línea de tiempo: una fila por código (como Metrica)', () => {
  @Component({
    imports: [TimelineComponent],
    template: `<app-timeline [items]="items()" [lanes]="lanes()" [showTrackTabs]="false" [start]="0" [end]="10000" (laneChoose)="chosen.push($event.lane.id + ':' + $event.additive)" (laneMenu)="menus.push($event.lane.id)" />`,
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

  it('cada código es una fila, en el orden dado, también los vacíos; los eventos solapados bajan', () => {
    const fixture = TestBed.createComponent(LanesHost);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const labels = [...root.querySelectorAll('.lane-label')].map((el) => el.textContent?.trim());
    expect(labels).toEqual(['Pase', 'Sin eventos', 'Tiro']);
    // Pase (1) + Sin eventos (1) + Tiro (2 filas por solaparse, la etiqueta solo en la primera).
    expect(root.querySelectorAll('.lane').length).toBe(4);
    expect(root.querySelectorAll('.bar').length).toBe(3);
    expect(root.querySelector('.group-heading')).toBeNull();
    expect(root.querySelector('.lane-label.selected')?.textContent?.trim()).toBe('Tiro');
  });

  it('clic en el nombre elige el código (Mayús suma) y el clic derecho pide su menú', () => {
    const fixture = TestBed.createComponent(LanesHost);
    fixture.detectChanges();
    const host = fixture.componentInstance;
    const label = (fixture.nativeElement as HTMLElement).querySelectorAll('.lane-label')[0] as HTMLElement;
    label.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    label.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    label.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(host.chosen).toEqual(['c-pase:false', 'c-pase:true', 'c-pase:false']);
    expect(host.menus).toEqual(['c-pase']);
  });
});
