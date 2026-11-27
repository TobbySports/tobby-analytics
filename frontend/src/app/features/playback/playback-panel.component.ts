import { MaxCameraZoom } from '../../core/services/rendering/camera.utils';
import { ResolutionFactorOptions, zoomPercentageLevels } from '../../core/utils/zoom-levels.utils';
import { SecondScreenService } from '../../core/services/second-screen/second-screen.service';
import { MediaType } from '../../core/models/database/media.model';
import { ClipDescriptionSettingsComponent } from './clip-description-settings.component';
import { loadSystemFonts } from '../../core/services/rendering/text/system-fonts';
import { ClipRecorderService } from '../../core/services/recording/clip-recorder.service';
import { ContextMenuSeparator, ContextMenuService, type ContextMenuElement } from '../../core/services/context-menu.service';
import { DistanceType, SpeedType } from '../../core/models/units.model';
import { AfterViewInit, Component, computed, effect, ElementRef, HostListener, inject, input, OnDestroy, signal, untracked, viewChild } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { EMPTY, map, Observable, of, switchMap, Subscription } from 'rxjs';
import { CanvasService } from '../../core/services/canvas.service';
import { CodingService } from '../../core/services/coding/coding.service';
import { FileDialogService } from '../../core/services/file-dialog.service';
import { MediaDataPlayerService } from '../../core/services/media-data-player.service';
import { VideoComponentType } from '../../core/models/rendering/video-component-type.model';
import { PlaybackKind } from '../../core/services/organizer/organizer-bridges';
import { MediaElementSync } from '../../core/services/playback/media-element-sync.class';
import { MediaSourceService } from '../../core/services/playback/media-source.service';
import { MetaPlaybackService } from '../../core/services/playback/meta-playback.service';
import type { Playback } from '../../core/services/playback/playback.class';
import { SpeedFactorOptions } from '../../core/services/playback/playback.model';
import { createTimeCodeText$ } from '../../core/services/playback/playback.utils';
import { AnnotationEditorService, DrawingTool } from '../../core/services/rendering/annotation-editor.service';
import { DrawingSessionService } from '../../core/services/rendering/drawing-session.service';
import { PlaybackCanvasController } from '../../core/services/rendering/playback-canvas.controller';
import { RenderingCanvasType } from '../../core/services/rendering/rendering.model';
import { ShowcaseService } from '../../core/services/showcase.service';
import { toolName, VisualizationService, VisualizationToolGroups } from '../../core/services/visualization.service';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { PresetDragMime } from '../visualizations/visualization-panel.component';
import { VideoConversionService } from '../../core/services/export/video-conversion.service';
import { getAbsolutePath } from '../../core/utils/workspace.utils';
import { LiveCaptureService } from '../../core/services/capture/live-capture.service';
import { LiveClockService } from '../../core/services/capture/live-clock.service';
import { liveSnapshotUrl, shouldReloadLiveSnapshot } from './live-snapshot.utils';
import { LayoutPosition } from '../../core/models/showcase.model';
import type { SequencePause } from '../../core/services/playback/pauses';
import { OrganizerService } from '../../core/services/organizer/organizer.service';
import { isDisabled, isTimelineElement, isVisible } from '../../core/utils/organizer/organizer-item.utils';
import { TimelineType } from '../../core/models/database/timeline.model';
import { ShowcaseOrganizerComponent } from './showcase/showcase-organizer.component';
import { ShowcaseWindowService } from '../../core/services/showcase-window/showcase-window.service';
import { ShowcaseWindowClientService } from '../../core/services/showcase-window/showcase-window-client.service';
import { ShowcaseListService } from '../../core/services/showcase-window/showcase-list.service';
import { EmptyShowcaseList } from '../../core/services/showcase-window/showcase-window.model';
import { ShowcaseControlsComponent, type ShowcasePresetItem } from './showcase/showcase-controls.component';
import { ShowcaseGestures, type ShowcaseSide } from './showcase/showcase-gestures';
import { VisualizationThumbnailService } from '../../core/services/visualization-thumbnail.service';
import type { AnnotationDocument } from '../../core/services/database/annotation-database';

/** En Showcase los dibujos del proyecto se ven pero no se mueven (la presentación no cambia el proyecto). */
export function lockedForShowcase(item: AnnotationDocument): AnnotationDocument {
  return { ...item, options: { ...item.options, isLocked: { ...(item.options?.['isLocked'] ?? {}), checked: true } } };
}

/** Lados con paneles según «Visualizar Controles». */
export function showcaseSidesFor(position: LayoutPosition): readonly ShowcaseSide[] {
  switch (position) {
    case LayoutPosition.Left: return ['left'];
    case LayoutPosition.Right: return ['right'];
    case LayoutPosition.Both: return ['left', 'right'];
    default: return [];
  }
}

/** Espera de la referencia antes de pasar al siguiente elemento y antes de reproducirlo (ms). */
export const ShowcaseAutoAdvanceDelayMs = 1000;

/** Pantalla completa de la ventana de la app (sin Tauri, la del documento). */
async function setWindowFullscreen(fullscreen: boolean): Promise<void> {
  try {
    await getCurrentWindow().setFullscreen(fullscreen);
  } catch {
    if (fullscreen) await document.documentElement.requestFullscreen?.().catch(() => undefined);
    else if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
  }
}

/** Imágenes que se pueden poner sobre el video. */
const ImageExtensions = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'apng', 'bmp'];

export interface PlaybackZoomActions {
  zoomIn(): void;
  zoomOut(): void;
  resetZoom(): void;
}

/** Acciones del menú del lienzo, separadas para poder probar cada ruta sin un DOM/WebGL real. */
export function executePlaybackMenuAction(id: string, playback: Playback, zoom: PlaybackZoomActions | null): boolean {
  switch (id) {
    case 'play-pause': playback.togglePlay(); return true;
    case 'next-element': playback.nextElement(); return true;
    case 'previous-element': playback.previousElement(); return true;
    case 'fast-rewind': playback.increaseOrResetSpeedBackward(); return true;
    case 'stop': playback.pause(); return true;
    case 'fast-forward': playback.increaseOrResetSpeedForward(); return true;
    case 'decrease-speed': playback.increaseDecreaseSpeed(false); return true;
    case 'increase-speed': playback.increaseDecreaseSpeed(true); return true;
    case 'play-reverse-quarter': playback.playAtQuarterSpeed(true); return true;
    case 'play-forward-quarter': playback.playAtQuarterSpeed(false); return true;
    case 'seek-backward-1-second': playback.seekBackward1Second(); return true;
    case 'seek-backward-5-seconds': playback.seekBackward5Seconds(); return true;
    case 'seek-backward-15-seconds': playback.seekBackward15Seconds(); return true;
    case 'seek-backward-1-frame': playback.seekBackward1Frame(); return true;
    case 'seek-forward-1-second': playback.seekForward1Second(); return true;
    case 'seek-forward-5-seconds': playback.seekForward5Seconds(); return true;
    case 'seek-forward-15-seconds': playback.seekForward15Seconds(); return true;
    case 'seek-forward-1-frame': playback.seekForward1Frame(); return true;
    case 'mute-unmute': playback.toggleMute(); return true;
    case 'zoom-in': zoom?.zoomIn(); return true;
    case 'zoom-out': zoom?.zoomOut(); return true;
    case 'zoom-reset': zoom?.resetZoom(); return true;
    default: return false;
  }
}

/** Sólo avanza automáticamente cuando una reproducción real acaba; buscar manualmente al final no cambia de clip. */
export function shouldAutoAdvanceShowcase(active: boolean, enabled: boolean, wasPlaying: boolean, playing: boolean, time: number, end: number): boolean {
  return active && enabled && wasPlaying && !playing && end > 0 && time >= end - 40;
}

/** Detecta el final de una pausa secuencial para respetar «Reanudar después de pausas». */
export function crossedShowcasePause(previous: number, current: number, pauses: readonly SequencePause[]): SequencePause | null {
  return pauses.find((pause) => previous < pause.end && current >= pause.end && previous >= pause.start) ?? null;
}

/**
 * Reproductor de un timeline: el video (si tiene), las herramientas de
 * dibujo y los controles. El reloj es el `Playback`; el `<video>` lo sigue
 * con `MediaElementSync`. Sin video (secuencia de codificación vacía) los
 * controles mueven igual el tiempo.
 *
 * Con WebGL2 (y la aceleración por hardware activada) el video se dibuja en
 * el `<canvas>`, donde van los dibujos, y el `<video>` queda oculto como
 * fuente; si no, se ve el `<video>` directamente.
 */
