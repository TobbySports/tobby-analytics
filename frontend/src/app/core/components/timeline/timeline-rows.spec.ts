import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TimelineComponent, type TimelineCommand, type TimelineItem } from './timeline.component';
import { layoutTimelineRows, type TimelineRowMemory } from './timeline-rows';

const d = (id: string, start: number, end: number, extra: Partial<TimelineItem> = {}): TimelineItem =>
  ({ id, kind: 'drawing', label: id, start, end, color: '#639', ...extra });

/** Una línea de tiempo que recuerda el reparto entre cambios, como la real. */
function board() {
  let memory: TimelineRowMemory = new Map();
  return (...items: TimelineItem[]) => {
    const layout = layoutTimelineRows(items, 'drawing', memory);
    memory = layout.memory;
    return layout.rows.map(row => row.items.map(item => item.id).join(' '));
  };
}

describe('filas de la línea de tiempo: cada barra se queda en la suya', () => {
  it('al alargar una barra, ella no se mueve y solo baja la que estorba', () => {
    const show = board();
    expect(show(d('a', 0, 1000), d('b', 1000, 2000))).toEqual(['a b']);
    // Por el final: antes bajaba «b»; por el inicio: antes bajaba la que se estiraba.
    expect(show(d('a', 0, 1500), d('b', 1000, 2000))).toEqual(['a', 'b']);
    const other = board();
    other(d('a', 0, 1000), d('b', 1000, 2000));
    expect(other(d('a', 0, 1000), d('b', 500, 2000))).toEqual(['b', 'a']);
  });

  it('la nueva conserva su fila aunque pase a empezar antes que las demás', () => {
    const show = board();
    show(d('a', 1000, 2000));
    expect(show(d('a', 1000, 2000), d('nueva', 1200, 1800))).toEqual(['a', 'nueva']);
    expect(show(d('a', 1000, 2000), d('nueva', 200, 5000))).toEqual(['a', 'nueva']);
  });

  it('la empujada vuelve a su fila al deshacer, y no empuja a otras', () => {
    const show = board();
    const c = d('c', 1200, 1900);
    show(d('a', 0, 1000), d('b', 1000, 2000), c);
    expect(show(d('a', 0, 1500), d('b', 1000, 2000), c)).toEqual(['a', 'c', 'b']);
    expect(show(d('a', 0, 1000), d('b', 1000, 2000), c)).toEqual(['a b', 'c']);
  });

  it('una fila que se vacía desaparece y borrar no desordena el resto', () => {
    const show = board();
    show(d('a', 0, 1000), d('b', 0, 1000), d('c', 0, 1000));
    expect(show(d('b', 0, 1000), d('c', 0, 1000))).toEqual(['b', 'c']);
    expect(show(d('b', 0, 1000), d('c', 3000, 4000))).toEqual(['b', 'c']);
  });

  it('nunca deja dos barras superpuestas en una fila', () => {
    let seed = 7;
    const random = (max: number) => (seed = (seed * 16807) % 2147483647) % max;
    let items = Array.from({ length: 40 }, (_, i) => { const start = random(9000); return d(`i${i}`, start, start + 100 + random(3000)); });
    let memory: TimelineRowMemory = new Map();
    for (let step = 0; step < 300; step++) {
      const at = random(items.length);
      const start = random(9000);
      items = items.map((item, i) => (i === at ? { ...item, start, end: start + 100 + random(3000) } : item));
      const before = memory.get(items[at].id)!;
      const layout = layoutTimelineRows(items, 'drawing', memory);
      memory = layout.memory;
      expect(layout.rows.flatMap(row => row.items)).toHaveLength(items.length);
      for (const { items: bars } of layout.rows) for (let i = 1; i < bars.length; i++) expect(bars[i].start).toBeGreaterThanOrEqual(bars[i - 1].end);
      // La que se editó sigue en su fila (salvo que arriba se vaciara una).
      if (before) expect(memory.get(items[at].id)!.row).toBeLessThanOrEqual(before.row);
    }
  });
});

