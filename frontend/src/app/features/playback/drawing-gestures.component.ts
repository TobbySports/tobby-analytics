import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, effect, inject, output, signal, viewChild } from '@angular/core';
import type { AnnotationDocument } from '../../core/services/database/annotation-database';
import { AnnotationEditorService } from '../../core/services/rendering/annotation-editor.service';
import { TimelineTracksService } from '../../core/services/timeline-tracks.service';
import { DrawingSessionService, type CanvasGesture } from '../../core/services/rendering/drawing-session.service';
import type { Point2 } from '../../core/services/rendering/rendering.model';

/** Menos que esto es un clic, no un trazo. */
const ClickSlop = 5;
/** Cada cuánto se busca un dibujo a lo largo del camino del borrador, en píxeles. */
const EraserStep = 6;
const EraserRadius = 7;
/** Lo que tarda en apagarse la estela del puntero. */
const LaserFadeMs = 1100;

interface LaserPoint extends Point2 {
  at: number;
  /** Empieza un trazo nuevo: no se une con el anterior. */
  first: boolean;
}

/**
 * Los gestos de la barra flotante que no dibujan: el lazo (rodear para elegir), el borrador,
 * el puntero láser y el clic que pone una visualización. Escucha antes que el lienzo sólo
 * mientras uno está activo; la rueda, el botón central y el clic derecho siguen siendo suyos.
 */
