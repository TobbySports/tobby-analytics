import { touchScreen } from '../../utils/touch-screen';
import { NgTemplateOutlet } from '@angular/common';
import { AfterViewInit, Component, computed, effect, ElementRef, inject, input, linkedSignal, OnDestroy, output, signal, untracked, viewChild } from '@angular/core';
import { ContextMenuSeparator, ContextMenuService } from '../../services/context-menu.service';
import { followInterval } from '../../services/rendering/annotation-editor.service';
import type { TimelineTrackId } from '../../services/timeline-tracks.service';
import { formatSequenceTime } from '../../utils/time.utils';
import { IconComponent } from '../../../shared/ui/icon.component';
import type { IconName } from '../../../shared/ui/icons';
import { barTone, eventTone, type BarTone } from './timeline-bar-tone';
import { TimelineBandComponent } from './timeline-band.component';
import { layoutTimelineRows, type TimelineRow, type TimelineRowMemory } from './timeline-rows';
import { TimelineLaneToolsComponent } from './timeline-lane-tools.component';
import { TimelineToolbarComponent } from './timeline-toolbar.component';
import { TimelineGapComponent } from './timeline-gap.component';
import { TimelineMoreComponent } from './timeline-more.component';
import { TimelineTipComponent } from './timeline-tip.component';
import { fitRows } from './timeline-fit';
import { TimelineTrackHeadComponent } from './timeline-track-head.component';

export { packTimelineRows } from './timeline-rows';

export interface TimelineItem {
  id: string;
  kind: 'event' | 'drawing' | 'pause';
  label: string;
  /** Nombre en la vista de pistas, donde un evento ya no está en la fila de su código. */
  name?: string;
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
  /** Texto emergente al pasar el ratón. */
  hint?: string;
  /** Figura del dibujo. */
  icon?: IconName;
  /** Oculto en el vídeo. */
  hidden?: boolean;
  /** Fuera del filtro activo: se ve apagado (como Metrica). */
  dimmed?: boolean;
  /** Evento en reproducción: borde celeste (el elegido, blanco), como Metrica. */
  playing?: boolean;
  /** Milisegundos ocupados por las transiciones visibles al inicio y al final. */
  transitionIn?: number;
  transitionOut?: number;
}

/** Lo que está en marcha o falló, en la cabecera. */
export interface TimelineWorkspaceTab {
  id: string;
  label: string;
  badge?: string;
  error?: boolean;
  hint?: string;
}

/** Columna de una pista: qué se ve en el reproductor y qué está protegido. */
export interface TimelineTrackHead {
  id: TimelineTrackId;
  label: string;
  hint?: string;
  visible: boolean;
  locked: boolean;
  /** Qué enseña el ojo y qué protege el candado, para completar «Ocultar…» y «Bloquear…». */
  eye: string;
  lock: string;
}
export interface TimelineTrackEvent { id: TimelineTrackId; action: 'eye' | 'lock' | 'menu'; x: number; y: number }

/** Una barra lista para dibujar. */
interface TimelineBarView {
  item: TimelineItem;
  left: number;
  width: number;
  tone: BarTone;
  label: string;
  span: string;
  /** Cabe su icono. */
  icon: boolean;
  /** Flecha para abrir el grupo: dentro, al lado (barra corta) o ninguna si no cabe (queda el menú y Mayús+↑). */
  arrow: 'in' | 'out' | null;
  /** El nombre va dentro (`null`) o al lado, en estos píxeles libres (0: no cabe). */
  room: number | null;
  /** Bloqueado él solo (el candado de la pista ya se ve en su columna). */
  lock: boolean;
  /** Transiciones, en % de la barra. */
  fadeIn: number;
  fadeOut: number;
}

/** Botones de la columna de códigos (como los de Metrica) y acciones de sus estados vacíos. */
export type TimelineLaneToolId = 'record' | 'edit' | 'pad' | 'filter' | 'empty' | 'add' | 'new-sequence' | 'link-video';
/** `recording`: el pad graba eventos (si no, se edita), como «Grabar / Editar» de Metrica. */
export interface TimelineLaneTools {
  recording: boolean; pad: boolean; filter: boolean; hideEmpty: boolean;
  /** Códigos que no se muestran por el filtro o por no tener eventos. */
  hidden?: number;
}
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
  hint?: string;
  /** Atajo del código: se muestra mientras se graba (como Metrica). */
  shortcut?: string;
}

/** Acciones de teclado de la línea de tiempo (las ejecuta el panel que la usa). */
export type TimelineCommand = 'addPause' | 'delete' | 'cut' | 'copy' | 'paste' | 'duplicate' | 'selectAll' | 'deselect' | 'rename'
  | 'group' | 'ungroup' | 'snapIn' | 'snapOut' | 'alignIn' | 'alignOut' | 'bringFront' | 'sendBack' | 'addCode' | 'toggleEmptyCodes' | 'exportVideo' | 'exportContainer'
  | 'group-parental' | 'preset' | 'expand' | 'collapse' | 'chroma' | 'field-automatic' | 'field-manual' | 'field-improve' | 'follow-players';
/** Clic derecho: sobre una barra (`item`) o en un espacio vacío (`time`); `laneId` si fue en la fila de un código. */
/** Opción extra del ≡ de una pestaña (`id: 'sep'` es una línea). */
export interface TabMenuItem { id: string; label: string; shortcut?: string; disabled?: boolean; checked?: boolean }

export interface TimelineMenuEvent { item: TimelineItem | null; time: number; x: number; y: number; track?: TimelineTrack; laneId?: string }
/** Clic en un código: `additive` (Mayús) suma o quita; `events` (Ctrl) elige sus eventos en vez del código. */
export interface TimelineLaneEvent { lane: TimelineLane; additive: boolean; events?: boolean }
export interface TimelineLaneMenuEvent { lane: TimelineLane; x: number; y: number }

/** Ancho de la columna de códigos (fija a la izquierda, como Metrica) y de la de pistas. */
export const LaneColumnWidth = 200;
export const TrackColumnWidth = 168;
/** Lo que ensancha la columna para que sus tres botones se puedan tocar, y el alto de fila con el dedo. */
const TouchColumnPx = 24;
const TouchRowPx = 36;
/** Con columna, el tiempo empieza un poco después de ella: así se ve la primera marca de la regla. */
const TimePadPx = 16;
const EndPadPx = 24;
const RulerPx = 32;
/** Alto de cada fila (las bandas de abajo, un poco menos). Si la línea de tiempo es baja se aprietan, para que quepan las pistas. */
const RowPx = 32;
const CompactRowPx = 28;
const CompactUnderPx = 200;
/** Con menos alto (la ventana maximizada en un portátil), las bandas se estrechan para seguir a la vista. */
const TightUnderPx = 192;

/**
 * Teclas → acción, como los atajos por defecto de Metrica. `ctrl` vale también para Cmd. El primero de cada acción es el que se muestra.
 * `drawings`: la tecla también es de una acción general (Ctrl+L sube la velocidad) y aquí gana sólo con al menos tantos dibujos elegidos.
 */
