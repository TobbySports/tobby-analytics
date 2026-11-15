import { AfterViewInit, Component, computed, effect, ElementRef, input, OnDestroy, output, signal, untracked, viewChild } from '@angular/core';
import { formatSequenceTime } from '../../utils/time.utils';

export interface TimelineItem {
  id: string;
  kind: 'event' | 'drawing' | 'pause';
  label: string;
  start: number;
  end: number;
  color: string;
  locked?: boolean;
  selected?: boolean;
  /** Grupo al que pertenece (sus hijos van debajo y se mueven con él). */
  parentId?: string | null;
  /** Grupo con hijos: se pliega o despliega con ▸/▾. */
  hasChildren?: boolean;
  expanded?: boolean;
  /** Fila de código a la que pertenece (eventos de codificación). */
  laneId?: string;
}

/** Una fila de código de la secuencia de codificación (nombre a la izquierda, sus eventos en la fila). */
export interface TimelineLane { id: string; label: string; color: string; selected?: boolean }

/** Acciones de teclado de la línea de tiempo (las ejecuta el panel que la usa). */
export type TimelineCommand = 'addPause' | 'delete' | 'cut' | 'copy' | 'paste' | 'duplicate' | 'selectAll' | 'deselect' | 'rename'
  | 'group' | 'ungroup' | 'snapIn' | 'snapOut' | 'bringFront' | 'sendBack';
/** Clic derecho: sobre una barra (`item`) o en un espacio vacío (`time`). */
export interface TimelineMenuEvent { item: TimelineItem | null; time: number; x: number; y: number; track?: TimelineTrack }
export interface TimelineLaneEvent { lane: TimelineLane; additive: boolean }
export interface TimelineLaneMenuEvent { lane: TimelineLane; x: number; y: number }

/** Teclas → acción, como en Metrica. `ctrl` vale también para Cmd. */
export const TimelineShortcuts: readonly { key: string; ctrl?: boolean; shift?: boolean; command: TimelineCommand; label: string }[] = [
  { key: 'p', command: 'addPause', label: 'P' },
  { key: 'delete', command: 'delete', label: 'Supr' },
  { key: 'backspace', command: 'delete', label: 'Retroceso' },
  { key: 'x', ctrl: true, command: 'cut', label: 'Ctrl+X' },
  { key: 'c', ctrl: true, command: 'copy', label: 'Ctrl+C' },
  { key: 'v', ctrl: true, command: 'paste', label: 'Ctrl+V' },
  { key: 'd', ctrl: true, command: 'duplicate', label: 'Ctrl+D' },
  { key: 'a', ctrl: true, command: 'selectAll', label: 'Ctrl+A' },
  { key: 'escape', command: 'deselect', label: 'Esc' },
  { key: 'f2', command: 'rename', label: 'F2' },
  { key: 'g', ctrl: true, command: 'group', label: 'Ctrl+G' },
  { key: 'g', ctrl: true, shift: true, command: 'ungroup', label: 'Ctrl+Shift+G' },
  { key: 'i', command: 'snapIn', label: 'I' },
  { key: 'o', command: 'snapOut', label: 'O' },
  { key: ']', ctrl: true, command: 'bringFront', label: 'Ctrl+]' },
  { key: '[', ctrl: true, command: 'sendBack', label: 'Ctrl+[' },
];
export function timelineShortcutLabel(command: TimelineCommand): string {
  return TimelineShortcuts.find(s => s.command === command)?.label ?? '';
}

/** Franja de arriba (croma, tracking…): un botón con su menú y, si está activa, una barra a lo largo del video. */
export interface TimelineStrip {
  id: string;
  label: string;
  color: string;
  /** Pinta la barra (ej. hay colores de croma). */
  active: boolean;
  /** Visible pero todavía sin funcionar. */
  disabled?: boolean;
  hint?: string;
}

/** Una fila: un encabezado o varias barras que no se superponen. */
interface TimelineRow { key: string; heading?: 'event' | 'drawing' | 'pause'; items: TimelineItem[]; depth: number; lane?: TimelineLane }

/**
 * Filas como en Metrica: los hermanos que no se superponen comparten fila
 * (la primera donde entren); un grupo desplegado va en su propia fila con
 * sus hijos debajo, un nivel más adentro.
 */
export function packTimelineRows(items: readonly TimelineItem[], kind: 'event' | 'drawing' | 'pause'): TimelineRow[] {
  const ids = new Set(items.map(item => item.id));
  const children = new Map<string | null, TimelineItem[]>();
  for (const item of items) {
    const parent = item.parentId && ids.has(item.parentId) ? item.parentId : null;
    const list = children.get(parent);
    if (list) list.push(item); else children.set(parent, [item]);
  }
  const rows: TimelineRow[] = [];
  const visit = (parent: string | null, depth: number) => {
    let block: { items: TimelineItem[]; end: number }[] = [];
    const flush = () => {
      block.forEach((row, index) => rows.push({ key: `${kind}:${parent ?? 'root'}:${rows.length}:${row.items[0].id}:${index}`, items: row.items, depth }));
      block = [];
    };
    // Por inicio: así "entra en la fila" es sólo comparar con la última barra de esa fila.
    const siblings = [...(children.get(parent) ?? [])].sort((a, b) => a.start - b.start || a.end - b.end);
    for (const item of siblings) {
      if (item.hasChildren && item.expanded && depth < 32) {
        flush();
        rows.push({ key: `${kind}:group:${item.id}`, items: [item], depth });
        visit(item.id, depth + 1);
        continue;
      }
      const row = block.find(candidate => candidate.end <= item.start);
      if (row) { row.items.push(item); row.end = item.end; } else block.push({ items: [item], end: item.end });
    }
    flush();
  };
  visit(null, 0);
  return rows;
}

export interface TimelineIntervalEdit {
  item: TimelineItem;
  start: number;
  end: number;
}
export interface TimelineView { start: number; end: number; zoom: number }
export type TimelineTrack = 'all' | 'event' | 'drawing';

type DragMode = 'move' | 'start' | 'end';
type FocusEdge = 'start' | 'end' | 'move';
interface DragMember { item: TimelineItem; start: number; end: number }
interface DragState {
  item: TimelineItem;
  mode: DragMode;
  x: number;
  start: number;
  end: number;
  pointerId: number;
  /** Lo que se mueve junto (la selección al arrastrar una barra seleccionada). */
  members: DragMember[];
  /** Pasó el umbral: recién ahí cuenta como arrastre y no como clic. */
  started: boolean;
  /** Clic sin arrastrar sobre una barra ya seleccionada: deja sólo esa seleccionada. */
  collapseOnClick: boolean;
}