@Component({
  selector: 'app-playback-panel',
  imports: [FormsModule, ClipDescriptionSettingsComponent, ShowcaseOrganizerComponent, ShowcaseControlsComponent],
  template: `
    @if (playback(); as p) {
      <section class="playback" [class.second-screen]="secondScreen()" [class.preview]="preview()" [class.showcase]="showcase.active()" [class.touch]="showcase.active() && showcase.touchMode()"
        [class.showcase-left]="showcase.active() && showcase.layoutPosition() === layout.Left"
        [class.showcase-right]="showcase.active() && showcase.layoutPosition() === layout.Right"
        [class.showcase-both]="showcase.active() && showcase.layoutPosition() === layout.Both"
        [class.showcase-hidden]="showcase.active() && showcase.layoutPosition() === layout.Hidden"
        [class.showcase-controls-asleep]="showcase.active() && !showcase.touchMode() && controlsAsleep()"
        [class.panels-off]="showcase.active() && !showcasePanelsVisible()"
        (pointermove)="wakeShowcaseControls()" (focusin)="focus()">
        @if (showcase.active() && !compact() && !showcaseWindow()) {
          <button type="button" class="showcase-exit" title="Salir de Showcase · Esc" aria-label="Salir de Showcase" (click)="toggleShowcase()">✕</button>
        }
        @if (canvasActive() && hasTimeline() && !compact() && !showcase.active()) {
          <div class="toolbar" role="toolbar" aria-label="Herramientas de dibujo">
            <button [attr.aria-pressed]="session.tool() === null" (click)="setDrawingTool(null)">Seleccionar / mover</button>
            @for (group of toolGroups; track group.id) {
              <span class="group" role="group" [attr.aria-label]="group.name">
                <span class="group-name">{{ group.name }}</span>
                @for (tool of group.tools; track tool) {
                  <button [attr.aria-pressed]="session.tool() === tool" (click)="setDrawingTool(tool)">{{ toolName(tool) }}</button>
                }
              </span>
            }
          </div>
          <div class="toolbar" aria-label="Acciones sobre los dibujos">
            <button [disabled]="!session.selection().length" (click)="act(() => session.remove())" title="Supr">Eliminar</button>
            <button [disabled]="!session.selection().length" (click)="act(() => duplicateSelection())" title="Ctrl+D">Duplicar</button>
            <button [disabled]="!session.selection().length" (click)="act(() => session.copy())" title="Ctrl+C">Copiar</button>
            <button [disabled]="!editor.clipboardSize()" (click)="act(() => pasteSelection())" title="Ctrl+V">Pegar</button>
            <button [disabled]="!session.canGroup()" (click)="act(() => session.group())">Agrupar</button>
            <button [disabled]="!session.canUngroup()" (click)="act(() => session.ungroup())">Desagrupar</button>
            @if (session.polygonPoints() > 0) {
              <button [disabled]="session.polygonPoints() < 3" (click)="finishPolygon()">Terminar polígono ({{ session.polygonPoints() }} puntos)</button>
              <button (click)="cancelDrawing()">Cancelar</button>
            }
            @if (session.pickingColor()) {
              <span role="status">Haz clic sobre el color a recortar…</span>
              <button (click)="cancelColorPick()">Cancelar</button>
            }
            <button [attr.aria-pressed]="showcase.active()" (click)="toggleShowcase()">{{ showcase.active() ? 'Salir de la presentación' : 'Presentación' }}</button>
            <button class="more" aria-haspopup="menu" aria-label="Más opciones del video" title="Más opciones" (click)="openCanvasMenu($event)">≡</button>
            <span class="hint">{{ hint() }}</span>
          </div>
        }
        <div class="stage-box">
        <div #stage class="stage" (keydown)="onStageKey($event)" (contextmenu)="openCanvasMenu($event)" (dragover)="onDragOver($event)" (drop)="onDrop($event)">
          <canvas #canvas [class.hidden]="!canvasActive()" aria-label="Lienzo de vídeo"
            title="Rueda: zoom · Con zoom, arrastrar el vídeo (o botón central, o espacio y arrastrar): desplazar · Doble clic: encuadrar · Supr, Ctrl+C, Ctrl+V, Ctrl+D: editar dibujos"></canvas>
          @if (videoUrl()) {
            <video #video [src]="videoUrl()" crossorigin="anonymous" preload="auto" [class.hidden]="canvasActive()"
              (loadedmetadata)="attach()" (error)="onVideoError()"></video>
          } @else if (!canvasActive() && !livePreview()) {
            <div class="empty">{{ hasTimeline() ? 'Secuencia sin vídeo' : 'Sin secuencia abierta' }}</div>
          }
          @if (canvasActive() && !videoUrl() && !livePreview() && !drawsOwnBackground()) {
            <div class="overlay">{{ hasTimeline() ? 'Secuencia sin vídeo' : 'Sin secuencia abierta' }}</div>
          }
          @if (livePreview()) {
            @if (live.preview(); as image) { <img class="live-preview" [src]="image" alt="Captura en vivo"> }
            <span class="live-badge" [class.paused]="live.state() === 'paused'" [title]="live.state() === 'paused' ? 'Grabación en pausa' : 'Grabando en vivo'">EN VIVO</span>
          }
          @if (canGoToLive()) {
            <button type="button" class="go-live" (click)="goToLive()" title="Volver al borde de la captura">Ir al vivo</button>
          }
          @if (eventDescription(); as text) {
            <div class="event-description" role="status">{{ text }}</div>
          }
          @if (showcase.active() && showcase.showPlayerTracks() && trackedSelectionCount()) {
            <div class="player-track-indicator" title="La visualización seleccionada está vinculada a tracking" aria-label="Tracking de jugador disponible">▲</div>
          }
          @if (seekHint(); as hint) {
            <div class="seek-hint" [class.right]="hint.side === 'right'" aria-hidden="true"><span>{{ hint.label }}</span></div>
          }
          @if (pressHint(); as hint) {
            <div class="press-hint" aria-hidden="true">{{ hint }}</div>
          }
        </div>
        </div>
        @if (showcase.active() && !compact() && showcasePanelsVisible()) {
          <!-- Como la referencia: organizador y controles a un lado, al otro o a los dos. -->
          @for (side of showcaseSides(); track side) {
            <div class="showcase-dock" [class.dock-right]="side === 'right'">
              <div class="dock-organizer"><app-showcase-organizer [items]="showcaseListState().items" [hasParent]="showcaseListState().hasParent" [activeId]="activeTimelineId()" [side]="side"
                (openTimeline)="openShowcaseClip($event)" (enterFolder)="showcaseEnterFolder($event)" (up)="showcaseUp()" /></div>
              <div class="dock-controls">
                <app-showcase-controls [start]="startFocus()" [end]="endFocus()" [time]="time()" [timeText]="timeText()" [speed]="speed()" [playing]="playing()"
                  [atEnd]="atEnd()" [disabled]="!hasTimeline()" [fullscreen]="showcaseFullscreen()" [presets]="showcasePresetItems()" [side]="side"
                  (seek)="p.seekTime($event.time, $event.seeking)" (speedChange)="p.setSpeedFactor($event)" (togglePlay)="p.togglePlay()" (repeat)="replayShowcase()"
                  (previous)="p.previousElement()" (next)="p.nextElement()" (undo)="showcase.undoCurrentAnnotation()" (clear)="clearShowcaseAnnotations()"
                  (toggleFullscreen)="toggleShowcaseFullscreen()" (presetClick)="act(() => insertPreset($event))" />
              </div>
            </div>
          }
        }
        @if (!showcase.active() || compact()) {
        <input type="range" aria-label="Posición" [title]="timeText()" [min]="startFocus()" [max]="endFocus()" step="1" [value]="time()"
          [disabled]="!hasTimeline()" (input)="scrub($event, true)" (change)="scrub($event, false)">
        <div class="controls">
          <button aria-label="Elemento anterior" title="Elemento anterior" [disabled]="!hasTimeline()" (click)="p.previousElement()">⏮</button>
          @if (!preview()) {
            <button aria-label="Retroceder 5 segundos" (click)="p.seekBackward5Seconds()">−5 s</button>
            <button aria-label="Frame anterior" (click)="p.seekBackward1Frame()">◀|</button>
            <button aria-label="Reproducir hacia atrás" (click)="p.playReverse()">◀</button>
          }
          <button [attr.aria-label]="playing() ? 'Pausar' : 'Reproducir'" (click)="p.togglePlay()">{{ playing() ? '❚❚' : '▶' }}</button>
          @if (showcase.active() && atEnd()) {
            <button aria-label="Repetir elemento" title="Repetir" (click)="replayShowcase()">↻</button>
          }
          @if (!preview()) {
            <button aria-label="Frame siguiente" (click)="p.seekForward1Frame()">|▶</button>
            <button aria-label="Avanzar 5 segundos" (click)="p.seekForward5Seconds()">+5 s</button>
          }
          <button aria-label="Elemento siguiente" title="Elemento siguiente" [disabled]="!hasTimeline()" (click)="p.nextElement()">⏭</button>
          <output aria-label="Tiempo">{{ timeText() }}</output>
          @if (!secondScreen()) {
            <button [attr.aria-label]="muted() ? 'Activar sonido' : 'Silenciar'" (click)="p.toggleMute()">{{ muted() ? 'Sin sonido' : 'Sonido' }}</button>
          }
          <label>Velocidad
            <select [ngModel]="speed()" (ngModelChange)="p.setSpeedFactor(+$event)">
              @for (option of speeds; track option.value) { <option [ngValue]="option.value">{{ option.label }}</option> }
              @if (!isListedSpeed()) { <option [ngValue]="speed()">{{ speed() }}x</option> }
            </select>
          </label>
          @if (canvasActive() && !preview()) {
            <!-- Como la referencia: zoom del vídeo respecto de su tamaño real, y resolución del dibujo. -->
            <label title="Porcentaje de zoom">Zoom
              <select [ngModel]="videoZoom()" (ngModelChange)="setZoomLevel(+$event)" [disabled]="!hasTimeline()">
                @for (level of zoomLevels(); track level.id) { <option [ngValue]="level.value" [disabled]="level.invalid">{{ level.label }}</option> }
              </select>
            </label>
            <label title="Factor de resolución">Resolución
              <select [ngModel]="resolution()" (ngModelChange)="p.setResolutionFactor(+$event)">
                @for (option of resolutions; track option.value) { <option [ngValue]="option.value">{{ option.label }}</option> }
              </select>
            </label>
          }
          @if (preview()) {
            <button type="button" title="Pantalla completa" aria-label="Pantalla completa" (click)="togglePreviewFullscreen()">⛶</button>
          }
          @if (!compact() && secondScreens.available) {
            <button title="Abrir Segunda Pantalla" aria-label="Abrir Segunda Pantalla" [attr.aria-pressed]="secondScreens.playbackId() === p.id" (click)="openSecondScreen()">Segunda pantalla</button>
          }
        </div>
        }
        @if (error()) { <p role="alert">{{ error() }}</p> }
        @if (compact()) {
        } @else if (conversion(); as c) {
          <p class="convert" role="status">{{ c.preparing ? 'Preparando la conversión…' : 'Convirtiendo el video a MP4… ' + (c.progress * 100).toFixed(0) + ' %' }}
            <progress max="1" [value]="c.preparing ? null : c.progress" aria-label="Progreso de la conversión"></progress>
            <button (click)="cancelConversion()">Cancelar</button></p>
        } @else if (canConvert()) {
          <p class="convert">Se puede convertir a MP4 (H.264) para reproducirlo. El original no se toca.
            <button (click)="convertVideo()">Convertir video</button></p>
        }
        @if (clipSettingsOpen()) { <app-clip-description-settings (closed)="closeClipSettings()" /> }
      </section>
    }
  `,
  styles: `
    .playback { display: grid; gap: 0.5rem; position: relative; }
    /*
     * Siempre 16:9: los dibujos se guardan en unidades del lienzo y el video se
     * centra en él, así que si cambiara la proporción quedarían corridos. Con
     * "max-height" y "width: 100%" el navegador ignora "aspect-ratio": el
     * límite de alto se aplica achicando el ancho.
     */
    .stage { position: relative; width: min(100%, calc(50vh * 16 / 9)); aspect-ratio: 16 / 9; margin-inline: auto; background: #000; }
    /* Showcase: el video sobre el degradado azul de la referencia; los paneles flotan a los lados. */
    .showcase { position: fixed; inset: 0; z-index: 1100; display: flex; flex-direction: column; color: #e8eef0; padding: 3vh 4% 15vh; box-sizing: border-box; overflow: hidden;
      background: linear-gradient(to bottom, rgb(12 18 33) 0%, rgb(14 21 38) 40%, rgb(30 45 80) 80%, rgb(49 74 135) 100%); }
    .showcase .stage-box { flex: 1; min-height: 0; container-type: size; }
    .showcase .stage { width: min(100cqw, calc(100cqh * 16 / 9)); }
    .showcase-exit { position: absolute; top: .5rem; right: .6rem; z-index: 12; width: 2.2rem; height: 2.2rem; background: rgb(12 18 33 / .78); color: #fff; border: 1px solid rgb(255 255 255 / .5); border-radius: .35rem; }
    .showcase-dock { position: absolute; z-index: 10; left: 2.6%; top: 12vh; bottom: 2vh; width: min(52rem, 45vw); display: grid; grid-template-rows: minmax(0, 1fr) auto; gap: 3.2rem; pointer-events: none; }
    .showcase-dock.dock-right { left: auto; right: 2.6%; }
    /* «Ninguno» (o paneles ocultos con tres dedos): sin paneles el vídeo crece y usa también el espacio de abajo. */
    .showcase-hidden, .showcase.panels-off { padding-bottom: 1vh; }
    .dock-organizer { min-height: 0; justify-self: start; pointer-events: auto; }
    .dock-right .dock-organizer { justify-self: end; }
    .dock-controls { pointer-events: auto; }
    .seek-hint { position: absolute; z-index: 6; top: 0; bottom: 0; left: 0; width: 40%; display: grid; place-items: center; pointer-events: none; background: radial-gradient(circle at 0 50%, rgb(255 255 255 / .35), transparent 60%); animation: seek-hint .6s ease-out forwards; }
    .seek-hint.right { left: auto; right: 0; background: radial-gradient(circle at 100% 50%, rgb(255 255 255 / .35), transparent 60%); }
    .seek-hint span, .press-hint { padding: .3rem .7rem; background: rgb(0 0 0 / .55); border-radius: 1rem; font-size: 1.1rem; }
    .press-hint { position: absolute; z-index: 6; top: 1rem; left: 50%; translate: -50% 0; pointer-events: none; }
    @keyframes seek-hint { from { opacity: 1; } to { opacity: 0; } }
    /* Segunda pantalla: el lienzo ocupa la ventana, sin perder 16:9 (como la presentación). */
    .second-screen { position: fixed; inset: 0; display: flex; flex-direction: column; background: #0b1115; color: #e8eef0; padding: .5rem; box-sizing: border-box; overflow: hidden; }
    .second-screen .stage-box { flex: 1; min-height: 0; container-type: size; }
    .second-screen .stage { width: min(100cqw, calc(100cqh * 16 / 9)); }
    /* Vista previa: el vídeo ocupa el ancho del panel. */
    .preview .stage { width: 100%; }
    .showcase .showcase-dock, .showcase .showcase-exit { transition: opacity .2s; }
    .showcase-controls-asleep .showcase-dock, .showcase-controls-asleep .showcase-exit { opacity: 0; }
    .showcase-controls-asleep .showcase-dock * { pointer-events: none; }
    .player-track-indicator { position: absolute; left: 50%; bottom: .4rem; translate: -50% 0; z-index: 5; color: #ef2929; font-size: 2rem; text-shadow: 0 1px 3px #000; pointer-events: none; }
    canvas, video, .empty { position: absolute; inset: 0; width: 100%; height: 100%; }
    video { object-fit: contain; }
    .empty, .overlay { display: grid; place-items: center; color: #ccc; }
    .overlay { position: absolute; inset: 0; pointer-events: none; }
    .live-preview { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: #000; z-index: 2; }
    .live-badge, .go-live { position: absolute; top: .4rem; z-index: 3; font-size: .75rem; }
    .live-badge { left: .4rem; padding: .1rem .4rem; background: #b42318; color: #fff; border-radius: .2rem; }
    /* En pausa, como el punto gris de la referencia. */
    .live-badge.paused { background: #5b6472; }
    .go-live { right: .4rem; }
    .event-description { position: absolute; left: .5rem; bottom: .5rem; padding: .25rem .5rem; background: rgb(0 0 0 / .65); color: #fff; border-radius: .25rem; pointer-events: none; }
    .hidden { visibility: hidden; }
    input[type='range'] { width: 100%; }
    .controls, .toolbar { display: flex; flex-wrap: wrap; gap: 0.25rem; align-items: center; }
    .group { display: inline-flex; flex-wrap: wrap; gap: .2rem; align-items: center; padding-left: .4rem; border-left: 1px solid #c8d2d4; }
    .group-name { font-size: .8rem; opacity: .75; }
    .hint { font-size: .85rem; opacity: .8; }
    button[aria-pressed='true'] { background: #164c44; color: #fff; }
    output { font-variant-numeric: tabular-nums; min-width: 7rem; text-align: center; }
  `,
})
export class PlaybackPanelComponent implements AfterViewInit, OnDestroy {
  private _unlistenWindowResize: (() => void) | null = null;
  private _settingFullscreen = false;
  private readonly _onDocumentFullscreenChange = () => void this._syncShowcaseFullscreen();
  /** Id del reproductor que muestra (lo crea el coordinador si no existe). */
  readonly playbackId = input.required<string>();
  /** En la ventana de la segunda pantalla: sólo el lienzo y la reproducción, sin editar (como la referencia). */
  readonly secondScreen = input(false);
  /** Este reproductor es el de la ventana del Showcase (la presentación en su propia ventana). */
  readonly showcaseWindow = input(false);
  /** Vista previa de un evento (el Explorador): sólo el vídeo y la reproducción, sin editar ni tomar el foco. */
  readonly preview = input(false);
  protected readonly compact = computed(() => this.secondScreen() || this.preview());

