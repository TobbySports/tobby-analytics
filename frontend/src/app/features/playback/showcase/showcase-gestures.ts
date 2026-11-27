/** Lado del video donde ocurrió el gesto. */
export type ShowcaseSide = 'left' | 'right';

/** Lo mínimo de un evento de puntero que usan los gestos. */
export interface GesturePointer {
  pointerId: number;
  clientX: number;
  clientY: number;
  button?: number;
}

export interface ShowcaseGestureCallbacks {
  /** Si los gestos están activos ahora (Modo Táctil y sin herramienta ni preset de dibujo en curso). */
  enabled(): boolean;
  /** Ancho y borde izquierdo del área (para saber de qué lado fue). */
  bounds(): { left: number; width: number };
  togglePlay(): void;
  /** Doble toque: +10 s a la derecha, −10 s a la izquierda. */
  seekBy(ms: number, side: ShowcaseSide): void;
  /** Mantener pulsado: a la derecha avance rápido (4×), a la izquierda hacia atrás. */
  pressStart(side: ShowcaseSide): void;
  pressEnd(side: ShowcaseSide): void;
  zoomIn(): void;
  zoomOut(): void;
  /** Tres dedos hacia arriba muestran los paneles; hacia abajo los ocultan. */
  setPanelsVisible(visible: boolean): void;
}

/** Tiempo de espera de un segundo toque (ms). */
export const DoubleTapMs = 250;
/** Mantener pulsado (ms), como `Press { time: 300 }` en la referencia. */
export const PressMs = 300;
/** Movimiento que deja de contar como toque (px), como `threshold: 10`. */
export const MoveThresholdPx = 10;
/** Salto del doble toque (ms). */
export const DoubleTapSeekMs = 10_000;
/** Recorrido de tres dedos para mostrar u ocultar los paneles (px). */
const TriPanPx = 40;
/** Cambio de distancia entre dos dedos que cuenta como un paso de zoom. */
const PinchStep = 1.25;

interface Tracked { startX: number; startY: number; x: number; y: number }

/**
 * Gestos del Showcase, como el `GestureManager` de la referencia: toque =
 * reproducir/pausar (si no sigue otro toque), doble toque = ±10 s según el lado,
 * mantener = 4× o hacia atrás mientras se mantiene, pellizco = zoom y tres dedos
 * arriba/abajo = mostrar/ocultar paneles. Funciona con dedo y con el botón
 * izquierdo del mouse.
 */
export class ShowcaseGestures {
  private readonly _pointers = new Map<number, Tracked>();
  private _tapTimer: ReturnType<typeof setTimeout> | null = null;
  private _pressTimer: ReturnType<typeof setTimeout> | null = null;
  private _pressing: ShowcaseSide | null = null;
  /** El gesto en curso ya no puede ser un toque (se movió, o hubo varios dedos). */
  private _notTap = false;
  private _pinchDistance = 0;
  private _triStartY: number | null = null;
  private _triDone = false;

  constructor(private readonly _cb: ShowcaseGestureCallbacks) {}

  down(event: GesturePointer): void {
    if (event.button !== undefined && event.button !== 0) return;
    if (!this._cb.enabled()) return;
    this._pointers.set(event.pointerId, { startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY });
    const count = this._pointers.size;
    if (count === 1) {
      this._notTap = false;
      this._triStartY = null;
      this._triDone = false;
      const side = this._side(event.clientX);
      this._clearPress();
      this._pressTimer = setTimeout(() => {
        this._pressTimer = null;
        if (this._notTap || this._pointers.size !== 1) return;
        this._pressing = side;
        this._notTap = true;
        this._cancelPendingTap();
        this._cb.pressStart(side);
      }, PressMs);
      return;
    }
    this._notTap = true;
    this._clearPress();
    if (count === 2) this._pinchDistance = this._distance();
    if (count === 3) this._triStartY = this._averageY();
  }

  move(event: GesturePointer): void {
    const tracked = this._pointers.get(event.pointerId);
    if (!tracked) return;
    tracked.x = event.clientX;
    tracked.y = event.clientY;
    const count = this._pointers.size;
    if (count === 1) {
      if (Math.hypot(tracked.x - tracked.startX, tracked.y - tracked.startY) > MoveThresholdPx) {
        this._notTap = true;
        this._clearPress();
      }
      return;
    }
    if (count === 2 && this._pinchDistance > 0) {
      const distance = this._distance();
      if (distance / this._pinchDistance >= PinchStep) {
        this._cb.zoomIn();
        this._pinchDistance = distance;
      } else if (distance / this._pinchDistance <= 1 / PinchStep) {
        this._cb.zoomOut();
        this._pinchDistance = distance;
      }
      return;
    }
    if (count === 3 && this._triStartY !== null && !this._triDone) {
      const dy = this._averageY() - this._triStartY;
      if (Math.abs(dy) >= TriPanPx) {
        this._triDone = true;
        this._cb.setPanelsVisible(dy < 0);
      }
    }
  }

  up(event: GesturePointer): void {
    const tracked = this._pointers.get(event.pointerId);
    if (!tracked) return;
    this._pointers.delete(event.pointerId);
    if (this._pressing) {
      const side = this._pressing;
      this._pressing = null;
      this._cb.pressEnd(side);
      return;
    }
    this._clearPress();
    if (this._pointers.size > 0) {
      if (this._pointers.size < 2) this._pinchDistance = 0;
      return;
    }
    if (this._notTap) return;
    const side = this._side(tracked.x);
    if (this._tapTimer) {
      this._cancelPendingTap();
      this._cb.seekBy(side === 'right' ? DoubleTapSeekMs : -DoubleTapSeekMs, side);
      return;
    }
    this._tapTimer = setTimeout(() => {
      this._tapTimer = null;
      this._cb.togglePlay();
    }, DoubleTapMs);
  }

  /** El sistema canceló el puntero (p. ej. salió de la ventana): termina lo que estaba en curso. */
  cancel(event: GesturePointer): void {
    if (!this._pointers.has(event.pointerId)) return;
    this._notTap = true;
    this.up(event);
  }

  dispose(): void {
    this._cancelPendingTap();
    this._clearPress();
    if (this._pressing) this._cb.pressEnd(this._pressing);
    this._pressing = null;
    this._pointers.clear();
  }

  private _side(x: number): ShowcaseSide {
    const { left, width } = this._cb.bounds();
    return x - left > width / 2 ? 'right' : 'left';
  }

  private _distance(): number {
    const [a, b] = [...this._pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  private _averageY(): number {
    const values = [...this._pointers.values()];
    return values.reduce((sum, p) => sum + p.y, 0) / Math.max(1, values.length);
  }

  private _clearPress(): void {
    if (this._pressTimer) clearTimeout(this._pressTimer);
    this._pressTimer = null;
  }

  private _cancelPendingTap(): void {
    if (this._tapTimer) clearTimeout(this._tapTimer);
    this._tapTimer = null;
  }
}