@Component({
  selector: 'tb-drawing-gestures',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <canvas #trail></canvas>
    @if (loop(); as path) {
      <svg aria-hidden="true"><path class="under" [attr.d]="path"/><path [attr.d]="path"/></svg>
    }
    @if (rubber(); as at) { <i class="rubber" [class.down]="at.down" [style.left.px]="at.x" [style.top.px]="at.y"></i> }
  `,
  styles: `
    :host, canvas, svg { position:absolute; inset:0; width:100%; height:100%; pointer-events:none }
    :host { z-index:2 }
    path { fill:#63edb01c; stroke:#63edb0; stroke-width:1.8; stroke-linejoin:round; stroke-dasharray:6 5 }
    .under { fill:none; stroke:#0009; stroke-width:3.4; stroke-dasharray:none }
    .rubber { position:absolute; width:20px; height:20px; margin:-10px; box-sizing:border-box; border:1.5px solid #fff; border-radius:50%; background:#f4778c55; box-shadow:0 0 0 1px #0008 }
    .rubber.down { background:#f4778caa }
  `,
})
export class DrawingGesturesComponent implements AfterViewInit, OnDestroy {
  private readonly _session = inject(DrawingSessionService);
  private readonly _editor = inject(AnnotationEditorService);
  private readonly _tracks = inject(TimelineTracksService);
  private readonly _host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly _trailRef = viewChild.required<ElementRef<HTMLCanvasElement>>('trail');

  /** Dónde se hizo clic con una visualización lista en la barra. */
  readonly place = output<{ clientX: number; clientY: number }>();
  readonly failed = output<unknown>();

  protected readonly loop = signal<string | null>(null);
  protected readonly rubber = signal<(Point2 & { down: boolean }) | null>(null);

  private _stage: HTMLElement | null = null;
  private _pointer: number | null = null;
  private _path: Point2[] = [];
  private _additive = false;
  /** Lo que el borrador lleva quitado en este trazo (aún sin guardar). */
  private readonly _erased = new Map<string, AnnotationDocument[]>();
  private _laser: LaserPoint[] = [];
  private _laserAt: Point2 | null = null;
  private _frame = 0;

  constructor() {
    effect(() => {
      const gesture = this._session.gesture();
      this._cancel();
      this.rubber.set(null);
      this._laserAt = null;
      if (gesture !== 'laser') this._laser = [];
      this._drawLaser();
      const stage = this._stage ?? this._host.nativeElement.parentElement;
      if (gesture) stage?.setAttribute('data-gesture', gesture);
      else stage?.removeAttribute('data-gesture');
    });
  }

  ngAfterViewInit(): void {
    this._stage = this._host.nativeElement.parentElement;
    for (const [name, listener] of this._listeners) this._stage?.addEventListener(name, listener, { capture: true, passive: false });
  }

  ngOnDestroy(): void {
    for (const [name, listener] of this._listeners) this._stage?.removeEventListener(name, listener, { capture: true });
    this._stage?.removeAttribute('data-gesture');
    cancelAnimationFrame(this._frame);
    if (this._erased.size) this._session.previewItems([]);
  }

  private readonly _listeners: readonly (readonly [string, (event: Event) => void])[] = [
    ['pointerdown', (e) => this._down(e as PointerEvent)],
    ['pointermove', (e) => this._move(e as PointerEvent)],
    ['pointerup', (e) => this._up(e as PointerEvent)],
    ['pointercancel', () => this._cancel()],
    ['pointerleave', (e) => e.target === this._stage && this._leave()],
    ['dblclick', (e) => this._session.gesture() && this._onCanvas(e) && this._own(e)],
  ];

  private _onCanvas(event: Event): boolean {
    return event.target instanceof HTMLCanvasElement || event.target === this._stage;
  }

  private _own(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
  }

  private _down(event: PointerEvent): void {
    const gesture = this._session.gesture();
    if (!gesture || event.button !== 0 || !this._onCanvas(event)) return;
    this._own(event);
    if (this._pointer !== null) return;
    this._session.controller?.input.focus();
    this._pointer = event.pointerId;
    this._stage!.setPointerCapture?.(event.pointerId);
    this._path = [this._client(event)];
    this._additive = event.shiftKey;
    if (gesture === 'eraser') this._erase(this._path[0]);
    this._follow(gesture, event, true);
  }

  private _move(event: PointerEvent): void {
    const gesture = this._session.gesture();
    if (!gesture || (this._pointer !== null && event.pointerId !== this._pointer)) return;
    // Con el botón central el lienzo se desplaza: eso sigue siendo suyo.
    if (this._pointer === null && event.buttons) return;
    this._own(event);
    if (this._pointer !== null) {
      for (const step of event.getCoalescedEvents?.() ?? []) this._extend(gesture, this._client(step));
      this._extend(gesture, this._client(event));
    }
    this._follow(gesture, event, false);
  }

  private _extend(gesture: CanvasGesture, to: Point2): void {
    const last = this._path[this._path.length - 1];
    const distance = Math.hypot(to.x - last.x, to.y - last.y);
    if (distance < 1.5) return;
    if (gesture === 'eraser') {
      const steps = Math.max(1, Math.ceil(distance / EraserStep));
      for (let i = 1; i <= steps; i++) this._erase({ x: last.x + ((to.x - last.x) * i) / steps, y: last.y + ((to.y - last.y) * i) / steps });
    }
    this._path.push(to);
  }

  /** Lo que se ve junto al puntero. */
  private _follow(gesture: CanvasGesture, event: PointerEvent, first: boolean): void {
    const at = this._local(this._client(event));
    if (gesture === 'eraser') this.rubber.set({ ...at, down: this._pointer !== null });
    else if (gesture === 'lasso' && this._path.length > 2) {
      this.loop.set(`M${this._path.map((p) => this._local(p)).map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}Z`);
    } else if (gesture === 'laser') {
      this._laserAt = at;
      if (this._pointer !== null) this._laser.push({ ...at, at: performance.now(), first });
      this._drawLaser();
    }
  }

  private _up(event: PointerEvent): void {
    if (this._pointer === null || event.pointerId !== this._pointer) return;
    const gesture = this._session.gesture();
    const path = this._path;
    const end = this._client(event);
    this._own(event);
    this._pointer = null;
    this._path = [];
    this.loop.set(null);
    try {
      if (gesture === 'lasso') this._select(path, end);
      else if (gesture === 'eraser') this._commitErase();
      else if (gesture === 'place') this.place.emit({ clientX: end.x, clientY: end.y });
    } catch (error) {
      this.failed.emit(error);
    }
    if (gesture === 'eraser') this.rubber.update((v) => v && { ...v, down: false });
  }

  private _leave(): void {
    if (this._pointer !== null) return;
    this.rubber.set(null);
    this._laserAt = null;
    this._drawLaser();
  }

  private _cancel(): void {
    this._pointer = null;
    this._path = [];
    this.loop.set(null);
    if (this._erased.size) {
      this._erased.clear();
      this._session.previewItems([]);
    }
  }

  /**
   * La visualización completa a la que pertenece esa pieza (con un anillo, también su enlace).
   * Un grupo armado a mano no arrastra a los demás dibujos. `piece`: lo mismo que elige un clic.
   */
  private _whole(rendererId: string, piece = false): string | null {
    const items = new Map(this._session.items().map((item) => [item._id, item]));
    let item = items.get(this._session.controller?.selectionTarget(rendererId, false) ?? '');
    for (let depth = 0; item && !piece && depth < 32; depth++) {
      const parent: AnnotationDocument | undefined = item.presetAnnotationId && item.parentId ? items.get(item.parentId) : undefined;
      if (!parent?.presetAnnotationId) break;
      item = parent;
    }
    return item?._id ?? null;
  }

  // -- Lazo -------------------------------------------------------------------------

  /** Elige lo rodeado y suelta el lazo, para moverlo o editarlo enseguida; sin moverse, elige lo que se toca. */
  private _select(path: readonly Point2[], end: Point2): void {
    const controller = this._session.controller;
    if (!controller) return;
    const tap = path.every((point) => Math.hypot(point.x - path[0].x, point.y - path[0].y) < ClickSlop);
    const hits = tap ? [controller.input.pick(end.x, end.y)?.rendererId ?? ''] : controller.input.inside(path);
    const ids = new Set(this._additive ? this._session.selection() : []);
    for (const hit of hits) {
      const id = hit ? this._whole(hit, tap) : null;
      if (id) ids.add(id);
    }
    if (ids.size) this._session.select([...ids]);
    else controller.input.setSelection([]);
  }

  // -- Borrador ---------------------------------------------------------------------

  /** Quita lo que toca la goma: su centro o cualquiera de sus bordes. */
  private _erase(at: Point2): void {
    const r = EraserRadius;
    const input = this._session.controller?.input;
    const hits = [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]].map(([x, y]) => input?.pick(at.x + x, at.y + y, true)?.rendererId);
    for (const hit of new Set(hits)) if (hit) this._remove(this._whole(hit));
  }

  private _remove(id: string | null): void {
    const target = this._session.target();
    if (!id || !target || this._erased.has(id) || this._tracks.isLocked('drawing')) return;
    const tree = this._editor.selectedTree(target, [id]);
    this._erased.set(id, tree);
    this._session.previewItems([...this._erased.values()].flat().map((item) => ({ ...item, options: { ...item.options!, isVisible: { checked: false } } })));
  }

  /** Todo lo que tocó el trazo se borra en un solo paso de deshacer. */
  private _commitErase(): void {
    const ids = [...this._erased.keys()];
    this._erased.clear();
    this._session.previewItems([]);
    const target = this._session.target();
    if (!ids.length || !target) return;
    this._editor.remove(target, ids);
    this._session.controller?.input.setSelection(this._session.selection().filter((id) => !ids.includes(id)));
  }

  // -- Puntero láser ------------------------------------------------------------------

  /** El punto rojo y su estela: se pintan encima y nunca se guardan. */
  private _drawLaser(): void {
    cancelAnimationFrame(this._frame);
    const canvas = this._trailRef().nativeElement;
    const context = canvas.getContext?.('2d');
    if (!context) return;
    const now = performance.now();
    this._laser = this._laser.filter((point) => now - point.at < LaserFadeMs);
    const ratio = devicePixelRatio || 1;
    const [width, height] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)];
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    context.lineCap = 'round';
    for (const [stroke, size] of [['#ff2a2a', 9], ['#ff3b3b', 4.5], ['#ffe9e6', 1.6]] as const) {
      context.strokeStyle = stroke;
      for (let i = 1; i < this._laser.length; i++) {
        const [a, b] = [this._laser[i - 1], this._laser[i]];
        if (b.first) continue;
        const life = 1 - (now - b.at) / LaserFadeMs;
        context.globalAlpha = life * (size > 8 ? 0.28 : 0.9);
        context.lineWidth = size * (0.35 + 0.65 * life);
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.stroke();
      }
    }
    context.globalAlpha = 1;
    const at = this._laserAt;
    if (at) {
      const glow = context.createRadialGradient(at.x, at.y, 0, at.x, at.y, 15);
      glow.addColorStop(0, '#fff2f0');
      glow.addColorStop(0.2, '#ff3b3b');
      glow.addColorStop(0.45, '#ff202088');
      glow.addColorStop(1, '#ff202000');
      context.fillStyle = glow;
      context.beginPath();
      context.arc(at.x, at.y, 15, 0, Math.PI * 2);
      context.fill();
    }
    if (this._laser.length) this._frame = requestAnimationFrame(() => this._drawLaser());
  }

  // -- Coordenadas --------------------------------------------------------------------

  private _client(event: MouseEvent): Point2 {
    return { x: event.clientX, y: event.clientY };
  }

  private _local(point: Point2): Point2 {
    const rect = this._stage!.getBoundingClientRect();
    return { x: point.x - rect.left, y: point.y - rect.top };
  }
}