  /** Pantalla completa del vídeo de la vista previa (como la referencia). */
  protected togglePreviewFullscreen(): void {
    const stage = this._stage()?.nativeElement;
    if (!stage) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void stage.requestFullscreen?.().catch(() => undefined);
  }
  protected readonly secondScreens = inject(SecondScreenService);

  /** «Abrir Segunda Pantalla» (como la referencia): otra ventana con este lienzo, sincronizada. */
  protected openSecondScreen(): void {
    const playback = this.playback();
    if (playback) void this.secondScreens.open(playback.id);
  }

  private readonly _meta = inject(MetaPlaybackService);
  private readonly _organizer = inject(OrganizerService);
  protected readonly editor = inject(AnnotationEditorService);
  protected readonly session = inject(DrawingSessionService);
  protected readonly showcase = inject(ShowcaseService);
  protected readonly layout = LayoutPosition;
  private readonly _visualizations = inject(VisualizationService);
  private readonly _canvasOptions = inject(CanvasService);
  private readonly _canvasMenu = inject(ContextMenuService);
  /** Ventana «Ajustes de Descripción de Clip» (como la referencia, una sola a la vez). */
  protected readonly clipSettingsOpen = signal(false);

  protected openClipSettings(): void {
    void loadSystemFonts();
    this.clipSettingsOpen.set(true);
    this._canvasOptions.editingClipDescription.set(true);
  }

  protected closeClipSettings(): void {
    this.clipSettingsOpen.set(false);
    this._canvasOptions.editingClipDescription.set(false);
    this._canvasOptions.previewClipDescription(null);
  }
  private readonly _clips = inject(ClipRecorderService);