/** Etiqueta de la regla como en Metrica: mm:ss sin horas (60:00, 90:00…); con centésimas sólo con mucho zoom. */
export function formatRulerTime(ms: number, stepMs = 1000): string {
  const value = Math.max(0, Math.round(ms));
  const totalSeconds = Math.floor(value / 1000);
  const label = `${String(Math.floor(totalSeconds / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`;
  return stepMs < 1000 ? `${label},${String(Math.floor((value % 1000) / 10)).padStart(2, '0')}` : label;
}

/** Píxeles que hay que mover antes de que un clic se vuelva arrastre. */
export const DragThresholdPx = 5;
/** Zoom por defecto y límites, en píxeles por segundo. */
export const DefaultZoom = 24;
export const MaxZoom = 400;
/** Cada paso de la rueda con Ctrl acerca o aleja un 10 %. */
const WheelZoomStep = 0.1;

/** Carriles de tiempo reutilizables; las decisiones de guardado quedan en el panel que lo usa. */
@Component({
  selector: 'app-timeline',
  template: `
    <section class="timeline" aria-label="Línea de tiempo" (pointerenter)="hovered = true" (pointerleave)="hovered = false"
      (pointerdown)="menuOpen.set(null)"
      (contextmenu)="onContextMenu($event, null)">
      <!-- Como Metrica: una pestaña por línea de tiempo, cada una con su menú ≡. -->
      <div class="tabs" role="tablist" aria-label="Líneas de tiempo">
        @if (showTrackTabs()) {
          <button type="button" role="tab" class="tab" [attr.aria-selected]="track() === 'drawing'" (click)="setTrack('drawing')">Línea de Tiempo de Medios{{ mediaTitle() ? ': ' + mediaTitle() : '' }}</button>
          <button type="button" class="menu-button" (pointerdown)="$event.stopPropagation()" aria-label="Menú de la línea de tiempo de medios" (click)="toggleMenu('drawing')">≡</button>
          <button type="button" role="tab" class="tab" [attr.aria-selected]="track() === 'event'" (click)="setTrack('event')">Secuencia de Codificación{{ codingTitle() ? ': ' + codingTitle() : '' }}</button>
          <button type="button" class="menu-button" (pointerdown)="$event.stopPropagation()" aria-label="Menú de la secuencia de codificación" (click)="toggleMenu('event')">≡</button>
        } @else {
          <span class="tab" aria-selected="true">{{ eventLabel() }}</span>
          <button type="button" class="menu-button" (pointerdown)="$event.stopPropagation()" aria-label="Menú de la línea de tiempo" (click)="toggleMenu('all')">≡</button>
        }
        @if (menuOpen()) {
          <div class="view-menu" role="menu" (pointerdown)="$event.stopPropagation()">
            <button type="button" role="menuitem" (click)="zoomIn(); menuOpen.set(null)">Acercar <kbd>Ctrl++</kbd></button>
            <button type="button" role="menuitem" (click)="zoomOut(); menuOpen.set(null)">Alejar <kbd>Ctrl+−</kbd></button>
            <button type="button" role="menuitem" (click)="zoomToFit(); menuOpen.set(null)">Ver todo el video</button>
            <button type="button" role="menuitem" (click)="zoomReset(); menuOpen.set(null)">Zoom normal <kbd>Ctrl+0</kbd></button>
            <p class="menu-hint">Ctrl+rueda: zoom · Shift+rueda: desplazar · Shift+clic: sumar a la selección · clic derecho: acciones</p>
          </div>
        }
      </div>
      @if (strips().length) {
        <div class="strips" role="group" aria-label="Franjas">
          @for (strip of strips(); track strip.id) {
            <button type="button" class="strip-button" [class.off]="strip.disabled" [attr.title]="strip.hint ?? strip.label"
              [attr.aria-label]="'Menú de ' + strip.label" (click)="openStrip($event, strip)">
              <span class="dot" [style.background]="strip.color"></span>{{ strip.label }} <span class="lines" aria-hidden="true">≡</span></button>
          }
        </div>
      }
      <div class="frame">
      <div #viewport class="viewport" (scroll)="onScroll()" (wheel)="onWheel($event)">
        <div #content class="content" [style.width.px]="contentWidth()" [style.height.px]="contentHeight()"
          (pointerdown)="onBackgroundPointer($event)" (pointermove)="moveRulerPointer($event)"
          (pointerup)="endRulerPointer($event)" (pointercancel)="endRulerPointer($event)">
          <div class="ruler" (pointerdown)="onRulerPointer($event)" (pointermove)="moveRulerPointer($event)"
            (pointerup)="endRulerPointer($event)" (pointercancel)="endRulerPointer($event)">
            @for (tick of minorTicks(); track tick) {
              <span class="minor" [style.left.px]="x(tick)" aria-hidden="true"></span>
            }
            @for (tick of ticks(); track tick.time) {
              <span class="tick" [style.left.px]="x(tick.time)">{{ rulerLabel(tick.time) }}</span>
            }
            @if (focusStart() !== null && focusEnd() !== null) {
              <div class="focus-band" [style.left.px]="x(focusInterval().start)"
                [style.width.px]="x(focusInterval().end) - x(focusInterval().start)" aria-hidden="true"></div>
              <!-- Franja de arriba del tramo: arrastrarla mueve el tramo completo; el resto de la regla sigue saltando en el tiempo. -->
              <div class="focus-grip" title="Arrastra para mover el tramo completo" [style.left.px]="x(focusInterval().start)"
                [style.width.px]="x(focusInterval().end) - x(focusInterval().start)"
                (pointerdown)="beginFocusDrag($event, 'move')" (pointermove)="moveFocusDrag($event)"
                (pointerup)="endFocusDrag($event)" (pointercancel)="cancelFocusDrag($event)"></div>
              <span class="focus-handle" role="slider" tabindex="0" aria-label="Inicio del tramo de reproducción"
                [attr.aria-valuemin]="start()" [attr.aria-valuemax]="focusInterval().end" [attr.aria-valuenow]="focusInterval().start"
                [style.left.px]="x(focusInterval().start)" (pointerdown)="beginFocusDrag($event, 'start')"
                (pointermove)="moveFocusDrag($event)" (pointerup)="endFocusDrag($event)"
                (pointercancel)="cancelFocusDrag($event)" (keydown.arrowleft)="nudgeFocus($event, 'start', -1)"
                (keydown.arrowright)="nudgeFocus($event, 'start', 1)"></span>
              <span class="focus-handle end" role="slider" tabindex="0" aria-label="Fin del tramo de reproducción"
                [attr.aria-valuemin]="focusInterval().start" [attr.aria-valuemax]="focusBoundaryEnd()" [attr.aria-valuenow]="focusInterval().end"
                [style.left.px]="x(focusInterval().end)" (pointerdown)="beginFocusDrag($event, 'end')"
                (pointermove)="moveFocusDrag($event)" (pointerup)="endFocusDrag($event)"
                (pointercancel)="cancelFocusDrag($event)" (keydown.arrowleft)="nudgeFocus($event, 'end', -1)"
                (keydown.arrowright)="nudgeFocus($event, 'end', 1)"></span>
            }
          </div>
          @for (strip of activeStrips(); track strip.id; let i = $index) {
            <div class="strip-bar" [style.top.px]="32 + i * 4" [style.left.px]="x(start())" [style.width.px]="x(end()) - x(start())"
              [style.background]="strip.color" [attr.title]="strip.label" aria-hidden="true"></div>
          }
          @if (recordingStart() !== null) {
            <!-- Como Metrica: el tramo que se está grabando, en rojo, desde donde se pulsó R hasta la aguja. -->
            <div class="recording-overlay" aria-hidden="true" [style.left.px]="x(recordingLeft())" [style.width.px]="recordingWidth()"></div>
          }
          <div class="playhead" [class.recording]="recordingStart() !== null" [style.left.px]="x(time())" role="slider" aria-label="Aguja de reproducción"
            [attr.aria-valuenow]="time()" (pointerdown)="beginNeedle($event)" (pointermove)="moveRulerPointer($event)"
            (pointerup)="endRulerPointer($event)" (pointercancel)="endRulerPointer($event)"><span class="needle-cap" aria-hidden="true"></span></div>
          @if (showMedia()) {
            <!-- Como Metrica: sólo la barra azul con el nombre del video (sin miniaturas ni onda). -->
            <div class="media-lane" [style.top.px]="32 + activeStrips().length * 4">
              <div class="media-bar" [style.left.px]="x(start())" [style.width.px]="x(end()) - x(start())">
                <span class="media-label" [style.left.px]="scrollLeftPx()">{{ mediaLabel() || 'Video' }}</span>
              </div>
            </div>
          }
          @for (row of visibleRows(); track row.key) {
            @if (!row.heading) {
            <div class="lane" [style.top.px]="32 + mediaHeight() + row.index * 32" [class.drawing]="row.items[0]?.kind === 'drawing'" [class.pause]="row.items[0]?.kind === 'pause'"
              [style.--depth]="row.depth" [class.nested]="row.depth > 0">
              @if (row.lane; as lane) {
                <button type="button" class="lane-label" [class.selected]="lane.selected" [style.left.px]="scrollLeftPx()" [style.--lane-color]="lane.color"
                  [attr.title]="'Código ' + lane.label" (pointerdown)="$event.stopPropagation()" (click)="laneChoose.emit({ lane, additive: $event.shiftKey || $event.ctrlKey })"
                  (contextmenu)="onLaneMenu($event, lane)">{{ lane.label }}</button>
              }
              @for (item of row.items; track item.id) {
              <div class="bar" [class.selected]="item.selected" [class.locked]="item.locked"
                [style.left.px]="x(displayInterval(item).start)" [style.width.px]="barWidth(item)"
                [style.--bar-color]="item.color" [attr.title]="item.label + ' · ' + format(item.start) + '–' + format(item.end)"
                (pointerdown)="beginDrag($event, item, 'move')" (pointermove)="drag($event)" (pointerup)="endDrag($event)" (pointercancel)="cancelDrag($event)"
                (dblclick)="seekItem($event, item)" (contextmenu)="onContextMenu($event, item)">
                <span class="handle" role="button" tabindex="0" [attr.aria-label]="'Editar inicio de ' + item.label"
                  (pointerdown)="beginDrag($event, item, 'start')" (keydown.arrowleft)="nudge($event, item, 'start', -1)" (keydown.arrowright)="nudge($event, item, 'start', 1)"></span>
                @if (item.hasChildren) {
                  <button type="button" class="expand" [attr.aria-label]="(item.expanded ? 'Plegar ' : 'Desplegar ') + item.label"
                    [attr.aria-expanded]="!!item.expanded" (pointerdown)="$event.stopPropagation()" (dblclick)="$event.stopPropagation()"
                    (click)="toggleExpand.emit(item)">{{ item.expanded ? '▾' : '▸' }}</button>
                }
                <span class="bar-label">{{ item.label }}</span>
                <span class="handle" role="button" tabindex="0" [attr.aria-label]="'Editar fin de ' + item.label"
                  (pointerdown)="beginDrag($event, item, 'end')" (keydown.arrowleft)="nudge($event, item, 'end', -1)" (keydown.arrowright)="nudge($event, item, 'end', 1)"></span>
              </div>
              }
            </div>
            } @else {
              <div class="group-heading" [style.top.px]="32 + mediaHeight() + row.index * 32">{{ row.heading === 'event' ? eventLabel() : row.heading === 'pause' ? 'Pausas' : 'Dibujos' }}</div>
            }
          }
        </div>
      </div>
      <!-- Barra de zoom (como Metrica): el tramo visible; se arrastra para desplazar y sus círculos para acercar o alejar. -->
      <div #zoombar class="zoombar" aria-label="Zoom de la línea de tiempo">
        <div class="zoom-thumb" [style.left.%]="thumb().left" [style.width.%]="thumb().width"
          (pointerdown)="beginZoombar($event, 'move')" (pointermove)="moveZoombar($event)" (pointerup)="endZoombar($event)" (pointercancel)="endZoombar($event)">
          <span class="zoom-knob" role="slider" aria-label="Inicio de lo visible" (pointerdown)="beginZoombar($event, 'start')"></span>
          <span class="zoom-knob end" role="slider" aria-label="Fin de lo visible" (pointerdown)="beginZoombar($event, 'end')"></span>
        </div>
      </div>
      </div>
      @if (!filteredItems().length) { <p class="empty">No hay elementos en estos carriles.</p> }
    </section>
  `,
  styles: `
    /* Tema oscuro como el de Metrica. */
    :host { display: block; min-width: 0; --tl-bg: #0d1424; --tl-panel: #121b2e; --tl-lane: #0f1729; --tl-line: #24324a; --tl-text: #d6deea;
      --tl-muted: #8a97ad; --tl-accent: #22d3ee; --tl-needle: #5b8def; color: var(--tl-text); }
    .timeline { position: relative; background: var(--tl-bg); border-radius: .3rem; padding: .25rem .4rem .4rem; }
    .tabs { position: relative; display: flex; align-items: center; gap: .1rem; flex-wrap: wrap; }
    .tab { background: transparent; border: 0; color: var(--tl-muted); font: inherit; font-size: .9rem; padding: .2rem .35rem; cursor: pointer; }
    .tab[aria-selected="true"] { color: var(--tl-accent); text-decoration: underline; }
    .menu-button { background: transparent; border: 0; color: var(--tl-text); font-size: 1.05rem; padding: 0 .55rem 0 .1rem; cursor: pointer; }
    .view-menu { position: absolute; top: 100%; left: 0; z-index: 20; display: flex; flex-direction: column; min-width: 15rem; padding: .3rem;
      background: #1a2440; border: 1px solid var(--tl-line); border-radius: .3rem; box-shadow: 0 6px 18px #0008; }
    .view-menu button { display: flex; justify-content: space-between; gap: 1rem; background: transparent; border: 0; color: var(--tl-text); text-align: left; padding: .3rem .45rem; cursor: pointer; font: inherit; }
    .view-menu button:hover { background: #26345a; }
    .view-menu kbd { color: var(--tl-muted); font: inherit; font-size: .8rem; }
    .menu-hint { margin: .3rem .45rem .1rem; font-size: .75rem; color: var(--tl-muted); }
    .strips { display: flex; gap: .9rem; flex-wrap: wrap; padding: .2rem .4rem .3rem; }
    .strip-button { display: inline-flex; align-items: center; gap: .35rem; background: transparent; border: 0; color: var(--tl-text); font: inherit; font-size: .9rem; cursor: pointer; }
    .strip-button.off { color: var(--tl-muted); }
    .strip-button .lines { font-size: 1.05rem; }
    .dot { width: .6rem; height: .6rem; border-radius: 50%; display: inline-block; }
    /* Borde celeste alrededor de la línea de tiempo, como el tramo de Metrica. */
    .frame { border: 1px solid var(--tl-accent); background: var(--tl-lane); }
    .viewport { position: relative; overflow: auto; max-height: 20rem; scrollbar-width: none; }
    .viewport::-webkit-scrollbar { display: none; }
    .content { position: relative; min-width: 100%; }
    .ruler { position: sticky; top: 0; height: 2rem; background: var(--tl-bg); border-bottom: 1px solid var(--tl-line); cursor: crosshair; user-select: none; z-index: 4; }
    .tick { position: absolute; top: 0; bottom: 0; border-left: 1px solid #3a4a66; padding: .45rem 0 0 .25rem; font-size: .8rem; color: var(--tl-muted); white-space: nowrap; }
    .minor { position: absolute; top: 0; bottom: 0; border-left: 1px solid #253350; }
    .focus-band { position: absolute; top: 0; bottom: 0; background: #22d3ee14; pointer-events: none; }
    .focus-grip { position: absolute; top: 0; height: 5px; background: #22d3ee88; cursor: grab; touch-action: none; z-index: 5; }
    .focus-grip:active { cursor: grabbing; }
    /* Marcadores del tramo: ▶ al inicio y ◀ al final, celestes. */
    .focus-handle { position: absolute; top: .45rem; width: 10px; height: 1rem; z-index: 6; cursor: ew-resize; touch-action: none; background: var(--tl-accent);
      clip-path: polygon(0 0, 100% 50%, 0 100%); }
    .focus-handle.end { transform: translateX(-100%); clip-path: polygon(100% 0, 0 50%, 100% 100%); }
    .focus-handle:focus-visible { outline: 2px solid #fff; }
    .recording-overlay { position: absolute; top: 0; bottom: 0; background: #ff2d2d33; border-left: 2px solid #ff2d2d; z-index: 4; pointer-events: none; }
    .playhead.recording { background: #ff2d2d; }
    .playhead { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--tl-needle); z-index: 5; cursor: ew-resize; touch-action: none; }
    /* Zona más ancha para agarrar la aguja sin tener que apuntar al píxel. */
    .playhead::before { content: ''; position: absolute; top: 0; bottom: 0; left: -5px; right: -5px; }
    /* Agarradera arriba (en la regla) y círculo abajo, como la aguja de Metrica. */
    .needle-cap { position: absolute; top: 0; left: -6px; width: 14px; height: 16px; background: #dfe7f5; border: 1px solid #6b7a94;
      clip-path: polygon(0 0, 100% 0, 100% 60%, 50% 100%, 0 60%); }
    .playhead::after { content: ''; position: absolute; bottom: 0; left: -5px; width: 10px; height: 10px; border-radius: 50%;
      border: 1px solid #dfe7f5; background: var(--tl-lane); box-sizing: border-box; }
    .strip-bar { position: absolute; height: 4px; z-index: 2; pointer-events: none; opacity: .9; }
    .media-lane { position: absolute; left: 0; right: 0; height: 22px; overflow: hidden; background: var(--tl-lane); }
    .media-bar { position: absolute; top: 0; height: 20px; background: #2f4f8f; z-index: 1; }
    .media-label { position: absolute; top: 1px; padding: 0 .5rem; font-size: .9rem; color: #fff; white-space: nowrap; pointer-events: none; }
    .lane-label { position: absolute; top: 3px; z-index: 3; max-width: 9rem; height: calc(2rem - 7px); padding: 0 .5rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      font-size: .8rem; color: #fff; background: var(--lane-color, #2e4580); border: 1px solid #ffffff55; border-radius: 3px; cursor: pointer; }
    .lane-label.selected { outline: 2px solid var(--tl-accent); }
    .lane { position: absolute; left: 0; right: 0; height: 2rem; border-top: 1px solid #172238; }
    .lane.pause { background: #2a1f12; }
    /* Hijos de un grupo: una franja a la izquierda por nivel (no corre las barras en el tiempo). */
    .lane.nested { box-shadow: inset calc(var(--depth) * 5px) 0 0 #7c5cc455; }
    .expand { flex: 0 0 auto; border: 0; background: transparent; color: inherit; padding: 0 .2rem; font-size: .8rem; cursor: pointer; }
    .group-heading { position: absolute; left: 0; right: 0; height: 2rem; padding: .35rem .5rem; box-sizing: border-box; background: var(--tl-panel);
      color: var(--tl-muted); font-size: .8rem; font-weight: 700; border-top: 1px solid var(--tl-line); }
    .bar { position: absolute; top: .25rem; height: 1.5rem; min-width: 4px; border-radius: .25rem; color: #fff;
      background: var(--bar-color); display: flex; align-items: center; overflow: hidden; cursor: grab; touch-action: none; user-select: none; }
    .bar.selected { outline: 2px solid var(--tl-accent); }
    .bar.locked { opacity: .6; cursor: default; }
    .bar-label { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .8rem; }
    .handle { flex: 0 0 7px; align-self: stretch; cursor: ew-resize; background: #ffffff33; }
    .handle:focus-visible { outline: 2px solid #fff; outline-offset: -2px; }
    .zoombar { position: relative; height: 14px; border-top: 1px solid var(--tl-line); background: var(--tl-bg); user-select: none; }
    .zoom-thumb { position: absolute; top: 3px; height: 8px; min-width: 16px; background: #2f4f8f; border-radius: 4px; cursor: grab; touch-action: none; }
    .zoom-knob { position: absolute; top: -2px; left: -6px; width: 10px; height: 10px; border-radius: 50%; border: 1px solid #dfe7f5;
      background: var(--tl-bg); cursor: ew-resize; touch-action: none; }
    .zoom-knob.end { left: auto; right: -6px; }
    .empty { margin: .4rem; font-size: .85rem; color: var(--tl-muted); }
  `,
})
export class TimelineComponent implements AfterViewInit, OnDestroy {
  readonly items = input<readonly TimelineItem[]>([]);
  readonly start = input(0);
  readonly end = input(60_000);
  readonly time = input(0);
  readonly fps = input(25);
  readonly eventLabel = input('Codificación');
  /** Nombres de las secuencias, para las pestañas (como Metrica). */
  readonly mediaTitle = input('');
  readonly codingTitle = input('');
  readonly showTrackTabs = input(true);
  readonly showMedia = input(false);
  readonly focusStart = input<number | null>(null);
  readonly focusEnd = input<number | null>(null);
  readonly focusMax = input<number | null>(null);
  /** Reproduciendo: la vista sigue a la aguja. */
  readonly playing = input(false);
  /** Inicio (ms) del clip que se está grabando; `null` si no se graba. */
  readonly recordingStart = input<number | null>(null);
  protected readonly recordingLeft = computed(() => Math.min(this.recordingStart() ?? 0, this.time()));
  protected readonly recordingWidth = computed(() => Math.abs(this.time() - (this.recordingStart() ?? this.time())) / 1000 * this.zoom());
  readonly seek = output<number>();
  readonly focusEdit = output<{ start: number; end: number }>();
  readonly edit = output<TimelineIntervalEdit>();
  readonly choose = output<TimelineItem>();
  /** Shift+clic: sumar o quitar de la selección. */
  readonly toggle = output<TimelineItem>();
  /** Clic en un espacio vacío con algo seleccionado. */
  readonly clearSelection = output<void>();
  /** Mover varias barras a la vez (se guarda en un solo paso). */
  readonly editMany = output<TimelineIntervalEdit[]>();
  /** Clic derecho sobre una barra o en un espacio vacío. */
  readonly menu = output<TimelineMenuEvent>();
  /** Atajo de teclado con el ratón sobre la línea de tiempo (o con el foco adentro). */
  readonly command = output<TimelineCommand>();
  readonly strips = input<readonly TimelineStrip[]>([]);
  /** Botón ≡ de una franja. */
  readonly stripMenu = output<{ strip: TimelineStrip; x: number; y: number }>();
  /** ▸/▾ de un grupo. */
  readonly toggleExpand = output<TimelineItem>();
  /** Códigos de la secuencia, en orden: cada uno es una fila (aunque no tenga eventos). */
  readonly lanes = input<readonly TimelineLane[]>([]);
  readonly laneChoose = output<TimelineLaneEvent>();
  readonly laneMenu = output<TimelineLaneMenuEvent>();
  /** Nombre que se muestra sobre las miniaturas del video. */
  readonly mediaLabel = input('');
  /** Mientras se arrastra: el tiempo que conviene mostrar en el video (sin guardar nada). */
  readonly scrub = output<number>();
  readonly viewChange = output<TimelineView>();
  readonly zoom = signal(DefaultZoom);
  /** Con el ratón encima, los atajos de zoom son de la línea de tiempo. */
  protected hovered = false;
  readonly track = signal<TimelineTrack>('drawing');
  protected readonly menuOpen = signal<TimelineTrack | null>(null);
  private readonly zoombar = viewChild<ElementRef<HTMLDivElement>>('zoombar');
  private zoombarDrag: { mode: 'move' | 'start' | 'end'; x: number; left: number; right: number; width: number; pointerId: number } | null = null;
  private readonly viewport = viewChild<ElementRef<HTMLDivElement>>('viewport');
  private readonly dragState = signal<DragState | null>(null);
  private readonly preview = signal<ReadonlyMap<string, { start: number; end: number }> | null>(null);
  private readonly content = viewChild<ElementRef<HTMLDivElement>>('content');
  private lastScrub: number | null = null;
  private readonly focusPreview = signal<{ start: number; end: number } | null>(null);
  private focusDrag: { edge: FocusEdge; x: number; start: number; end: number; pointerId: number } | null = null;
  private readonly scrollLeft = signal(0);
  private readonly viewportWidth = signal(900);
  private readonly scrollTop = signal(0);
  private readonly viewportHeight = signal(320);
  private scrubbingPointer: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  protected readonly format = (ms: number) => formatSequenceTime(ms, 2);
  /** Duración de un cuadro: los tiempos que se arrastran caen siempre en un cuadro. */
  protected readonly frameMs = computed(() => 1000 / Math.max(1, this.fps()));
  protected readonly contentWidth = computed(() => Math.max(900, Math.ceil((this.end() - this.start()) / 1000 * this.zoom()) + 80));
  protected readonly zoomLabel = computed(() => { const z = this.zoom(); return z >= 10 ? Math.round(z) : Math.round(z * 10) / 10; });
  /** Zoom que muestra todo el rango en el ancho visible (para videos largos baja de 1 px/s). */
  private readonly fitZoom = computed(() => Math.max(0.01, (this.viewportWidth() - 80) / Math.max(1, (this.end() - this.start()) / 1000)));
  private readonly minZoom = computed(() => Math.min(2, this.fitZoom()));
  protected readonly activeStrips = computed(() => this.strips().filter((strip) => strip.active && !strip.disabled));
  /** Las franjas activas ocupan 4 px cada una debajo de la regla. */
  protected readonly mediaHeight = computed(() => (this.showMedia() ? 22 : 0) + this.activeStrips().length * 4);
  /** Medios: pausas y dibujos; codificación: los eventos. Sin pestañas (cámara), todo. */
  protected readonly filteredItems = computed(() => {
    const track = this.showTrackTabs() ? this.track() : 'all';
    return this.items().filter(item => track === 'all' || (track === 'drawing' ? item.kind !== 'event' : item.kind === 'event'));
  });
  protected readonly rows = computed(() => {
    const items = this.filteredItems();
    const rows: TimelineRow[] = [];
    const lanes = this.lanes();
    for (const kind of ['pause', 'event', 'drawing'] as const) {
      const group = items.filter(item => item.kind === kind);
      if (kind === 'event' && lanes.length) {
        // Como Metrica: una fila por código (los que no se solapan comparten fila; si se solapan, bajan).
        for (const lane of lanes) {
          const packed = packTimelineRows(group.filter(item => item.laneId === lane.id), 'event');
          if (!packed.length) rows.push({ key: `lane:${lane.id}`, items: [], depth: 0, lane });
          else rows.push(...packed.map((row, index) => (index === 0 ? { ...row, key: `lane:${lane.id}:${row.key}`, lane } : row)));
        }
        continue;
      }
      if (group.length) rows.push({ key: `group:${kind}`, heading: kind, items: [], depth: 0 }, ...packTimelineRows(group, kind));
    }
    return rows;
  });
  protected readonly contentHeight = computed(() => 32 + this.mediaHeight() + this.rows().length * 32);
  protected readonly visibleRows = computed(() => {
    const rows = this.rows();
    const offset = 32 + this.mediaHeight();
    const first = Math.max(0, Math.floor((this.scrollTop() - offset) / 32) - 2);
    const last = Math.min(rows.length, Math.ceil((this.scrollTop() + this.viewportHeight() - offset) / 32) + 2);
    return rows.slice(first, last).map((row, offset) => ({ ...row, index: first + offset }));
  });
  protected readonly focusInterval = computed(() => this.focusPreview() ?? {
    start: this.focusStart() ?? this.start(), end: this.focusEnd() ?? this.end(),
  });
  protected readonly focusBoundaryEnd = computed(() => Math.min(this.end(), this.focusMax() ?? this.end()));
  /** Paso entre etiquetas de la regla (ms): el más chico que deja 70 px. */
  private readonly tickStep = computed(() => ([1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600].find((seconds) => seconds * this.zoom() >= 70) ?? 3600) * 1000);
  /** Marcas chicas entre etiquetas (como Metrica). */
  protected readonly minorTicks = computed(() => {
    const step = this.tickStep() / 2;
    const px = this.zoom();
    const visibleStart = this.start() + Math.max(0, this.scrollLeft() - 80) / px * 1000;
    const visibleEnd = Math.min(this.end(), this.start() + (this.scrollLeft() + this.viewportWidth() + 80) / px * 1000);
    const ticks: number[] = [];
    for (let time = Math.ceil(visibleStart / step) * step; time <= visibleEnd; time += step) if (time % this.tickStep() !== 0) ticks.push(time);
    return ticks;
  });
  /** Como Metrica: mm:ss, y los minutos siguen pasando la hora (60:00, 90:00…). */
  protected rulerLabel(ms: number): string {
    return formatRulerTime(ms, this.tickStep());
  }
  protected readonly ticks = computed(() => {
    const px = this.zoom();
    const step = this.tickStep();
    const visibleStart = this.start() + Math.max(0, this.scrollLeft() - 80) / px * 1000;
    const visibleEnd = Math.min(this.end(), this.start() + (this.scrollLeft() + this.viewportWidth() + 80) / px * 1000);
    const ticks: { time: number }[] = [];
    for (let time = Math.ceil(visibleStart / step) * step; time <= visibleEnd; time += step) ticks.push({ time });
    return ticks;
  });