export const TimelineShortcuts: readonly { key: string; ctrl?: boolean; shift?: boolean; alt?: boolean; command: TimelineCommand; label: string; drawings?: number }[] = [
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
  { key: 'l', ctrl: true, command: 'group-parental', label: 'Ctrl+L', drawings: 2 },
  { key: 's', ctrl: true, shift: true, command: 'preset', label: 'Ctrl+Mayús+S', drawings: 1 },
  { key: 'arrowup', shift: true, command: 'expand', label: 'Mayús+↑' },
  { key: 'arrowdown', shift: true, command: 'collapse', label: 'Mayús+↓' },
  { key: 'k', ctrl: true, command: 'chroma', label: 'Ctrl+K' },
  { key: 'f', shift: true, command: 'field-automatic', label: 'Mayús+F' },
  { key: 'f', alt: true, command: 'field-manual', label: 'Alt+F' },
  { key: 'f', ctrl: true, shift: true, command: 'field-improve', label: 'Ctrl+Mayús+F' },
  { key: 'p', shift: true, command: 'follow-players', label: 'Mayús+P' },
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

/** Un proceso del vídeo (calibración de la cancha, seguimiento de jugadores) a lo largo del tiempo. */
export interface TimelineStrip {
  id: string;
  label: string;
  /** Necesita algo que todavía no hay (un vídeo). */
  disabled?: boolean;
  hint?: string;
  /** Proceso en curso (0..1) y qué está haciendo, en palabras. */
  progress?: number | null;
  running?: string;
  /** Por qué falló el último intento. */
  error?: string;
  /** Sin resultado todavía: lo que ofrece hacer. */
  action?: string;
  /** El resultado sirve, pero hoy saldría mejor: lo que ofrece hacer encima de él. */
  renew?: string;
  /** Tramos que cubre el resultado. */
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
  /** Tecla repetida: los cambios seguidos con el mismo paso se deshacen juntos. */
  step?: string;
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
  /** Momentos a los que se pegan los bordes con el imán. */
  magnets: readonly number[];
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

/** Filas de la pista de eventos; si se solapan más, comparten la última. */
const MaxEventRows = 2;
function joinRows(rows: readonly TimelineRow[], max: number): TimelineItem[][] {
  const kept = rows.slice(0, max).map(row => row.items);
  const extra = rows.slice(max).flatMap(row => row.items);
  if (extra.length) kept[max - 1] = [...kept[max - 1], ...extra].sort((a, b) => a.start - b.start || a.end - b.end);
  return kept.length ? kept : [[]];
}

/** Con el imán, un borde se pega a la aguja o a otra barra desde esta distancia. */
const MagnetPx = 7;
/** Píxeles que hay que mover antes de que un clic se vuelva arrastre. */
export const DragThresholdPx = 5;
/** Pausa entre pulsaciones a partir de la cual empieza otro paso de deshacer. */
const KeyStepMs = 1000;
/** Junto al borde (px), arrastrar hace avanzar la vista, hasta tantos px por cuadro. */
const EdgeScrollPx = 32;
const EdgeScrollStep = 18;
/** Zoom por defecto y límites, en píxeles por segundo. */
export const DefaultZoom = 24;
export const MaxZoom = 400;
/** En cuántas partes se divide cada tramo de la regla, según los segundos entre etiquetas. */
const RulerParts: Readonly<Record<number, number>> = { 1: 5, 2: 4, 5: 5, 10: 5, 15: 3, 30: 6, 60: 6, 120: 4, 300: 5, 600: 5, 900: 3, 1800: 6, 3600: 6 };
/** Cada paso de la rueda con Ctrl acerca o aleja un 10 %. */
const WheelZoomStep = 0.1;

/** Carriles de tiempo reutilizables; las decisiones de guardado quedan en el panel que lo usa. */
/**
 * Al cuadro más cercano (el cuadro 0 es el inicio del video), en milisegundos y hacia abajo como el
 * reproductor: a 30 o 60 cuadros por segundo, redondeando, un dibujo entraba un cuadro tarde.
 */
export function snapToFrame(time: number, frameMs: number): number {
  return Math.floor(Math.round(time / frameMs) * frameMs);
}

@Component({
  selector: 'app-timeline',
  host: { '[style.--row.px]': 'rowPx()', '[style.--strip.px]': 'stripPx()' },
  imports: [NgTemplateOutlet, IconComponent, TimelineLaneToolsComponent, TimelineToolbarComponent, TimelineTrackHeadComponent, TimelineBandComponent, TimelineTipComponent, TimelineMoreComponent, TimelineGapComponent],
  template: `
    <section class="timeline" aria-label="Línea de tiempo" tabindex="-1" [style.--gutter.px]="gutter()" [style.--head.px]="trackColumn()" (pointerenter)="hovered = true" (pointerleave)="hovered = false"
      (contextmenu)="onContextMenu($event, null)">
      <tb-timeline-toolbar [views]="views()" [active]="track() === 'event' ? 'coding' : solo() ? 'drawings' : 'media'" [label]="eventLabel()" [chips]="chips()"
        [magnet]="magnet()" [canSplit]="canSplit()" [zoom]="zoomShare()" [drawings]="drawings().length" [before]="jumpLabel(-1)" [after]="jumpLabel(1)" (jump)="goTo(neighbour($event))" (open)="openView($event)" (magnetToggle)="magnetToggle.emit()"
        (split)="split.emit()" (chipMenu)="onChip($event)" (zoomIn)="zoomIn()" (zoomOut)="zoomOut()" (zoomTo)="zoomTo($event)" (zoomReset)="zoomReset()" (menu)="openTabMenu($event)"/>
      <!-- Filtro de los eventos, bajo la cabecera. -->
      <ng-content/>
      <div class="frame" style="position:relative">
      <div #viewport class="viewport" (scroll)="onScroll()" (wheel)="onWheel($event)" (pointermove)="trackPointer($event)" (pointerleave)="pointerX = null">
        <div #content class="content" [style.width.px]="contentWidth()" [style.height.px]="contentHeight()"
          (pointerdown)="onBackgroundPointer($event)" (pointermove)="moveRulerPointer($event)"
          (pointerup)="endRulerPointer($event)" (pointercancel)="endRulerPointer($event)">
          <div class="ruler" [title]="gestureHint" (pointerdown)="onRulerPointer($event)" (pointermove)="moveRulerPointer($event)"
            (pointerup)="endRulerPointer($event)" (pointercancel)="endRulerPointer($event)">
            @if (gutter()) {
              <!-- Esquina de la columna. Por códigos lleva sus botones. -->
              <div class="corner" (pointerdown)="$event.stopPropagation()">
                @if (showLanes() && laneTools(); as tools) { <tb-lane-tools [tools]="tools" (run)="tool($event.event, $event.id)"/> }
                @if (singleDrawing(); as d) {
                  <div class="drawing-trim" role="group" [attr.aria-label]="'Ajustar ' + d.label">
                    @for (edge of edges; track edge.id) {
                      <button type="button" [disabled]="d.locked" [title]="edge.label + ' un cuadro antes'" [attr.aria-label]="edge.label + ' un cuadro antes'" (click)="nudge($event,d,edge.id,-1)">−</button>
                      <span>{{ edge.label }}</span>
                      <button type="button" [disabled]="d.locked" [title]="edge.label + ' un cuadro después'" [attr.aria-label]="edge.label + ' un cuadro después'" (click)="nudge($event,d,edge.id,1)">+</button>
                    }
                    <button type="button" title="Ampliar dibujo en la línea de tiempo" aria-label="Ampliar dibujo en la línea de tiempo" (click)="focusDrawing(d)">⤢</button>
                  </div>
                }
              </div>
            }
            @for (mark of marks(); track mark.time) {
              <span class="mark" [class.mid]="mark.size === 1" [class.main]="mark.size === 2" [style.left.px]="x(mark.time)" aria-hidden="true"></span>
            }
            @for (tick of ticks(); track tick.time) {
              <span class="tick" [class.right]="!gutter()" [style.left.px]="x(tick.time)">{{ rulerLabel(tick.time) }}</span>
            }
            @if (focusStart() !== null && focusEnd() !== null) {
              <!-- Franja de arriba del tramo: arrastrarla lo mueve completo; el resto de la regla sigue saltando en el tiempo. -->
              <div class="focus-grip" title="Tramo de reproducción: arrastra para moverlo completo" [style.left.px]="x(focusInterval().start)"
                [style.width.px]="x(focusInterval().end) - x(focusInterval().start)"
                (pointerdown)="beginFocusDrag($event, 'move')" (pointermove)="moveFocusDrag($event)"
                (pointerup)="endFocusDrag($event)" (pointercancel)="cancelFocusDrag($event)"></div>
              <span class="focus-handle" role="slider" tabindex="0" aria-label="Inicio del tramo de reproducción" title="Inicio del tramo de reproducción"
                [attr.aria-valuemin]="start()" [attr.aria-valuemax]="focusInterval().end" [attr.aria-valuenow]="focusInterval().start"
                [style.left.px]="x(focusInterval().start)" (pointerdown)="beginFocusDrag($event, 'start')"
                (pointermove)="moveFocusDrag($event)" (pointerup)="endFocusDrag($event)"
                (pointercancel)="cancelFocusDrag($event)" (keydown.arrowleft)="nudgeFocus($event, 'start', -1)"
                (keydown.arrowright)="nudgeFocus($event, 'start', 1)"></span>
              <span class="focus-handle end" role="slider" tabindex="0" aria-label="Fin del tramo de reproducción" title="Fin del tramo de reproducción"
                [attr.aria-valuemin]="focusInterval().start" [attr.aria-valuemax]="focusBoundaryEnd()" [attr.aria-valuenow]="focusInterval().end"
                [style.left.px]="x(focusInterval().end)" (pointerdown)="beginFocusDrag($event, 'end')"
                (pointermove)="moveFocusDrag($event)" (pointerup)="endFocusDrag($event)"
                (pointercancel)="cancelFocusDrag($event)" (keydown.arrowleft)="nudgeFocus($event, 'end', -1)"
                (keydown.arrowright)="nudgeFocus($event, 'end', 1)"></span>
            }
          </div>
          @if (recordingStart() !== null) {
            <!-- Como Metrica: el tramo que se está grabando, en rojo, desde donde se pulsó R hasta la aguja. -->
            <div class="recording-overlay" aria-hidden="true" [style.left.px]="x(recordingLeft())" [style.width.px]="recordingWidth()"></div>
          }
          @if (guide() !== null) { <div class="guide" aria-hidden="true" [style.left.px]="x(guide()!)"></div> }
          <div class="playhead" [class.recording]="recordingStart() !== null" [style.left.px]="x(time())" role="slider" tabindex="0"
            [style.visibility]="gutter() && x(time()) < scrollLeftPx() + gutter() - 1 ? 'hidden' : null" aria-label="Aguja de reproducción"
            [attr.aria-valuemin]="start()" [attr.aria-valuemax]="end()" [attr.aria-valuenow]="time()" (keydown.arrowleft)="nudgePlayhead($event, -1)" (keydown.arrowright)="nudgePlayhead($event, 1)" (pointerdown)="beginNeedle($event)" (pointermove)="moveRulerPointer($event)"
            (pointerup)="endRulerPointer($event)" (pointercancel)="endRulerPointer($event)"><span class="needle-cap" aria-hidden="true"></span></div>
          @if (mediaHeight()) {
            <div class="media" [class.pinned]="pinMedia()">
              @if (mediaHead(); as head) { <tb-track-head [head]="head" (act)="trackAct.emit($event)"/> }
              @if (showMedia()) {
                <!-- El carril identifica el video asociado sin generar previsualizaciones pesadas. -->
                <div class="media-bar" [title]="mediaLabel()" [style.left.px]="x(start())" [style.width.px]="x(end()) - x(start())">
                  <span class="media-label"><tb-icon name="filmstrip"/>{{ mediaTitle() || mediaLabel() || 'Vídeo' }}@if (mediaNote()) {<small>{{ mediaNote() }}</small>}</span>
                </div>
              } @else {
                <!-- Como Metrica: la secuencia de codificación sin video ofrece enlazarlo. -->
                <button type="button" class="offer" (pointerdown)="$event.stopPropagation()" (click)="tool($event, 'link-video')">Añadir vídeo a la secuencia</button>
              }
              @for (item of pauses(); track item.id) {
                <!-- Las pausas congelan el vídeo: van encima de él. -->
                <div class="pause" role="button" tabindex="0" [style.left.px]="x(item.start)" [style.width.px]="barWidth(item)" [attr.aria-label]="item.label + ' en ' + format(item.start)"
                  [title]="item.label + ': el vídeo se congela · Clic derecho para quitarla'" (pointerdown)="beginDrag($event, item, 'move')" (keydown.enter)="activateItem(item)"
                  (dblclick)="seekItem($event, item)" (contextmenu)="onContextMenu($event, item)"><tb-icon name="pause"/><span>{{ item.label }}</span></div>
              }
            </div>
          }
          <div #rowsArea class="rows" [style.height.px]="rowsShown() * rowPx()">
          @if (box(); as area) {
            <div class="box" aria-hidden="true" [style.left.px]="min(area.x, area.toX)" [style.top.px]="min(area.y, area.toY)" [style.width.px]="abs(area.toX - area.x)" [style.height.px]="abs(area.toY - area.y)"></div>
          }
          @if (gutter()) {
            <!-- Columna fija. Por códigos, clic en el vacío los deselecciona (como Metrica). -->
            <div class="heads" (pointerdown)="$event.stopPropagation(); clearSelection.emit()">
              @for (block of trackBlocks(); track block.head.id) {
                <div class="block" [style.height.px]="block.rows * rowPx()"><tb-track-head [head]="block.head" [style.top.px]="32 + (pinMedia() ? mediaHeight() : 0)" (act)="trackAct.emit($event)"/></div>
              }
              @if (showLanes()) {
              @for (row of visibleRows(); track row.key) {
              @if (row.lane; as lane) {
                <button type="button" class="lane-label" [class.selected]="lane.selected" [style.top.px]="row.index * rowPx()" [style.--lane-color]="tone(lane.color).bright"
                  [class.dragging]="laneDrag()?.lane?.id === lane.id && laneDrag()?.started"
                  [attr.title]="lane.hint ?? ('Código ' + lane.label)" (pointerdown)="beginLaneDrag($event, lane)"
                  (pointermove)="moveLaneDrag($event)" (pointerup)="endLaneDrag($event)" (pointercancel)="laneDrag.set(null)"
                  (click)="onLaneClick($event, lane)"
                  (contextmenu)="onLaneMenu($event, lane)"><span class="lane-number">{{ lane.number ?? '' }}</span><span class="lane-name">{{ lane.label }}</span>@if (lane.shortcut) {<kbd [title]="'Atajo: ' + lane.shortcut">{{ lane.shortcut }}</kbd>}<span class="lane-count" title="Eventos">{{ lane.count ?? 0 }}</span></button>
              }
              }
              @if (laneDrop(); as drop) {
                <!-- Dónde quedará el código que se arrastra. -->
                <div class="lane-drop" [style.top.px]="drop.index * rowPx() - 1"></div>
              }
              @if (codingActive() && !lanes().length) {
                <div class="lane-empty">
                  @if (laneTools()?.hidden) {
                    @let filtered = laneTools()!.filter;
                    <span>{{ filtered ? 'El filtro oculta todos los códigos' : 'Los códigos sin eventos están ocultos' }}</span>
                    <button type="button" class="offer" (pointerdown)="$event.stopPropagation()" (click)="tool($event, filtered ? 'filter' : 'empty')">{{ filtered ? 'Quitar el filtro' : 'Mostrarlos' }}</button>
                  } @else {
                    <span>La secuencia no tiene códigos</span>
                    <button type="button" class="offer" (pointerdown)="$event.stopPropagation()" (click)="tool($event, 'add')">Código nuevo</button>
                  }
                </div>
              }
              }
            </div>
          }
          @for (row of visibleRows(); track row.key) {
            @if (!row.heading) {
            <div class="lane" [style.top.px]="row.index * rowPx()" [class.first]="row.first || !!row.lane" [class.nested]="row.depth > 0" [style.--depth]="row.depth"
              (contextmenu)="onContextMenu($event, null, row.lane?.id, row.track)">
              @for (bar of row.bars; track bar.item.id) {
              @let item = bar.item;
              <div class="bar" [class.selected]="item.selected || boxed().has(item.id)" [class.locked]="item.locked" [class.dimmed]="item.dimmed" [class.off]="item.hidden" [class.playing]="item.playing" tabindex="0" role="button"
                [class.group-bar]="item.hasChildren" [class.short-drawing]="item.kind === 'drawing' && bar.width < 19"
                [class.event]="item.kind === 'event'" [style.left.px]="bar.left" [style.width.px]="bar.width"
                [style.--fill]="bar.tone.fill" [style.--line]="bar.tone.edge" [style.--bright]="bar.tone.bright" [style.--in.%]="bar.fadeIn" [style.--out.%]="bar.fadeOut"
                [attr.aria-label]="bar.label + ', ' + bar.span" [attr.aria-pressed]="!!item.selected" [attr.title]="tip()?.id === item.id ? null : item.hint ?? (bar.label + ' · ' + bar.span)" (pointerenter)="showTip($event, bar)" (pointerleave)="tip.set(null)"
                (keydown.enter)="activateItem(item)" (keydown.space)="$event.preventDefault(); choose.emit(item)"
                (keydown.arrowleft)="nudgeItem($event, item, -1)" (keydown.arrowright)="nudgeItem($event, item, 1)"
                (pointerdown)="beginDrag($event, item, 'move')" (pointermove)="drag($event)" (pointerup)="endDrag($event)" (pointercancel)="cancelDrag($event)"
                (dblclick)="seekItem($event, item)" (contextmenu)="onContextMenu($event, item)">
                <span class="handle" role="button" tabindex="0" [attr.aria-label]="'Editar inicio de ' + bar.label"
                  (pointerdown)="beginDrag($event, item, 'start')" (keydown.arrowleft)="nudge($event, item, 'start', -1)" (keydown.arrowright)="nudge($event, item, 'start', 1)"></span>
                <span class="face">
                @if (bar.arrow === 'in') { <ng-container *ngTemplateOutlet="groupArrow; context: { $implicit: bar }"/> }
                @if (item.icon && bar.icon) { <tb-icon [name]="item.icon"/> }
                @if (bar.room === null) { <span class="bar-label">{{ bar.label }}</span> }
                @if (bar.room === null && bar.lock) { <tb-icon class="state" name="lock"/> }
                @if (bar.room === null && item.hidden) { <tb-icon class="state" name="hidden"/> }
                </span>
                <span class="handle end" role="button" tabindex="0" [attr.aria-label]="'Editar fin de ' + bar.label"
                  (pointerdown)="beginDrag($event, item, 'end')" (keydown.arrowleft)="nudge($event, item, 'end', -1)" (keydown.arrowright)="nudge($event, item, 'end', 1)"></span>
              </div>
              @if (bar.arrow === 'out') { <ng-container *ngTemplateOutlet="groupArrow; context: { $implicit: bar }"/> }
              @if (bar.room) { <span class="aside" aria-hidden="true" [style.left.px]="bar.left + bar.width + (bar.arrow ? 19 : 5)" [style.max-width.px]="bar.room">{{ bar.label }}</span> }
              } @empty {
                @if (row.items.length) {} @else if (row.track === 'event') { <button type="button" class="offer" (pointerdown)="$event.stopPropagation()" (click)="setTrack('event')">Añadir eventos</button> }
                @else if (row.track === 'drawing') { <span class="offer note">Dibuja sobre el vídeo o añade una visualización</span> }
                @if (row.index === emptyAt()) {
                  <!-- Hay dibujos, pero ninguno en lo que se ve: se dice y se lleva hasta ellos. -->
                  <tb-timeline-gap [ways]="outside()" (go)="goTo(byId($event))"/>
                }
              }
            </div>
            } @else {
              <div class="group-heading" [style.top.px]="row.index * rowPx()"><span>{{ row.heading === 'event' ? eventLabel() : row.heading === 'pause' ? 'Pausas' : 'Dibujos' }}</span></div>
            }
          }
          </div>
          @if (fit().extra && !bandHeads().length) { <div class="bands pinned" aria-hidden="true" [style.height.px]="fit().extra - 1"></div> }
          @if (bandHeads().length) {
            <div class="bands" [class.pinned]="pinBands()" [style.padding-bottom.px]="pinBands() ? fit().extra : 0">
              @for (entry of bandHeads(); track entry.head.id) {
                <div class="band"><tb-track-head [head]="entry.head" (act)="trackAct.emit($event)"/><tb-timeline-band [class.players]="entry.head.id === 'players'" [band]="entry.band"
                  [start]="start()" [end]="end()" [from]="focusInterval().start" [to]="focusInterval().end" [zoom]="zoom()" [origin]="origin()" (run)="bandRun.emit(entry.head.id)"/></div>
              }
            </div>
          }
        </div>
      </div>
      @if (more(); as rest) { <tb-timeline-more [above]="rest.above" [below]="rest.below" [style.top.px]="rest.top" [style.left.px]="rest.left" [style.right.px]="rest.left === null ? 20 : null" (go)="showMore($event)"/> }
      @if (tip(); as shown) { <tb-timeline-tip [name]="shown.name" [detail]="shown.detail" [style.left.px]="shown.x" [style.top.px]="shown.top" [style.bottom.px]="shown.bottom"/> }
      <!-- Barra de zoom (como Metrica): el tramo visible; se arrastra para desplazar y sus extremos acercan o alejan. -->
      <div #zoombar class="zoombar" aria-label="Zoom de la línea de tiempo" [class.idle]="thumb().width > 99.5">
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
          <button type="button" class="offer" (click)="tool($event, 'new-sequence')">Nueva secuencia de codificación…</button>
        </div>
      } @else if (!filteredItems().length && !gutter()) { <p class="empty">No hay elementos en estos carriles.</p> }
    </section>
    <ng-template #groupArrow let-bar>
      <button type="button" class="expand" [class.aside]="bar.arrow === 'out'" [style.left.px]="bar.arrow === 'out' ? bar.left + bar.width + 3 : null" [class.open]="bar.item.expanded"
        [title]="bar.item.expanded ? 'Plegar el grupo' : 'Desplegar el grupo'" [attr.aria-label]="(bar.item.expanded ? 'Plegar ' : 'Desplegar ') + bar.label" [attr.aria-expanded]="!!bar.item.expanded"
        (pointerdown)="$event.stopPropagation()" (dblclick)="$event.stopPropagation()" (click)="toggleExpand.emit(bar.item)"><tb-icon name="down"/></button>
    </ng-template>
  `,
  styles: `
    :host { display:block; min-width:0; color:var(--ink,#f1f4f8); font-size:var(--label); --edge-soft:color-mix(in srgb, var(--edge) 75%, transparent) }
    .timeline { position:relative; outline:0; background:var(--base) }
    .viewport { position:relative; overflow:auto; max-height:20rem }
    .viewport::-webkit-scrollbar { width:7px; height:0 }
    .content { position:relative; min-width:100%; min-height:100%; user-select:none }
    .ruler { position:sticky; top:0; z-index:9; height:32px; box-sizing:border-box; border-bottom:1px solid var(--edge); background:var(--base); cursor:crosshair; user-select:none }
    .corner, .heads { position:sticky; left:0; width:var(--gutter); height:100%; box-sizing:border-box; border-right:1px solid var(--edge); background:var(--base); cursor:default }
    .corner { z-index:7; display:flex; padding:0 6px }
    .tick, .mark, .focus-grip, .focus-handle, .playhead, .playhead::before, .needle-cap, .recording-overlay, .guide, .media-bar, .pause, .lane, .bar, .bar::before, .bar::after, .handle, .aside, .lane-label, .lane-drop, .group-heading { position:absolute; box-sizing:border-box }
    .tick { top:4px; translate:-50%; font-size:11px; line-height:14px; white-space:nowrap; font-variant-numeric:tabular-nums }
    .tick.right { translate:4px }
    .mark { bottom:2px; width:1px; height:3px; background:#ffffff80 }
    .mark.mid { height:6px; background:#ffffffb0 }
    .mark.main { height:10px; background:#fff }
    /* Tramo de reproducción: una línea arriba y ▶ ◀ en sus extremos. */
    .focus-grip { top:0; height:3px; background:color-mix(in srgb, var(--mint) 50%, transparent); cursor:grab; touch-action:none; z-index:5 }
    .focus-grip:hover { background:var(--mint) }
    .focus-grip:active { cursor:grabbing }
    .focus-handle { top:0; width:14px; height:18px; z-index:6; cursor:ew-resize; touch-action:none; background:linear-gradient(to bottom right, var(--mint) 50%, #0000 0) 0 0/12px 7px no-repeat }
    .focus-handle.end { translate:-100%; scale:-1 1 }
    /* La regla, el vídeo y la columna están encima: el foco no queda detrás. */
    :is(.bar, .handle, .pause) { scroll-margin:calc(34px + var(--row)) 0 0 var(--gutter) }
    :is(.focus-handle, .handle, .bar, .pause, .lane-label, .offer):focus-visible { outline:2px solid var(--focus); outline-offset:-2px }
    .recording-overlay { top:0; bottom:0; z-index:4; background:#ff2d2d33; border-left:2px solid #ff2d2d; pointer-events:none }
    .guide { top:32px; bottom:0; z-index:4; width:0; border-left:1px dashed var(--mint); pointer-events:none }
    /* La aguja se agarra en la regla; sobre las filas deja pasar el clic, para poder recortar la barra que tiene debajo. */
    .playhead { top:20px; bottom:0; width:2px; margin-left:-1px; background:var(--mint); z-index:10; cursor:ew-resize; touch-action:none; pointer-events:none }
    .playhead::before { content:''; top:-9px; left:-6px; right:-6px; height:21px; pointer-events:auto }
    .playhead.recording, .playhead.recording .needle-cap { background:#ff2d2d }
    .needle-cap { left:-6px; width:14px; height:11px; background:var(--mint); clip-path:polygon(8% 0, 92% 0, 100% 12%, 50% 100%, 0 12%) }
    .media { position:relative; z-index:6; display:flex; align-items:stretch; height:var(--row); background:var(--base) }
    .media.pinned { position:sticky; top:32px }
    .media-bar, .pause { top:4px; height:calc(var(--row) - 8px); border:1px solid #6685c4; border-radius:5px; background:#456098 }
    .media-label { position:sticky; left:calc(var(--gutter) + 10px); display:inline-flex; align-items:center; gap:9px; max-width:60vw; padding:0 10px; line-height:calc(var(--row) - 10px); white-space:nowrap; --icon:16px }
    .media-label small { padding:0 7px; border-radius:9px; background:#0000003d; font-size:10.5px; line-height:16px }
    .pause { z-index:1; display:flex; align-items:center; gap:4px; padding:0 5px; overflow:clip; border-color:#f0b35c; background:repeating-linear-gradient(120deg, #8a5a1c 0 7px, #75490f 7px 14px); font-size:11px; white-space:nowrap; cursor:pointer; --icon:12px }
    .rows { position:relative }
    .box { position:absolute; z-index:2; box-sizing:border-box; border:1px solid var(--mint); background:color-mix(in srgb, var(--mint) 14%, transparent); pointer-events:none }
    .heads { z-index:3 }
    .block { border-top:1px solid var(--edge-soft); box-sizing:border-box }
    .block tb-track-head { width:100%; height:calc(var(--row) - 1px); border:0; background:none }
    .lane { left:0; right:0; height:var(--row); border-top:1px solid transparent }
    .lane.first { border-color:var(--edge-soft) }
    /* Hijos de un grupo: una franja a la izquierda por nivel (no corre las barras en el tiempo). */
    .lane.nested { background:#ffffff08; box-shadow:inset calc(var(--gutter) + var(--depth) * 5px) 0 0 #ffffff24 }
    .bar { top:4px; height:calc(var(--row) - 9px); min-width:4px; display:flex; overflow:clip; overflow-clip-margin:border-box; border:1px solid var(--line); border-radius:5px; background:var(--fill); color:#fff; cursor:grab; touch-action:none; user-select:none }
    .bar.selected { border:2px solid var(--bright); box-shadow:0 0 0 1px #101216,0 0 0 2px #ffffffbd; z-index:1 }
    .bar.dimmed { opacity:.35; filter:grayscale(.8) }
    .bar.off { opacity:.5; border-style:dashed }
    .bar.playing { z-index:1; border:2px solid var(--mint); box-shadow:0 0 6px var(--mint) }
    .bar.locked { cursor:default }
    /* Cuñas de las transiciones de entrada y de salida. */
    .bar::before, .bar::after { content:''; top:0; bottom:0; background:#00000059; pointer-events:none }
    .bar::before { left:0; width:var(--in); clip-path:polygon(0 0, 100% 0, 0 100%) }
    .bar::after { right:0; width:var(--out); clip-path:polygon(0 0, 100% 0, 100% 100%) }
    .face { position:sticky; left:var(--gutter); z-index:1; flex:0 1 auto; min-width:0; display:flex; align-items:center; gap:5px; padding:0 8px; --icon:14px }
    .bar-label { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
    .state { opacity:.8; --icon:11px }
    .aside { top:0; line-height:calc(var(--row) - 1px); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--muted); font-size:11px; pointer-events:none }
    .expand { flex:none; margin:0 -3px 0 -4px; padding:0; border:0; background:none; color:inherit; line-height:0; cursor:pointer; pointer-events:auto }
    .expand.aside { height:100%; margin:0; --icon:14px }
    .expand:not(.open) tb-icon { rotate:-90deg }
    /* Las asas van pegadas a cada borde y por encima del contenido, para poder alargar también una barra corta. */
    /* También sobre el borde de la barra: es donde se apunta para recortar. */
    .handle { top:-2px; bottom:-2px; left:-2px; width:calc(min(7px, 30%) + 2px); z-index:2; cursor:ew-resize }
    .handle.end { left:auto; right:-2px }
    .bar:not(.locked):is(:hover, .selected) .handle { background:linear-gradient(white,white) center/2px 62% no-repeat #10121666 }
    .lane-label { left:0; right:0; height:var(--row); display:flex; align-items:center; gap:7px; margin:0; padding:0 8px 0 0; border:0; border-top:1px solid var(--edge-soft); background:none; color:inherit; font:inherit; text-align:left; cursor:pointer }
    .lane-label::before { content:''; align-self:stretch; width:4px; background:var(--lane-color) }
    .lane-label:hover { background:var(--raised) }
    .lane-label.selected { background:var(--selected) }
    .lane-label.dragging { opacity:.6; cursor:grabbing }
    .lane-number { min-width:15px; text-align:right }
    .lane-number, .lane-count, kbd { color:var(--muted); font-size:10.5px }
    .lane-name { flex:1; min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
    kbd { padding:0 5px; border:1px solid var(--edge); border-radius:4px; font-family:inherit; text-transform:uppercase }
    .lane-count { min-width:18px; border-radius:9px; background:var(--raised); text-align:center }
    .lane-drop { left:0; right:0; height:3px; z-index:2; background:var(--mint); pointer-events:none }
    .lane-empty .offer { position:static; margin:0 }
    .lane-empty { display:grid; justify-items:start; gap:5px; padding:8px; color:var(--muted) }
    .offer { position:sticky; left:calc(var(--gutter) + 8px); height:calc(var(--row) - 9px); margin:4px 0 0; padding:0 10px; border:1px solid var(--edge); border-radius:5px; background:none; color:var(--muted); font:inherit; font-size:11px; line-height:1; cursor:pointer }
    button.offer:hover { border-color:var(--mint); color:var(--mint) }
    .offer.note { display:inline-flex; align-items:center; padding:0; border:0; cursor:default }
    .bands { position:relative; z-index:6; background:var(--base); border-bottom:1px solid var(--edge-soft) }
    .bands.pinned { position:sticky; bottom:0 }
    .band { position:relative; display:flex; align-items:stretch; height:var(--strip); box-sizing:border-box; border-top:1px solid var(--edge-soft) }
    .group-heading { left:0; right:0; height:var(--row); padding:6px 8px; border-top:1px solid var(--edge-soft); color:var(--muted); font-weight:600 }
    .group-heading span { position:sticky; left:8px }
    .empty { margin:8px 10px; color:var(--muted) }
    .no-sequence { display:flex; align-items:center; gap:10px; flex-wrap:wrap }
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
  readonly showTrackTabs = input(true);
  /** Pistas que se muestran juntas (sin ellas, los elementos van agrupados por clase). */
  readonly tracks = input<readonly TimelineTrackHead[]>([]);
  readonly trackAct = output<TimelineTrackEvent>();
  protected readonly views = computed(() => (this.showTrackTabs() ? [
    { id: 'media', label: 'Pistas', hint: 'Vídeo, eventos, dibujos, calibración y jugadores' },
    ...(this.tracks().length ? [{ id: 'drawings', label: 'Dibujos', hint: 'Solo el vídeo y sus dibujos, con más filas a la vista' }] : []),
    { id: 'coding', label: 'Códigos', hint: 'Secuencia de codificación: una fila por código' },
  ] : []));
  /** Solo la pista de dibujos (y el vídeo, de referencia): las demás se apartan para dejarle el sitio. */
  protected readonly solo = signal(false);
  private readonly heads = computed(() => (this.solo() ? this.tracks().filter(head => head.id === 'video' || head.id === 'drawing') : this.tracks()));
  /** La barra señalada, si su nombre no se lee entero. */
  protected readonly tip = signal<{ id: string; name: string; detail: string; x: number; top: number | null; bottom: number | null } | null>(null);
  /** Lo que está en marcha o falló (grabación, exportación, calibración…). */
  readonly chips = input<readonly TimelineWorkspaceTab[]>([]);
  readonly chipMenu = output<{ id: string; x: number; y: number }>();
  /** Imán: al arrastrar, los bordes se pegan a la aguja y a las otras barras. */
  readonly magnet = input(false);
  readonly magnetToggle = output<void>();
  /** Hay algo elegido que la aguja puede partir en dos. */
  readonly canSplit = input(false);
  readonly split = output<void>();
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
  /** Lo que quedó dentro del recuadro de selección; con Mayús (`additive`) se suma a lo elegido. */
  readonly chooseMany = output<{ items: readonly TimelineItem[]; additive: boolean }>();
  /** Se intentó arrastrar algo bloqueado: quien sabe por qué lo está, lo explica. */
  readonly lockedDrag = output<TimelineItem>();
  /** Clic derecho sobre una barra o en un espacio vacío. */
  readonly menu = output<TimelineMenuEvent>();
  /** Atajo de teclado con el ratón sobre la línea de tiempo (o con el foco adentro). */
  readonly shortcutCommand = output<TimelineCommand>();
  /** Calibración y jugadores: sus bandas, por la pista a la que pertenecen (`id`). */
  readonly strips = input<readonly TimelineStrip[]>([]);
  /** Botón de una banda sin resultado. */
  readonly bandRun = output<TimelineTrackId>();
  /** Aviso al lado del nombre del vídeo (ej. el croma está activo). */
  readonly mediaNote = input('');
  /** ▸/▾ de un grupo. */
  readonly toggleExpand = output<TimelineItem>();
  /** Códigos de la secuencia, en orden: cada uno es una fila (aunque no tenga eventos). */
  readonly lanes = input<readonly TimelineLane[]>([]);
  readonly laneChoose = output<TimelineLaneEvent>();
  readonly laneMenu = output<TimelineLaneMenuEvent>();
  /** Archivo del vídeo: es su nombre si la secuencia no tiene título. */
  readonly mediaLabel = input('');
  /** Cambiarlo cancela cualquier vista previa del contexto anterior. */
  readonly contextKey = input('');
  /** Secuencia abierta: al cambiar, la vista va a su aguja. */
  readonly sequence = input('');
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
  /** Doble clic (o Ctrl+clic) en una barra. */
  readonly activate = output<TimelineItem>();
  /** Pestaña elegida (medios o codificación). */
  readonly trackChange = output<TimelineTrack>();
  readonly zoom = signal(DefaultZoom);
  protected readonly tone = barTone;
  /** Con el ratón encima, los atajos de zoom son de la línea de tiempo. */
  protected hovered = false;
  readonly track = signal<TimelineTrack>('drawing');
  private readonly contextMenu = inject(ContextMenuService);
  protected readonly gestureHint = 'Ctrl+rueda: zoom · Mayús+rueda: desplazar · Mayús+clic: sumar a la selección · arrastrar en un hueco: elegir varios · clic derecho: acciones';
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
  /** Recuadro de selección, en píxeles del contenido (`y`, desde la primera fila). */
  protected readonly box = signal<{ x: number; y: number; toX: number; toY: number } | null>(null);
  private boxDrag: { pointerId: number; clientX: number; clientY: number; x: number; y: number; additive: boolean; row: number } | null = null;
  /** Lo que está dentro del recuadro, para verlo elegido antes de soltar. */
  protected readonly boxed = computed<ReadonlySet<string>>(() => new Set(this.box() ? this.insideBox().map(item => item.id) : []));
  private readonly preview = signal<ReadonlyMap<string, { start: number; end: number }> | null>(null);
  private readonly content = viewChild<ElementRef<HTMLDivElement>>('content');
  private readonly rowsArea = viewChild<ElementRef<HTMLDivElement>>('rowsArea');
  protected readonly min = Math.min;
  protected readonly abs = Math.abs;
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
  /** Vídeo, eventos, dibujos y bandas juntos, cada uno en su pista. */
  protected readonly showTracks = computed(() => this.heads().length > 0 && !this.showLanes());
  /** En una ventana grande la letra crece, y la columna con ella: los nombres no se cortan. */
  private readonly columnScale = computed(() => Math.min(1.25, Math.max(1, this.viewportWidth() / 1344)));
  protected readonly trackColumn = computed(() => Math.round((TrackColumnWidth + (touchScreen() ? TouchColumnPx : 0)) * this.columnScale()));
  /** Ancho de la columna de códigos o de pistas (0 si no se muestra). */
  protected readonly gutter = computed(() => (this.showLanes() ? Math.round(LaneColumnWidth * this.columnScale()) : this.showTracks() ? this.trackColumn() : 0));
  /** Dónde cae el inicio, en px del contenido. */
  protected readonly origin = computed(() => this.gutter() && this.gutter() + TimePadPx);
  protected readonly contentWidth = computed(() => Math.max(this.viewportWidth(), Math.ceil((this.end() - this.start()) / 1000 * this.zoom()) + EndPadPx + this.origin()));
  /** Zoom que muestra todo el rango en el ancho visible (para videos largos baja de 1 px/s). */
  private readonly fitZoom = computed(() => Math.max(0.01, (this.viewportWidth() - EndPadPx - this.origin()) / Math.max(1, (this.end() - this.start()) / 1000)));
  private readonly minZoom = computed(() => Math.min(2, this.fitZoom()));
  /** Como Metrica: se puede acercar hasta ver 10 cuadros a lo ancho. */
  private readonly maxZoom = computed(() => Math.max(MaxZoom, (this.viewportWidth() - this.gutter()) / (10 * this.frameMs() / 1000)));
  private readonly baseRowPx = computed(() => (touchScreen() ? TouchRowPx : this.viewportHeight() < CompactUnderPx ? CompactRowPx : RowPx));
  private readonly hasMedia = computed(() => this.showMedia() || (this.gutter() > 0 && this.codingActive()));
  /** Lo que miden de menos las bandas respecto a una fila. */
  private readonly stripLess = computed(() => (this.viewportHeight() < TightUnderPx ? 9 : 6));
  /** Alto de las filas: el de siempre, ajustado un poco para que entre lo fijo no quede ninguna cortada. */
  protected readonly fit = computed(() => {
    const row = this.baseRowPx();
    if (!this.gutter() || !this.pinMedia()) return { rowPx: row, extra: 0 };
    const bands = this.pinBands() ? this.bandHeads().length : 0;
    return fitRows(row, this.viewportHeight() - RulerPx - (bands && 1) + bands * this.stripLess(), bands + (this.hasMedia() ? 1 : 0), this.rows().length);
  });
  protected readonly rowPx = computed(() => this.fit().rowPx);
  protected readonly mediaHeight = computed(() => (this.hasMedia() ? this.rowPx() : 0));
  protected readonly mediaHead = computed(() => (this.gutter() ? this.tracks().find(head => head.id === 'video') ?? null : null));
  /** Calibración y jugadores, abajo. Por códigos no se muestran: ahí las filas son para los códigos. */
  protected readonly bandHeads = computed(() => (this.showTracks() ? this.heads().flatMap(head => {
    const band = this.strips().find(strip => strip.id === head.id);
    return band ? [{ head, band }] : [];
  }) : []));
  protected readonly stripPx = computed(() => this.rowPx() - this.stripLess());
  private readonly bandsHeight = computed(() => this.bandHeads().length && this.bandHeads().length * this.stripPx() + 1 + (this.pinBands() ? this.fit().extra : 0));
  /** El vídeo y las bandas se quedan a la vista al bajar si aún caben unas dos filas entre ellos. */
  protected readonly pinMedia = computed(() => this.viewportHeight() >= RulerPx + this.baseRowPx() * 3);
  protected readonly pinBands = computed(() => this.viewportHeight() >= RulerPx + this.baseRowPx() * 2.75 + this.bandHeads().length * (this.baseRowPx() - this.stripLess()));
  /** Las pausas van encima del vídeo, que es lo que congelan. */
  protected readonly pauses = computed(() => (this.tracks().length ? this.items().filter(item => item.kind === 'pause') : []));
  /** En pistas, eventos y dibujos; por códigos, los eventos. Sin pestañas (cámara), todo. */
  protected readonly filteredItems = computed(() => {
    const track = this.showTrackTabs() ? this.track() : 'all';
    const together = this.tracks().length > 0;
    return this.items().filter(item => track === 'all' || (track === 'event' ? item.kind === 'event' : together ? item.kind !== 'pause' : item.kind !== 'event'));
  });
  /** Filas y dónde quedó cada barra: editar una no cambia de fila a las demás. Se ve igual al arrastrar que al soltar. */
  private readonly rowLayout = linkedSignal<
    { items: readonly TimelineItem[]; lanes: readonly TimelineLane[] | null; tracks: boolean; solo: boolean; moved: { ids: ReadonlySet<string>; laneId: string } | null; preview: ReadonlyMap<string, { start: number; end: number }> | null },
    { rows: TimelineRow[]; memory: TimelineRowMemory }
  >({
    source: () => ({ items: this.filteredItems(), lanes: this.showLanes() ? this.lanes() : null, tracks: this.showTracks(), solo: this.solo(), moved: this.laneOverride(), preview: this.preview() }),
    computation: ({ items, lanes, tracks, solo, moved, preview }, previous) => {
      const rows: TimelineRow[] = [];
      let memory: TimelineRowMemory = previous?.value.memory ?? new Map();
      const intervalOf = (item: TimelineItem) => preview?.get(item.id) ?? item;
      if (tracks) {
        // Los eventos, juntos en pocas filas (cada código tiene la suya en su vista); los dibujos, en las que hagan falta.
        const events = layoutTimelineRows(items.filter(item => item.kind === 'event'), 'event', memory, intervalOf);
        if (!solo) rows.push(...joinRows(events.rows, MaxEventRows).map((bars, index): TimelineRow => ({ key: `track:event:${index}`, track: 'event', first: !index, depth: 0, items: bars })));
        const drawings = layoutTimelineRows(items.filter(item => item.kind === 'drawing'), 'drawing', events.memory, intervalOf);
        const own: TimelineRow[] = drawings.rows.length ? drawings.rows : [{ key: 'track:drawing', items: [], depth: 0 }];
        rows.push(...own.map((row, index): TimelineRow => ({ ...row, track: 'drawing', first: !index })));
        return { rows, memory: drawings.memory };
      }
      // Con un solo grupo el título sobra (lo dice la pestaña) y esa fila la aprovechan las barras.
      const titled = !!lanes?.length || new Set(items.map(item => item.kind)).size > 1;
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
        const layout = layoutTimelineRows(group, kind, memory, intervalOf);
        memory = layout.memory;
        if (titled) rows.push({ key: `group:${kind}`, heading: kind, items: [], depth: 0 });
        rows.push(...layout.rows);
      }
      return { rows, memory };
    },
  });
  protected readonly rows = computed(() => this.rowLayout().rows);
  /** Cuántas filas ocupa cada pista del medio, para su columna. */
  protected readonly trackBlocks = computed(() => (this.showTracks() ? this.heads().flatMap(head => {
    const rows = this.rows().filter((row, index) => row.track === head.id && index < this.rowsShown()).length;
    return rows ? [{ head, rows }] : [];
  }) : []));
  /** El tramo de tiempo que se ve ahora. */
  private readonly seen = computed(() => ({
    from: this.timeAtX(this.scrollLeft() + this.gutter()), to: this.timeAtX(this.scrollLeft() + this.viewportWidth()),
  }));
  private inSeen(item: TimelineItem): boolean {
    const { start, end } = this.displayInterval(item);
    return end >= this.seen().from && start <= this.seen().to;
  }
  /** Filas que caben enteras entre lo que queda fijo. */
  private readonly rowsFit = computed(() => Math.max(1, Math.floor((this.viewportHeight() - RulerPx - (this.pinMedia() ? this.mediaHeight() : 0) - (this.pinBands() ? this.bandsHeight() : 0) + 1) / this.rowPx())));
  /** Filas que se pueden recorrer: hasta la última con algo en este tramo. Más abajo solo habría filas vacías. */
  protected readonly rowsShown = computed(() => {
    const rows = this.rows();
    if (!this.showTracks() || this.dragState()) return rows.length;
    let last = rows.length;
    while (last > 0 && !rows[last - 1].items.some(item => this.inSeen(item))) last--;
    return Math.min(rows.length, Math.max(this.rowsFit(), last));
  });
  /** Los dibujos de primer nivel, por orden de tiempo. */
  protected readonly drawings = computed(() => (this.showTracks() ? this.items().filter(item => item.kind === 'drawing' && !item.parentId).sort((a, b) => a.start - b.start) : []));
  /** Los de este tramo que quedan en filas tapadas. */
  protected readonly more = computed(() => {
    if (!this.showTracks() || !this.snaps() || this.dragState()) return null;
    const first = Math.round(this.scrollTop() / this.rowPx());
    const hidden = (rows: readonly TimelineRow[]) => rows.flatMap(row => (row.track === 'drawing' ? row.items.filter(item => this.inSeen(item)) : []));
    const above = hidden(this.rows().slice(0, first));
    const below = hidden(this.rows().slice(first + this.rowsFit()));
    // Bajo el nombre de la pista, donde no tapa ninguna barra; si ahí no hay sitio, a la derecha.
    const track = this.rows().findIndex(row => row.track === 'drawing');
    const left = first + this.rowsFit() - 1 > Math.max(track, first) ? 58 : null;
    return above.length || below.length ? { above, below, left, top: this.viewportHeight() - (this.pinBands() ? this.bandsHeight() : 0) - 24 } : null;
  });
  protected showMore(way: 1 | -1): void {
    const target = way > 0 ? this.more()?.below[0] : this.more()?.above.at(-1);
    const at = target ? this.rows().findIndex(row => row.items.includes(target)) : -1;
    if (at < 0) return;
    // Una pantalla de filas de una vez, con la primera que faltaba a la vista.
    this.revealRow(way > 0 ? Math.min(this.rowsShown() - 1, at + this.rowsFit() - 1) : Math.max(0, at - this.rowsFit() + 1));
    this.onScroll();
  }
  /** Fila donde decir que este tramo no tiene dibujos (−1 si los tiene, o si no hay ninguno). */
  protected readonly emptyAt = computed(() => (this.drawings().length && !this.drawings().some(item => this.inSeen(item)) ? this.rows().findIndex(row => row.track === 'drawing') : -1));
  protected readonly outside = computed(() => {
    const before = this.drawings().filter(item => item.end < this.seen().from).at(-1);
    const after = this.drawings().find(item => item.start > this.seen().to);
    return [before, after].flatMap(item => (item ? [{ id: item.id, label: `${item.label}, ${this.format(item.start)}`, back: item === before }] : []));
  });
  protected byId(id: string): TimelineItem | undefined { return this.items().find(item => item.id === id); }
  /** El dibujo que empieza antes o después de la aguja (con medio cuadro de margen). */
  protected neighbour(way: 1 | -1): TimelineItem | undefined {
    const gap = 500 / Math.max(1, this.fps());
    return way > 0 ? this.drawings().find(item => item.start > this.time() + gap) : this.drawings().filter(item => item.start < this.time() - gap).at(-1);
  }
  protected jumpLabel(way: 1 | -1): string {
    const item = this.neighbour(way);
    return item ? `${item.label}, ${this.format(item.start)}` : '';
  }
  /** Lleva la aguja y la vista al dibujo. */
  protected goTo(item: TimelineItem | undefined): void {
    const el = this.viewport()?.nativeElement;
    if (!el || !item) return;
    this.seek.emit(item.start);
    this.revealInterval(item);
  }

  /** Propiedades ya movió la aguja. Traer la barra sin repetir el salto ni abrir grupos. */
  revealDrawing(id: string): void {
    if (!this.showTracks()) return;
    const drawings = new Map(this.items().filter(item => item.kind === 'drawing').map(item => [item.id, item]));
    let item = drawings.get(id);
    if (!item) return;
    const visible = new Set(this.rows().flatMap(row => row.items.map(bar => bar.id)));
    const visited = new Set<string>();
    while (item && !visible.has(item.id) && item.parentId && !visited.has(item.id)) {
      visited.add(item.id);
      item = drawings.get(item.parentId);
    }
    if (item && visible.has(item.id)) this.revealInterval(item);
  }

  private revealInterval(item: TimelineItem): void {
    const el = this.viewport()?.nativeElement;
    if (!el) return;
    const x = this.x(item.start);
    if (x < el.scrollLeft + this.gutter() + 20 || x > el.scrollLeft + el.clientWidth - 120) this.scrollToX(x - this.gutter() - (el.clientWidth - this.gutter()) / 4);
    // Las filas de ese tramo se dibujan primero.
    setTimeout(() => {
      this.revealRow(this.rows().findIndex(row => row.items.some(other => other.id === item.id)));
      this.onScroll();
    });
  }
  protected readonly contentHeight = computed(() => {
    const height = RulerPx + this.mediaHeight() + this.rowsShown() * this.rowPx() + this.bandsHeight();
    const hidden = height - this.viewportHeight();
    // Al fondo también quedan filas enteras.
    return this.snaps() && hidden > 0 ? this.viewportHeight() + Math.ceil(hidden / this.rowPx()) * this.rowPx() : height;
  });
  /** Con la columna y el vídeo fijos, la vista baja de fila en fila: ninguna queda medio tapada. */
  private readonly snaps = computed(() => this.gutter() > 0 && this.pinMedia());
  protected readonly visibleRows = computed(() => {
    const rows = this.rows();
    const offset = RulerPx + this.mediaHeight();
    const first = Math.max(0, Math.floor((this.scrollTop() - offset) / this.rowPx()) - 2);
    const last = Math.min(this.rowsShown(), Math.ceil((this.scrollTop() + this.viewportHeight() - offset) / this.rowPx()) + 2);
    const from = Math.max(this.start(), this.timeAtX(this.scrollLeft() - 120));
    const to = Math.min(this.end(), this.timeAtX(this.scrollLeft() + this.viewportWidth() + 120));
    return rows.slice(first, last).map((row, rowOffset) => ({
      ...row,
      index: first + rowOffset,
      // Con miles de eventos, el DOM solo conserva el tramo horizontal visible y un margen.
      bars: this.barsOf(row, from, to),
    }));
  });
  /** Las barras visibles de una fila, con su sitio, su color y dónde va su nombre. */
  private barsOf(row: TimelineRow, from: number, to: number): TimelineBarView[] {
    const bars: TimelineBarView[] = [];
    const trackLocked = !!this.tracks().find(head => head.id === (row.track ?? 'event'))?.locked;
    row.items.forEach((item, index) => {
      const { start, end } = this.displayInterval(item);
      if (end < from || start > to) return;
      const left = this.x(start);
      const width = Math.max(4, this.x(end) - left);
      const label = (row.track && item.name) || item.label;
      const duration = Math.max(1, end - start);
      const next = row.items[index + 1];
      const free = (next ? this.x(this.displayInterval(next).start) : this.contentWidth()) - left - width - 9;
      // El nombre va antes que el icono. Si no cabe (barras de un segundo), se escribe al lado, cuando no hay otra pegada.
      const text = 18 + label.length * 6.2 + (item.hasChildren ? 15 : 0);
      // Si hay hueco al lado del grupo, reservar sitio para el nombre completo.
      const outsideFits = item.kind === 'drawing' && width < text && free >= text;
      const inside = !outsideFits && (!!row.lane || width >= Math.min(66, text));
      // En un grupo corto, la flecha dentro ocuparía toda la barra: no se podría elegir ni mover.
      // Si cabe el texto sin la flecha, aprovechar el hueco hasta la siguiente barra.
      const moveArrow = item.kind === 'drawing' && free >= 14 && width < text;
      const arrow = !item.hasChildren ? null : inside && !moveArrow ? 'in' : free >= 8 ? 'out' : width >= 42 ? 'in' : null;
      const aside = arrow === 'out' ? free - 14 : free;
      const icon = !!item.icon && width >= (inside ? text + 19 : arrow === 'in' ? 42 : 24);
      bars.push({
        item, left, width, icon, arrow, label, lock: !!item.locked && !trackLocked,
        tone: item.kind === 'event' ? eventTone(item.color, item.laneId ?? item.label) : barTone(item.color),
        span: `${this.format(start)}–${this.format(end)}`,
        room: inside ? null : aside >= 34 ? aside : 0,
        fadeIn: Math.min(100, (item.transitionIn ?? 0) / duration * 100), fadeOut: Math.min(100, (item.transitionOut ?? 0) / duration * 100),
      });
    });
    return bars;
  }
  protected readonly focusInterval = computed(() => this.focusPreview() ?? {
    start: this.focusStart() ?? this.start(), end: this.focusEnd() ?? this.end(),
  });
  protected readonly focusBoundaryEnd = computed(() => Math.min(this.end(), this.focusMax() ?? this.end()));
  /** Paso entre etiquetas de la regla (ms): el más chico que deja 70 px. */
  private readonly tickStep = computed(() => ([.01, .02, .05, .1, .2, .5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600].find((seconds) => seconds * this.zoom() >= 70) ?? 3600) * 1000);
  /** Marcas de la regla: larga con su etiqueta, media (cada segundo, cada 10 s…) y corta a la mitad de cada una. */
  protected readonly marks = computed(() => {
    const step = this.tickStep();
    const parts = RulerParts[step / 1000] ?? 5;
    // Las cortas, solo si no se tocan.
    const halves = step / parts / 2 / 1000 * this.zoom() >= 6 ? 2 : 1;
    const unit = step / parts / halves;
    const visibleStart = Math.max(this.start(), this.timeAtX(this.scrollLeft() - 80));
    const visibleEnd = Math.min(this.end(), this.timeAtX(this.scrollLeft() + this.viewportWidth() + 80));
    const marks: { time: number; size: 0 | 1 | 2 }[] = [];
    for (let index = Math.ceil(visibleStart / unit); index * unit <= visibleEnd; index++)
      marks.push({ time: index * unit, size: index % (parts * halves) === 0 ? 2 : index % halves === 0 ? 1 : 0 });
    return marks;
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
    // Una secuencia recién abierta ya tiene la aguja en su sitio: se va hasta ella cuando está dibujada.
    // Solo esa vez: si después cambia la duración (una pausa, un dibujo más largo), la vista se queda donde está.
    let placed: string | null = null;
    effect(() => {
      const opened = `${this.sequence()}|${!!this.viewport()}`;
      const [start, end, time] = [this.start(), this.end(), untracked(this.time)];
      if (!this.viewport() || opened === placed || time < start || time > end) return;
      placed = opened;
      setTimeout(() => { if (this.followLive() && !this.hasGesture()) this.followNeedle(this.time()); });
    });
    // Lo que se elige fuera de la línea de tiempo (o se acaba de agregar, también una pausa) se trae a la vista.
    let chosen: ReadonlySet<string> | null = null;
    effect(() => {
      const selected = this.items().filter(item => item.selected || item.kind === 'pause').map(item => item.id);
      const added = chosen ? selected.filter(id => !chosen!.has(id)) : [];
      chosen = new Set(selected);
      if (added.length !== 1) return;
      // Después de dibujar la fila; si se eligió con el ratón aquí, ya se ve.
      setTimeout(() => {
        if (this.hasGesture()) return;
        const el = this.viewport()?.nativeElement;
        if (el && !this.pinMedia() && this.pauses().some(item => item.id === added[0])) el.scrollTop = 0;
        this.revealRow(this.rows().findIndex(row => row.items.some(item => item.id === added[0])));
        this.onScroll();
      });
    });
    // Desplegar o plegar un grupo lo cambia de fila: la vista lo sigue, con sus dibujos.
    let groups: ReadonlyMap<string, boolean> = new Map();
    effect(() => {
      const now = new Map(this.items().filter(item => item.hasChildren).map(item => [item.id, !!item.expanded]));
      const toggled = [...now].filter(([id, open]) => groups.has(id) && groups.get(id) !== open);
      groups = now;
      if (toggled.length !== 1) return;
      setTimeout(() => {
        const rows = this.rows();
        const at = rows.findIndex(row => row.items.some(item => item.id === toggled[0][0]));
        let last = at;
        while (rows[last + 1]?.depth > rows[at]?.depth) last++;
        this.revealRow(last);
        this.revealRow(at);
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

  /** Antes que los atajos generales, que se quedan con estas teclas: las de los dibujos elegidos y Escape, que corta el gesto o quita la selección. */
  private readonly onEarlyKeydown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') {
      if (this.commandShortcut(event, true)) event.stopImmediatePropagation();
      return;
    }
    if (this.hasGesture()) this.cancelGestures();
    else if (this.hovered && this.ownsKeys(event) && this.items().some(item => item.selected)) this.shortcutCommand.emit('deselect');
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  private readonly onKeydown = (event: KeyboardEvent) => {
    this.zoomShortcut(event) || this.moveShortcut(event) || this.commandShortcut(event);
  };
  private readonly onWindowBlur = () => this.cancelGestures();
  private readonly onVisibility = () => { if (document.visibilityState === 'hidden') this.cancelGestures(); };

  ngAfterViewInit(): void {
    document.addEventListener('keydown', this.onEarlyKeydown, true);
    // Al bajar: las barras y la regla se quedan con el gesto y no lo dejan subir.
    this.content()?.nativeElement.closest<HTMLElement>('.timeline')?.addEventListener('pointerdown', this.takeKeys, true);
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
    clearTimeout(this.snapTimer);
    this.resizeObserver?.disconnect();
    document.removeEventListener('keydown', this.onEarlyKeydown, true);
    document.removeEventListener('keydown', this.onKeydown);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.cancelGestures();
  }

  /** Al empezar a grabar, la vista muestra el tramo desde 15 s antes del inicio, como Metrica. */
  private zoomToWindow(windowMs: number, time: number): void {
    const el = this.viewport()?.nativeElement;
    if (!el) return;
    const width = (el.clientWidth || this.viewportWidth()) - this.origin();
    this.zoom.set(Math.max(this.minZoom(), Math.min(this.maxZoom(), width / (windowMs / 1000))));
    this.scrollToX(this.x(Math.max(this.start(), time - 15_000)) - this.origin());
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
    } else if (this.snaps() && event.deltaY && Math.abs(event.deltaY) > Math.abs(event.deltaX) && el.scrollHeight > el.clientHeight + 1) {
      event.preventDefault();
      const row = this.rowPx();
      // Una muesca de la rueda baja una fila (dos si hay muchas a la vista); el panel táctil suma sus pasos.
      const shown = (this.viewportHeight() - RulerPx - this.mediaHeight() - (this.pinBands() ? this.bandsHeight() : 0)) / row;
      this.wheelRows = Math.sign(this.wheelRows) === -Math.sign(event.deltaY) ? 0 : this.wheelRows;
      this.wheelRows += event.deltaMode || Math.abs(event.deltaY) >= 60 ? Math.sign(event.deltaY) * (shown >= 6 ? 2 : 1) * Math.max(1, event.deltaMode ? 1 : Math.round(Math.abs(event.deltaY) / 120)) : event.deltaY / row;
      const steps = Math.trunc(this.wheelRows);
      if (!steps) return;
      this.wheelRows -= steps;
      this.tip.set(null);
      el.scrollTop = Math.max(0, (Math.round(el.scrollTop / row) + steps) * row);
      this.onScroll();
    }
  }

  /** Lo que lleva acumulado el panel táctil, en filas. */
  private wheelRows = 0;
  private snapTimer: ReturnType<typeof setTimeout> | undefined;
  /** Tras mover la barra lateral o cambiar el alto, la vista termina en una fila entera. */
  private snapSoon(): void {
    clearTimeout(this.snapTimer);
    const off = (el: HTMLElement) => el.scrollTop - Math.round(el.scrollTop / this.rowPx()) * this.rowPx();
    const el = this.viewport()?.nativeElement;
    if (!el || !this.snaps() || Math.abs(off(el)) < 1) return;
    this.snapTimer = setTimeout(() => {
      if (!this.snaps() || this.hasGesture()) return;
      el.scrollTop -= off(el);
      this.onScroll();
    }, 140);
  }

  /** Junto a la barra señalada, su nombre entero cuando ahí no se lee. */
  protected showTip(event: PointerEvent, { item, label: written, room }: TimelineBarView): void {
    const bar = event.currentTarget as HTMLElement;
    const label = bar.querySelector<HTMLElement>('.bar-label');
    const frame = bar.closest('.frame')?.getBoundingClientRect();
    if (!frame || this.hasGesture() || (label ? label.scrollWidth <= label.clientWidth : (room ?? 0) >= written.length * 6.2)) return;
    const name = item.name || item.label;
    const box = bar.getBoundingClientRect();
    const below = box.top - frame.top < frame.height / 2;
    this.tip.set({
      id: item.id, name, detail: (item.hint ?? `${this.format(item.start)}–${this.format(item.end)}`).replace(`${name} · `, ''),
      x: Math.max(this.gutter() + 4, Math.min(event.clientX - frame.left, frame.width - 220)),
      top: below ? box.bottom - frame.top + 4 : null, bottom: below ? null : frame.bottom - box.top + 4,
    });
  }

  /**
   * Usarla le da el teclado. Arrastrar una barra no mueve el foco por sí solo, y Ctrl+D o Ctrl+Supr
   * iban al clip elegido en la lista del proyecto en vez de al dibujo.
   */
  private readonly takeKeys = (event: PointerEvent) => {
    const timeline = event.currentTarget as HTMLElement;
    if (!timeline.contains(document.activeElement)) timeline.focus({ preventScroll: true });
  };

  /** Las teclas son de la línea de tiempo con el ratón encima o el foco dentro, y sin escribir en un campo (ni con un menú o ventana abiertos). */
  private ownsKeys(event: KeyboardEvent): boolean {
    const target = event.target;
    const timeline = this.content()?.nativeElement.closest('.timeline');
    // Con el foco dentro, o con una orden del menú Edición, que se la manda directamente.
    const inside = !!timeline && (timeline.contains(document.activeElement) || (target instanceof Element && timeline.contains(target)));
    if ((!this.hovered && !inside) || event.defaultPrevented) return false;
    return !(target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]'));
  }

  private hasGesture(): boolean {
    return !!this.dragState() || !!this.focusDrag || this.scrubbingPointer !== null || !!this.laneDrag() || !!this.zoombarDrag || !!this.boxDrag;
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
    this.stopBox?.();
    this.tip.set(null);
    this.dragState.set(null);
    this.preview.set(null);
    this.guide.set(null);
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
   * Mayús+0 muestra todo el video, Mayús+1 ajusta al tramo y Mayús+2 a lo elegido. También valen con Ctrl.
   */
  private zoomShortcut(event: KeyboardEvent): boolean {
    if (event.altKey || !this.ownsKeys(event)) return false;
    const ctrl = event.ctrlKey || event.metaKey;
    if (event.shiftKey && !ctrl && event.code === 'Digit0') this.zoomReset();
    else if (event.shiftKey && !ctrl && event.code === 'Digit1') this.zoomToFit();
    else if (event.shiftKey && !ctrl && event.code === 'Digit2') this.zoomToSelection();
    else if (event.key === '+' || event.key === '=' || event.code === 'NumpadAdd') this.zoomIn();
    else if (event.key === '-' || event.code === 'NumpadSubtract') this.zoomOut();
    else if (ctrl && (event.key === '0' || event.code === 'Numpad0')) this.zoomReset();
    else return false;
    event.preventDefault();
    return true;
  }

  /**
   * Con Mayús, las teclas que mueven la aguja mueven las barras elegidas, como Metrica:
   * flechas 5 s, con Alt 15 s, con Ctrl 1 s y con Ctrl+Alt un cuadro.
   */
  private moveShortcut(event: KeyboardEvent): boolean {
    const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!direction || !event.shiftKey || !this.ownsKeys(event)) return false;
    event.preventDefault();
    const items = this.withDescendants(this.filteredItems().filter(item => item.selected && !item.locked));
    if (!items.length) return true;
    const ctrl = event.ctrlKey || event.metaKey;
    const step = ctrl ? (event.altKey ? Math.max(1, Math.round(this.frameMs())) : 1000) : event.altKey ? 15_000 : 5000;
    // Juntas hasta el borde del video, sin cambiar lo que hay entre ellas.
    const room = direction < 0 ? Math.min(...items.map(item => item.start)) - this.start() : this.end() - Math.max(...items.map(item => item.end));
    const shift = Math.min(step, Math.max(0, room)) * direction;
    if (!shift) return true;
    this.emitKeyEdits(items.map(item => ({ item, start: item.start + shift, end: item.end + shift })), 'move');
    return true;
  }

  private commandShortcut(event: KeyboardEvent, early = false): boolean {
    if (!this.ownsKeys(event)) return false;
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const shortcut = TimelineShortcuts.find(s => s.key === key && !!s.ctrl === ctrl && !!s.shift === event.shiftKey && !!s.alt === event.altKey);
    if (!shortcut || !!shortcut.drawings !== early) return false;
    if (shortcut.drawings && this.filteredItems().filter(item => item.kind === 'drawing' && item.selected).length < shortcut.drawings) return false;
    event.preventDefault();
    this.shortcutCommand.emit(shortcut.command);
    return true;
  }

  /** Un aviso de la cabecera (lo que está en marcha) abre lo suyo. */
  protected onChip({ id, event }: { id: string; event: MouseEvent }): void {
    const { left, bottom } = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.chipMenu.emit({ id, x: left, y: bottom });
  }

  /** Clic derecho: elige la barra si no estaba elegida (como Metrica) y pide el menú. */
  protected onContextMenu(event: MouseEvent, item: TimelineItem | null, laneId?: string, row?: TimelineRow['track']): void {
    event.preventDefault();
    event.stopPropagation();
    if (item && !item.selected) this.choose.emit(item);
    const rect = this.content()?.nativeElement.getBoundingClientRect();
    const time = rect ? this.clamp(this.snap(this.timeAtX(event.clientX - rect.left)), this.start(), this.end()) : this.start();
    this.menu.emit({ item, time, x: event.clientX, y: event.clientY, track: this.showTrackTabs() ? row ?? (item?.kind === 'event' ? 'event' : this.track()) : 'all', ...(laneId ? { laneId } : {}) });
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
    const row = this.rows()[Math.floor((clientY - rect.top - RulerPx - this.mediaHeight()) / this.rowPx())];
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
    const over = Math.round((event.clientY - rect.top - RulerPx - this.mediaHeight()) / this.rowPx());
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
    // Lo que se queda fijo arriba (regla y vídeo) y abajo (bandas) tapa filas.
    const row = this.rowPx();
    const head = RulerPx + (this.pinMedia() ? this.mediaHeight() : 0);
    const foot = this.pinBands() ? this.bandsHeight() : 0;
    const top = RulerPx + this.mediaHeight() + index * row;
    if (top < el.scrollTop + head) el.scrollTop = Math.max(0, top - head);
    else if (top + row > el.scrollTop + el.clientHeight - foot) el.scrollTop = top + row + foot - el.clientHeight;
  }

  /** «Más opciones»: el zoom, que es de aquí, y lo que agregue quien usa la línea de tiempo en esa vista. */
  protected openTabMenu(event: Event): void {
    const track = this.showTrackTabs() ? this.track() : 'all';
    const { left, bottom } = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const zoom: Record<string, () => void> = {
      'zoom-in': () => this.zoomIn(), 'zoom-out': () => this.zoomOut(), 'zoom-reset': () => this.zoomReset(),
      'zoom-fit': () => this.zoomToFit(), 'zoom-selection': () => this.zoomToSelection(),
    };
    const own = (this.tabMenus()[track] ?? []).map(({ id, shortcut, ...item }) => ({ ...item, id: id === 'sep' ? ContextMenuSeparator : id, shortcutLabel: shortcut }));
    this.contextMenu.open(left, bottom, { id: 'timeline-tab', label: '', children: [
      { id: 'zoom-in', label: 'Acercar', shortcutLabel: '+' },
      { id: 'zoom-out', label: 'Alejar', shortcutLabel: '−' },
      { id: 'zoom-reset', label: 'Ver todo el vídeo', shortcutLabel: 'Mayús+0' },
      { id: 'zoom-fit', label: 'Ver el tramo de reproducción', shortcutLabel: 'Mayús+1' },
      { id: 'zoom-selection', label: 'Ver lo elegido', shortcutLabel: 'Mayús+2', disabled: !this.selectedInterval() },
      ...(own.length ? [{ id: ContextMenuSeparator, label: '' }, ...own] : []),
    ] }, id => (zoom[id] ?? (() => this.tabMenuAction.emit(id)))());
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
    this.changeZoom((el.clientWidth - this.origin()) / seconds);
    this.scrollToX(startSeconds * this.zoom());
  }

  protected endZoombar(event: PointerEvent): void {
    if (this.zoombarDrag?.pointerId === event.pointerId) this.zoombarDrag = null;
  }

  protected openView(id: string): void {
    this.solo.set(id === 'drawings');
    this.setTrack(id === 'coding' ? 'event' : 'drawing');
    if (id !== 'coding') {
      const selected = this.items().find(item => item.kind === 'drawing' && item.selected);
      if (selected) setTimeout(() => {
        if (!this.hasGesture()) this.revealRow(this.rows().findIndex(row => row.items.some(item => item.id === selected.id)));
      });
    }
  }

  /** Cambia de vista (pistas o códigos), como al pulsarla; también la usa Live al empezar y terminar. */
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
  protected x(time: number): number { return this.origin() + (time - this.start()) / 1000 * this.zoom(); }
  /** Tiempo que cae en ese punto del contenido (en px desde su borde izquierdo). */
  private timeAtX(px: number): number { return this.start() + (px - this.origin()) / this.zoom() * 1000; }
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
  /** Acercamiento de 0 a 100 para el deslizador: cada tramo igual multiplica el zoom por lo mismo. */
  protected readonly zoomShare = computed(() => {
    const [min, max] = [this.minZoom(), this.maxZoom()];
    return max > min ? Math.max(0, Math.min(100, Math.log(this.zoom() / min) / Math.log(max / min) * 100)) : 0;
  });
  protected zoomTo(share: number): void {
    const needle = this.x(this.time()) - this.scrollLeft();
    const seen = needle >= this.gutter() && needle <= this.viewportWidth();
    this.changeZoom(this.minZoom() * (this.maxZoom() / this.minZoom()) ** (share / 100), seen ? needle : undefined);
  }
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
  /** Desde el inicio de la primera barra elegida hasta el fin de la última. */
  protected readonly edges = [{ id: 'start', label: 'Inicio' }, { id: 'end', label: 'Fin' }] as const;
  protected readonly singleDrawing = computed(() => {
    if (!this.showTracks()) return null;
    const selected = this.filteredItems().filter(item => item.selected);
    return selected.length === 1 && selected[0].kind === 'drawing' ? selected[0] : null;
  });
  protected focusDrawing(item: TimelineItem): void {
    const width = this.viewportWidth() - this.origin();
    if (width <= 0) return;
    this.changeZoom(width * 660 / Math.max(this.frameMs(), item.end - item.start));
    this.scrollToX(Math.max(0, (item.start - this.start()) * this.zoom() / 1000 - width * .16));
    this.revealDrawing(item.id);
  }
  protected readonly selectedInterval = computed(() => {
    const items = this.filteredItems().filter(item => item.selected);
    return items.length ? { start: Math.min(...items.map(item => item.start)), end: Math.max(...items.map(item => item.end)) } : null;
  });
  protected zoomToSelection(): void {
    const interval = this.selectedInterval();
    if (interval) this.zoomToInterval(interval);
  }
  /** Ajustar zoom de Metrica: el tramo de reproducción con 1 s de margen a cada lado. */
  protected zoomToFit(): void {
    this.zoomToInterval(this.focusInterval());
  }
  private zoomToInterval({ start, end }: { start: number; end: number }): void {
    const from = Math.max(this.start(), start - 1000);
    const to = Math.min(this.end(), end + 1000);
    const el = this.viewport()?.nativeElement;
    const width = (el?.clientWidth || this.viewportWidth()) - this.origin();
    this.changeZoom(width / Math.max(0.001, (to - from) / 1000));
    if (el) this.scrollToX((from - this.start()) / 1000 * this.zoom());
  }
  /** Cambia el zoom dejando quieto el tiempo que está en `anchorX` (por defecto, el centro de la vista). */
  private changeZoom(value: number, anchorX?: number): void {
    const next = Math.max(this.minZoom(), Math.min(this.maxZoom(), value));
    const el = this.viewport()?.nativeElement;
    const old = this.zoom();
    if (next === old) return;
    const origin = this.origin();
    const offset = Math.max(origin, anchorX ?? (el ? (el.clientWidth + origin) / 2 : 0));
    const anchorSeconds = el ? (el.scrollLeft + offset - origin) / old : 0;
    this.zoom.set(next);
    this.scrollToX(anchorSeconds * next - offset + origin);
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
      this.snapSoon();
      this.viewChange.emit({ start: Math.max(this.start(), this.timeAtX(el.scrollLeft + this.gutter())),
        end: Math.min(this.end(), this.timeAtX(el.scrollLeft + el.clientWidth)), zoom: this.zoom() });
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
  /**
   * En un espacio vacío: clic, deselecciona si hay selección y, si no, salta a ese tiempo; arrastrar elige
   * lo que toque el recuadro (la aguja se arrastra desde la regla). En la fila del vídeo mueve la aguja.
   */
  protected onBackgroundPointer(event: PointerEvent): void {
    if (event.button !== 0) return;
    if (!(event.target instanceof Element && event.target.closest('.media, .bands'))) return this.beginBox(event);
    if (!event.shiftKey && this.items().some(item => item.selected)) {
      this.clearSelection.emit();
      return;
    }
    this.startScrub(event);
  }
  private beginBox(event: PointerEvent): void {
    const { x, y } = this.boxPoint(event);
    this.boxDrag = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, x, y, additive: event.shiftKey, row: Math.floor(y / this.rowPx()) };
    // Las filas cambian de sitio con la vista: el puntero se sigue en el documento.
    const ended = new AbortController();
    const { signal } = ended;
    this.stopBox = () => { ended.abort(); this.stopBox = null; this.boxDrag = null; this.box.set(null); };
    document.addEventListener('pointermove', next => this.moveBox(next), { signal });
    document.addEventListener('pointerup', next => this.endBox(next), { signal });
    document.addEventListener('pointercancel', next => { if (next.pointerId === this.boxDrag?.pointerId) this.stopBox?.(); }, { signal });
  }
  private stopBox: (() => void) | null = null;
  private boxPoint(event: PointerEvent): { x: number; y: number } {
    const rows = this.rowsArea()?.nativeElement.getBoundingClientRect();
    return { x: event.clientX - (rows?.left ?? 0), y: event.clientY - (rows?.top ?? 0) };
  }
  private moveBox(event: PointerEvent): void {
    const drag = this.boxDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!this.box() && Math.abs(event.clientX - drag.clientX) < DragThresholdPx && Math.abs(event.clientY - drag.clientY) < DragThresholdPx) return;
    this.tip.set(null);
    const follow = (next: PointerEvent) => { const to = this.boxPoint(next); this.box.set({ x: drag.x, y: drag.y, toX: to.x, toY: to.y }); };
    follow(event);
    this.scrollAtEdge(event, drag.clientX, follow);
  }
  private endBox(event: PointerEvent): void {
    const drag = this.boxDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const items = this.box() ? this.insideBox() : null;
    this.stopBox?.();
    if (items) {
      if (items.length) this.chooseMany.emit({ items, additive: drag.additive });
      else if (!drag.additive && this.items().some(item => item.selected)) this.clearSelection.emit();
    } else if (!drag.additive && this.items().some(item => item.selected)) this.clearSelection.emit();
    else this.seekOnRuler(event);
  }
  /** Las barras que toca el recuadro. Se eligen eventos o dibujos, no mezclados: los de la fila donde empezó. */
  private insideBox(): TimelineItem[] {
    const box = this.box();
    if (!box) return [];
    const [left, right] = [Math.min(box.x, box.toX), Math.max(box.x, box.toX)];
    const [top, bottom] = [Math.min(box.y, box.toY), Math.max(box.y, box.toY)];
    const rows = this.rows();
    const touched = rows.flatMap((row, index) => {
      const at = index * this.rowPx();
      // El alto de la barra dentro de su fila.
      if (at + 4 >= bottom || at + this.rowPx() - 5 <= top) return [];
      return row.items.filter(item => item.kind !== 'pause' && this.x(this.displayInterval(item).start) < right && this.x(this.displayInterval(item).start) + this.barWidth(item) > left);
    });
    const first = rows[this.boxDrag?.row ?? -1];
    const own = first?.track ?? (first?.lane ? 'event' : first?.items[0]?.kind);
    const kind = touched.some(item => item.kind === own) ? own : touched[0]?.kind;
    return touched.filter(item => item.kind === kind);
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
  private snap(time: number): number {
    return snapToFrame(time, this.frameMs());
  }
  /** Línea vertical donde se pegó el borde que se arrastra. */
  protected readonly guide = signal<number | null>(null);
  /** A qué se puede pegar lo que se mueve: la aguja, las demás barras, el tramo y los extremos del vídeo. */
  private magnetsFor(moving: readonly TimelineItem[]): number[] {
    if (!this.magnet()) return [];
    const own = new Set(moving.map(item => item.id));
    return [...new Set([this.start(), this.end(), this.time(), this.focusStart() ?? this.start(), this.focusEnd() ?? this.end(),
      ...this.items().flatMap(item => (own.has(item.id) ? [] : [item.start, item.end]))].map(Math.round))];
  }
  /** Cuánto falta para que uno de esos bordes caiga en el imán más cercano (`null` si ninguno está cerca). */
  private pull(edges: readonly number[], magnets: readonly number[]): number | null {
    let best: number | null = null;
    for (const edge of edges) for (const time of magnets) {
      const gap = time - edge;
      if (Math.abs(gap) / 1000 * this.zoom() <= MagnetPx && (best === null || Math.abs(gap) < Math.abs(best))) best = gap;
    }
    return best;
  }
  protected beginDrag(event: PointerEvent, item: TimelineItem, mode: DragMode): void {
    this.tip.set(null);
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
    if (item.locked) return this.watchLocked(event, item);
    // Mover o recortar una de las elegidas lo hace con todas.
    const together = selected || additive;
    const base = together ? this.items().filter(other => (other.selected || other.id === item.id) && !other.locked) : [item];
    const moving = mode === 'move' ? this.withDescendants(base) : base;
    const members = moving.map(member => ({ item: member, start: member.start, end: member.end }));
    capturePointer((event.currentTarget as HTMLElement).closest('.bar'), event.pointerId);
    this.lastScrub = null;
    this.dragState.set({ item, mode, x: event.clientX, y: event.clientY, scroll: this.scrollLeft(), start: item.start, end: item.end, pointerId: event.pointerId,
      magnets: this.magnetsFor(moving), members, started: false, collapseOnClick: selected && !additive });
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
  /** Lo bloqueado no se mueve, pero intentarlo no queda en silencio: se avisa una vez por arrastre. */
  private watchLocked(from: PointerEvent, item: TimelineItem): void {
    const ended = new AbortController();
    const { signal } = ended;
    document.addEventListener('pointermove', (event) => {
      if (Math.abs(event.clientX - from.clientX) < DragThresholdPx && Math.abs(event.clientY - from.clientY) < DragThresholdPx) return;
      ended.abort();
      this.lockedDrag.emit(item);
    }, { signal });
    for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => ended.abort(), { signal });
  }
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
    const preview = new Map<string, { start: number; end: number }>();
    const edges = state.mode === 'move' ? [state.start + delta, state.end + delta] : [(state.mode === 'start' ? state.start : state.end) + delta];
    const gap = this.pull(edges, state.magnets);
    // Al cuadro más cercano o, con el imán, justo a lo que tiene al lado.
    const at = (time: number) => (gap === null ? this.snap(time + delta) : Math.round(time + delta + gap));
    let shown: number;
    if (state.mode === 'move') {
      // Todo el grupo se corre lo mismo, sin que ninguna barra salga del rango.
      const wanted = at(state.start) - state.start;
      const lower = Math.max(...state.members.map(m => this.start() - m.start));
      const upper = Math.min(...state.members.map(m => this.end() - m.end));
      const shift = Math.round(Math.max(lower, Math.min(upper, wanted)));
      for (const m of state.members) preview.set(m.item.id, { start: m.start + shift, end: m.end + shift });
      shown = state.start + shift;
    } else {
      const edge = state.mode;
      const shift = this.trimShift(state.members, edge, at(state[edge]) - state[edge]);
      for (const m of state.members) preview.set(m.item.id, { start: m.start, end: m.end, [edge]: m[edge] + shift });
      this.followTrim(state.members, preview);
      shown = state[edge] + shift;
    }
    this.preview.set(preview);
    const moved = preview.get(state.item.id)!;
    this.showDragTip(event, state, moved);
    const stuck = gap === null ? [] : [...(state.mode === 'end' ? [] : [moved.start]), ...(state.mode === 'start' ? [] : [moved.end])].filter(time => state.magnets.includes(time));
    this.guide.set(stuck[0] ?? null);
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
    this.tip.set(null);
    this.dragState.set(null);
    this.preview.set(null);
    this.guide.set(null);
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
  /** Cuánto se puede correr ese borde en todas a la vez: ninguna se sale del vídeo ni baja de un cuadro. */
  private trimShift(members: readonly { start: number; end: number }[], edge: 'start' | 'end', wanted: number): number {
    // Una sola más corta que un cuadro puede llegar hasta él; entre varias, no obliga a las demás.
    const shortest = Math.min(...members.map(m => m.end - m.start)) - this.frameMs();
    const inward = members.length > 1 ? Math.max(0, shortest) : shortest;
    return edge === 'start'
      ? this.clamp(wanted, Math.max(...members.map(m => this.start() - m.start)), inward)
      : this.clamp(wanted, -inward, Math.min(...members.map(m => this.end() - m.end)));
  }
  /** Junto al puntero, de cuándo a cuándo queda la barra que se arrastra y cuántas van con ella. */
  private showDragTip(event: PointerEvent, state: DragState, { start, end }: { start: number; end: number }): void {
    const frame = this.viewport()?.nativeElement.closest('.frame')?.getBoundingClientRect();
    if (!frame) return;
    const others = state.members.filter(m => m.item.selected && m.item.id !== state.item.id).length;
    const above = event.clientY - frame.top > frame.height / 2;
    this.tip.set({
      id: state.item.id, name: `${this.format(start)}–${this.format(end)}`,
      detail: `dura ${this.format(end - start)}${others ? ` · y ${others} más` : ''}`,
      x: Math.max(this.gutter() + 4, Math.min(event.clientX - frame.left + 12, frame.width - 170)),
      top: above ? null : event.clientY - frame.top + 18, bottom: above ? frame.bottom - event.clientY + 14 : null,
    });
  }
  /** Al recortar un grupo, sus piezas se acomodan mientras se arrastra, igual que quedarán al soltar. */
  private followTrim(members: readonly { item: TimelineItem; start: number; end: number }[], preview: Map<string, { start: number; end: number }>): void {
    for (const m of members) {
      const to = preview.get(m.item.id)!;
      for (const piece of this.withDescendants([m.item])) {
        if (preview.has(piece.id)) continue;
        const moved = followInterval({ startTime: piece.start, endTime: piece.end }, { startTime: m.start, endTime: m.end }, { startTime: to.start, endTime: to.end });
        preview.set(piece.id, { start: moved.startTime, end: moved.endTime });
      }
    }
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
    if (this.dragState()?.pointerId === event.pointerId) { this.tip.set(null); this.dragState.set(null); this.preview.set(null); this.guide.set(null); this.laneOverride.set(null); }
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
    event.stopPropagation();
    if (item.locked) return;
    event.preventDefault();
    const frame = Math.max(1, Math.round(1000 / Math.max(1, this.fps())));
    if (item.selected) {
      const members = this.chosenWith(item);
      if (members.length > 1) {
        const shift = this.trimShift(members, mode, frame * direction);
        if (shift) this.emitKeyEdits(members.map(member => ({ item: member, start: member.start, end: member.end, [mode]: member[mode] + shift })), mode);
        return;
      }
    }
    const minimum = item.kind === 'drawing' ? Math.min(frame, item.end - item.start) : 1;
    const start = mode === 'start' ? this.clamp(item.start + frame * direction, this.start(), item.end - minimum) : item.start;
    const end = mode === 'end' ? this.clamp(item.end + frame * direction, item.start + minimum, this.end()) : item.end;
    if (start !== item.start || end !== item.end) this.emitKeyEdits([{ item, start, end }], mode);
  }
  /** La barra y, si está elegida, las demás elegidas que se pueden cambiar. */
  private chosenWith(item: TimelineItem): TimelineItem[] {
    return item.selected ? this.items().filter(other => other.selected && !other.locked && other.kind === item.kind) : [item];
  }
  /** Una tecla repetida es un solo paso de deshacer mientras no pase un segundo sin pulsarla. */
  private emitKeyEdits(edits: readonly TimelineIntervalEdit[], what: string): void {
    const key = `${what}|${edits.map(edit => edit.item.id).join('|')}`;
    const now = performance.now();
    if (this.keyStep?.key !== key || now - this.keyStep.at > KeyStepMs) this.keyStep = { key, at: now, id: `teclas|${crypto.randomUUID()}` };
    this.keyStep.at = now;
    const step = this.keyStep.id;
    if (edits.length > 1) this.editMany.emit(edits.map(edit => ({ ...edit, step })));
    else this.edit.emit({ ...edits[0], step });
  }
  private keyStep: { key: string; at: number; id: string } | null = null;
  protected nudgeItem(event: Event, item: TimelineItem, direction: -1 | 1): void {
    if (item.locked) return;
    event.preventDefault();
    const shift = Math.max(1, Math.round(1000 / Math.max(1, this.fps()))) * direction;
    const chosen = this.chosenWith(item);
    const members = chosen.length > 1 ? this.withDescendants(chosen) : chosen;
    const bounded = Math.max(...members.map(m => this.start() - m.start), Math.min(...members.map(m => this.end() - m.end), shift));
    if (bounded) this.emitKeyEdits(members.map(m => ({ item: m, start: m.start + bounded, end: m.end + bounded })), 'move');
  }
  protected nudgePlayhead(event: Event, direction: -1 | 1): void {
    event.preventDefault();
    const frame = Math.max(1, Math.round(1000 / Math.max(1, this.fps())));
    this.seek.emit(this.clamp(this.time() + frame * direction, this.start(), this.end()));
  }
  private clamp(value: number, min: number, max: number): number { return Math.max(min, Math.min(max, Math.round(value))); }
}