  /**
   * Menú ≡ del video, con las opciones y el orden de la referencia. Lo que
   * depende del tracking o todavía no está conectado se muestra deshabilitado.
   */
  protected openCanvasMenu(event: MouseEvent): void {
    const canvas = this._canvasOptions;
    const soon = { disabled: true, shortcutLabel: 'próximamente' };
    const menu: ContextMenuElement = {
      id: 'canvas', label: 'Video', children: [
        { id: 'playback', label: 'Reproducción', children: [
          { id: 'play-pause', label: 'Reproducir / Pausar', shortcutLabel: 'Espacio' },
          { id: 'next-element', label: 'Elemento siguiente' },
          { id: 'previous-element', label: 'Elemento anterior' },
          { id: 'fast-rewind', label: 'Retroceso rápido' },
          { id: 'stop', label: 'Detener' },
          { id: 'fast-forward', label: 'Avance rápido' },
          { id: 'decrease-speed', label: 'Reducir velocidad' },
          { id: 'increase-speed', label: 'Aumentar velocidad' },
          { id: 'play-reverse-quarter', label: 'Atrás a 0,25x' },
          { id: 'play-forward-quarter', label: 'Adelante a 0,25x' },
        ] },
        { id: 'seeking', label: 'Desplazamiento', children: [
          { id: 'seek-backward-1-second', label: 'Retroceder 1 segundo' },
          { id: 'seek-backward-5-seconds', label: 'Retroceder 5 segundos' },
          { id: 'seek-backward-15-seconds', label: 'Retroceder 15 segundos' },
          { id: 'seek-backward-1-frame', label: 'Frame anterior' },
          { id: 'seek-forward-1-second', label: 'Avanzar 1 segundo' },
          { id: 'seek-forward-5-seconds', label: 'Avanzar 5 segundos' },
          { id: 'seek-forward-15-seconds', label: 'Avanzar 15 segundos' },
          { id: 'seek-forward-1-frame', label: 'Frame siguiente' },
        ] },
        { id: 'mute-unmute', label: this.muted() ? 'Activar sonido' : 'Silenciar' },
        { id: 'zoom', label: 'Zoom', children: [
          { id: 'zoom-in', label: 'Acercar' },
          { id: 'zoom-out', label: 'Alejar' },
          { id: 'zoom-reset', label: 'Ajustar al lienzo' },
        ] },
        { id: ContextMenuSeparator, label: '' },
        { id: 'anchor-point-visualization', label: 'Mostrar Punto de Anclaje de Visualización', checked: canvas.showAnchorPoint() },
        { id: 'anchor-point-tracking', label: 'Mostrar Punto de Anclaje de Tracking', ...soon },
        { id: ContextMenuSeparator, label: '' },
        { id: 'distance', label: 'Unidad de Distancia', children: [
          { id: 'distance-meters', label: 'Metros', checked: canvas.distanceUnit() === DistanceType.Meters },
          { id: 'distance-yards', label: 'Yardas', checked: canvas.distanceUnit() === DistanceType.Yards },
        ] },
        { id: 'speed', label: 'Unidad de Velocidad', children: [
          { id: 'speed-kmh', label: 'Km/h', checked: canvas.speedUnit() === SpeedType.Kmh },
          { id: 'speed-mph', label: 'Mph', checked: canvas.speedUnit() === SpeedType.Mph },
        ] },
        { id: ContextMenuSeparator, label: '' },
        { id: 'field-tracking-hint', label: 'Mostrar Indicación de Tracking de Campo', ...soon },
        { id: 'player-tracking-hint', label: 'Mostrar Indicación de Tracking de Jugadores', ...soon },
        { id: ContextMenuSeparator, label: '' },
        { id: 'record-clip', label: 'Grabar Clip', shortcutLabel: 'R' },
        { id: 'save-clip', label: 'Guardar Clip', shortcutLabel: 'S' },
        { id: 'record-clip-in-container', label: 'Grabar Clip en la Carpeta Seleccionada', shortcutLabel: 'Ctrl+Mayús+R' },
        { id: 'save-clip-in-container', label: 'Guardar Clip en la Carpeta Seleccionada', shortcutLabel: 'Ctrl+Mayús+S' },
        { id: 'save-clip-settings', label: 'Ajustes de Guardar Clip...', shortcutLabel: 'Ctrl+Alt+Mayús+S' },
        { id: ContextMenuSeparator, label: '' },
        { id: 'clip-description-hint', label: 'Mostrar Descripción del Clip', checked: canvas.showClipDescription() },
        { id: 'clip-description-settings', label: 'Ajustes de Descripción del Clip...' },
        { id: ContextMenuSeparator, label: '' },
        { id: 'performance', label: 'Rendimiento', children: [
          { id: 'hardware-acceleration', label: 'Usar Aceleración por Hardware', checked: canvas.isHardwareAccelerationEnabled('Annotation') },
          { id: 'direct-gpu-rendering', label: 'Usar Renderizado Directo en GPU', checked: canvas.isDirectGpuRenderingEnabled('Annotation') },
        ] },
      ],
    };
    this._canvasMenu.open(event.clientX, event.clientY, menu, (id) => {
      const playback = this.playback();
      if (playback && executePlaybackMenuAction(id, playback, this._canvasController?.engine ?? null)) return;
      switch (id) {
        case 'anchor-point-visualization': return canvas.toggleAnchorPoint();
        case 'distance-meters': return canvas.setDistanceUnit(DistanceType.Meters);
        case 'distance-yards': return canvas.setDistanceUnit(DistanceType.Yards);
        case 'speed-kmh': return canvas.setSpeedUnit(SpeedType.Kmh);
        case 'speed-mph': return canvas.setSpeedUnit(SpeedType.Mph);
        case 'record-clip': return this._clips.startRecording();
        case 'save-clip': return void this._clips.saveClip();
        case 'record-clip-in-container': return this._clips.startRecording(true);
        case 'save-clip-in-container': return void this._clips.saveClip(true);
        case 'save-clip-settings': return void this._clips.setClipSettings();
        case 'clip-description-hint': return canvas.toggleClipDescription();
        case 'clip-description-settings': return this.openClipSettings();
        // Como la referencia, sólo la de este reproductor (se aplica al abrir otra secuencia).
        case 'direct-gpu-rendering': return canvas.setDirectGpuRendering('Annotation', !canvas.isDirectGpuRenderingEnabled('Annotation'));
        // Como la referencia, sólo la de este reproductor (se aplica al abrir otra secuencia).
        case 'hardware-acceleration': return canvas.setHardwareAcceleration('Annotation', !canvas.isHardwareAccelerationEnabled('Annotation'));
      }
    });
  }
  private readonly _coding = inject(CodingService);
  private readonly _dialogs = inject(FileDialogService);
  private readonly _sources = inject(MediaSourceService);
  private readonly _medias = inject(MediaDataPlayerService);
  private readonly _video = viewChild<ElementRef<HTMLVideoElement>>('video');
  private readonly _canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly _stage = viewChild<ElementRef<HTMLElement>>('stage');
  private _selectionSubscription: Subscription | null = null;
  private _sync: MediaElementSync | null = null;
  private _canvasController: PlaybackCanvasController | null = null;
  private _resizeObserver: ResizeObserver | null = null;
  private _attachedMediaId: string | null = null;
  private _imagePath: string | null = null;
  /** Hay WebGL2 y el video se dibuja en el lienzo. */
  protected readonly canvasActive = signal(false);

  protected readonly toolGroups = VisualizationToolGroups;
  protected readonly toolName = toolName;
  protected readonly speeds = SpeedFactorOptions;
  protected readonly error = signal('');
  /** El video no se pudo abrir y se puede intentar convertirlo. */
  protected readonly canConvert = signal(false);
  private readonly _conversions = inject(VideoConversionService);
  private readonly _playbacks = toSignal(this._meta.getPlaybacks$(), { initialValue: [] as Playback[] });
  protected readonly playback = computed(() => this._playbacks().find((v) => v.id === this.playbackId()) ?? null);

  private readonly _playback$ = toObservable(this.playback);
  private readonly _bridge$ = this._playback$.pipe(map((p) => (p ? this._meta.getBridge(p.id) : null)));
  private readonly _workspaceTimeline = toSignal(this._bridge$.pipe(switchMap((b) => b?.workspaceTimeline$ ?? of(null))), { initialValue: null });
  protected readonly showcasePlaylist = toSignal(toObservable(this._workspaceTimeline).pipe(switchMap((target) => {
    const observables = target ? this._organizer.getWorkspaceObservablesByWorkspaceId(target.workspace.id) : null;
    return observables ? observables.renderedElements$.pipe(map((items) => items.filter((item) => isTimelineElement(item) && isVisible(item) && !isDisabled(item)))) : of([]);
  })), { initialValue: [] });
  /** Pausas de la secuencia abierta (el video se congela en ellas). */
  private readonly _pauses = computed(() => {
    const target = this._workspaceTimeline();
    return target ? this.editor.sequencePauses(target) : [];
  });

