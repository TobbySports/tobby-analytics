import { AfterViewInit, Component, computed, effect, ElementRef, input, linkedSignal, OnDestroy, output, signal, untracked, viewChild } from '@angular/core';
import { formatSequenceTime } from '../../utils/time.utils';
import { layoutTimelineRows, type TimelineRow, type TimelineRowMemory } from './timeline-rows';

export { packTimelineRows } from './timeline-rows';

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
  /** Texto para la barra de estado al pasar el ratón (y para el título). */
  hint?: string;
  /** Color del texto sobre la barra (por defecto, blanco). */
  textColor?: string;
  /** Fuera del filtro activo: se ve apagado (como Metrica). */
  dimmed?: boolean;
  /** Evento en reproducción: borde celeste (el elegido, blanco), como Metrica. */
  playing?: boolean;
  /** Milisegundos ocupados por las transiciones visibles al inicio y al final. */
  transitionIn?: number;
  transitionOut?: number;
  /** Estados compactos que explican el dibujo sin abrir el inspector. */
  states?: readonly TimelineItemState[];
}

export interface TimelineItemState {
  id: 'locked' | 'group' | 'chroma' | '3d';
  label: string;
  text: string;
}

export interface TimelineWorkspaceTab {
  id: string;
  label: string;
  badge?: string;
  error?: boolean;
}

/** Botones de la columna de códigos (como los de Metrica) y acciones de sus estados vacíos. */
export type TimelineLaneToolId = 'record' | 'edit' | 'pad' | 'filter' | 'empty' | 'add' | 'new-sequence' | 'link-video';
/** `recording`: el pad graba eventos (si no, se edita), como «Grabar / Editar» de Metrica. */
export interface TimelineLaneTools { recording: boolean; pad: boolean; filter: boolean; hideEmpty: boolean }
export interface TimelineLaneToolEvent { id: TimelineLaneToolId; x: number; y: number }
/** Código arrastrado a otra posición: queda antes de `beforeId` (`null`: al final). */
export interface TimelineLaneMoveEvent { lane: TimelineLane; beforeId: string | null }

/** Una fila de código de la secuencia de codificación (columna fija a la izquierda, sus eventos en la fila). */
export interface TimelineLane {
  id: string; label: string; color: string; selected?: boolean;
  /** Número original del código (como «#n» de Metrica). */
  number?: number;
  /** Cuántos eventos tiene. */
  count?: number;
  textColor?: string;
  hint?: string;
  /** Atajo del código: se muestra mientras se graba (como Metrica). */
  shortcut?: string;
}

/** Acciones de teclado de la línea de tiempo (las ejecuta el panel que la usa). */
export type TimelineCommand = 'addPause' | 'delete' | 'cut' | 'copy' | 'paste' | 'duplicate' | 'selectAll' | 'deselect' | 'rename'
  | 'group' | 'ungroup' | 'snapIn' | 'snapOut' | 'alignIn' | 'alignOut' | 'bringFront' | 'sendBack' | 'addCode' | 'toggleEmptyCodes' | 'exportVideo' | 'exportContainer';
/** Clic derecho: sobre una barra (`item`) o en un espacio vacío (`time`); `laneId` si fue en la fila de un código. */
/** Opción extra del ≡ de una pestaña (`id: 'sep'` es una línea). */
export interface TabMenuItem { id: string; label: string; shortcut?: string; disabled?: boolean; checked?: boolean }

export interface TimelineMenuEvent { item: TimelineItem | null; time: number; x: number; y: number; track?: TimelineTrack; laneId?: string }
/** Clic en un código: `additive` (Mayús) suma o quita; `events` (Ctrl) elige sus eventos en vez del código. */
export interface TimelineLaneEvent { lane: TimelineLane; additive: boolean; events?: boolean }
export interface TimelineLaneMenuEvent { lane: TimelineLane; x: number; y: number }

/** Ancho de la columna de códigos (fija a la izquierda, como Metrica). */
export const LaneColumnWidth = 200;

/** Teclas → acción, como los atajos por defecto de Metrica. `ctrl` vale también para Cmd. El primero de cada acción es el que se muestra. */
export const TimelineShortcuts: readonly { key: string; ctrl?: boolean; shift?: boolean; alt?: boolean; command: TimelineCommand; label: string }[] = [
  { key: 'p', command: 'addPause', label: 'P' },
  // Como Metrica, eliminar es Ctrl+Supr (Supr y Retroceso siguen valiendo).
  { key: 'delete', ctrl: true, command: 'delete', label: 'Ctrl+Supr' },
  { key: 'delete', command: 'delete', label: 'Supr' },
  { key: 'backspace', command: 'delete', label: 'Retroceso' },
  { key: 'x', ctrl: true, command: 'cut', label: 'Ctrl+X' },
  { key: 'c', ctrl: true, command: 'copy', label: 'Ctrl+C' },
  { key: 'v', ctrl: true, command: 'paste', label: 'Ctrl+V' },
  { key: 'd', ctrl: true, command: 'duplicate', label: 'Ctrl+D' },
  { key: 'a', ctrl: true, command: 'selectAll', label: 'Ctrl+A' },
  { key: 'a', ctrl: true, shift: true, command: 'deselect', label: 'Ctrl+Mayús+A' },
  { key: 'escape', command: 'deselect', label: 'Esc' },
  { key: 'r', ctrl: true, command: 'rename', label: 'Ctrl+R' },
  { key: 'f2', command: 'rename', label: 'F2' },
  { key: 'g', ctrl: true, command: 'group', label: 'Ctrl+G' },
  { key: 'g', ctrl: true, shift: true, command: 'ungroup', label: 'Ctrl+Mayús+G' },
  { key: 'i', shift: true, command: 'snapIn', label: 'Mayús+I' },
  { key: 'o', shift: true, command: 'snapOut', label: 'Mayús+O' },
  { key: 'i', ctrl: true, shift: true, command: 'alignIn', label: 'Ctrl+Mayús+I' },
  { key: 'o', ctrl: true, shift: true, command: 'alignOut', label: 'Ctrl+Mayús+O' },
  { key: 'arrowup', command: 'bringFront', label: '↑' },
  { key: 'arrowdown', command: 'sendBack', label: '↓' },
  { key: ']', ctrl: true, command: 'bringFront', label: 'Ctrl+]' },
  { key: '[', ctrl: true, command: 'sendBack', label: 'Ctrl+[' },
  { key: 'c', command: 'addCode', label: 'C' },
  { key: 'm', ctrl: true, command: 'exportVideo', label: 'Ctrl+M' },
  { key: 'm', ctrl: true, alt: true, command: 'exportContainer', label: 'Ctrl+Alt+M' },
  { key: 't', ctrl: true, alt: true, command: 'toggleEmptyCodes', label: 'Ctrl+Alt+T' },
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
  /** Proceso en curso (0..1): la barra se llena hasta ahí y el botón muestra el porcentaje. */
  progress?: number | null;
  /** Tramos reales de un proceso. Si existen sustituyen la barra continua. */
  segments?: readonly TimelineStripSegment[];
  /** Anclas, correcciones y cortes de escena sobre los tramos. */
  markers?: readonly TimelineStripMarker[];
}

export interface TimelineStripSegment {
  start: number;
  end: number;
  kind: 'confirmed' | 'propagated' | 'misaligned' | 'candidate' | 'gap';
  label: string;
}

export interface TimelineStripMarker {
  time: number;
  kind: 'anchor' | 'improved' | 'manual' | 'cut';
  label: string;
}