  constructor() {
    // Video y línea de tiempo van juntos: cada vez que el video llega a otro tiempo (reproduciendo,
    // con los botones o desde otro panel), si la aguja quedó fuera de la vista se pasa de página
    // (como Metrica). Mientras se arrastra en la línea de tiempo no se mueve la vista.
    effect(() => {
      const time = this.time();
      untracked(() => this.followNeedle(time));
    });
  }

  private readonly onKeydown = (event: KeyboardEvent) => this.zoomShortcut(event) || this.commandShortcut(event);

  ngAfterViewInit(): void {
    document.addEventListener('keydown', this.onKeydown);
    queueMicrotask(() => this.onScroll());
    const el = this.viewport()?.nativeElement;
    if (el && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.onScroll());
      this.resizeObserver.observe(el);
    }
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    document.removeEventListener('keydown', this.onKeydown);
  }

  private followNeedle(time: number): void {
    const el = this.viewport()?.nativeElement;
    if (!el || this.dragState() || this.scrubbingPointer !== null || this.focusDrag) return;
    const x = this.x(time);
    const margin = Math.min(80, el.clientWidth * 0.1);
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - margin) {
      el.scrollLeft = Math.max(0, x - margin);
      this.onScroll();
    }
  }

  /** Ctrl+rueda: zoom donde está el ratón. Shift+rueda o rueda horizontal: desplazar en el tiempo. */
  protected onWheel(event: WheelEvent): void {
    const el = this.viewport()?.nativeElement;
    if (!el) return;
    if (event.ctrlKey || event.metaKey) {
      const delta = event.deltaY || event.deltaX;
      if (!delta) return;
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const factor = delta < 0 ? 1 + WheelZoomStep : 1 / (1 + WheelZoomStep);
      this.changeZoom(this.zoom() * factor, event.clientX - rect.left);
    } else if (event.shiftKey && event.deltaY && !event.deltaX) {
      event.preventDefault();
      el.scrollLeft += event.deltaY;
      this.onScroll();
    }
  }

  /** Las teclas son de la línea de tiempo con el ratón encima y sin escribir en un campo (ni con un menú o ventana abiertos). */
  private ownsKeys(event: KeyboardEvent): boolean {
    if (!this.hovered || event.altKey || event.defaultPrevented) return false;
    const target = event.target;
    return !(target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]'));
  }

  /** Ctrl + / Ctrl − / Ctrl 0 con el ratón sobre la línea de tiempo. */
  private zoomShortcut(event: KeyboardEvent): boolean {
    if (!(event.ctrlKey || event.metaKey) || !this.ownsKeys(event)) return false;
    if (event.key === '+' || event.key === '=' || event.code === 'NumpadAdd') this.zoomIn();
    else if (event.key === '-' || event.code === 'NumpadSubtract') this.zoomOut();
    else if (event.key === '0' || event.code === 'Numpad0') this.zoomReset();
    else return false;
    event.preventDefault();
    return true;
  }

  private commandShortcut(event: KeyboardEvent): boolean {
    if (!this.ownsKeys(event)) return false;
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const shortcut = TimelineShortcuts.find(s => s.key === key && !!s.ctrl === ctrl && !!s.shift === event.shiftKey);
    if (!shortcut) return false;
    event.preventDefault();
    this.command.emit(shortcut.command);
    return true;
  }

  protected openStrip(event: MouseEvent, strip: TimelineStrip): void {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.stripMenu.emit({ strip, x: rect.left, y: rect.bottom });
  }

  /** Clic derecho: elige la barra si no estaba elegida (como Metrica) y pide el menú. */
  protected onContextMenu(event: MouseEvent, item: TimelineItem | null): void {
    event.preventDefault();
    event.stopPropagation();
    if (item && !item.selected) this.choose.emit(item);
    const rect = this.content()?.nativeElement.getBoundingClientRect();
    const time = rect ? this.clamp(this.snap(this.start() + (event.clientX - rect.left) / this.zoom() * 1000), this.start(), this.end()) : this.start();
    this.menu.emit({ item, time, x: event.clientX, y: event.clientY, track: this.showTrackTabs() ? this.track() : 'all' });
  }

  protected onLaneMenu(event: MouseEvent, lane: TimelineLane): void {
    event.preventDefault();
    event.stopPropagation();
    if (!lane.selected) this.laneChoose.emit({ lane, additive: false });
    this.laneMenu.emit({ lane, x: event.clientX, y: event.clientY });
  }

  protected toggleMenu(track: TimelineTrack): void {
    this.menuOpen.set(this.menuOpen() === track ? null : track);
  }

  /** Lo visible sobre el total, en % de la barra de zoom. */
  protected readonly thumb = computed(() => {
    const total = Math.max(1, this.contentWidth());
    const width = Math.min(100, this.viewportWidth() / total * 100);
    return { left: Math.min(100 - width, this.scrollLeft() / total * 100), width };
  });

  protected beginZoombar(event: PointerEvent, mode: 'move' | 'start' | 'end'): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const bar = this.zoombar()?.nativeElement;
    if (!bar) return;
    (event.currentTarget as HTMLElement).closest('.zoom-thumb')?.setPointerCapture?.(event.pointerId);
    const width = bar.clientWidth || 1;
    const { left, width: size } = this.thumb();
    this.zoombarDrag = { mode, x: event.clientX, left: left / 100 * width, right: (left + size) / 100 * width, width, pointerId: event.pointerId };
  }

  protected moveZoombar(event: PointerEvent): void {
    const drag = this.zoombarDrag;
    const el = this.viewport()?.nativeElement;
    if (!drag || drag.pointerId !== event.pointerId || !el) return;
    const dx = event.clientX - drag.x;
    const total = this.contentWidth();
    if (drag.mode === 'move') {
      el.scrollLeft = Math.max(0, (drag.left + dx) / drag.width * total);
      this.onScroll();
      return;
    }
    // Estirar o achicar lo visible: el otro extremo queda quieto.
    const left = drag.mode === 'start' ? Math.min(drag.right - 8, Math.max(0, drag.left + dx)) : drag.left;
    const right = drag.mode === 'end' ? Math.max(drag.left + 8, Math.min(drag.width, drag.right + dx)) : drag.right;
    const seconds = (right - left) / drag.width * (this.end() - this.start()) / 1000;
    if (seconds <= 0) return;
    const startSeconds = left / drag.width * (this.end() - this.start()) / 1000;
    this.changeZoom(el.clientWidth / seconds);
    el.scrollLeft = Math.max(0, startSeconds * this.zoom());
    this.onScroll();
  }

  protected endZoombar(event: PointerEvent): void {
    if (this.zoombarDrag?.pointerId === event.pointerId) this.zoombarDrag = null;
  }

  protected setTrack(track: TimelineTrack): void {
    this.track.set(track);
    const el = this.viewport()?.nativeElement;
    if (el) el.scrollTop = 0;
    this.onScroll();
  }

  protected beginFocusDrag(event: PointerEvent, edge: FocusEdge): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    const interval = this.focusInterval();
    this.focusDrag = { edge, x: event.clientX, start: interval.start, end: interval.end, pointerId: event.pointerId };
  }

  protected moveFocusDrag(event: PointerEvent): void {
    const drag = this.focusDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const delta = Math.round((event.clientX - drag.x) / this.zoom() * 1000);
    const frame = Math.max(1, Math.round(1000 / Math.max(1, this.fps())));
    if (drag.edge === 'move') {
      const length = drag.end - drag.start;
      const start = this.clamp(this.snap(drag.start + delta), this.start(), this.focusBoundaryEnd() - length);
      this.focusPreview.set({ start, end: start + length });
      return;
    }
    this.focusPreview.set(drag.edge === 'start'
      ? { start: this.clamp(drag.start + delta, this.start(), drag.end - frame), end: drag.end }
      : { start: drag.start, end: this.clamp(drag.end + delta, drag.start + frame, this.focusBoundaryEnd()) });
  }

  protected endFocusDrag(event: PointerEvent): void {
    const drag = this.focusDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = this.focusPreview();
    this.focusDrag = null;
    this.focusPreview.set(null);
    if (next && (next.start !== drag.start || next.end !== drag.end)) this.focusEdit.emit(next);
  }

  protected cancelFocusDrag(event: PointerEvent): void {
    if (this.focusDrag?.pointerId === event.pointerId) {
      this.focusDrag = null;
      this.focusPreview.set(null);
    }
  }

  protected nudgeFocus(event: Event, edge: FocusEdge, direction: -1 | 1): void {
    event.preventDefault();
    const current = this.focusInterval();
    const frame = Math.max(1, Math.round(1000 / Math.max(1, this.fps())));
    const next = edge === 'start'
      ? { start: this.clamp(current.start + frame * direction, this.start(), current.end - frame), end: current.end }
      : { start: current.start, end: this.clamp(current.end + frame * direction, current.start + frame, this.focusBoundaryEnd()) };
    if (next.start !== current.start || next.end !== current.end) this.focusEdit.emit(next);
  }

  /** Para que el nombre del video quede siempre a la vista al desplazar. */
  protected scrollLeftPx(): number { return this.scrollLeft(); }
  protected x(time: number): number { return (time - this.start()) / 1000 * this.zoom(); }
  protected displayInterval(item: TimelineItem): { start: number; end: number } {
    return this.preview()?.get(item.id) ?? item;
  }
  protected barWidth(item: TimelineItem): number {
    const interval = this.displayInterval(item);
    return Math.max(4, this.x(interval.end) - this.x(interval.start));
  }
  protected zoomIn(): void { this.changeZoom(this.zoom() * 1.5); }
  protected zoomOut(): void { this.changeZoom(this.zoom() / 1.5); }
  protected zoomReset(): void { this.changeZoom(DefaultZoom); }
  protected zoomToFit(): void {
    this.changeZoom(this.fitZoom());
    const el = this.viewport()?.nativeElement;
    if (el) { el.scrollLeft = 0; this.onScroll(); }
  }
  /** Cambia el zoom dejando quieto el tiempo que está en `anchorX` (por defecto, el centro de la vista). */
  private changeZoom(value: number, anchorX?: number): void {
    const next = Math.max(this.minZoom(), Math.min(MaxZoom, value));
    const el = this.viewport()?.nativeElement;
    const old = this.zoom();
    if (next === old) return;
    const offset = anchorX ?? (el ? el.clientWidth / 2 : 0);
    const anchorSeconds = el ? (el.scrollLeft + offset) / old : 0;
    this.zoom.set(next);
    if (el) el.scrollLeft = Math.max(0, anchorSeconds * next - offset);
    this.onScroll();
  }
  protected onScroll(): void {
    const el = this.viewport()?.nativeElement;
    if (el) {
      this.scrollLeft.set(el.scrollLeft); this.viewportWidth.set(el.clientWidth || 900);
      this.scrollTop.set(el.scrollTop); this.viewportHeight.set(el.clientHeight || 320);
      this.viewChange.emit({ start: this.start() + el.scrollLeft / this.zoom() * 1000,
        end: Math.min(this.end(), this.start() + (el.scrollLeft + el.clientWidth) / this.zoom() * 1000), zoom: this.zoom() });
    }
  }
  protected onRulerPointer(event: PointerEvent): void {
    if (event.button !== 0) return;
    // La regla siempre salta en el tiempo, aunque haya algo seleccionado.
    event.stopPropagation();
    this.startScrub(event);
  }
  protected beginNeedle(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    this.startScrub(event);
  }
  /** Clic en un espacio vacío: deselecciona si hay selección; si no, salta a ese tiempo (y sigue al arrastrar). */
  protected onBackgroundPointer(event: PointerEvent): void {
    if (event.button !== 0) return;
    if (!event.shiftKey && this.items().some(item => item.selected)) {
      this.clearSelection.emit();
      return;
    }
    this.startScrub(event);
  }
  protected moveRulerPointer(event: PointerEvent): void {
    if (this.scrubbingPointer !== event.pointerId) return;
    event.stopPropagation();
    this.seekOnRuler(event);
  }
  protected endRulerPointer(event: PointerEvent): void {
    if (this.scrubbingPointer !== event.pointerId) return;
    event.stopPropagation();
    this.scrubbingPointer = null;
  }
  private startScrub(event: PointerEvent): void {
    this.scrubbingPointer = event.pointerId;
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    this.seekOnRuler(event);
  }
  private seekOnRuler(event: PointerEvent): void {
    const rect = this.content()?.nativeElement.getBoundingClientRect()
      ?? (event.currentTarget instanceof HTMLElement ? event.currentTarget.getBoundingClientRect() : null);
    if (!rect) return;
    const time = this.start() + (event.clientX - rect.left) / this.zoom() * 1000;
    this.seek.emit(this.clamp(this.snap(time), this.start(), this.end()));
  }
  /** Al cuadro más cercano (el cuadro 0 es el inicio del video). */
  private snap(time: number): number {
    const frame = this.frameMs();
    return Math.round(Math.round(time / frame) * frame);
  }
  protected beginDrag(event: PointerEvent, item: TimelineItem, mode: DragMode): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const additive = event.shiftKey;
    const selected = !!item.selected;
    // Ctrl/Cmd+clic hace lo del doble clic (sirve cuando hay barras superpuestas).
    if (event.ctrlKey || event.metaKey) this.seek.emit(item.start);
    if (additive && selected) {
      this.toggle.emit(item);
      return;
    }
    if (additive) this.toggle.emit(item);
    else if (!selected) this.choose.emit(item);
    if (item.locked) return;
    const together = mode === 'move' && (selected || additive);
    const base = together ? this.items().filter(other => (other.selected || other.id === item.id) && !other.locked) : [item];
    const moving = mode === 'move' ? this.withDescendants(base) : base;
    const members = moving.map(member => ({ item: member, start: member.start, end: member.end }));
    (event.currentTarget as HTMLElement).closest('.bar')?.setPointerCapture?.(event.pointerId);
    this.lastScrub = null;
    this.dragState.set({ item, mode, x: event.clientX, start: item.start, end: item.end, pointerId: event.pointerId,
      members, started: false, collapseOnClick: selected && !additive });
  }
  protected drag(event: PointerEvent): void {
    const state = this.dragState();
    if (!state || state.pointerId !== event.pointerId) return;
    if (!state.started) {
      if (Math.abs(event.clientX - state.x) < DragThresholdPx) return;
      state.started = true;
    }
    const delta = (event.clientX - state.x) / this.zoom() * 1000;
    const frame = this.frameMs();
    const preview = new Map<string, { start: number; end: number }>();
    let shown: number;
    if (state.mode === 'move') {
      // Todo el grupo se corre lo mismo, sin que ninguna barra salga del rango.
      const wanted = this.snap(state.start + delta) - state.start;
      const lower = Math.max(...state.members.map(m => this.start() - m.start));
      const upper = Math.min(...state.members.map(m => this.end() - m.end));
      const shift = Math.round(Math.max(lower, Math.min(upper, wanted)));
      for (const m of state.members) preview.set(m.item.id, { start: m.start + shift, end: m.end + shift });
      shown = state.start + shift;
    } else if (state.mode === 'start') {
      const start = this.clamp(this.snap(state.start + delta), this.start(), state.end - frame);
      preview.set(state.item.id, { start, end: state.end });
      shown = start;
    } else {
      const end = this.clamp(this.snap(state.end + delta), state.start + frame, this.end());
      preview.set(state.item.id, { start: state.start, end });
      shown = end;
    }
    this.preview.set(preview);
    // El video muestra el cuadro del borde que se arrastra (sólo si cambió de cuadro).
    if (shown !== this.lastScrub) {
      this.lastScrub = shown;
      this.scrub.emit(shown);
    }
  }
  protected endDrag(event: PointerEvent): void {
    const state = this.dragState();
    if (!state || state.pointerId !== event.pointerId) return;
    const preview = this.preview();
    this.dragState.set(null);
    this.preview.set(null);
    if (!state.started) {
      if (state.collapseOnClick && this.items().some(other => other.selected && other.id !== state.item.id)) this.choose.emit(state.item);
      return;
    }
    const edits = state.members
      .map(m => ({ item: m.item, ...(preview?.get(m.item.id) ?? m) }))
      .filter(edit => edit.start !== edit.item.start || edit.end !== edit.item.end)
      .map(({ item, start, end }) => ({ item, start, end }));
    if (edits.length > 1) this.editMany.emit(edits);
    else if (edits.length === 1) this.edit.emit(edits[0]);
  }
  private withDescendants(items: readonly TimelineItem[]): TimelineItem[] {
    const result = new Map(items.map(item => [item.id, item]));
    const byParent = new Map<string, TimelineItem[]>();
    for (const item of this.items()) if (item.parentId) byParent.set(item.parentId, [...(byParent.get(item.parentId) ?? []), item]);
    const queue = [...items];
    while (queue.length) {
      for (const child of byParent.get(queue.pop()!.id) ?? []) {
        if (!result.has(child.id)) { result.set(child.id, child); queue.push(child); }
      }
    }
    return [...result.values()];
  }
  protected cancelDrag(event: PointerEvent): void {
    if (this.dragState()?.pointerId === event.pointerId) { this.dragState.set(null); this.preview.set(null); }
  }
  protected seekItem(event: MouseEvent, item: TimelineItem): void {
    event.stopPropagation();
    this.seek.emit(item.start);
  }
  protected nudge(event: Event, item: TimelineItem, mode: 'start' | 'end', direction: -1 | 1): void {
    if (item.locked) return;
    event.preventDefault();
    const frame = Math.max(1, Math.round(1000 / Math.max(1, this.fps())));
    const start = mode === 'start' ? this.clamp(item.start + frame * direction, this.start(), item.end - 1) : item.start;
    const end = mode === 'end' ? this.clamp(item.end + frame * direction, item.start + 1, this.end()) : item.end;
    if (start !== item.start || end !== item.end) this.edit.emit({ item, start, end });
  }
  private clamp(value: number, min: number, max: number): number { return Math.max(min, Math.min(max, Math.round(value))); }
}