  protected readonly hasTimeline = computed(() => !!this._workspaceTimeline());
  protected readonly showcaseTitle = computed(() => this._workspaceTimeline()?.timeline.name || 'Presentación');
  protected readonly activeTimelineId = computed(() => this._workspaceTimeline()?.timeline._id ?? null);
  /** Diapositiva, imagen o tablero táctico: su fondo es un dibujo, no hay vídeo que falte (como la referencia). */
  protected readonly drawsOwnBackground = computed(() => {
    const type = this._workspaceTimeline()?.timeline.medias[0]?.type;
    return type === MediaType.Slide || type === MediaType.TacticalBoard;
  });
  protected readonly playing = toSignal(this._from((p) => p.playing$), { initialValue: false });
  protected readonly speed = toSignal(this._from((p) => p.speed$), { initialValue: 1 });
  protected readonly muted = toSignal(this._from((p) => p.mute$), { initialValue: false });
  protected readonly timeText = toSignal(this._from((p) => createTimeCodeText$(p)), { initialValue: '00:00:00' });
  private readonly _state = toSignal(this._from((p) => p.timeCodeState$.pipe(map((s) => ({ time: s.timeCode.timeCount, start: s.timeCodeStartFocus.timeCount, end: s.timeCodeEndFocus.timeCount })))), {
    initialValue: { time: 0, start: 0, end: 0 },
  });
  protected readonly time = computed(() => this._state().time);
  protected readonly startFocus = computed(() => this._state().start);
  protected readonly endFocus = computed(() => this._state().end);
  protected readonly resolutions = ResolutionFactorOptions;
  protected readonly resolution = toSignal(this._from((p) => p.resolutionFactor$), { initialValue: 1 });
  /** Zoom de la cámara del lienzo (1 = el lienzo entero). */
  private readonly _cameraZoom = signal(1);
  private readonly _stageWidth = signal(0);
  /** Píxeles de pantalla por píxel del vídeo, con zoom 1 (como la referencia, `videoToCanvasRatio`). */
  private readonly _videoRatio = computed(() => {
    const width = this._workspaceTimeline()?.timeline.medias[0]?.video.width ?? 0;
    const stage = this._stageWidth();
    return width > 0 && stage > 0 ? stage / width : 1;
  });
  protected readonly videoZoom = computed(() => this._videoRatio() * this._cameraZoom());
  protected readonly zoomLevels = computed(() => zoomPercentageLevels(this._videoRatio(), this._videoRatio() * MaxCameraZoom, this.videoZoom()));

  protected setZoomLevel(value: number): void {
    this._canvasController?.engine.setZoom(value / this._videoRatio());
  }
  protected zoomIn(): void { this._canvasController?.engine.zoomIn(); }
  protected zoomOut(): void { this._canvasController?.engine.zoomOut(); }
  protected resetZoom(): void { this._canvasController?.engine.resetZoom(); }
  protected readonly isListedSpeed = computed(() => this.speeds.some((v) => v.value === this.speed()));
  protected readonly atEnd = computed(() => this.endFocus() > 0 && this.time() >= this.endFocus() - 40);
  protected readonly trackedSelectionCount = computed(() => this.session.selectedItems().filter((item) => item.options?.['trackIds']?.values?.length).length);
  protected readonly controlsAsleep = signal(false);
  protected readonly videoUrl = signal<string | null>(null);
  protected readonly live = inject(LiveCaptureService);
  private readonly _liveClock = inject(LiveClockService);
  /** El medio de la secuencia abierta se está capturando (la propia captura o un clip de ella). */
  private readonly _capturing = computed(() => !!this._workspaceTimeline()?.timeline.medias[0]?.video.isCapturing);
  /** Esta secuencia es la que se graba ahora mismo. */
  private readonly _isLiveTimeline = computed(() => {
    const state = this.live.state();
    return (state === 'recording' || state === 'paused') && this.live.timelineId() === this._workspaceTimeline()?.timeline._id;
  });
  /** Siguiendo el borde en vivo: se muestra la vista previa de la fuente (como en Metrica). */
  /** Secuencia preparada para grabar (fuente abierta, todavía sin grabar): muestra la cámara, como la referencia. */
  private readonly _isPreparedTimeline = computed(() => {
    const id = this.live.preparedTimelineId();
    return !!id && id === this._workspaceTimeline()?.timeline._id && this.live.state() === 'idle'
      && (this.live.sourceState() === 'ready' || this.live.sourceState() === 'waiting');
  });
  protected readonly livePreview = computed(() => (this._isLiveTimeline() && this._liveClock.following()) || this._isPreparedTimeline());
  /** El usuario retrocedió en la captura: puede volver al borde. */
  protected readonly canGoToLive = computed(() => this._isLiveTimeline() && !this._liveClock.following());
  /** Lo que identifica el archivo que se muestra: si no cambia, el `<video>` no se recarga. */
  private readonly _mediaKey = computed(() => {
    const target = this._workspaceTimeline();
    const media = target?.timeline.medias[0];
    return target && media ? `${target.timeline._id}|${media.id}|${media.video.filePath}|${media.video.exists}|${this._capturing()}` : '';
  });
  /**
   * Un archivo que se está capturando se lee como estaba al cargarlo; subir este número lo
   * vuelve a cargar para ver lo grabado después.
   */
  private readonly _liveSnapshot = signal(0);
  /** Archivos capturados en esta sesión: su dirección lleva siempre un número, para no leer una copia vieja. */
  private readonly _capturedPaths = new Set<string>();
  private _liveReloadTimer: ReturnType<typeof setInterval> | null = null;
  protected readonly showcasePresets = computed(() => {
    const ids = this._visualizations.showcaseIds();
    return [...this._visualizations.builtins(), ...this._visualizations.presets()].filter((p) => ids.has(p.id) && !('requiresTracking' in p && p.requiresTracking));
  });
  /** Nombres de los eventos codificados que están sonando ahora. */
  protected readonly eventDescription = computed(() => {
    if (!this._canvasOptions.showCodingEventDescription()) return '';
    const time = this.time();
    const names = this._coding.codeNames();
    return this._coding
      .visibleEvents()
      .filter((event) => event.startTime <= time && time <= event.endTime)
      .map((event) => names.get(event.codeId) ?? '')
      .filter(Boolean)
      .join(' · ');
  });
  protected readonly hint = computed(() => {
    const tool = this.session.tool();
    if (!tool) {
      if (this.session.selectedItems().length === 1 && this.session.selectedItems()[0].innerType === VideoComponentType.Magnifier)
        return 'Arrastra la lupa para moverla · Esquinas celestes: cambiar su tamaño';
      return 'Arrastra para mover · Puntos azules: editar la línea o el polígono';
    }
    if (tool === 'polygon') return 'Clic en cada vértice · Doble clic o "Terminar" para cerrarlo · Escape cancela';
    if (['text', 'image', 'ring', 'halo', 'radar', 'shape3d', 'magnifier'].includes(tool)) return 'Clic para ponerlo o arrastra para darle tamaño · Duración inicial: 5 s';
    if (tool === 'dragger') return 'Arrastra desde el jugador hasta donde debería estar';
    return 'Arrastra para dibujar · Escape cancela el gesto · Duración inicial: 5 s';
  });

  /** Último pedido de presentación ya atendido (los pedidos llegan desde el organizador). */
  private _handledShowcaseRequest = 0;
  private _showcaseTimelineId: string | null = null;
  private _showcaseWasPlaying = false;
  private _showcasePreviousTime = 0;
  private _showcaseControlsTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly _presetThumbnails = inject(VisualizationThumbnailService);
  protected readonly showcaseTarget = computed(() => this._workspaceTimeline());
  private readonly _showcaseWindowService = inject(ShowcaseWindowService);
  private readonly _showcaseClient = inject(ShowcaseWindowClientService);
  private readonly _showcaseListService = inject(ShowcaseListService);
  /** Lista armada aquí (presentación dentro de esta ventana, sin la ventana aparte). */
  private readonly _localShowcaseList = toSignal(this._showcaseListService.list$(toObservable(this._workspaceTimeline)), { initialValue: EmptyShowcaseList });
  /** En la ventana del Showcase la lista llega de la principal. */
  protected readonly showcaseListState = computed(() => (this.showcaseWindow() ? this._showcaseClient.list() : this._localShowcaseList()));
  /** Tres dedos arriba/abajo muestran u ocultan los paneles (como la referencia). */
  protected readonly showcasePanelsVisible = signal(true);
  /** El Showcase empieza a pantalla completa; su botón la quita y la vuelve a poner sin salir. */
  protected readonly showcaseFullscreen = signal(true);
  protected readonly showcaseSides = computed(() => showcaseSidesFor(this.showcase.layoutPosition()));
  protected readonly showcasePresetItems = computed<ShowcasePresetItem[]>(() => {
    const images = this._presetThumbnails.images();
    const drawing = this.session.presetDrawing();
    return this.showcasePresets().map((preset) => ({ id: preset.id, name: preset.name, image: images.get(preset.id) ?? null, selected: drawing === preset.id }));
  });
  /** Aviso del doble toque (±10 s) y de mantener pulsado (4× / atrás). */
  protected readonly seekHint = signal<{ side: ShowcaseSide; label: string } | null>(null);
  protected readonly pressHint = signal<string | null>(null);
  private _seekHintTimer: ReturnType<typeof setTimeout> | null = null;
  private _speedBeforePress: number | null = null;
  private _gestures: ShowcaseGestures | null = null;
  private _gestureListeners: (() => void) | null = null;
  private _autoNextTimer: ReturnType<typeof setTimeout> | null = null;
  private _autoPlayTimer: ReturnType<typeof setTimeout> | null = null;
  private _autoAdvancing = false;