describe('línea de tiempo: zoom, Escape, borde y barra nueva', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

  function setup(end = 600_000, items: TimelineItem[] = []) {
    const fixture = TestBed.createComponent(TimelineComponent);
    fixture.componentRef.setInput('start', 0);
    fixture.componentRef.setInput('end', end);
    fixture.componentRef.setInput('items', items);
    const root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    const viewport = root.querySelector('.viewport') as HTMLElement;
    Object.defineProperty(viewport, 'clientWidth', { value: 500, configurable: true });
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 500, width: 500 } as DOMRect);
    viewport.dispatchEvent(new Event('scroll'));
    return { fixture, c: fixture.componentInstance, root, viewport };
  }
  const pointer = (type: string, x: number) => {
    const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    return event;
  };
  const escape = () => new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });

  it('al acercar desde «todo a la vista» no pierde el sitio, aunque el navegador recorte el desplazamiento', () => {
    const { fixture, c, root, viewport } = setup(5_400_000);
    const content = root.querySelector('.content') as HTMLElement;
    let left = 0;
    // Como el navegador: no se puede desplazar más allá del ancho que ya tiene el contenido.
    Object.defineProperty(viewport, 'scrollLeft', { get: () => left, set: (v: number) => { left = Math.max(0, Math.min(v, parseFloat(content.style.width) - 500)); } });
    root.querySelector('.timeline')!.dispatchEvent(new Event('pointerenter'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ')', code: 'Digit0', shiftKey: true, cancelable: true }));
    fixture.detectChanges();
    fixture.componentRef.setInput('time', 5_340_000); // minuto 89
    fixture.detectChanges();
    for (let i = 0; i < 25; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: '+', cancelable: true }));
    const needle = 5340 * c.zoom() - left;
    expect(needle).toBeGreaterThan(0);
    expect(needle).toBeLessThan(500);
  });

  it('Escape corta el arrastre y quita la selección antes de que lo use otro atajo', () => {
    // El atajo general de salir de pantalla completa: escucha en `document` y se queda con la tecla.
    const general = vi.fn((event: Event) => event.stopImmediatePropagation());
    document.addEventListener('keydown', general);
    try {
      const { fixture, c, root } = setup(60_000, [d('a', 1000, 3000)]);
      const edits: unknown[] = [];
      const commands: TimelineCommand[] = [];
      c.edit.subscribe(edit => edits.push(edit));
      c.shortcutCommand.subscribe(command => commands.push(command));
      const bar = root.querySelector('.bar') as HTMLElement;
      bar.dispatchEvent(pointer('pointerdown', 100));
      document.dispatchEvent(pointer('pointermove', 160));
      root.dispatchEvent(escape());
      document.body.dispatchEvent(escape());
      document.dispatchEvent(pointer('pointerup', 160));
      expect(edits).toEqual([]);
      general.mockClear();
      root.querySelector('.timeline')!.dispatchEvent(new Event('pointerenter'));
      fixture.componentRef.setInput('items', [d('a', 1000, 3000, { selected: true })]);
      document.body.dispatchEvent(escape());
      expect(commands).toEqual(['deselect']);
      expect(general).not.toHaveBeenCalled();
      // Sin nada que cancelar, Escape sigue siendo de los demás.
      fixture.componentRef.setInput('items', [d('a', 1000, 3000)]);
      document.body.dispatchEvent(escape());
      expect(general).toHaveBeenCalledTimes(1);
    } finally { document.removeEventListener('keydown', general); }
  });

  it('arrastrar hasta el borde hace avanzar la vista y la barra sigue al puntero', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    const { fixture, c, root, viewport } = setup(600_000, [d('a', 10_000, 15_000)]);
    const edits: { start: number; end: number }[] = [];
    c.edit.subscribe(edit => edits.push(edit));
    root.querySelector('.handle.end')!.dispatchEvent(pointer('pointerdown', 360));
    document.dispatchEvent(pointer('pointermove', 420));
    frames.splice(0).forEach(run => run(0));
    expect(viewport.scrollLeft).toBe(0); // lejos del borde no se mueve
    document.dispatchEvent(pointer('pointermove', 499));
    for (let i = 0; i < 20; i++) frames.splice(0).forEach(run => run(0));
    fixture.detectChanges();
    expect(viewport.scrollLeft).toBeGreaterThan(200);
    document.dispatchEvent(pointer('pointerup', 499));
    expect(edits).toHaveLength(1);
    expect(edits[0].end / 1000 * 24).toBeCloseTo(360 + 139 + viewport.scrollLeft, -1);
    const stopped = viewport.scrollLeft;
    frames.splice(0).forEach(run => run(0));
    expect(viewport.scrollLeft).toBe(stopped);
  });

  it('la barra recién agregada se trae a la vista', () => {
    vi.useFakeTimers();
    const many = Array.from({ length: 30 }, (_, i) => d(`v${i}`, 1000, 2000));
    const { fixture, viewport } = setup(60_000, many);
    Object.defineProperty(viewport, 'clientHeight', { value: 320 });
    fixture.componentRef.setInput('items', [...many, d('nueva', 1000, 2000, { selected: true })]);
    fixture.detectChanges();
    vi.runAllTimers();
    expect(viewport.scrollTop).toBeGreaterThan(600);
  });

  it('mientras se arrastra se ve ya la fila en la que va a quedar cada barra', () => {
    const { fixture, root } = setup(60_000, [d('a', 1000, 3000), d('b', 3000, 5000)]);
    const labels = () => [...root.querySelectorAll('.lane')].map(row => [...row.querySelectorAll('.bar-label')].map(bar => bar.textContent).join(' '));
    expect(labels()).toEqual(['a b']);
    root.querySelector('.handle.end')!.dispatchEvent(pointer('pointerdown', 72));
    document.dispatchEvent(pointer('pointermove', 96));
    fixture.detectChanges();
    expect(labels()).toEqual(['a', 'b']);
    document.dispatchEvent(pointer('pointermove', 72));
    fixture.detectChanges();
    expect(labels()).toEqual(['a b']);
  });
});
