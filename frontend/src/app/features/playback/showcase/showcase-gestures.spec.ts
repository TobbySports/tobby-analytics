import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DoubleTapMs, PressMs, ShowcaseGestures, type ShowcaseGestureCallbacks } from './showcase-gestures';

describe('gestos del Showcase (como la referencia)', () => {
  let cb: { [K in keyof ShowcaseGestureCallbacks]: ReturnType<typeof vi.fn> };
  let gestures: ShowcaseGestures;
  let enabled = true;
  const at = (pointerId: number, clientX: number, clientY = 100) => ({ pointerId, clientX, clientY, button: 0 });

  beforeEach(() => {
    vi.useFakeTimers();
    enabled = true;
    cb = {
      enabled: vi.fn(() => enabled), bounds: vi.fn(() => ({ left: 0, width: 1000 })), togglePlay: vi.fn(), seekBy: vi.fn(),
      pressStart: vi.fn(), pressEnd: vi.fn(), zoomIn: vi.fn(), zoomOut: vi.fn(), setPanelsVisible: vi.fn(),
    };
    gestures = new ShowcaseGestures(cb as unknown as ShowcaseGestureCallbacks);
  });

  afterEach(() => vi.useRealTimers());

  it('un toque reproduce o pausa, después de esperar por si hay un segundo toque', () => {
    gestures.down(at(1, 300));
    gestures.up(at(1, 300));
    expect(cb.togglePlay).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DoubleTapMs);
    expect(cb.togglePlay).toHaveBeenCalledTimes(1);
  });

  it('doble toque: +10 s a la derecha y −10 s a la izquierda, sin reproducir/pausar', () => {
    gestures.down(at(1, 800)); gestures.up(at(1, 800));
    gestures.down(at(2, 800)); gestures.up(at(2, 800));
    gestures.down(at(3, 200)); gestures.up(at(3, 200));
    vi.advanceTimersByTime(50);
    gestures.down(at(4, 200)); gestures.up(at(4, 200));
    vi.advanceTimersByTime(DoubleTapMs * 2);
    expect(cb.seekBy).toHaveBeenNthCalledWith(1, 10_000, 'right');
    expect(cb.seekBy).toHaveBeenNthCalledWith(2, -10_000, 'left');
    expect(cb.togglePlay).not.toHaveBeenCalled();
  });

  it('mantener pulsado: a la derecha avance rápido y a la izquierda hacia atrás, mientras dura', () => {
    gestures.down(at(1, 900));
    vi.advanceTimersByTime(PressMs);
    expect(cb.pressStart).toHaveBeenCalledWith('right');
    gestures.up(at(1, 900));
    expect(cb.pressEnd).toHaveBeenCalledWith('right');
    gestures.down(at(2, 100));
    vi.advanceTimersByTime(PressMs);
    gestures.up(at(2, 100));
    expect(cb.pressStart).toHaveBeenLastCalledWith('left');
    expect(cb.pressEnd).toHaveBeenLastCalledWith('left');
    vi.advanceTimersByTime(DoubleTapMs);
    expect(cb.togglePlay).not.toHaveBeenCalled();
  });

  it('arrastrar no es un toque ni un mantener', () => {
    gestures.down(at(1, 300));
    gestures.move(at(1, 340));
    vi.advanceTimersByTime(PressMs);
    gestures.up(at(1, 340));
    vi.advanceTimersByTime(DoubleTapMs);
    expect(cb.togglePlay).not.toHaveBeenCalled();
    expect(cb.pressStart).not.toHaveBeenCalled();
  });

  it('pellizco: separar los dedos acerca y juntarlos aleja', () => {
    gestures.down(at(1, 400)); gestures.down(at(2, 500));
    gestures.move(at(2, 560));
    expect(cb.zoomIn).toHaveBeenCalledTimes(1);
    gestures.move(at(2, 450));
    expect(cb.zoomOut).toHaveBeenCalledTimes(1);
    gestures.up(at(2, 450)); gestures.up(at(1, 400));
    vi.advanceTimersByTime(DoubleTapMs);
    expect(cb.togglePlay).not.toHaveBeenCalled();
  });

  it('tres dedos hacia arriba muestran los paneles y hacia abajo los ocultan', () => {
    [1, 2, 3].forEach((id) => gestures.down(at(id, 100 * id, 300)));
    [1, 2, 3].forEach((id) => gestures.move(at(id, 100 * id, 250)));
    expect(cb.setPanelsVisible).toHaveBeenCalledWith(true);
    [1, 2, 3].forEach((id) => gestures.up(at(id, 100 * id, 250)));
    [4, 5, 6].forEach((id) => gestures.down(at(id, 100 * id, 300)));
    [4, 5, 6].forEach((id) => gestures.move(at(id, 100 * id, 360)));
    expect(cb.setPanelsVisible).toHaveBeenLastCalledWith(false);
  });

  it('sin Modo Táctil (o con un preset de dibujo en curso) no hace nada; el botón derecho tampoco', () => {
    enabled = false;
    gestures.down(at(1, 300)); gestures.up(at(1, 300));
    enabled = true;
    gestures.down({ ...at(2, 300), button: 2 }); gestures.up({ ...at(2, 300), button: 2 });
    vi.advanceTimersByTime(PressMs + DoubleTapMs);
    expect(cb.togglePlay).not.toHaveBeenCalled();
    expect(cb.pressStart).not.toHaveBeenCalled();
  });
});