  constructor() {
    // «Reproducir en pantalla completa» desde el organizador: se atiende cuando la secuencia ya está abierta.
    this._handledShowcaseRequest = this.showcase.startRequest();
    effect(() => {
      const request = this.showcase.startRequest();
      const target = this._workspaceTimeline();
      if (request === this._handledShowcaseRequest || !target) return;
      this._handledShowcaseRequest = request;
      if (!untracked(() => this.showcase.active())) void untracked(() => this.toggleShowcase());
    });
    // Una sesión puede recorrer todos los clips visibles del organizador. Conserva los
    // temporales por clip, reproduce cada elemento según la preferencia y avanza al acabar.
    effect(() => {
      const active = this.showcase.active();
      const target = this._workspaceTimeline();
      const playback = this.playback();
      const playing = this.playing();
      const time = this.time();
      const end = this.endFocus();
      const autoAdvance = this.showcase.autoAdvance();
      if (!active || !target || !playback) {
        this._showcaseTimelineId = null;
        this._showcaseWasPlaying = false;
        this._showcasePreviousTime = 0;
        return;
      }
      if (target.timeline._id !== this._showcaseTimelineId) {
        this._showcaseTimelineId = target.timeline._id;
        this._showcaseWasPlaying = false;
        this._showcasePreviousTime = time;
        untracked(() => {
          this.showcase.enterTimeline(target, playback);
          // Como la referencia: el elemento al que se avanzó solo se reproduce 1 s después.
          if (this._autoAdvancing) {
            this._autoAdvancing = false;
            this._clearAutoPlay();
            this._autoPlayTimer = setTimeout(() => {
              this._autoPlayTimer = null;
              if (this.showcase.active() && !playback.isPlaying) playback.play();
            }, ShowcaseAutoAdvanceDelayMs);
          }
        });
      }
      if (playing) {
        if (this._autoNextTimer) untracked(() => this._clearAutoNext());
        if (!this._showcaseWasPlaying) untracked(() => this.showcase.clearForPlayback());
        const pause = crossedShowcasePause(this._showcasePreviousTime, time, this._pauses());
        if (pause && !this.showcase.autoPlayPauses()) {
          untracked(() => {
            playback.pause();
            playback.seekTime(pause.end);
          });
        }
        this._showcaseWasPlaying = true;
      } else if (shouldAutoAdvanceShowcase(active, autoAdvance, this._showcaseWasPlaying, playing, time, end)) {
        this._showcaseWasPlaying = false;
        // Como la referencia: al terminar se espera 1 s antes de pasar al siguiente.
        untracked(() => {
          this._clearAutoNext();
          this._autoNextTimer = setTimeout(() => {
            this._autoNextTimer = null;
            if (!this.showcase.active() || playback.isPlaying) return;
            this._autoAdvancing = true;
            playback.nextElement();
          }, ShowcaseAutoAdvanceDelayMs);
        });
      }
      this._showcasePreviousTime = time;
    });
    effect(() => {
      this.canvasActive();
      const target = this._workspaceTimeline();
      this.session.target.set(target);
      const own = this.session.items();
      if (this.showcase.active() && !this.compact()) {
        this._canvasController?.setAnnotations([...own.map(lockedForShowcase), ...this.showcase.liveItems(target)]);
      } else this._canvasController?.setAnnotations(own);
    });
    // Miniaturas de los presets del Showcase.
    effect(() => {
      if (!this.showcase.active()) return;
      const presets = this.showcasePresets();
      untracked(() => presets.forEach((preset) => this._presetThumbnails.request(preset)));
    });
    effect(() => {
      this._workspaceTimeline();
      this.setDrawingTool(null);
    });
    // Opciones del lienzo.
    effect(() => {
      this.canvasActive();
      this._canvasController?.setShowAnchorPoint(this._canvasOptions.showAnchorPoint());
    });
    effect(() => {
      this.canvasActive();
      const timeline = this._workspaceTimeline()?.timeline;
      // Con la ventana de ajustes abierta se ve siempre, con textos de ejemplo si el clip no tiene (como la vista previa de la referencia).
      const editing = this._canvasOptions.editingClipDescription();
      const settings = this._canvasOptions.showClipDescription() || editing ? this._canvasOptions.clipDescriptionSettings() : null;
      const tags = (timeline?.tags ?? []).join(', ');
      this._canvasController?.setClipDescription(settings, {
        title: timeline?.name || (editing ? 'Título' : ''),
        notes: timeline?.notes || (editing ? 'Notas' : ''),
        tags: tags || (editing ? 'Etiqueta 1, Etiqueta 2, Etiqueta 3' : ''),
      });
    });
    effect(() => {
      this.canvasActive();
      this._canvasController?.setChromaKeyColors(this.session.chromaColors());
    });
    // Al cambiar de timeline se busca la URL del primer media con video.
    // Depende del archivo (no de cada cambio del documento): una captura actualiza su secuencia
    // varias veces por segundo y eso no debe recargar el vídeo.
    effect((onCleanup) => {
      const key = this._mediaKey();
      const livePreview = this.livePreview();
      const snapshot = this._liveSnapshot();
      let cancelled = false;
      onCleanup(() => (cancelled = true));
      untracked(() => {
        this._detach();
        this.error.set('');
        this.canConvert.set(false);
        this.videoUrl.set(null);
        const workspaceTimeline = this._workspaceTimeline();
        const media = workspaceTimeline?.timeline.medias[0];
        // Siguiendo el vivo se ve la vista previa de la fuente: el archivo no se carga.
        if (!key || !workspaceTimeline || !media || livePreview) {
          return;
        }
        const capturing = !!media.video.isCapturing;
        this._sources
          .getMediaUrl(workspaceTimeline.workspace, media)
          .then((url) => {
            if (cancelled) return;
            if (url && capturing) this._capturedPaths.add(url);
            this.videoUrl.set(url && this._capturedPaths.has(url) ? liveSnapshotUrl(url, snapshot) : url);
          })
          .catch((error) => !cancelled && this.error.set(`No se pudo abrir el vídeo: ${error}`));
      });
    });
  }

  /** Vuelve al borde de la captura. */
  protected goToLive(): void {
    this._liveClock.goToLive();
  }

  /**
   * Revisando una captura en curso: si la reproducción llega al final de lo que el `<video>`
   * cargó y ya hay más grabado, se vuelve a cargar el archivo para seguir viendo.
   */
  private _refreshLiveSnapshot(): void {
    const state = this.live.state();
    if (!this._capturing() || this.livePreview() || (state !== 'recording' && state !== 'paused')) return;
    const element = this._video()?.nativeElement;
    const playback = this.playback();
    if (!element || !playback || !Number.isFinite(element.duration)) return;
    if (shouldReloadLiveSnapshot(playback.time, element.duration * 1000, this.live.elapsed())) this._liveSnapshot.update((n) => n + 1);
  }

  ngAfterViewInit(): void {
    // La ventana del Showcase se abre con su barra de título (como la referencia); el botón la pone a pantalla completa.
    if (this.showcaseWindow()) this.showcaseFullscreen.set(false);
    this._setupCanvas();
    this._setupShowcaseGestures();
    this._liveReloadTimer = setInterval(() => this._refreshLiveSnapshot(), 500);
    document.addEventListener('fullscreenchange', this._onDocumentFullscreenChange);
    try {
      void getCurrentWindow().onResized(() => void this._syncShowcaseFullscreen())
        .then((unlisten) => { this._unlistenWindowResize = unlisten; })
        .catch(() => undefined);
    } catch { /* Fuera de Tauri no hay evento de ventana. */ }
  }

  ngOnDestroy(): void {
    document.removeEventListener('fullscreenchange', this._onDocumentFullscreenChange);
    if (this._liveReloadTimer) clearInterval(this._liveReloadTimer);
    if (this._showcaseControlsTimer) clearTimeout(this._showcaseControlsTimer);
    this._clearAutoNext();
    this._clearAutoPlay();
    if (this._seekHintTimer) clearTimeout(this._seekHintTimer);
    this._gestureListeners?.();
    this._gestures?.dispose();
    this._unlistenWindowResize?.();
    if (this.showcase.active() && !this.preview()) {
      void this.showcase.stop();
      void setWindowFullscreen(false);
    }
    this._detach();
    this._selectionSubscription?.unsubscribe();
    this._resizeObserver?.disconnect();
    this._canvasController?.tearDown();
    this._canvasController = null;
    if (!this.preview()) this.session.attach(null, null);
  }

  /** Botón de pantalla completa del Showcase: la quita o la pone sin salir de la presentación. */
  protected async toggleShowcaseFullscreen(): Promise<void> {
    const next = !this.showcaseFullscreen();
    this._settingFullscreen = true;
    try {
      this.showcaseFullscreen.set(next);
      await setWindowFullscreen(next);
    } finally { this._settingFullscreen = false; }
  }

  /** Papelera del Showcase: borra la capa temporal del clip y suelta el preset elegido. */
  protected clearShowcaseAnnotations(): void {
    this.showcase.clearCurrentAnnotations();
    this.session.presetDrawing.set(null);
    this.session.setTool(null);
    this.session.select([]);
  }

  private _clearAutoNext(): void {
    if (this._autoNextTimer) clearTimeout(this._autoNextTimer);
    this._autoNextTimer = null;
  }

  private _clearAutoPlay(): void {
    if (this._autoPlayTimer) clearTimeout(this._autoPlayTimer);
    this._autoPlayTimer = null;
  }