export interface TimelineIntervalEdit {
  item: TimelineItem;
  start: number;
  end: number;
  /** Fila (código) a la que se arrastró el evento, si cambió. */
  laneId?: string;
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
  y: number;
  /** Desplazamiento de la vista al empezar: lo que avance después también cuenta. */
  scroll: number;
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

/** Captura el puntero si se puede (un puntero que ya no está activo no corta el arrastre: lo siguen los listeners). */
function capturePointer(element: Element | null, pointerId: number): void {
  try { element?.setPointerCapture?.(pointerId); } catch { /* puntero no activo */ }
}

/** Píxeles que hay que mover antes de que un clic se vuelva arrastre. */
export const DragThresholdPx = 5;
/** Junto al borde (px), arrastrar hace avanzar la vista, hasta tantos px por cuadro. */
const EdgeScrollPx = 32;
const EdgeScrollStep = 18;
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
          <button type="button" role="tab" class="tab" [attr.aria-selected]="activeTab() === 'media'" (keydown)="onTabKey($event)" (click)="setTrack('drawing')">Anotaciones y Medios{{ mediaTitle() ? ': ' + mediaTitle() : '' }}</button>
          <button type="button" class="menu-button" (pointerdown)="$event.stopPropagation()" aria-label="Menú de anotaciones y medios" (click)="toggleMenu('drawing')">≡</button>
          <button type="button" role="tab" class="tab" [attr.aria-selected]="activeTab() === 'coding'" (keydown)="onTabKey($event)" (click)="setTrack('event')">Secuencia de Codificación{{ codingTitle() ? ': ' + codingTitle() : '' }}</button>
          <button type="button" class="menu-button" (pointerdown)="$event.stopPropagation()" aria-label="Menú de la secuencia de codificación" (click)="toggleMenu('event')">≡</button>
          @for (tab of workspaceTabs(); track tab.id) {
            <button type="button" role="tab" class="tab" [attr.aria-selected]="activeTab() === tab.id" [style.color]="tab.error ? '#ff7b72' : null" (keydown)="onTabKey($event)"
              (click)="workspaceTab.emit(tab.id)">{{ tab.label }}@if (tab.badge) { · {{ tab.badge }}}</button>
          }
        } @else {
          <span class="tab" aria-selected="true">{{ eventLabel() }}</span>
          <button type="button" class="menu-button" (pointerdown)="$event.stopPropagation()" aria-label="Menú de la línea de tiempo" (click)="toggleMenu('all')">≡</button>
        }
        @if (menuOpen()) {
          <div class="view-menu" role="menu" (pointerdown)="$event.stopPropagation()">
            <button type="button" role="menuitem" (click)="zoomIn(); menuOpen.set(null)">Acercar <kbd>+</kbd></button>
            <button type="button" role="menuitem" (click)="zoomOut(); menuOpen.set(null)">Alejar <kbd>−</kbd></button>
            <button type="button" role="menuitem" (click)="zoomReset(); menuOpen.set(null)">Zoom 100% (todo el video) <kbd>Mayús+0</kbd></button>
            <button type="button" role="menuitem" (click)="zoomToFit(); menuOpen.set(null)">Ajustar zoom al tramo <kbd>Mayús+1</kbd></button>
            @for (item of tabMenus()[menuOpen()!] ?? []; track item.id) {
              @if (item.id === 'sep') { <hr> }
              @else { <button type="button" role="menuitem" [disabled]="item.disabled" (click)="tabMenuAction.emit(item.id); menuOpen.set(null)">{{ item.checked ? '✓ ' : '' }}{{ item.label }}@if (item.shortcut) { <kbd>{{ item.shortcut }}</kbd> }</button> }
            }
            <p class="menu-hint">Ctrl+rueda: zoom · Shift+rueda: desplazar · Shift+clic: sumar a la selección · clic derecho: acciones</p>
          </div>
        }
      </div>
      @if (strips().length) {
        <div class="strips" role="group" aria-label="Franjas">
          @for (strip of strips(); track strip.id) {
            <button type="button" class="strip-button" [class.off]="strip.disabled" [attr.title]="strip.hint ?? strip.label"
              [attr.aria-label]="'Menú de ' + strip.label" (click)="openStrip($event, strip)">
              <span class="dot" [style.background]="strip.color"></span>{{ strip.label }}@if (strip.progress != null) { <span style="color: #ffd84d; font-variant-numeric: tabular-nums">{{ (strip.progress * 100).toFixed(0) }} %</span>} <span class="lines" aria-hidden="true">≡</span></button>
          }
        </div>
      }
      <div class="frame">
      <div #viewport class="viewport" (scroll)="onScroll()" (wheel)="onWheel($event)" (pointermove)="trackPointer($event)" (pointerleave)="pointerX = null">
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
            @if (gutter()) {
              <!-- Botones de la columna de códigos, como los de Metrica: pad, filtro, códigos vacíos y elemento nuevo. -->
              <div class="lane-tools" [style.left.px]="scrollLeftPx()" [style.width.px]="gutter()" (pointerdown)="$event.stopPropagation()">
                @if (laneTools(); as tools) {
                  <span class="mode" role="group" aria-label="Modo del pad">
                    <button type="button" class="tool record" [class.on]="tools.recording" [attr.aria-pressed]="tools.recording"
                      title="Grabar: los botones y atajos del pad crean eventos" (click)="tool($event, 'record')">●</button>
                    <button type="button" class="tool" [class.on]="!tools.recording" [attr.aria-pressed]="!tools.recording"
                      title="Editar: mover y configurar los botones del pad" (click)="tool($event, 'edit')">✎</button>
                  </span>
                  <button type="button" class="tool" [class.on]="tools.pad" [attr.aria-pressed]="tools.pad"
                    [attr.title]="tools.pad ? 'Ocultar pad de codificación' : 'Mostrar pad de codificación'" (click)="tool($event, 'pad')">▦</button>
                  <button type="button" class="tool" [class.on]="tools.filter" [attr.aria-pressed]="tools.filter"
                    [attr.title]="tools.filter ? 'Desactivar filtro' : 'Activar filtro'" (click)="tool($event, 'filter')">⏷</button>
                  <button type="button" class="tool" [class.on]="tools.hideEmpty" [attr.aria-pressed]="tools.hideEmpty"
                    [attr.title]="(tools.hideEmpty ? 'Mostrar códigos vacíos' : 'Ocultar códigos vacíos') + ' (' + emptyShortcut + ')'" (click)="tool($event, 'empty')">{{ tools.hideEmpty ? '◌' : '◉' }}</button>
                  <button type="button" class="tool" title="Nuevo elemento" (click)="tool($event, 'add')">＋</button>
                }
              </div>
            }
          </div>
          @for (strip of activeStrips(); track strip.id; let i = $index) {
            @if (strip.segments?.length) {
              @for (segment of strip.segments; track segment.start + ':' + segment.end + ':' + segment.kind) {
                <div class="strip-bar strip-segment" [class]="'strip-bar strip-segment ' + segment.kind"
                  [style.top.px]="32 + i * 4" [style.left.px]="segmentLeft(segment.start)"
                  [style.width.px]="segmentWidth(segment.start, segment.end)" [style.--strip-color]="strip.color"
                  [attr.title]="segment.label" aria-hidden="true"></div>
              }
              @for (marker of strip.markers ?? []; track marker.time + ':' + marker.kind) {
                <div class="strip-marker" [class]="'strip-marker ' + marker.kind" [style.top.px]="30 + i * 4"
                  [style.left.px]="x(marker.time)" [attr.title]="marker.label" aria-hidden="true"></div>
              }
            } @else {
              <div class="strip-bar" [style.top.px]="32 + i * 4" [style.left.px]="x(start())" [style.width.px]="(x(end()) - x(start())) * (strip.progress ?? 1)"
                [style.background]="strip.color" [style.opacity]="strip.progress != null ? 0.6 : null" [attr.title]="strip.label" aria-hidden="true"></div>
            }
          }
          @if (recordingStart() !== null) {
            <!-- Como Metrica: el tramo que se está grabando, en rojo, desde donde se pulsó R hasta la aguja. -->
            <div class="recording-overlay" aria-hidden="true" [style.left.px]="x(recordingLeft())" [style.width.px]="recordingWidth()"></div>
          }
          <div class="playhead" [class.recording]="recordingStart() !== null" [style.left.px]="x(time())" role="slider" tabindex="0"
            [style.visibility]="gutter() && x(time()) < scrollLeftPx() + gutter() - 1 ? 'hidden' : null" aria-label="Aguja de reproducción"
            [attr.aria-valuemin]="start()" [attr.aria-valuemax]="end()" [attr.aria-valuenow]="time()" (keydown.arrowleft)="nudgePlayhead($event, -1)" (keydown.arrowright)="nudgePlayhead($event, 1)" (pointerdown)="beginNeedle($event)" (pointermove)="moveRulerPointer($event)"
            (pointerup)="endRulerPointer($event)" (pointercancel)="endRulerPointer($event)"><span class="needle-cap" aria-hidden="true"></span></div>
          @if (!showMedia() && gutter() && codingActive()) {
            <!-- Como Metrica: la secuencia de codificación sin video ofrece enlazarlo. -->
            <div class="media-lane" [style.top.px]="32 + activeStrips().length * 4">
              <button type="button" class="media-missing" [style.left.px]="scrollLeftPx() + gutter()" (pointerdown)="$event.stopPropagation()"
                (click)="tool($event, 'link-video')">＋ Añadir video a la secuencia</button>
            </div>
          }
          @if (showMedia()) {
            <!-- El carril identifica el video asociado sin generar previsualizaciones pesadas. -->
            <div class="media-lane" [style.top.px]="32 + activeStrips().length * 4">
              <div class="media-bar" [style.left.px]="x(start())" [style.width.px]="x(end()) - x(start())">
                <span class="media-label" [style.left.px]="scrollLeftPx()">{{ mediaLabel() || 'Video' }}</span>
              </div>
            </div>
          }
          @if (gutter()) {
            <!-- Columna fija de códigos (como Metrica): clic en el vacío deselecciona los códigos. -->
            <div class="lane-column" [style.left.px]="scrollLeftPx()" [style.width.px]="gutter()" [style.height.px]="contentHeight()"
              (pointerdown)="$event.stopPropagation(); clearSelection.emit()"></div>
          }
          @for (row of visibleRows(); track row.key) {
            @if (!row.heading) {
            <div class="lane" [style.top.px]="32 + mediaHeight() + row.index * 32" [class.drawing]="row.items[0]?.kind === 'drawing'" [class.pause]="row.items[0]?.kind === 'pause'"
              [style.--depth]="row.depth" [class.nested]="row.depth > 0" (contextmenu)="onContextMenu($event, null, row.lane?.id)">
              @if (row.lane; as lane) {
                <button type="button" class="lane-label" [class.selected]="lane.selected" [style.left.px]="scrollLeftPx()" [style.width.px]="gutter()"
                  [style.--lane-color]="lane.color" [style.color]="lane.textColor ?? '#fff'"
                  [class.dragging]="laneDrag()?.lane?.id === lane.id && laneDrag()?.started"
                  [attr.title]="lane.hint ?? ('Código ' + lane.label)" (pointerdown)="beginLaneDrag($event, lane)"
                  (pointermove)="moveLaneDrag($event)" (pointerup)="endLaneDrag($event)" (pointercancel)="laneDrag.set(null)"
                  (pointerenter)="hint.emit(lane.hint ?? null)" (pointerleave)="hint.emit(null)"
                  (click)="onLaneClick($event, lane)"
                  (contextmenu)="onLaneMenu($event, lane)"><span class="lane-number">{{ lane.number ?? '' }}</span><span class="lane-name">{{ lane.label }}</span>@if (lane.shortcut) {<span class="lane-shortcut" [attr.title]="'Atajo: ' + lane.shortcut">{{ lane.shortcut }}</span>}<span class="lane-count">{{ lane.count ?? 0 }}</span></button>
              }
              @for (item of row.items; track item.id) {
              <div class="bar" [class.selected]="item.selected" [class.locked]="item.locked" [class.dimmed]="item.dimmed" tabindex="0" role="button"
                [class.event]="item.kind === 'event'" [class.playing]="item.playing"
                [style.left.px]="x(displayInterval(item).start)" [style.width.px]="barWidth(item)"
                [style.--bar-color]="item.color"
                [style.color]="item.textColor ?? null" [attr.aria-label]="item.label + ', ' + format(item.start) + ' a ' + format(item.end)" [attr.aria-pressed]="!!item.selected" [attr.title]="item.hint ?? (item.label + ' · ' + format(item.start) + '–' + format(item.end))"
                (pointerenter)="hint.emit(item.hint ?? item.label)" (pointerleave)="hint.emit(null)"
                (keydown.enter)="activateItem(item)" (keydown.space)="$event.preventDefault(); choose.emit(item)"
                (keydown.arrowleft)="nudgeItem($event, item, -1)" (keydown.arrowright)="nudgeItem($event, item, 1)"
                (pointerdown)="beginDrag($event, item, 'move')" (pointermove)="drag($event)" (pointerup)="endDrag($event)" (pointercancel)="cancelDrag($event)"
                (dblclick)="seekItem($event, item)" (contextmenu)="onContextMenu($event, item)">
                <span aria-hidden="true" style="position:absolute;inset:0 auto 0 0;background:#ffffff45;pointer-events:none" [style.width.%]="transitionPercent(item, 'in')"></span>
                <span aria-hidden="true" style="position:absolute;inset:0 0 0 auto;background:#00000045;pointer-events:none" [style.width.%]="transitionPercent(item, 'out')"></span>
                <span class="handle" role="button" tabindex="0" [attr.aria-label]="'Editar inicio de ' + item.label"
                  (pointerdown)="beginDrag($event, item, 'start')" (keydown.arrowleft)="nudge($event, item, 'start', -1)" (keydown.arrowright)="nudge($event, item, 'start', 1)"></span>
                @if (item.hasChildren) {
                  <button type="button" class="expand" [attr.aria-label]="(item.expanded ? 'Plegar ' : 'Desplegar ') + item.label"
                    [attr.aria-expanded]="!!item.expanded" (pointerdown)="$event.stopPropagation()" (dblclick)="$event.stopPropagation()"
                    (click)="toggleExpand.emit(item)">{{ item.expanded ? '▾' : '▸' }}</button>
                }
                @for (state of item.states ?? []; track state.id) {
                  <span [attr.title]="state.label" [attr.aria-label]="state.label" style="flex:none;padding:0 2px;font-size:10px;font-weight:700;line-height:16px">{{ state.text }}</span>
                }
                <span class="bar-label">{{ item.label }}</span>
                <span class="handle end" role="button" tabindex="0" [attr.aria-label]="'Editar fin de ' + item.label"
                  (pointerdown)="beginDrag($event, item, 'end')" (keydown.arrowleft)="nudge($event, item, 'end', -1)" (keydown.arrowright)="nudge($event, item, 'end', 1)"></span>
              </div>
              }
            </div>
            } @else {
              <div class="group-heading" [style.top.px]="32 + mediaHeight() + row.index * 32">{{ row.heading === 'event' ? eventLabel() : row.heading === 'pause' ? 'Pausas' : 'Dibujos' }}</div>
            }
          }
          @if (laneDrop(); as drop) {
            <!-- Dónde quedará el código que se arrastra. -->
            <div class="lane-drop" [style.left.px]="scrollLeftPx()" [style.width.px]="gutter()" [style.top.px]="32 + mediaHeight() + drop.index * 32 - 1"></div>
          }
          @if (gutter() && codingActive() && !lanes().length) {
            <div class="lane-empty" [style.left.px]="scrollLeftPx()" [style.width.px]="gutter()" [style.top.px]="32 + mediaHeight()">
              <span>La secuencia no tiene códigos</span>
              <button type="button" (pointerdown)="$event.stopPropagation()" (click)="tool($event, 'add')">＋ Código nuevo</button>
            </div>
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
      @if (showTrackTabs() && track() === 'event' && !codingActive()) {
        <!-- Como Metrica: sin secuencia de codificación abierta, ofrece crear una. -->
        <div class="empty no-sequence">
          <span>No hay una secuencia de codificación abierta.</span>
          <button type="button" (click)="tool($event, 'new-sequence')">Nueva secuencia de codificación…</button>
        </div>
      } @else if (!filteredItems().length && !gutter()) { <p class="empty">No hay elementos en estos carriles.</p> }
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
    .menu-button { background: transparent; border: 0; color: var(--tl-text); font-size: 1.05rem; padding: 0 .5rem; cursor: pointer; }
    .view-menu { position: absolute; top: 100%; left: 0; z-index: 20; display: grid; min-width: 15rem; padding: .3rem;
      background: #1a2440; border: 1px solid var(--tl-line); border-radius: .3rem; box-shadow: 0 6px 18px #0008; }
    .view-menu button { display: flex; justify-content: space-between; gap: 1rem; background: transparent; border: 0; color: var(--tl-text); padding: .3rem .45rem; cursor: pointer; font: inherit; }
    .view-menu button:hover { background: #26345a; }
    .view-menu hr { border: 0; border-top:1px solid #26345a}
    .view-menu kbd { color: var(--tl-muted); font: inherit; font-size: .8rem; }
    .menu-hint { margin: .3rem .45rem; font-size: .75rem; color: var(--tl-muted) }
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
    /* La regla queda encima de la columna de códigos (que se desplaza por debajo al bajar). */
    .ruler { position: sticky; top: 0; height: 2rem; background: var(--tl-bg); border-bottom: 1px solid var(--tl-line); cursor: crosshair; user-select: none; z-index: 9; }
    /* Piezas que ocupan todo el alto de su fila (una sola regla: el CSS de la línea de tiempo roza el límite de 8 kB). */
    .tick, .minor, .focus-band, .recording-overlay, .playhead, .playhead::before, .lane-tools, .lane-column, .needle-cap, .focus-grip, .media-bar, .handle { position: absolute; top: 0; bottom: 0; }
    .tick { border-left: 1px solid #3a4a66; padding: .45rem 0 0 .25rem; font-size: .8rem; color: var(--tl-muted); white-space: nowrap; }
    .minor { border-left: 1px solid #253350; }
    .focus-band { background: #22d3ee14; pointer-events: none; }
    .focus-grip { height: 5px; background: #22d3ee88; cursor: grab; touch-action: none; z-index: 5; }
    .focus-grip:active { cursor: grabbing; }
    /* Marcadores del tramo: ▶ al inicio y ◀ al final, celestes. */
    .focus-handle { position: absolute; top: .45rem; width: 10px; height: 1rem; z-index: 6; cursor: ew-resize; touch-action: none; background: var(--tl-accent);
      clip-path: polygon(0 0, 100% 50%, 0 100%); }
    .focus-handle.end { transform: translateX(-100%); clip-path: polygon(100% 0, 0 50%, 100% 100%); }
    .focus-handle:focus-visible { outline: 2px solid #fff; }
    .recording-overlay { background: #ff2d2d33; border-left: 2px solid #ff2d2d; z-index: 4; pointer-events: none; }
    .playhead.recording { background: #ff2d2d; }
    /* La aguja se agarra en la regla; sobre las filas deja pasar el clic, para poder recortar la barra que tiene debajo. */
    .playhead { width: 2px; margin-left: -1px; background: var(--tl-needle); z-index: 10; cursor: ew-resize; touch-action: none; pointer-events: none; }
    .playhead::before { content: ''; left: -5px; right: -5px; height: 2rem; pointer-events: auto; }
    /* Agarradera arriba (en la regla) y círculo abajo, como la aguja de Metrica. */
    .needle-cap { left: -6px; width: 14px; height: 16px; background: #dfe7f5; border: 1px solid #6b7a94;
      clip-path: polygon(0 0, 100% 0, 100% 60%, 50% 100%, 0 60%); }
    .playhead::after { content: ''; position: absolute; bottom: 0; left: -5px; width: 10px; height: 10px; border-radius: 50%;
      border: 1px solid #dfe7f5; background: var(--tl-lane); box-sizing: border-box; }
    .strip-bar { position: absolute; height: 4px; z-index: 2; pointer-events: none; opacity: .9; }
    .media-lane { position: absolute; left: 0; right: 0; height: 22px; overflow: hidden; background: var(--tl-lane); }
    .media-bar { height: 20px; background: #2f4f8f; z-index: 1; }
    .media-label { position: absolute; top: 1px; padding: 0 .5rem; font-size: .9rem; color: #fff; white-space: nowrap; pointer-events: none; }
    /* Columna de códigos: tapa la parte del tiempo que pasa por detrás al desplazar. */
    .lane-column { z-index: 7; background: var(--tl-panel); border-right: 1px solid var(--tl-line); }
    .lane-label { position: absolute; top: 2px; z-index: 8; height: calc(2rem - 5px); padding: 0; display: flex; align-items: stretch; box-sizing: border-box;
      font: inherit; font-size: .8rem; background: var(--lane-color, #2e4580); border: 1px solid #0d1424; border-radius: 2px; cursor: pointer; text-align: left; }
    .lane-label.selected { border-color: #fff; box-shadow: inset 0 0 0 1px #fff; }
    .lane-number, .lane-count { flex: 0 0 2.4rem; display: flex; align-items: center; justify-content: center; overflow: hidden; }
    .lane-number { border-right: 1px solid #0d142466; }
    .lane-count { border-left: 1px solid #0d142466; }
    .lane-name { flex: 1; min-width: 0; padding: 0 .45rem; align-self: center; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .lane { position: absolute; left: 0; right: 0; height: 2rem; border-top: 1px solid #172238; }
    .lane.pause { background: #2a1f12; }
    /* Hijos de un grupo: una franja a la izquierda por nivel (no corre las barras en el tiempo). */
    .lane.nested { box-shadow: inset calc(var(--depth) * 5px) 0 0 #7c5cc455; }
    .expand { flex: 0 0 auto; border: 0; background: transparent; color: inherit; padding: 0 .2rem; font-size: .8rem; cursor: pointer; }
    .group-heading { position: absolute; left: 0; right: 0; height: 2rem; padding: .35rem .5rem; box-sizing: border-box; background: var(--tl-panel);
      color: var(--tl-muted); font-size: .8rem; font-weight: 700; border-top: 1px solid var(--tl-line); }
    .bar { position: absolute; top: .25rem; height: 1.5rem; min-width: 4px; border-radius: .25rem; color: #fff; box-sizing: border-box; padding: 0 7px;
      background: var(--bar-color); display: flex; align-items: center; overflow: hidden; cursor: grab; touch-action: none; user-select: none; }
    .bar.selected { outline: 2px solid var(--tl-accent); }
    .bar.dimmed { opacity: .35; filter: grayscale(.8); }
    /* Como Metrica en codificación: el evento elegido con borde blanco y el que se reproduce, celeste. */
    .bar.event.selected { outline-color: #fff; }
    .bar.playing { outline: 2px solid var(--tl-accent); box-shadow: 0 0 6px var(--tl-accent); z-index: 1; }
    .lane-tools { z-index: 7; display: flex; align-items: center; justify-content: flex-end; gap: .25rem; padding: 0 .35rem;
      box-sizing: border-box; background: var(--tl-panel); border-right: 1px solid var(--tl-line); }
    .tool { width: 1.6rem; height: 1.3rem; padding: 0; border: 1px solid var(--tl-line); border-radius: 4px; background: #121b2e; color: var(--tl-text); font-size: .8rem; cursor: pointer; }
    .tool.on { background: #2f6f86; border-color: var(--tl-accent); }
    .mode { display: inline-flex; margin-right: auto; }
    .mode .tool { border-radius: 4px 0 0 4px; }
    .mode .tool + .tool { border-radius: 0 4px 4px 0; border-left: 0; }
    .tool.record.on { background: #8a1c1c; border-color: #ff4d4d; color: #ffd0d0; }
    .lane-shortcut { flex: none; align-self: center; padding: 0 .3rem; font-size: .7rem; font-weight: 700; text-transform: uppercase; }
    .lane-label.dragging { opacity: .6; cursor: grabbing; }
    .lane-drop { position: absolute; height: 3px; z-index: 9; background: var(--tl-accent); pointer-events: none; }
    .lane-empty { position: absolute; z-index: 8; display: flex; flex-direction: column; gap: .3rem; padding: .5rem; box-sizing: border-box; font-size: .8rem; color: var(--tl-muted); }
    .lane-empty button, .no-sequence button, .media-missing { align-self: flex-start; border: 1px solid var(--tl-accent); border-radius: 4px; background: none; color: var(--tl-accent); font: inherit; font-size: .8rem; padding: .15rem .5rem; cursor: pointer; }
    .media-missing { position: absolute; top: 1px; z-index: 2; padding: 0 .5rem; height: 19px; }
    .no-sequence { display: flex; align-items: center; gap: .6rem; flex-wrap: wrap; }
    .bar.locked { opacity: .6; cursor: default; }
    .bar-label { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .8rem; }
    /* Las asas van pegadas a cada borde y por encima del contenido: en una barra corta
       (una visualización de 1 s) el botón y las marcas ya no empujan el asa del final
       fuera de la barra, donde quedaba recortada y no se podía alargar. */
    .handle { left: 0; width: 7px; z-index: 2; cursor: ew-resize; background: #ffffff33; }
    .handle.end { left: auto; right: 0; }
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
  /** Espacio activo de la cabecera: media, coding, live o export. */
  readonly activeTab = input('media');
  readonly workspaceTabs = input<readonly TimelineWorkspaceTab[]>([]);
  readonly workspaceTab = output<string>();
  /** Opciones extra del ≡ de cada pestaña (clips, pausa, cerrar…), después del zoom. */
  readonly tabMenus = input<Partial<Record<TimelineTrack, readonly TabMenuItem[]>>>({});
  readonly tabMenuAction = output<string>();
  /** Con la aguja en vivo, la vista la sigue (como «Seguir Borde en Vivo» de la referencia). */
  readonly followLive = input(true);
  /** Zoom al grabar: ventana (ms) que se muestra mientras se graba; 0 = sin zoom automático. */
  readonly zoomWindowMs = input(0);
  private lastZoomWindow = 0;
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
  readonly itemToggle = output<TimelineItem>();
  /** Clic en un espacio vacío con algo seleccionado. */
  readonly clearSelection = output<void>();
  /** Mover varias barras a la vez (se guarda en un solo paso). */
  readonly editMany = output<TimelineIntervalEdit[]>();
  /** Clic derecho sobre una barra o en un espacio vacío. */
  readonly menu = output<TimelineMenuEvent>();
  /** Atajo de teclado con el ratón sobre la línea de tiempo (o con el foco adentro). */
  readonly shortcutCommand = output<TimelineCommand>();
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
  /** Cambiarlo cancela cualquier vista previa del contexto anterior. */
  readonly contextKey = input('');
  /** Mientras se arrastra: el tiempo que conviene mostrar en el video (sin guardar nada). */
  readonly scrub = output<number>();
  readonly viewChange = output<TimelineView>();
  /** Hay una secuencia de codificación abierta (en su pestaña se ve la columna de códigos aunque no tenga ninguno). */
  readonly codingActive = input(false);
  /** Estado de los botones de la columna de códigos (`null`: sin botones). */
  readonly laneTools = input<TimelineLaneTools | null>(null);
  readonly laneTool = output<TimelineLaneToolEvent>();
  /** Código arrastrado a otra posición. */
  readonly laneMove = output<TimelineLaneMoveEvent>();
  protected readonly emptyShortcut = timelineShortcutLabel('toggleEmptyCodes');
  /** Doble clic (o Ctrl+clic) en una barra. */
  readonly activate = output<TimelineItem>();
  /** Pestaña elegida (medios o codificación). */
  readonly trackChange = output<TimelineTrack>();
  /** Texto para la barra de estado (`null`: quitarlo). */
  readonly hint = output<string | null>();
  readonly zoom = signal(DefaultZoom);
  protected transitionPercent(item: TimelineItem, edge: 'in' | 'out'): number {
    const duration = Math.max(1, item.end - item.start);
    const transition = edge === 'in' ? item.transitionIn ?? 0 : item.transitionOut ?? 0;
    return Math.max(0, Math.min(100, transition / duration * 100));
  }
  /** Con el ratón encima, los atajos de zoom son de la línea de tiempo. */
  protected hovered = false;
  readonly track = signal<TimelineTrack>('drawing');
  protected readonly menuOpen = signal<TimelineTrack | null>(null);
  private readonly zoombar = viewChild<ElementRef<HTMLDivElement>>('zoombar');
  private zoombarDrag: { mode: 'move' | 'start' | 'end'; x: number; left: number; right: number; width: number; pointerId: number } | null = null;
  private readonly viewport = viewChild<ElementRef<HTMLDivElement>>('viewport');
  private readonly dragState = signal<DragState | null>(null);
  /** Eventos que se arrastran a la fila de otro código (vista previa). */
  private readonly laneOverride = signal<{ ids: ReadonlySet<string>; laneId: string } | null>(null);
  /** Código que se arrastra para cambiar su lugar. */
  protected readonly laneDrag = signal<{ lane: TimelineLane; y: number; pointerId: number; started: boolean; index: number } | null>(null);
  /** Si al soltar un código hubo arrastre (para no tomarlo como clic). */
  private laneDragged = false;
  /** Línea que marca dónde quedará el código arrastrado. */
  protected readonly laneDrop = computed(() => {
    const drag = this.laneDrag();
    return drag?.started ? { index: this.laneRowIndex(drag.index) } : null;
  });
  private readonly preview = signal<ReadonlyMap<string, { start: number; end: number }> | null>(null);
  private readonly content = viewChild<ElementRef<HTMLDivElement>>('content');
  private lastScrub: number | null = null;
  private readonly focusPreview = signal<{ start: number; end: number } | null>(null);
  private focusDrag: { edge: FocusEdge; x: number; scroll: number; start: number; end: number; pointerId: number } | null = null;
  private readonly scrollLeft = signal(0);
  private readonly viewportWidth = signal(900);
  private readonly scrollTop = signal(0);
  private readonly viewportHeight = signal(320);
  private scrubbingPointer: number | null = null;
  private scrubX = 0;
  private resizeObserver: ResizeObserver | null = null;
  protected readonly format = (ms: number) => formatSequenceTime(ms, 2);
  /** Duración de un cuadro: los tiempos que se arrastran caen siempre en un cuadro. */
  protected readonly frameMs = computed(() => 1000 / Math.max(1, this.fps()));
  /** Con códigos y en su pestaña: una fila por código y su columna fija. */
  protected readonly showLanes = computed(() => (this.lanes().length > 0 || this.codingActive()) && (!this.showTrackTabs() || this.track() === 'event'));
  /** Ancho de la columna de códigos (0 si no se muestra): el tiempo empieza a su derecha. */
  protected readonly gutter = computed(() => (this.showLanes() ? LaneColumnWidth : 0));
  protected readonly contentWidth = computed(() => Math.max(900, Math.ceil((this.end() - this.start()) / 1000 * this.zoom()) + 80 + this.gutter()));
  protected readonly zoomLabel = computed(() => { const z = this.zoom(); return z >= 10 ? Math.round(z) : Math.round(z * 10) / 10; });
  /** Zoom que muestra todo el rango en el ancho visible (para videos largos baja de 1 px/s). */
  private readonly fitZoom = computed(() => Math.max(0.01, (this.viewportWidth() - 80 - this.gutter()) / Math.max(1, (this.end() - this.start()) / 1000)));
  private readonly minZoom = computed(() => Math.min(2, this.fitZoom()));
  /** Como Metrica: se puede acercar hasta ver 10 cuadros a lo ancho. */
  private readonly maxZoom = computed(() => Math.max(MaxZoom, (this.viewportWidth() - this.gutter()) / (10 * this.frameMs() / 1000)));
  protected readonly activeStrips = computed(() => this.strips().filter((strip) => (strip.active || strip.progress != null || !!strip.segments?.length) && !strip.disabled));
  /** Las franjas activas ocupan 4 px cada una debajo de la regla. */
  protected readonly mediaHeight = computed(() => (this.showMedia() || (this.gutter() && this.codingActive()) ? 22 : 0) + this.activeStrips().length * 4);
  /** Medios: pausas y dibujos; codificación: los eventos. Sin pestañas (cámara), todo. */
  protected readonly filteredItems = computed(() => {
    const track = this.showTrackTabs() ? this.track() : 'all';
    return this.items().filter(item => track === 'all' || (track === 'drawing' ? item.kind !== 'event' : item.kind === 'event'));
  });
  /** Filas y dónde quedó cada barra: editar una no cambia de fila a las demás. Se ve igual al arrastrar que al soltar. */
  private readonly rowLayout = linkedSignal<
    { items: readonly TimelineItem[]; lanes: readonly TimelineLane[] | null; moved: { ids: ReadonlySet<string>; laneId: string } | null; preview: ReadonlyMap<string, { start: number; end: number }> | null },
    { rows: TimelineRow[]; memory: TimelineRowMemory }
  >({
    source: () => ({ items: this.filteredItems(), lanes: this.showLanes() ? this.lanes() : null, moved: this.laneOverride(), preview: this.preview() }),
    computation: ({ items, lanes, moved, preview }, previous) => {
      const rows: TimelineRow[] = [];
      let memory: TimelineRowMemory = previous?.value.memory ?? new Map();
      for (const kind of ['pause', 'event', 'drawing'] as const) {
        const group = items.filter(item => item.kind === kind);
        if (kind === 'event' && lanes) {
          // Como Metrica: una sola fila por código; los eventos que se solapan se pisan (el último encima).
          // Mientras se arrastra un evento a otra fila, se ve ya en esa fila.
          const laneOf = (item: TimelineItem) => (moved && moved.ids.has(item.id) ? moved.laneId : item.laneId);
          for (const lane of lanes) {
            const own = group.filter(item => laneOf(item) === lane.id).sort((a, b) => a.start - b.start || a.end - b.end);
            rows.push({ key: `lane:${lane.id}`, items: own, depth: 0, lane });
          }
          continue;
        }
        if (!group.length) continue;
        const layout = layoutTimelineRows(group, kind, memory, item => preview?.get(item.id) ?? item);
        memory = layout.memory;
        rows.push({ key: `group:${kind}`, heading: kind, items: [], depth: 0 }, ...layout.rows);
      }
      return { rows, memory };
    },
  });
  protected readonly rows = computed(() => this.rowLayout().rows);
  protected readonly contentHeight = computed(() => 32 + this.mediaHeight() + this.rows().length * 32);
  protected readonly visibleRows = computed(() => {
    const rows = this.rows();
    const offset = 32 + this.mediaHeight();
    const first = Math.max(0, Math.floor((this.scrollTop() - offset) / 32) - 2);
    const last = Math.min(rows.length, Math.ceil((this.scrollTop() + this.viewportHeight() - offset) / 32) + 2);
    const from = Math.max(this.start(), this.timeAtX(this.scrollLeft() - 120));
    const to = Math.min(this.end(), this.timeAtX(this.scrollLeft() + this.viewportWidth() + 120));
    return rows.slice(first, last).map((row, rowOffset) => ({
      ...row,
      index: first + rowOffset,
      // Con miles de eventos, el DOM solo conserva el tramo horizontal visible y un margen.
      items: row.items.filter((item) => this.displayInterval(item).end >= from && this.displayInterval(item).start <= to),
    }));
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
    const visibleStart = Math.max(this.start(), this.timeAtX(this.scrollLeft() - 80));
    const visibleEnd = Math.min(this.end(), this.timeAtX(this.scrollLeft() + this.viewportWidth() + 80));
    const ticks: number[] = [];
    for (let time = Math.ceil(visibleStart / step) * step; time <= visibleEnd; time += step) if (time % this.tickStep() !== 0) ticks.push(time);
    return ticks;
  });
  /** Como Metrica: mm:ss, y los minutos siguen pasando la hora (60:00, 90:00…). */
  protected rulerLabel(ms: number): string {
    return formatRulerTime(ms, this.tickStep());
  }
  protected readonly ticks = computed(() => {
    const step = this.tickStep();
    const visibleStart = Math.max(this.start(), this.timeAtX(this.scrollLeft() - 80));
    const visibleEnd = Math.min(this.end(), this.timeAtX(this.scrollLeft() + this.viewportWidth() + 80));
    const ticks: { time: number }[] = [];
    for (let time = Math.ceil(visibleStart / step) * step; time <= visibleEnd; time += step) ticks.push({ time });
    return ticks;
  });

  constructor() {
    let previousContext: string | null = null;
    effect(() => {
      const context = this.contextKey();
      if (previousContext !== null && context !== previousContext) untracked(() => this.cancelGestures());
      previousContext = context;
    });
    // Video y línea de tiempo van juntos: cada vez que el video llega a otro tiempo (reproduciendo,
    // con los botones o desde otro panel), si la aguja quedó fuera de la vista se pasa de página
    // (como Metrica). Mientras se arrastra en la línea de tiempo no se mueve la vista.
    effect(() => {
      const time = this.time();
      untracked(() => { if (this.followLive()) this.followNeedle(time); });
    });
    // Lo que se elige fuera de la línea de tiempo (o se acaba de agregar) se trae a la vista.
    let chosen: ReadonlySet<string> | null = null;
    effect(() => {
      const selected = this.items().filter(item => item.selected).map(item => item.id);
      const added = chosen ? selected.filter(id => !chosen!.has(id)) : [];
      chosen = new Set(selected);
      if (added.length !== 1) return;
      // Después de dibujar la fila; si se eligió con el ratón aquí, ya se ve.
      setTimeout(() => {
        if (this.hasGesture()) return;
        this.revealRow(this.rows().findIndex(row => row.items.some(item => item.id === added[0])));
        this.onScroll();
      });
    });
    effect(() => {
      const windowMs = this.zoomWindowMs();
      const time = this.time();
      untracked(() => {
        // Solo al empezar una grabación (paso de 0 a ventana): después la vista sigue la aguja.
        if (windowMs > 0 && this.lastZoomWindow === 0 && this.followLive()) this.zoomToWindow(windowMs, time);
        this.lastZoomWindow = windowMs;
      });
    });
  }

  /** Escape antes que nadie (los atajos generales se lo quedan para salir de pantalla completa): corta el gesto o quita la selección. */
  private readonly onEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    if (this.hasGesture()) this.cancelGestures();
    else if (this.hovered && this.ownsKeys(event) && this.items().some(item => item.selected)) this.shortcutCommand.emit('deselect');
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  private readonly onKeydown = (event: KeyboardEvent) => {
    this.zoomShortcut(event) || this.commandShortcut(event);
  };
  private readonly onWindowBlur = () => this.cancelGestures();
  private readonly onVisibility = () => { if (document.visibilityState === 'hidden') this.cancelGestures(); };

  ngAfterViewInit(): void {
    document.addEventListener('keydown', this.onEscape, true);
    document.addEventListener('keydown', this.onKeydown);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onVisibility);
    queueMicrotask(() => this.onScroll());
    const el = this.viewport()?.nativeElement;
    if (el && typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.onScroll());
      this.resizeObserver.observe(el);
    }
  }

  ngOnDestroy(): void {
    this.stopDocumentDrag?.();
    this.resizeObserver?.disconnect();
    document.removeEventListener('keydown', this.onEscape, true);
    document.removeEventListener('keydown', this.onKeydown);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.cancelGestures();
  }

  /** Al empezar a grabar, la vista muestra el tramo desde 15 s antes del inicio, como Metrica. */
  private zoomToWindow(windowMs: number, time: number): void {
    const el = this.viewport()?.nativeElement;
    if (!el) return;
    const width = (el.clientWidth || this.viewportWidth()) - this.gutter();
    this.zoom.set(Math.max(this.minZoom(), Math.min(this.maxZoom(), width / (windowMs / 1000))));
    this.scrollToX(this.x(Math.max(this.start(), time - 15_000)));
  }

  private followNeedle(time: number): void {
    const el = this.viewport()?.nativeElement;
    if (!el || this.dragState() || this.scrubbingPointer !== null || this.focusDrag) return;
    // Se usa lo que ya guardan el scroll y el ResizeObserver: leer clientWidth/scrollLeft en cada
    // cuadro obligaba al navegador a recalcular el diseño (10 % del CPU de JS al reproducir).
    const x = this.x(time);
    const left = this.scrollLeft();
    const width = this.viewportWidth();
    const margin = Math.min(80, width * 0.1);
    if (x < left + this.gutter() || x > left + width - margin) {
      el.scrollLeft = Math.max(0, x - this.gutter() - margin);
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
    const focused = !!this.content()?.nativeElement.closest('.timeline')?.contains(document.activeElement);
    if ((!this.hovered && !focused) || event.defaultPrevented) return false;
    const target = event.target;
    return !(target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]'));
  }

  protected onTabKey(event: KeyboardEvent): void {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const tabs = [...((event.currentTarget as HTMLElement).closest('[role="tablist"]')?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    const current = tabs.indexOf(event.currentTarget as HTMLElement);
    if (current < 0 || !tabs.length) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    tabs[next].focus();
    tabs[next].click();
  }

  private hasGesture(): boolean {
    return !!this.dragState() || !!this.focusDrag || this.scrubbingPointer !== null || !!this.laneDrag() || !!this.zoombarDrag;
  }

  /**
   * Con el puntero junto a un borde (yendo hacia él), la vista avanza sola y el gesto sigue.
   * `follow` repite el gesto con el mismo puntero sobre la vista ya corrida.
   */
  private scrollAtEdge(event: PointerEvent, fromX: number, follow: (event: PointerEvent) => void): void {
    this.edgeStep = () => {
      const el = this.viewport()?.nativeElement;
      const rect = el?.getBoundingClientRect();
      if (!el || !rect?.width || !this.hasGesture()) return false;
      const right = event.clientX - (rect.right - EdgeScrollPx);
      const left = rect.left + this.gutter() + EdgeScrollPx - event.clientX;
      const depth = event.clientX > fromX ? right : event.clientX < fromX ? -left : 0;
      if (event.clientX > fromX ? right <= 0 : left <= 0) return false;
      const before = el.scrollLeft;
      el.scrollLeft += Math.sign(depth) * Math.ceil(Math.min(1, Math.abs(depth) / EdgeScrollPx) * EdgeScrollStep);
      if (el.scrollLeft === before) return false;
      this.onScroll();
      follow(event);
      return true;
    };
    if (this.edgeFrame) return;
    const tick = () => { this.edgeFrame = this.edgeStep?.() ? requestAnimationFrame(tick) : 0; };
    this.edgeFrame = requestAnimationFrame(tick);
  }
  private edgeStep: (() => boolean) | null = null;
  private edgeFrame = 0;

  private cancelGestures(): void {
    this.stopDocumentDrag?.();
    this.dragState.set(null);
    this.preview.set(null);
    this.laneOverride.set(null);
    this.focusDrag = null;
    this.focusPreview.set(null);
    this.scrubbingPointer = null;
    this.laneDrag.set(null);
    this.zoombarDrag = null;
    this.lastScrub = null;
  }

  /**
   * Zoom como Metrica, con el ratón sobre la línea de tiempo: + / − acercan y alejan,
   * Mayús+0 muestra todo el video y Mayús+1 ajusta al tramo. También valen con Ctrl.
   */
  private zoomShortcut(event: KeyboardEvent): boolean {
    if (event.altKey || !this.ownsKeys(event)) return false;
    const ctrl = event.ctrlKey || event.metaKey;
    if (event.shiftKey && !ctrl && event.code === 'Digit0') this.zoomReset();
    else if (event.shiftKey && !ctrl && event.code === 'Digit1') this.zoomToFit();
    else if (event.key === '+' || event.key === '=' || event.code === 'NumpadAdd') this.zoomIn();
    else if (event.key === '-' || event.code === 'NumpadSubtract') this.zoomOut();
    else if (ctrl && (event.key === '0' || event.code === 'Numpad0')) this.zoomReset();
    else return false;
    event.preventDefault();
    return true;
  }

  private commandShortcut(event: KeyboardEvent): boolean {
    if (!this.ownsKeys(event)) return false;
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const shortcut = TimelineShortcuts.find(s => s.key === key && !!s.ctrl === ctrl && !!s.shift === event.shiftKey && !!s.alt === event.altKey);
    if (!shortcut) return false;
    event.preventDefault();
    this.shortcutCommand.emit(shortcut.command);
    return true;
  }

  protected openStrip(event: MouseEvent, strip: TimelineStrip): void {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.stripMenu.emit({ strip, x: rect.left, y: rect.bottom });
  }

  /** Clic derecho: elige la barra si no estaba elegida (como Metrica) y pide el menú. */
  protected onContextMenu(event: MouseEvent, item: TimelineItem | null, laneId?: string): void {
    event.preventDefault();
    event.stopPropagation();
    if (item && !item.selected) this.choose.emit(item);
    const rect = this.content()?.nativeElement.getBoundingClientRect();
    const time = rect ? this.clamp(this.snap(this.timeAtX(event.clientX - rect.left)), this.start(), this.end()) : this.start();
    this.menu.emit({ item, time, x: event.clientX, y: event.clientY, track: this.showTrackTabs() ? this.track() : 'all', ...(laneId ? { laneId } : {}) });
  }

  protected onLaneMenu(event: MouseEvent, lane: TimelineLane): void {
    event.preventDefault();
    event.stopPropagation();
    if (!lane.selected) this.laneChoose.emit({ lane, additive: false });
    this.laneMenu.emit({ lane, x: event.clientX, y: event.clientY });
  }

  protected tool(event: MouseEvent, id: TimelineLaneToolId): void {
    event.stopPropagation();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.laneTool.emit({ id, x: rect.left, y: rect.bottom });
  }

  /** Fila (de las que se dibujan) donde está el código `laneIndex` (o justo después del último). */
  private laneRowIndex(laneIndex: number): number {
    const rows = this.rows();
    const lanes = this.lanes();
    const at = (lane: TimelineLane | undefined) => rows.findIndex(row => row.lane?.id === lane?.id);
    return laneIndex < lanes.length ? at(lanes[laneIndex]) : at(lanes[lanes.length - 1]) + 1;
  }

  /** Código (de `lanes`) cuya fila está bajo ese punto de la pantalla; `null` fuera de las filas. */
  private laneAtY(clientY: number): { lane: TimelineLane; index: number } | null {
    const rect = this.content()?.nativeElement.getBoundingClientRect();
    if (!rect) return null;
    const row = this.rows()[Math.floor((clientY - rect.top - 32 - this.mediaHeight()) / 32)];
    const index = row?.lane ? this.lanes().findIndex(lane => lane.id === row.lane!.id) : -1;
    return index >= 0 ? { lane: this.lanes()[index], index } : null;
  }

  /** Arrastrar el nombre de un código lo cambia de lugar (como Metrica); sin moverse es un clic. */
  protected beginLaneDrag(event: PointerEvent, lane: TimelineLane): void {
    event.stopPropagation();
    this.laneDragged = false;
    if (event.button !== 0) return;
    capturePointer(event.currentTarget as HTMLElement, event.pointerId);
    this.laneDrag.set({ lane, y: event.clientY, pointerId: event.pointerId, started: false, index: this.lanes().findIndex(l => l.id === lane.id) });
  }

  protected moveLaneDrag(event: PointerEvent): void {
    const drag = this.laneDrag();
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.started && Math.abs(event.clientY - drag.y) < DragThresholdPx) return;
    const rect = this.content()?.nativeElement.getBoundingClientRect();
    if (!rect) return;
    // Antes de la fila sobre la que está el puntero (o después de la última).
    const over = Math.round((event.clientY - rect.top - 32 - this.mediaHeight()) / 32);
    const rows = this.rows();
    let index = this.lanes().length;
    for (let i = Math.max(0, over); i < rows.length; i++) {
      const found = rows[i].lane ? this.lanes().findIndex(l => l.id === rows[i].lane!.id) : -1;
      if (found >= 0) { index = found; break; }
    }
    this.laneDrag.set({ ...drag, started: true, index });
  }

  protected endLaneDrag(event: PointerEvent): void {
    const drag = this.laneDrag();
    if (!drag || drag.pointerId !== event.pointerId) return;
    this.laneDrag.set(null);
    if (!drag.started) return;
    this.laneDragged = true;
    const lanes = this.lanes();
    const from = lanes.findIndex(l => l.id === drag.lane.id);
    // Soltarlo justo antes o después de sí mismo no lo mueve.
    if (drag.index === from || drag.index === from + 1) return;
    this.laneMove.emit({ lane: drag.lane, beforeId: lanes[drag.index]?.id ?? null });
  }

  protected onLaneClick(event: MouseEvent, lane: TimelineLane): void {
    if (this.laneDragged) { this.laneDragged = false; return; }
    this.laneChoose.emit({ lane, additive: event.shiftKey, events: event.ctrlKey || event.metaKey });
  }

  /**
   * Lleva la vista hasta el código (su fila) y/o hasta ese momento si no se ven,
   * como Metrica al crear un código o un evento.
   */
  reveal(laneId: string | null, time: number | null = null): void {
    const el = this.viewport()?.nativeElement;
    if (!el) return;
    if (laneId) {
      this.revealRow(this.rows().findIndex(row => row.lane?.id === laneId));
    }
    if (time !== null) {
      const x = this.x(time);
      if (x < el.scrollLeft + this.gutter() || x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = Math.max(0, x - this.gutter() - 40);
    }
    this.onScroll();
  }

  /** Sube o baja lo justo para que se vea esa fila. */
  private revealRow(index: number): void {
    const el = this.viewport()?.nativeElement;
    if (!el || index < 0) return;
    const top = 32 + this.mediaHeight() + index * 32;
    if (top < el.scrollTop + 32 + this.mediaHeight()) el.scrollTop = Math.max(0, top - 32 - this.mediaHeight());
    else if (top + 32 > el.scrollTop + el.clientHeight) el.scrollTop = top + 32 - el.clientHeight;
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
    capturePointer((event.currentTarget as HTMLElement).closest('.zoom-thumb'), event.pointerId);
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
    this.changeZoom((el.clientWidth - this.gutter()) / seconds);
    this.scrollToX(startSeconds * this.zoom());
  }

  protected endZoombar(event: PointerEvent): void {
    if (this.zoombarDrag?.pointerId === event.pointerId) this.zoombarDrag = null;
  }

  /** Cambia de pestaña (medios o codificación), como al pulsarla; también la usa Live al empezar y terminar. */
  setTrack(track: TimelineTrack): void {
    this.trackChange.emit(track);
    this.track.set(track);
    const el = this.viewport()?.nativeElement;
    if (el) el.scrollTop = 0;
    this.onScroll();
  }

  protected beginFocusDrag(event: PointerEvent, edge: FocusEdge): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    capturePointer(event.currentTarget as HTMLElement, event.pointerId);
    const interval = this.focusInterval();
    this.focusDrag = { edge, x: event.clientX, scroll: this.scrollLeft(), start: interval.start, end: interval.end, pointerId: event.pointerId };
  }

  protected moveFocusDrag(event: PointerEvent): void {
    const drag = this.focusDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    this.scrollAtEdge(event, drag.x, next => this.dragFocusTo(next));
    this.dragFocusTo(event);
  }
  private dragFocusTo(event: PointerEvent): void {
    const drag = this.focusDrag;
    if (!drag) return;
    const delta = Math.round((event.clientX - drag.x + this.scrollLeft() - drag.scroll) / this.zoom() * 1000);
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
  protected x(time: number): number { return this.gutter() + (time - this.start()) / 1000 * this.zoom(); }
  protected segmentLeft(start: number): number { return this.x(Math.max(this.start(), start)); }
  protected segmentWidth(start: number, end: number): number {
    return Math.max(1, this.x(Math.min(this.end(), end)) - this.x(Math.max(this.start(), start)));
  }
  /** Tiempo que cae en ese punto del contenido (en px desde su borde izquierdo). */
  private timeAtX(px: number): number { return this.start() + (px - this.gutter()) / this.zoom() * 1000; }
  protected displayInterval(item: TimelineItem): { start: number; end: number } {
    return this.preview()?.get(item.id) ?? item;
  }
  protected barWidth(item: TimelineItem): number {
    const interval = this.displayInterval(item);
    return Math.max(4, this.x(interval.end) - this.x(interval.start));
  }
  /** Como Metrica: cada paso muestra un 10 % menos (o más) de tiempo, quieto donde está el ratón o, si no, la aguja. */
  protected zoomIn(): void { this.changeZoom(this.zoom() / 0.9, this.zoomAnchor()); }
  protected zoomOut(): void { this.changeZoom(this.zoom() / 1.1, this.zoomAnchor()); }
  /** Punto (px desde el borde del visor) que queda quieto al hacer zoom con teclado o menú. */
  private zoomAnchor(): number | undefined {
    const el = this.viewport()?.nativeElement;
    if (!el) return undefined;
    if (this.hovered && this.pointerX !== null) return this.pointerX;
    const needle = this.x(this.time()) - el.scrollLeft;
    return needle >= this.gutter() && needle <= el.clientWidth ? needle : undefined;
  }
  /** Última posición del ratón sobre el visor (px desde su borde izquierdo). */
  protected pointerX: number | null = null;
  protected trackPointer(event: PointerEvent): void {
    const rect = this.viewport()?.nativeElement.getBoundingClientRect();
    this.pointerX = rect ? event.clientX - rect.left : null;
  }
  /** Zoom 100% de Metrica: todo el video a lo ancho. */
  protected zoomReset(): void {
    this.changeZoom(this.fitZoom());
    const el = this.viewport()?.nativeElement;
    if (el) { el.scrollLeft = 0; this.onScroll(); }
  }
  /** Ajustar zoom de Metrica: el tramo de reproducción con 1 s de margen a cada lado. */
  protected zoomToFit(): void {
    const { start, end } = this.focusInterval();
    const from = Math.max(this.start(), start - 1000);
    const to = Math.min(this.end(), end + 1000);
    const el = this.viewport()?.nativeElement;
    const width = (el?.clientWidth || this.viewportWidth()) - this.gutter();
    this.changeZoom(width / Math.max(0.001, (to - from) / 1000));
    if (el) this.scrollToX((from - this.start()) / 1000 * this.zoom());
  }
  /** Cambia el zoom dejando quieto el tiempo que está en `anchorX` (por defecto, el centro de la vista). */
  private changeZoom(value: number, anchorX?: number): void {
    const next = Math.max(this.minZoom(), Math.min(this.maxZoom(), value));
    const el = this.viewport()?.nativeElement;
    const old = this.zoom();
    if (next === old) return;
    const gutter = this.gutter();
    const offset = Math.max(gutter, anchorX ?? (el ? (el.clientWidth + gutter) / 2 : 0));
    const anchorSeconds = el ? (el.scrollLeft + offset - gutter) / old : 0;
    this.zoom.set(next);
    this.scrollToX(anchorSeconds * next - offset + gutter);
  }
  /** Desplaza después de un cambio de zoom: el ancho nuevo se aplica ya, o el navegador recorta la posición al ancho anterior. */
  private scrollToX(left: number): void {
    const content = this.content()?.nativeElement;
    if (content) content.style.width = `${this.contentWidth()}px`;
    const el = this.viewport()?.nativeElement;
    if (el) el.scrollLeft = Math.max(0, left);
    this.onScroll();
  }
  protected onScroll(): void {
    const el = this.viewport()?.nativeElement;
    if (el) {
      this.scrollLeft.set(el.scrollLeft); this.viewportWidth.set(el.clientWidth || 900);
      this.scrollTop.set(el.scrollTop); this.viewportHeight.set(el.clientHeight || 320);
      this.viewChange.emit({ start: this.start() + el.scrollLeft / this.zoom() * 1000,
        end: Math.min(this.end(), this.start() + (el.scrollLeft + el.clientWidth - this.gutter()) / this.zoom() * 1000), zoom: this.zoom() });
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
    this.scrollAtEdge(event, this.scrubX, next => this.seekOnRuler(next));
    this.seekOnRuler(event);
  }
  protected endRulerPointer(event: PointerEvent): void {
    if (this.scrubbingPointer !== event.pointerId) return;
    event.stopPropagation();
    this.scrubbingPointer = null;
  }
  private startScrub(event: PointerEvent): void {
    this.scrubbingPointer = event.pointerId;
    this.scrubX = event.clientX;
    capturePointer(event.currentTarget as HTMLElement, event.pointerId);
    this.seekOnRuler(event);
  }
  private seekOnRuler(event: PointerEvent): void {
    const rect = this.content()?.nativeElement.getBoundingClientRect()
      ?? (event.currentTarget instanceof HTMLElement ? event.currentTarget.getBoundingClientRect() : null);
    if (!rect) return;
    const time = this.timeAtX(event.clientX - rect.left);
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
    // Ctrl/Cmd+clic hace lo del doble clic (sirve cuando hay barras superpuestas), después de elegir.
    const activate = event.ctrlKey || event.metaKey;
    if (additive && selected) {
      this.itemToggle.emit(item);
      if (activate) this.activateItem(item);
      return;
    }
    if (additive) this.itemToggle.emit(item);
    else if (!selected) this.choose.emit(item);
    if (activate) this.activateItem(item);
    if (item.locked) return;
    const together = mode === 'move' && (selected || additive);
    const base = together ? this.items().filter(other => (other.selected || other.id === item.id) && !other.locked) : [item];
    const moving = mode === 'move' ? this.withDescendants(base) : base;
    const members = moving.map(member => ({ item: member, start: member.start, end: member.end }));
    capturePointer((event.currentTarget as HTMLElement).closest('.bar'), event.pointerId);
    this.lastScrub = null;
    this.dragState.set({ item, mode, x: event.clientX, y: event.clientY, scroll: this.scrollLeft(), start: item.start, end: item.end, pointerId: event.pointerId,
      members, started: false, collapseOnClick: selected && !additive });
    // Al pasar a otra fila la barra se vuelve a crear y pierde la captura: se sigue el puntero en el documento.
    this.stopDocumentDrag?.();
    const move = (e: PointerEvent) => this.drag(e);
    const up = (e: PointerEvent) => { this.endDrag(e); stop(); };
    const cancel = (e: PointerEvent) => { this.cancelDrag(e); stop(); };
    const stop = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', cancel);
      this.stopDocumentDrag = null;
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', cancel);
    this.stopDocumentDrag = stop;
  }
  private stopDocumentDrag: (() => void) | null = null;
  protected drag(event: PointerEvent): void {
    const state = this.dragState();
    if (!state || state.pointerId !== event.pointerId) return;
    if (!state.started) {
      if (Math.abs(event.clientX - state.x) < DragThresholdPx && Math.abs(event.clientY - state.y) < DragThresholdPx) return;
      state.started = true;
    }
    // Como Metrica: los eventos de un mismo código se pueden llevar a la fila de otro código.
    if (state.mode === 'move' && this.showLanes() && state.members.every(m => m.item.kind === 'event' && m.item.laneId === state.item.laneId)) {
      const target = this.laneAtY(event.clientY);
      const laneId = target && target.lane.id !== state.item.laneId ? target.lane.id : null;
      if (laneId !== (this.laneOverride()?.laneId ?? null)) this.laneOverride.set(laneId ? { ids: new Set(state.members.map(m => m.item.id)), laneId } : null);
    }
    this.scrollAtEdge(event, state.x, next => this.dragTo(next));
    this.dragTo(event);
  }
  private dragTo(event: PointerEvent): void {
    const state = this.dragState();
    if (!state) return;
    const delta = (event.clientX - state.x + this.scrollLeft() - state.scroll) / this.zoom() * 1000;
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
    const laneId = this.laneOverride()?.laneId;
    this.dragState.set(null);
    this.preview.set(null);
    this.laneOverride.set(null);
    if (!state.started) {
      if (state.collapseOnClick && this.items().some(other => other.selected && other.id !== state.item.id)) this.choose.emit(state.item);
      return;
    }
    const edits = state.members
      .map(m => ({ item: m.item, ...(preview?.get(m.item.id) ?? { start: m.start, end: m.end }) }))
      .filter(edit => laneId || edit.start !== edit.item.start || edit.end !== edit.item.end)
      .map(({ item, start, end }) => (laneId ? { item, start, end, laneId } : { item, start, end }));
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
    if (this.dragState()?.pointerId === event.pointerId) { this.dragState.set(null); this.preview.set(null); this.laneOverride.set(null); }
  }
  protected seekItem(event: MouseEvent, item: TimelineItem): void {
    event.stopPropagation();
    this.activateItem(item);
  }
  /** Doble clic (o Ctrl+clic): va al inicio y avisa (un evento queda «en reproducción», como Metrica). */
  protected activateItem(item: TimelineItem): void {
    this.seek.emit(item.start);
    this.activate.emit(item);
  }
  protected nudge(event: Event, item: TimelineItem, mode: 'start' | 'end', direction: -1 | 1): void {
    if (item.locked) return;
    event.preventDefault();
    const frame = Math.max(1, Math.round(1000 / Math.max(1, this.fps())));
    const start = mode === 'start' ? this.clamp(item.start + frame * direction, this.start(), item.end - 1) : item.start;
    const end = mode === 'end' ? this.clamp(item.end + frame * direction, item.start + 1, this.end()) : item.end;
    if (start !== item.start || end !== item.end) this.edit.emit({ item, start, end });
  }
  protected nudgeItem(event: Event, item: TimelineItem, direction: -1 | 1): void {
    if (item.locked) return;
    event.preventDefault();
    const shift = Math.max(1, Math.round(1000 / Math.max(1, this.fps()))) * direction;
    const bounded = Math.max(this.start() - item.start, Math.min(this.end() - item.end, shift));
    if (bounded) this.edit.emit({ item, start: item.start + bounded, end: item.end + bounded });
  }
  protected nudgePlayhead(event: Event, direction: -1 | 1): void {
    event.preventDefault();
    const frame = Math.max(1, Math.round(1000 / Math.max(1, this.fps())));
    this.seek.emit(this.clamp(this.time() + frame * direction, this.start(), this.end()));
  }
  private clamp(value: number, min: number, max: number): number { return Math.max(min, Math.min(max, Math.round(value))); }
}