  /** Gestos táctiles del Showcase sobre el video (solo en Modo Táctil, como la referencia). */
  private _setupShowcaseGestures(): void {
    const stage = this._stage()?.nativeElement;
    if (!stage || this.compact()) return;
    const gestures = new ShowcaseGestures({
      enabled: () => this.showcase.active() && this.showcase.touchMode() && !this.compact() && !this.session.tool() && !this.session.presetDrawing(),
      bounds: () => {
        const rect = stage.getBoundingClientRect();
        return { left: rect.left, width: rect.width };
      },
      togglePlay: () => {
        // Tocar un dibujo lo elige; no reproduce.
        if (this.session.selection().length) return;
        this.playback()?.togglePlay();
      },
      seekBy: (ms, side) => {
        const playback = this.playback();
        if (!playback) return;
        playback.seekTime(Math.min(this.endFocus(), Math.max(this.startFocus(), this.time() + ms)));
        this._showSeekHint(side, ms > 0 ? '+10 s' : '−10 s');
      },
      pressStart: (side) => {
        const playback = this.playback();
        if (!playback) return;
        this._speedBeforePress = this.speed();
        if (side === 'right') {
          playback.setSpeedFactor(4);
          if (!playback.isPlaying) playback.play();
          this.pressHint.set('▶▶ 4×');
        } else {
          playback.playReverse();
          this.pressHint.set('◀◀');
        }
      },
      pressEnd: (side) => {
        const playback = this.playback();
        this.pressHint.set(null);
        if (!playback) return;
        playback.setSpeedFactor(this._speedBeforePress ?? 1);
        this._speedBeforePress = null;
        // Como la referencia: después de ir hacia atrás sigue hacia adelante.
        if (side === 'left') playback.play();
      },
      zoomIn: () => this.zoomIn(),
      zoomOut: () => this.zoomOut(),
      setPanelsVisible: (visible) => this.showcasePanelsVisible.set(visible),
    });
    const down = (event: PointerEvent) => gestures.down(event);
    const move = (event: PointerEvent) => gestures.move(event);
    const up = (event: PointerEvent) => gestures.up(event);
    const cancel = (event: PointerEvent) => gestures.cancel(event);
    stage.addEventListener('pointerdown', down);
    stage.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    this._gestures = gestures;
    this._gestureListeners = () => {
      stage.removeEventListener('pointerdown', down);
      stage.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
    };
  }

  private _showSeekHint(side: ShowcaseSide, label: string): void {
    if (this._seekHintTimer) clearTimeout(this._seekHintTimer);
    this.seekHint.set(null);
    queueMicrotask(() => this.seekHint.set({ side, label }));
    this._seekHintTimer = setTimeout(() => this.seekHint.set(null), 650);
  }

  protected replayShowcase(): void {
    const playback = this.playback();
    if (!playback) return;
    playback.seekTime(this.startFocus());
    if (!playback.isPlaying) playback.togglePlay();
  }

  /** Abrir un clip de la lista: en la ventana del Showcase lo pide a la principal, que tiene el proyecto. */
  protected openShowcaseClip(id: string): void {
    if (this.showcaseWindow()) return this._showcaseClient.send({ type: 'open', id });
    const target = this._workspaceTimeline();
    const playback = this.playback();
    if (target && playback) void this._showcaseListService.open(target, id, playback.type);
  }

  protected showcaseEnterFolder(id: string): void {
    if (this.showcaseWindow()) return this._showcaseClient.send({ type: 'enter', id });
    const target = this._workspaceTimeline();
    if (target) this._showcaseListService.enter(target.workspace.id, id);
  }

  protected showcaseUp(): void {
    if (this.showcaseWindow()) return this._showcaseClient.send({ type: 'up' });
    const target = this._workspaceTimeline();
    if (target) this._showcaseListService.up(target.workspace.id);
  }

  protected wakeShowcaseControls(): void {
    if (!this.showcase.active() || this.showcase.touchMode()) return;
    this.controlsAsleep.set(false);
    if (this._showcaseControlsTimer) clearTimeout(this._showcaseControlsTimer);
    this._showcaseControlsTimer = setTimeout(() => this.controlsAsleep.set(true), 3000);
  }

  /** El video ya sabe su duración: empieza a seguir al reproductor. */
  protected attach(): void {
    const playback = this.playback();
    const element = this._video()?.nativeElement;
    if (!playback || !element) {
      return;
    }
    this._detach();
    const media = this._workspaceTimeline()?.timeline.medias[0];
    this._sync = new MediaElementSync(playback, element, { fromTime: media?.video.fromTime ?? 0, pauses: () => this._pauses(), alwaysMuted: this.secondScreen() });
    if (media) {
      this._attachedMediaId = media.id;
      this._canvasController?.setMediaElement(media.id, element);
    }
    this._watchVideoFrames(element);
  }

  /**
   * En pausa el lienzo sólo se redibuja cuando cambia el tiempo; si el cuadro del video llega
   * después (al abrir una ventana nueva, como la del Showcase, o tras un salto), quedaría en
   * negro hasta reproducir. Se redibuja cuando el video ya tiene el cuadro listo.
   */
  private _watchVideoFrames(element: HTMLVideoElement): void {
    const redraw = () => {
      if (this.playing()) return;
      this._canvasController?.engine.render();
      // El primer cuadro puede presentarse un instante después de «loadeddata».
      const withFrames = element as HTMLVideoElement & { requestVideoFrameCallback?: (callback: () => void) => number };
      withFrames.requestVideoFrameCallback?.(() => this._canvasController?.engine.render());
    };
    element.addEventListener('loadeddata', redraw);
    element.addEventListener('seeked', redraw);
    if (element.readyState >= 2) redraw();
    this._unwatchVideoFrames = () => {
      element.removeEventListener('loadeddata', redraw);
      element.removeEventListener('seeked', redraw);
    };
  }

  /** La imagen se elige al tomar la herramienta; sin imagen se vuelve a seleccionar. */
  protected async setDrawingTool(tool: DrawingTool | null): Promise<void> {
    if (tool === 'image') {
      const path = await this._dialogs.showOpenDialog('Elegir imagen', [{ name: 'Imágenes', extensions: ImageExtensions }]);
      if (!path) {
        this.session.setTool(null);
        return;
      }
      this._imagePath = path;
    }
    this.session.setTool(tool);
  }

  protected finishPolygon(): void {
    this._canvasController?.finishPolygon();
  }

  protected cancelDrawing(): void {
    this._canvasController?.cancelDrawing();
  }

  protected cancelColorPick(): void {
    this.session.cancelColorPick();
  }

  protected async toggleShowcase(): Promise<void> {
    // En la ventana del Showcase, salir es cerrarla.
    if (this.showcaseWindow()) {
      try { await getCurrentWindow().close(); } catch { /* Fuera de Tauri no hay ventana que cerrar. */ }
      return;
    }
    const target = this._workspaceTimeline();
    if (!target) return;
    const playback = this.playback();
    if (!this.showcase.active() && this._showcaseWindowService.available && playback && !this.compact()) {
      await this._showcaseWindowService.open(playback.id);
      return;
    }
    this._settingFullscreen = true;
    try {
      if (this.showcase.active()) {
        await this.showcase.stop();
        await setWindowFullscreen(false);
      } else {
        await setWindowFullscreen(true);
        this.showcaseFullscreen.set(true);
        this.showcasePanelsVisible.set(true);
        this.setDrawingTool(null);
        this.showcase.start(target, this.playback());
      }
    } finally { this._settingFullscreen = false; }
  }

  private async _syncShowcaseFullscreen(): Promise<void> {
    if (!this.showcase.active() || this._settingFullscreen) return;
    if (this.showcaseWindow()) {
      let windowFullscreen = Boolean(document.fullscreenElement);
      try { windowFullscreen ||= await getCurrentWindow().isFullscreen(); }
      catch { /* En navegador se usa document.fullscreenElement. */ }
      this.showcaseFullscreen.set(windowFullscreen);
      return;
    }
    let fullscreen = Boolean(document.fullscreenElement);
    try { fullscreen ||= await getCurrentWindow().isFullscreen(); }
    catch { /* En navegador se usa document.fullscreenElement. */ }
    // Salir de pantalla completa por fuera (Esc, F11) cierra el Showcase; con su botón, no.
    if (!fullscreen && this.showcaseFullscreen() && this.showcase.active() && !this._settingFullscreen) await this.showcase.stop();
  }

  protected insertPreset(presetId: string): void {
    const target = this._workspaceTimeline();
    if (!target) return;
    const tool = this._visualizations.drawingToolFor(presetId);
    if (tool) {
      // Como la referencia: volver a pulsar el preset elegido lo suelta.
      if (this.showcase.active() && this.session.presetDrawing() === presetId) {
        this.session.presetDrawing.set(null);
        this.session.setTool(null);
        return;
      }
      this.session.startPresetDrawing(presetId, tool);
      return;
    }
    this._placePreset(presetId, target, null);
  }

  /** Pone el preset: en Showcase en la capa temporal; si no, en el proyecto. */
  private _placePreset(presetId: string, target: NonNullable<ReturnType<typeof this._workspaceTimeline>>, at: { x: number; y: number } | null): void {
    const time = this.session.currentTime();
    const aspect = this.session.aspect();
    if (this.showcase.active()) {
      void this._visualizations.buildPresetInteractive(presetId, target, time, aspect, at).then((documents) => {
        if (!documents.length) return;
        this.showcase.saveLive(target, documents);
        this.session.select(documents.filter((item) => !item.parentId).map((item) => item._id));
      }).catch((error: unknown) => this.act(() => { throw error; }));
      return;
    }
    void this._visualizations.insertPresetInteractive(presetId, target, time, aspect, at).then((ids) => {
      if (ids.length) this.session.select(ids);
    }).catch((error: unknown) => this.act(() => { throw error; }));
  }

  /** Se puede soltar una visualización del catálogo sobre el video. */
  protected onDragOver(event: DragEvent): void {
    if (this._canvasController && event.dataTransfer?.types.includes(PresetDragMime)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    }
  }

  /** Inserta la visualización soltada en ese punto del video, en el tiempo actual. */
  protected onDrop(event: DragEvent): void {
    const id = event.dataTransfer?.getData(PresetDragMime);
    const target = this._workspaceTimeline();
    const controller = this._canvasController;
    if (!id || !target || !controller) return;
    event.preventDefault();
    const tool = this._visualizations.drawingToolFor(id);
    if (tool) {
      this.session.startPresetDrawing(id, tool);
      return;
    }
    const point = controller.input.worldPoint(event.clientX, event.clientY);
    this._placePreset(id, target, point ? { x: point.x, y: point.y } : null);
  }

  /** Atajos sobre el lienzo: Supr, Ctrl+C/V/D, Enter (terminar polígono) y Escape. */
  protected onStageKey(event: KeyboardEvent): void {
    if (event.target !== this._canvas()?.nativeElement) return;
    const ctrl = event.ctrlKey || event.metaKey;
    const run = (action: () => unknown) => {
      event.preventDefault();
      event.stopPropagation();
      this.act(action);
    };
    if (this.showcase.active() && !this.compact()) {
      const target = this._workspaceTimeline();
      if ((event.key === 'Delete' || event.key === 'Backspace') && target) run(() => this.showcase.removeLive(target, this.session.selection()));
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') run(() => this.session.remove());
    else if (ctrl && event.key.toLowerCase() === 'c') run(() => this.session.copy());
    else if (ctrl && event.key.toLowerCase() === 'v') run(() => this.pasteSelection());
    else if (ctrl && event.key.toLowerCase() === 'd') run(() => this.duplicateSelection());
    else if (event.key === 'Enter' && this.session.polygonPoints() > 0) run(() => this.finishPolygon());
    else if (event.key === 'Escape' && (this.session.polygonPoints() > 0 || this.session.pickingColor())) run(() => (this.session.pickingColor() ? this.cancelColorPick() : this.cancelDrawing()));
  }

  /** Atajos de sala: funcionan aunque el foco esté sobre los controles y no sólo sobre el canvas. */
  @HostListener('document:keydown', ['$event'])
  protected onShowcaseKey(event: KeyboardEvent): void {
    if (!this.showcase.active() || this.compact()) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    let action: (() => void) | null = null;
    if (event.key === 'Escape' && !this.session.polygonPoints() && !this.session.pickingColor()) {
      // En la ventana del Showcase Esc sólo sale de pantalla completa.
      action = this.showcaseWindow() ? (this.showcaseFullscreen() ? () => void this.toggleShowcaseFullscreen() : null) : () => void this.toggleShowcase();
    }
    else if (event.key === 'ArrowLeft') action = () => this.playback()?.previousElement();
    else if (event.key === 'ArrowRight') action = () => this.playback()?.nextElement();
    else if (event.key === '+' || event.key === '=') action = () => this.zoomIn();
    else if (event.key === '-' || event.key === '_') action = () => this.zoomOut();
    else if (event.key === '0') action = () => this.resetZoom();
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action();
  }

  /** Pegar o duplicar durante una presentación también produce contenido efímero. */
  protected pasteSelection(): void {
    this.session.paste();
  }

  protected duplicateSelection(): void {
    this.session.duplicate();
  }

  /** Ejecuta una acción y muestra el error si falla. */
  protected act(action: () => unknown): void {
    try {
      action();
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected onVideoError(): void {
    this.error.set('El vídeo no se puede reproducir (formato no soportado o archivo movido).');
    this.canConvert.set(!!this._workspaceTimeline()?.timeline.medias[0]?.video.filePath);
  }

  /** Conversión en curso del video de esta secuencia (si hay). */
  protected readonly conversion = computed(() => {
    const target = this._workspaceTimeline();
    const media = target?.timeline.medias[0];
    return target && media?.video.filePath ? this._conversions.find(getAbsolutePath(target.workspace, media.video)) : null;
  });

  /** Convierte el video que no se pudo abrir y lo vuelve a cargar. */
  protected async convertVideo(): Promise<void> {
    const target = this._workspaceTimeline();
    if (!target) return;
    this.canConvert.set(false);
    this.error.set('');
    try {
      const path = await this._conversions.convertTimelineVideo(target);
      if (this._workspaceTimeline()?.timeline._id === target.timeline._id) this.videoUrl.set(await this._sources.getFileUrl(path));
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
      this.canConvert.set(true);
    }
  }

  protected cancelConversion(): void {
    const target = this._workspaceTimeline();
    const media = target?.timeline.medias[0];
    if (target && media) void this._conversions.cancel(getAbsolutePath(target.workspace, media.video));
  }

  /** Arrastrar la barra: mientras se arrastra es "seeking" y al soltar sigue. */
  protected scrub(event: Event, seeking: boolean): void {
    const value = Number((event.target as HTMLInputElement).value);
    this.playback()?.seekTime(value, seeking);
  }

  protected focus(): void {
    if (this.preview()) return;
    const playback = this.playback();
    if (playback) {
      this._meta.focusPlaybackById(playback.id);
    }
  }

  private _unwatchVideoFrames: (() => void) | null = null;

  private _detach(): void {
    this._unwatchVideoFrames?.();
    this._unwatchVideoFrames = null;
    this._sync?.dispose();
    this._sync = null;
    if (this._attachedMediaId) {
      this._canvasController?.setMediaElement(this._attachedMediaId, null);
      this._attachedMediaId = null;
    }
  }

  /** Crea el motor de dibujo; si no hay WebGL2 (o está apagada la aceleración) queda el `<video>` directo. */
  private _setupCanvas(): void {
    const playback = this.playback();
    const bridge = playback ? this._meta.getBridge(playback.id) : null;
    const canvas = this._canvas()?.nativeElement;
    const stage = this._stage()?.nativeElement;
    if (!playback || !bridge || !canvas || !stage) {
      return;
    }
    const isCoding = playback.type === PlaybackKind.Coding;
    if (!this._canvasOptions.isHardwareAccelerationEnabled(isCoding ? 'Coding' : 'Annotation')) {
      return;
    }
    const canvasType = isCoding ? RenderingCanvasType.Coding : RenderingCanvasType.Annotation;
    const controller: PlaybackCanvasController = new PlaybackCanvasController(playback, bridge, this._medias, {
      canvasType,
      directGpuRendering: this._canvasOptions.isDirectGpuRenderingEnabled(isCoding ? 'Coding' : 'Annotation'),
      allowEdition: !this.preview(),
      newAnnotation: (tool) => {
        const target = this._workspaceTimeline();
        const presetId = this.session.presetDrawing();
        if (target && presetId) return this._visualizations.drawingSource(presetId, target, playback.time, controller.engine.getAspectRatio());
        const extra = tool === 'image' && this._imagePath ? { sprite: { path: this._imagePath } } : {};
        return target ? this.editor.create(target, tool, playback.time, controller.engine.getAspectRatio(), false, extra) : null;
      },
      saveAnnotation: (document) => {
        const target = this._workspaceTimeline();
        if (target && document.timelineId === target.timeline._id && document.workspaceId === target.workspace.id) {
          // Lo que va colgado de una visualización dibujada (ej. el texto de la distancia).
          const companions = this.session.presetDrawing() ? this._visualizations.takeDrawingCompanions(document._id) : [];
          const created = [document, ...companions];
          if (this.showcase.active() && !this.compact()) this.showcase.saveLive(target, created);
          else this.editor.save(target, created);
        }
      },
      duplicateAnnotation: (id, dx, dy) => {
        const target = this._workspaceTimeline();
        // Como la referencia, la selección sigue en el original.
        // En Showcase no se copia nada al proyecto.
        if (target && !(this.showcase.active() && !this.compact())) this.editor.duplicateAt(target, [id], dx, dy);
      },
      onPolygonChange: (points) => this.session.polygonPoints.set(points),
      onDrawingFinished: () => {
        this.session.tool.set(null);
        this.session.presetDrawing.set(null);
      },
      resolveFileUrl: (path) => this._sources.getFileUrl(path),
      getUnits: () => ({ speedUnit: this._canvasOptions.speedUnit(), distanceUnit: this._canvasOptions.distanceUnit() }),
    });
    const size = stage.getBoundingClientRect();
    this._stageWidth.set(size.width);
    controller.engine.on('zoom', () => this._cameraZoom.set(controller.engine.getCamera2dZoom()));
    canvas.width = Math.max(1, Math.round(size.width));
    canvas.height = Math.max(1, Math.round(size.height));
    let ok = false;
    try {
      ok = controller.setup(canvas);
    } catch (error) {
      console.warn('No se pudo iniciar WebGL; se muestra el vídeo directo', error);
    }
    if (!ok) {
      controller.tearDown();
      return;
    }
    this._canvasController = controller;
    // La vista previa no toca la sesión de dibujo del reproductor principal.
    if (!this.preview()) {
      this.session.attach(controller, playback);
      this._selectionSubscription = controller.input.selection$.subscribe((ids) => this.session.selection.set(ids));
    }
    this.canvasActive.set(true);
    const element = this._video()?.nativeElement;
    const media = this._workspaceTimeline()?.timeline.medias[0];
    if (element && media && this._sync) {
      this._attachedMediaId = media.id;
      controller.setMediaElement(media.id, element);
    }
    this._resizeObserver = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      this._stageWidth.set(width);
      canvas.width = Math.max(1, Math.round(width));
      canvas.height = Math.max(1, Math.round(height));
      controller.resize(width, height);
    });
    this._resizeObserver.observe(stage);
  }

  private _from<T>(select: (p: Playback) => Observable<T>): Observable<T> {
    return this._playback$.pipe(switchMap((p) => (p ? select(p) : EMPTY)));
  }
}
