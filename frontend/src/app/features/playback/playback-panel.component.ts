import { MessageComponent } from '../../shared/ui/message.component';
import { MaxCameraZoom } from '../../core/services/rendering/camera.utils';
import { ResolutionFactorOptions, zoomPercentageLevels } from '../../core/utils/zoom-levels.utils';
import { SecondScreenService } from '../../core/services/second-screen/second-screen.service';
import { MediaType } from '../../core/models/database/media.model';
import { ClipDescriptionSettingsComponent } from './clip-description-settings.component';
import { loadSystemFonts } from '../../core/services/rendering/text/system-fonts';
import { ClipRecorderService } from '../../core/services/recording/clip-recorder.service';
import { ContextMenuSeparator, ContextMenuService, type ContextMenuElement } from '../../core/services/context-menu.service';
import { ActionPopupType } from '../../core/models/blocking-popup/blocking-popup.model';
import { BlockingPopupService } from '../../core/services/blocking-popup.service';
import { PlaybackShortcutAction } from '../../core/models/shortcuts/shortcut-actions.model';
import { DistanceType, SpeedType } from '../../core/models/units.model';
import { AfterViewInit, Component, computed, effect, ElementRef, HostListener, inject, input, OnDestroy, signal, untracked, viewChild } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { EMPTY, map, Observable, of, switchMap, Subscription } from 'rxjs';
import { CanvasService } from '../../core/services/canvas.service';
import { AutomatedTrackingDataService, TrackRoleNames, type FollowSummary, type TrackRole } from '../../core/services/automated-tracking-data.service';
import { StatusBarService } from '../../core/services/status-bar.service';
import { FieldTrackingService, fieldCalibrationTimestamp, type FieldEditStart, type FieldSample } from '../../core/services/field-tracking.service';
import { FieldCalibrationController } from '../../core/services/rendering/annotations/field-calibration.controller';
import { footballLandmarkPlan, FootballLandmarks, type FootballLandmark } from '../../core/services/rendering/binary-data/local-field-calibration.model';
import { CodingService } from '../../core/services/coding/coding.service';
import { FileDialogService } from '../../core/services/file-dialog.service';
import { MediaDataPlayerService } from '../../core/services/media-data-player.service';
import { VideoComponentType } from '../../core/models/rendering/video-component-type.model';
import { PlaybackKind, type WorkspaceTimeline } from '../../core/services/organizer/organizer-bridges';
import { MediaElementSync } from '../../core/services/playback/media-element-sync.class';
import { MediaSourceService } from '../../core/services/playback/media-source.service';
import { MetaPlaybackService } from '../../core/services/playback/meta-playback.service';
import type { Playback } from '../../core/services/playback/playback.class';
import { SpeedFactorOptions } from '../../core/services/playback/playback.model';
import { createTimeCodeText$, formatTimeCodeText, splitFrame } from '../../core/services/playback/playback.utils';
import { AnnotationEditorService, DrawingTool } from '../../core/services/rendering/annotation-editor.service';
import { DrawingSessionService } from '../../core/services/rendering/drawing-session.service';
import { linksPlayers, toggleTrack, trackIdsOf } from '../../core/services/rendering/element-settings/track-list';
import { PlaybackCanvasController, type PlayerPick } from '../../core/services/rendering/playback-canvas.controller';
import { canvasDisplayScale, canvasPixelSize } from '../../core/services/rendering/display-scale';
import { RenderingCanvasType } from '../../core/services/rendering/rendering.model';
import { ShowcaseService } from '../../core/services/showcase.service';
import { VisualizationService } from '../../core/services/visualization.service';
import { DrawingDockComponent } from './drawing-dock.component';
import { StudioState } from '../../core/services/studio-state';
import { isTauri } from '@tauri-apps/api/core';
import { DrawingTrayService } from '../../core/services/rendering/drawing-tray.service';
import { DrawingGesturesComponent } from './drawing-gestures.component';
import { IconComponent } from '../../shared/ui/icon.component';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { PresetDragMime } from '../visualizations/visualization-panel.component';
import { VideoConversionService } from '../../core/services/export/video-conversion.service';
import { getAbsolutePath } from '../../core/utils/workspace.utils';
import { LiveCaptureService } from '../../core/services/capture/live-capture.service';
import { LiveClockService } from '../../core/services/capture/live-clock.service';
import { liveSnapshotUrl, shouldReloadLiveSnapshot } from './live-snapshot.utils';
import { LayoutPosition } from '../../core/models/showcase.model';
import { mediaTimeAt, timelineTimeAt, type SequencePause } from '../../core/services/playback/pauses';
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
import { TimelineTracksService } from '../../core/services/timeline-tracks.service';
import { NotificationsCenterService } from '../../core/services/notifications-center.service';
import { NotificationType } from '../../core/components/notifications-center/notification-center.model';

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
  imports: [DrawingDockComponent, DrawingGesturesComponent, IconComponent, FormsModule, ClipDescriptionSettingsComponent, ShowcaseOrganizerComponent, ShowcaseControlsComponent, MessageComponent],
  template: `
    @if (playback(); as p) {
      <section class="playback" [class.second-screen]="secondScreen()" [class.preview]="preview()" [class.showcase]="showcase.active()" [class.touch]="showcase.active() && showcase.touchMode()"
        [class.showcase-left]="showcase.active() && showcase.layoutPosition() === layout.Left"
        [class.showcase-right]="showcase.active() && showcase.layoutPosition() === layout.Right"
        [class.showcase-both]="showcase.active() && showcase.layoutPosition() === layout.Both"
        [class.showcase-hidden]="showcase.active() && showcase.layoutPosition() === layout.Hidden"
        [class.showcase-controls-asleep]="showcase.active() && playing() && !showcase.touchMode() && controlsAsleep()"
        [class.panels-off]="showcase.active() && !showcasePanelsVisible()"
        [class.player-full]="playerFull()" [class.player-idle]="playerFull() && playing() && controlsAsleep()" [class.player-clean]="playerFull() && playerClean()"
        (pointermove)="wakeShowcaseControls()" (pointerdown)="wakeShowcaseControls()" (focusin)="focus(); wakeShowcaseControls()">
        @if (showcase.active() && !compact() && !showcaseWindow()) {
          <button type="button" class="showcase-exit" title="Salir de Showcase · Esc" aria-label="Salir de Showcase" (click)="toggleShowcase()">✕</button>
        }
        <div class="stage-box">
        <div #stage class="stage" (pointerdown)="noteTouch($event)" (keydown)="onStageKey($event)" (contextmenu)="openCanvasMenu($event)" (dragover)="onDragOver($event)" (drop)="onDrop($event)">
          <canvas #canvas [class.hidden]="!canvasActive()" aria-label="Lienzo de vídeo"
            aria-description="Rueda para zoom. Arrastra con espacio para desplazar. Doble clic para encuadrar. Supr, Ctrl+C, Ctrl+V y Ctrl+D para editar dibujos."></canvas>
          @if (canvasActive() && hasTimeline() && !compact() && !showcase.active() && !resting() && !fieldTracking.manualEdit()) {
            <tb-drawing-gestures (place)="placeArmed($event)" (failed)="act(() => fail($event))" />
            <tb-drawing-dock [hint]="hint()" (choose)="setDrawingTool($event)" (insert)="placeVisualization($event)" (failed)="act(() => fail($event))" (contextmenu)="$event.preventDefault(); $event.stopPropagation()">
              <button type="button" [disabled]="!session.selection().length" (click)="act(() => session.remove())" title="Supr">Eliminar</button>
              <button type="button" [disabled]="!session.selection().length" (click)="act(() => duplicateSelection())" title="Ctrl+D">Duplicar</button>
              <button type="button" [disabled]="!session.selection().length" (click)="act(() => session.copy())" title="Ctrl+C">Copiar</button>
              <button type="button" [disabled]="!editor.clipboardSize()" (click)="act(() => pasteSelection())" title="Ctrl+V">Pegar</button>
              <button type="button" [disabled]="!session.canGroup()" (click)="act(() => session.group())">Agrupar</button>
              <button type="button" [disabled]="!session.canUngroup()" (click)="act(() => session.ungroup())">Desagrupar</button>
              <button type="button" (click)="toggleShowcase()">Presentar</button>
              <button type="button" class="wide" aria-haspopup="menu" title="También con clic derecho sobre el vídeo" (click)="openCanvasMenu($event)">Opciones del vídeo…</button>
            </tb-drawing-dock>
            @if (session.polygonPoints() || session.pickingColor() || linking()) {
              <div class="instructions">
              @if (session.polygonPoints() > 0) {
                <button [disabled]="session.polygonPoints() < 3" (click)="finishPolygon()">Terminar polígono ({{ session.polygonPoints() }} puntos)</button>
                <button (click)="cancelDrawing()">Cancelar</button>
              }
              @if (linking(); as link) {
                <span role="status">{{ link.count === 0 ? 'Haz clic en los jugadores que quieres unir' : link.count === 1 ? '1 jugador · Haz clic en el siguiente' : link.count + ' jugadores unidos' }}</span>
                <button type="button" title="Intro o Esc" (click)="session.playerPickId.set(null)">Listo</button>
              }
              @if (session.pickingColor()) {
                <span role="status">Haz clic sobre el color a recortar…</span>
                <button (click)="cancelColorPick()">Cancelar</button>
              }
              </div>
            }
          }
          @if (playerFull()) {
            <div class="player-name"><svg viewBox="0 0 74 98" aria-hidden="true"><use href="#tobby-mark"/></svg><b>Tobby</b><span [title]="presentationName()">{{ presentationName() }}</span></div>
            <button type="button" class="player-exit" title="Salir de pantalla completa · Esc" aria-label="Salir de pantalla completa" (click)="togglePlayerFullscreen()"><tb-icon name="reduce"/></button>
          }
          @if (videoUrl()) {
            <video #video [src]="videoUrl()" crossorigin="anonymous" preload="auto" [class.source]="canvasActive()"
              (loadedmetadata)="attach()" (error)="onVideoError()"></video>
          } @else if (!canvasActive() && !livePreview() && !resting()) {
            <div class="empty">{{ hasTimeline() ? 'Secuencia sin vídeo' : 'Sin secuencia abierta' }}</div>
          }
          @if (resting()) {
            <div class="away" role="status">
              <tb-icon name="present"/>
              <strong>Presentando en otra ventana</strong>
              <span>Aquí el vídeo descansa para que la presentación vaya fluida.</span>
              <div>
                <button type="button" class="go" (click)="toggleShowcase()">Ir a la presentación</button>
                <button type="button" title="El vídeo se reproduce en las dos ventanas: puede ir más lento" (click)="watchHere.set(true)">Ver también aquí</button>
                <button type="button" (click)="endPresentation()">Terminar</button>
              </div>
            </div>
          }
          @if (canvasActive() && !videoUrl() && !livePreview() && !drawsOwnBackground() && !resting()) {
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
          @if (fieldTracking.manualEdit(); as edit) {
            <aside class="field-calibration-editor" aria-label="Calibración manual de cancha" (pointerdown)="$event.stopPropagation()" (contextmenu)="$event.stopPropagation()">
              <strong>Calibración manual</strong>
              <span class="field-help">Elige una referencia y márcala en el video. Cuatro puntos muestran una vista previa; seis puntos distribuidos permiten confirmar.</span>
              <label>Referencia
                <select [ngModel]="fieldCalibration.selected()" (ngModelChange)="selectFieldLandmark($event)">
                  <option [ngValue]="null">Selecciona un punto…</option>
                  @for (landmark of fieldLandmarks; track landmark.id) {
                    <option [ngValue]="landmark.id">{{ landmark.label }}</option>
                  }
                </select>
              </label>
              @if (fieldPlanDimensions(); as dimensions) {
                <svg class="field-plan" [attr.viewBox]="'-2 -2 ' + (dimensions.length + 4) + ' ' + (dimensions.width + 4)" role="img" aria-label="Plano de referencias de la cancha">
                  <rect x="0" y="0" [attr.width]="dimensions.length" [attr.height]="dimensions.width" />
                  <line [attr.x1]="dimensions.length / 2" y1="0" [attr.x2]="dimensions.length / 2" [attr.y2]="dimensions.width" />
                  <circle [attr.cx]="dimensions.length / 2" [attr.cy]="dimensions.width / 2" r="9.15" />
                  <rect x="0" [attr.y]="(dimensions.width - 40.32) / 2" width="16.5" height="40.32" />
                  <rect x="0" [attr.y]="(dimensions.width - 18.32) / 2" width="5.5" height="18.32" />
                  <rect [attr.x]="dimensions.length - 16.5" [attr.y]="(dimensions.width - 40.32) / 2" width="16.5" height="40.32" />
                  <rect [attr.x]="dimensions.length - 5.5" [attr.y]="(dimensions.width - 18.32) / 2" width="5.5" height="18.32" />
                  @for (point of fieldPlanPoints(); track point.id) {
                    <circle class="field-plan-point" [class.marked]="fieldCalibration.points().has(point.id)" [class.selected]="fieldCalibration.selected() === point.id"
                      [attr.cx]="point.x" [attr.cy]="point.y" r="1.25" tabindex="0" (click)="fieldCalibration.select(point.id)" />
                  }
                </svg>
              }
              <div class="field-actions">
                <button type="button" [disabled]="!fieldCalibration.selected() || fieldPicking()" (click)="pickFieldPoint()">{{ fieldPicking() ? 'Haz clic en el video…' : 'Marcar en video' }}</button>
                <button type="button" [disabled]="!fieldCalibration.selected()" (click)="removeFieldPoint()">Quitar punto</button>
                <button type="button" (click)="fieldCalibration.rotate180()">Girar 180°</button>
              </div>
              <div class="field-count" [class.ready]="fieldCalibration.canConfirm()">{{ fieldCalibration.count() }} puntos · {{ fieldCalibration.canConfirm() ? 'listo para confirmar' : fieldCalibration.canPreview() ? 'vista previa disponible' : 'faltan puntos' }}</div>
              <div class="field-points">
                @for (point of fieldCalibration.manualPoints(); track point.landmark) {
                  <button type="button" [class.selected]="fieldCalibration.selected() === point.landmark" (click)="fieldCalibration.select(point.landmark)">
                    {{ fieldLabel(point.landmark) }} · {{ point.x.toFixed(0) }}, {{ point.y.toFixed(0) }}
                  </button>
                }
              </div>
              @if (fieldCalibrationMessage()) { <span class="field-message" role="status">{{ fieldCalibrationMessage() }}</span> }
              <div class="field-actions field-confirm">
                <button type="button" [disabled]="!fieldCalibration.canPreview() || fieldSaving()" (click)="saveFieldCalibration()">{{ fieldSaving() ? 'Guardando…' : fieldCalibration.canConfirm() ? 'Confirmar ancla' : 'Guardar vista previa' }}</button>
                <button type="button" (click)="closeFieldCalibration()">Cerrar</button>
              </div>
            </aside>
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
                <app-showcase-controls [clipName]="presentationName()" [endText]="endText()" [muted]="muted()" (toggleMute)="p.toggleMute()" [start]="startFocus()" [end]="endFocus()" [time]="time()" [timeText]="timeText()" [speed]="speed()" [playing]="playing()"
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
          [style.--done.%]="100 * (time() - startFocus()) / Math.max(1, endFocus() - startFocus())" [disabled]="!hasTimeline()" (input)="scrub($event, true)" (change)="scrub($event, false)">
        <div class="controls">
          <div class="clock">
            @if (!preview()) {
              <button tbButton="icon" class="frame" title="Fotograma anterior" aria-label="Frame anterior" (click)="p.seekBackward1Frame()"><tb-icon name="frameBack"/></button>
            }
            <output aria-label="Tiempo" [title]="'Minutos y segundos; en pequeño, el fotograma (' + clock().frame + ')'">{{ clock().time }}<small>{{ clock().frame }}</small></output>
            @if (!preview()) {
              <button tbButton="icon" class="frame" title="Fotograma siguiente" aria-label="Frame siguiente" (click)="p.seekForward1Frame()"><tb-icon name="frameForward"/></button>
            }
            <span class="end" [title]="'Final del clip: ' + clockEnd().time + ', fotograma ' + clockEnd().frame">/&ensp;{{ clockEnd().time }}</span>
          </div>
          <div class="transport">
            <button tbButton="icon" class="solid" aria-label="Elemento anterior" title="Elemento anterior" [disabled]="!hasTimeline()" (click)="p.previousElement()"><tb-icon name="prev"/></button>
            @if (!preview()) {
              <button tbButton="icon" class="skip" title="Retroceder 5 segundos" aria-label="Retroceder 5 segundos" (click)="p.seekBackward5Seconds()"><tb-icon name="back5"/><b aria-hidden="true">5</b></button>
            }
            <button tbButton="icon" class="play solid" [title]="playing() ? 'Pausar' : 'Reproducir'" [attr.aria-label]="playing() ? 'Pausar' : 'Reproducir'" (click)="p.togglePlay()"><tb-icon [name]="playing() ? 'pause' : 'play'"/></button>
            @if (showcase.active() && atEnd()) {
              <button tbButton="icon" aria-label="Repetir elemento" title="Repetir" (click)="replayShowcase()">↻</button>
            }
            @if (!preview()) {
              <button tbButton="icon" class="skip" title="Avanzar 5 segundos" aria-label="Avanzar 5 segundos" (click)="p.seekForward5Seconds()"><tb-icon name="forward5"/><b aria-hidden="true">5</b></button>
            }
            <button tbButton="icon" class="solid" aria-label="Elemento siguiente" title="Elemento siguiente" [disabled]="!hasTimeline()" (click)="p.nextElement()"><tb-icon name="next"/></button>
          </div>
          <div class="extras">
            @if (!secondScreen()) {
              <button tbButton="icon" [title]="muted() ? 'Activar sonido' : 'Silenciar'" [attr.aria-label]="muted() ? 'Activar sonido' : 'Silenciar'" (click)="p.toggleMute()"><tb-icon [name]="muted() ? 'muted' : 'speaker'"/></button>
            }
            <select aria-label="Velocidad" title="Velocidad" [ngModel]="speed()" (ngModelChange)="p.setSpeedFactor(+$event)">
              @for (option of speeds; track option.value) { <option [ngValue]="option.value">{{ option.label }}</option> }
              @if (!isListedSpeed()) { <option [ngValue]="speed()">{{ speed() }}x</option> }
            </select>
            @if (canvasActive() && !preview()) {
              <!-- Como la referencia: zoom del vídeo respecto de su tamaño real. -->
              <select aria-label="Zoom" title="Zoom: porcentaje del tamaño real del vídeo" [ngModel]="videoZoom()" (ngModelChange)="setZoomLevel(+$event)" [disabled]="!hasTimeline()">
                @for (level of zoomLevels(); track level.id) { <option [ngValue]="level.value" [disabled]="level.invalid">{{ level.label }}</option> }
              </select>
            }
            @if (!preview()) {
              <button tbButton="icon" title="Más controles" aria-label="Más controles de reproducción" aria-haspopup="menu" (click)="openTransportMenu($event)"><tb-icon name="dots"/></button>
            }
            @if (playerFull()) {
              @let cleanLabel = playerClean() ? 'Mostrar las herramientas' : 'Ver solo el vídeo';
              <button tbButton="icon" [title]="cleanLabel" [attr.aria-label]="cleanLabel" [attr.aria-pressed]="playerClean()" (click)="toggleClean()"><tb-icon [name]="playerClean() ? 'hidden' : 'eye'"/></button>
              @if (studio.enabled()) {
                <button tbButton="icon" title="Propiedades y catálogo" aria-label="Propiedades y catálogo" [attr.aria-expanded]="studio.inspector()" (click)="togglePlayerTools()"><tb-icon name="sidebar"/></button>
              }
            } @else if (preview() || (!compact() && !showcase.active())) {
              <button tbButton="icon" title="Pantalla completa" aria-label="Pantalla completa" [disabled]="!hasTimeline()" (click)="preview() ? togglePreviewFullscreen() : togglePlayerFullscreen()"><tb-icon name="expand"/></button>
            }
          </div>
        </div>
        }
        <tb-message [text]="error()" [closable]="true" (closed)="error.set('')"/>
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
    .stage-box { position: relative; }
    .instructions {position:absolute;bottom:12px;left:50%;transform:translateX(-50%);z-index:5;padding:6px;max-width:calc(100% - 64px);background:#0f1014f5;color:white;border:1px solid #ffffff4d;border-radius:10px}
    .stage[data-gesture] canvas {cursor:crosshair!important}
    .stage:is([data-gesture=eraser],[data-gesture=laser]) canvas {cursor:none!important}
    .draw-actions,.colors,.quick label {display:flex;align-items:center;gap:4px}
    .draw-actions {flex-wrap:wrap;border-bottom:1px solid #555;padding-block:6px}
    .colors button,.colors input {width:24px;height:24px;border-radius:50%;border:2px solid #333;cursor:pointer;padding:0}
    .colors button[aria-pressed=true] {outline:1px solid white}
    .quick label {font-size:12px;margin-top:8px}
    .quick label input {min-width:0;flex:1}
    .playback { display: grid; gap: 0.5rem; position: relative; }
    /*
     * Siempre 16:9: los dibujos se guardan en unidades del lienzo y el video se
     * centra en él, así que si cambiara la proporción quedarían corridos. Con
     * "max-height" y "width: 100%" el navegador ignora "aspect-ratio": el
     * límite de alto se aplica achicando el ancho.
     */
    .stage { position: relative; width: min(100%, calc(50vh * 16 / 9)); aspect-ratio: 16 / 9; margin-inline: auto; background: #000; isolation: isolate; }
    /* El <video> que alimenta al lienzo tiene que componerse: oculto (visibility) o tapado por
       algo opaco, el navegador elige sus cuadros a menor ritmo y se perdían 15–36 % (medido
       2026-12-01; así, 0 %). Debajo del lienzo, mínimo y casi transparente para que no se vea
       por los bordes con el zoom alejado. El lienzo no debe tener fondo opaco. */
    video.source { z-index: -1; width: 2px; height: 2px; opacity: .01; pointer-events: none; }
    .showcase { --mint:#63edb0; --glass:rgb(16 19 24 / 94%); --rim:#ffffff26; position:fixed; inset:0; z-index:1100; display:flex; flex-direction:column; color:white; overflow:hidden; background:#050608 }
    .showcase .stage-box { flex:1; min-height:0; container-type:size; display:grid; grid-template:100% / 100%; place-items:center }
    .showcase .stage { width:min(100cqw,177.7778cqh) }
    .showcase-exit { position:absolute; top:10px; right:12px; z-index:12; width:34px; height:34px; background:var(--glass); color:white; border:1px solid var(--rim); border-radius:10px; cursor:pointer }
    .showcase-dock { position:absolute; inset:14px 16px 16px; z-index:10; display:grid; grid-template-rows:minmax(0,1fr) auto; gap:12px; pointer-events:none }
    .showcase-both .showcase-dock:not(.dock-right) { right:50.5% }
    .showcase-both .dock-right { left:50.5% }
    .dock-organizer { min-height:0; justify-self:start }
    .showcase-exit ~ .dock-right .dock-organizer { padding-top:40px }
    .dock-right .dock-organizer { justify-self:end }
    .dock-controls { width:min(100%,780px); justify-self:center; min-width:0 }
    .showcase-controls-asleep .showcase-dock:not(:hover,:focus-within) { visibility:hidden }
    @media(max-width:720px) { .showcase-dock { inset:6px; gap:6px } }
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
    .showcase-controls-asleep .showcase-dock:not(:hover,:focus-within), .showcase-controls-asleep .showcase-exit:not(:focus-visible) { opacity:0; pointer-events:none }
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
    .event-description { position: absolute; right: .5rem; bottom: .5rem; padding: .25rem .5rem; background: rgb(0 0 0 / .65); color: #fff; border-radius: .25rem; pointer-events: none; }
    .field-calibration-editor { position: absolute; z-index: 8; right: .5rem; top: .5rem; width: min(21rem, calc(100% - 1rem)); max-height: calc(100% - 1rem); overflow: auto; box-sizing: border-box; display: grid; gap: 10px; padding: 14px 14px 0; color: var(--ink, #f1f4f8); background: var(--surface, #191c22); border: 1px solid var(--edge, #343a44); border-radius: 10px; box-shadow: 0 12px 32px rgb(0 0 0 / .45); font-size: 13px; color-scheme: dark; }
    .field-calibration-editor strong { font-size: 15px; font-weight: 600; }
    .field-calibration-editor label { display: grid; gap: 4px; }
    .field-calibration-editor :is(button, select) { min-width: 0; min-height: 32px; padding: 4px 10px; border: 1px solid var(--edge, #343a44); border-radius: 7px; background: var(--raised, #23272f); color: inherit; font: inherit; cursor: pointer; }
    .field-calibration-editor select { width: 100%; }
    .field-calibration-editor button:enabled:hover { background: var(--hover, #2d323c); }
    .field-calibration-editor button:disabled { opacity: .45; cursor: default; }
    .field-plan { width: 100%; max-height: 10rem; background: #174f32; border-radius: 7px; }
    .field-plan rect, .field-plan line, .field-plan > circle:not(.field-plan-point) { fill: none; stroke: #d9eee2; stroke-width: .35; }
    .field-plan-point { fill: #fff; stroke: #08150f; stroke-width: .25; cursor: pointer; }
    .field-plan-point.marked { fill: #22dc7a; }
    .field-plan-point.selected { fill: #ffd43b; stroke: #fff; stroke-width: .7; }
    .field-help, .field-count { color: var(--muted, #adb6c5); line-height: 1.4; }
    .field-count.ready { color: var(--mint, #63edb0); }
    .field-message { color: #ffd76a; line-height: 1.4; }
    .field-actions { display: flex; flex-wrap: wrap; gap: 6px; }
    .field-points { display: grid; grid-auto-rows: max-content; gap: 2px; max-height: 9rem; overflow: auto; }
    .field-calibration-editor .field-points button { min-height: 28px; border-color: transparent; background: none; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .field-calibration-editor .field-points button.selected { background: var(--selected, #244639); }
    /* Confirmar y cerrar quedan siempre a la vista aunque el resto no entre. */
    .field-confirm { position: sticky; bottom: 0; padding: 10px 0 14px; border-top: 1px solid var(--edge, #343a44); background: inherit; }
    .field-calibration-editor .field-confirm button:first-child { border-color: transparent; background: var(--mint, #63edb0); color: var(--on-mint, #06291a); font-weight: 600; }
    .hidden { visibility: hidden; }
    input[type='range'] { width: 100%; }
    /* Reloj a la izquierda, reproducción en el centro y lo demás a la derecha. */
    .controls { display: flex; flex-wrap: wrap; justify-content: center; gap: .25rem .5rem; align-items: center; }
    .clock, .transport, .extras { display: flex; align-items: center; }
    .clock, .extras { flex: 1 1 0; min-width: max-content; }
    .extras { justify-content: flex-end; }
    .clock output { font-variant-numeric: tabular-nums; font-weight: 600; }
    .clock output small { margin-left: .4em; font-size: .72em; font-weight: 500; opacity: .6; }
    .clock .end { opacity: .7; font-variant-numeric: tabular-nums; }
    .solid ::ng-deep svg { fill: currentColor; }
    .skip { position: relative; }
    .skip b { position: absolute; inset: 6% 0 0; display: grid; place-items: center; font: 700 9px/1 system-ui, sans-serif; pointer-events: none; }
    .extras select { appearance: none; field-sizing: content; padding: .3em .45em; border: 0; border-radius: 6px; background: transparent; color: inherit; font: inherit; text-align: center; cursor: pointer; }
    button[aria-pressed='true'] { background: #164c44; color: #fff; }
    output { font-variant-numeric: tabular-nums; min-width: 7rem; text-align: center; }
  `,
})
export class PlaybackPanelComponent implements AfterViewInit, OnDestroy {
  private _unlistenWindowResize: (() => void) | null = null;
  private _settingFullscreen = false;
  protected readonly studio = inject(StudioState);
  protected readonly playerFull = signal(false);
  private ownsFullscreen = false;
  private readonly _onDocumentFullscreenChange = () => {
    if (this.playerFull() && !isTauri() && !document.fullscreenElement) this.restorePlayer();
    void this._syncShowcaseFullscreen();
  };

  /** Sólo el vídeo y sus controles: sin barra de dibujo, título ni panel. */
  protected readonly playerClean = signal(false);
  private _lastTouchX = 0;
  /** Sólo cuenta lo que se toca en el vídeo, no los botones que flotan encima. */
  protected noteTouch(event: PointerEvent): void { if (event.target instanceof HTMLCanvasElement) this._lastTouchX = event.clientX; }
  private _toolsBeforeClean = false;
  private _shownSelection = '';

  protected toggleClean(): void {
    const clean = !this.playerClean();
    this.playerClean.set(clean);
    if (clean) this._toolsBeforeClean = this.studio.inspector();
    this.studio.inspector.set(!clean && this._toolsBeforeClean);
  }

  /** Abre Propiedades al elegir otro dibujo; si se cierran, no vuelven con el mismo. */
  private _followSelection(selection: string): void {
    if (selection === this._shownSelection) return;
    this._shownSelection = selection;
    // A mano alzada cada trazo queda elegido: ahí el panel sólo estorbaría.
    if (!selection || this.studio.inspector() || this.playerClean() || this.tray.brush()) return;
    // El panel ocupa como mucho 410 px: si caería sobre lo que se acaba de tocar, va al otro lado.
    this.studio.toolsLeft.set(this._lastTouchX > innerWidth - 440);
    this.studio.reveal('inspector');
  }

  protected togglePlayerTools(): void {
    this.playerClean.set(false);
    if (this.studio.inspector()) this.studio.inspector.set(false);
    else this.studio.reveal(this.session.selection().length ? 'inspector' : 'presets');
  }

  private restorePlayer(): void {
    this.playerFull.set(false);
    this.playerClean.set(false);
    this._shownSelection = '';
    this._lastTouchX = 0;
    this.studio.toolsLeft.set(false);
    this.studio.leavePlayer();
    this.ownsFullscreen = false;
    this.controlsAsleep.set(false);
    if (this._showcaseControlsTimer) clearTimeout(this._showcaseControlsTimer);
  }

  protected async togglePlayerFullscreen(): Promise<void> {
    if (this._settingFullscreen || this.compact() || this.showcase.active()) return;
    this._settingFullscreen = true;
    try {
      if (this.playerFull()) {
        if (this.ownsFullscreen) await setWindowFullscreen(false);
        this.restorePlayer();
        return;
      }
      const native = isTauri() ? getCurrentWindow() : null;
      const alreadyFull = native ? await native.isFullscreen() : !!document.fullscreenElement;
      if (!alreadyFull) {
        if (native) await native.setFullscreen(true);
        else await document.documentElement.requestFullscreen();
      }
      if (this.destroyedPlayer) {
        if (!alreadyFull) await setWindowFullscreen(false);
        return;
      }
      this.ownsFullscreen = !alreadyFull;
      if (this.studio.enabled()) this.studio.enterPlayer();
      this.playerFull.set(true);
      this.wakeShowcaseControls();
    } catch (error) {
      this.error.set('No se pudo cambiar la pantalla completa: ' + String(error));
    } finally { this._settingFullscreen = false; }
  }
  private destroyedPlayer = false;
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

  /** Lo que se usa menos al reproducir, fuera de la fila de controles. */
  protected openTransportMenu(event: MouseEvent): void {
    const playback = this.playback();
    if (!playback) return;
    const { left, top } = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this._canvasMenu.open(left, top - 4, { id: 'transport', label: '', children: [
      // En pantalla completa la barra lleva lo esencial; el resto está aquí.
      ...(this.playerFull() ? [
        { id: 'previous', label: 'Elemento anterior' },
        { id: 'next', label: 'Elemento siguiente' },
        { id: 'zoom', label: 'Zoom', children: this.zoomLevels().map(level => ({ id: `zoom-${level.value}`, label: level.label, checked: level.value === this.videoZoom(), disabled: level.invalid })) },
        { id: ContextMenuSeparator, label: '' },
      ] : []),
      { id: 'reverse', label: 'Reproducir hacia atrás' },
      { id: 'speed-down', label: 'Más despacio', shortcut: PlaybackShortcutAction.DecreaseSpeed },
      { id: 'speed-up', label: 'Más deprisa', shortcut: PlaybackShortcutAction.IncreaseSpeed },
      { id: ContextMenuSeparator, label: '' },
      { id: 'resolution', label: 'Resolución en pantalla', children: this.resolutions.map(({ label, value }) => ({ id: `resolution-${value}`, label: value === 1 ? 'Completa' : label, checked: value === this.resolution() })) },
      ...(!this.compact() && this.secondScreens.available ? [{ id: 'second-screen', label: 'Abrir Segunda Pantalla', checked: this.secondScreens.playbackId() === playback.id }] : []),
    ] }, (id) => {
      if (id === 'reverse') playback.playReverse();
      else if (id === 'previous') playback.previousElement();
      else if (id === 'next') playback.nextElement();
      else if (id.startsWith('zoom-')) this.setZoomLevel(Number(id.slice(5)));
      else if (id === 'speed-down' || id === 'speed-up') playback.increaseDecreaseSpeed(id === 'speed-up');
      else if (id === 'second-screen') this.openSecondScreen();
      else if (id.startsWith('resolution-')) playback.setResolutionFactor(Number(id.slice(11)));
    });
  }

  private readonly _meta = inject(MetaPlaybackService);
  private readonly _organizer = inject(OrganizerService);
  protected readonly editor = inject(AnnotationEditorService);
  protected readonly tray = inject(DrawingTrayService);
  protected readonly session = inject(DrawingSessionService);
  private readonly _statusBar = inject(StatusBarService);
  private readonly _notifications = inject(NotificationsCenterService);
  protected readonly showcase = inject(ShowcaseService);
  protected readonly layout = LayoutPosition;
  private readonly _visualizations = inject(VisualizationService);
  private readonly _canvasOptions = inject(CanvasService);
  private readonly _tracks = inject(TimelineTracksService);
  /** Tracking de clip completo: cajas de los jugadores sobre el video. */
  private readonly _playerTracking = inject(AutomatedTrackingDataService);
  protected readonly fieldTracking = inject(FieldTrackingService);
  protected readonly fieldCalibration = new FieldCalibrationController();
  protected readonly fieldLandmarks = FootballLandmarks;
  protected readonly fieldPlanDimensions = computed(() => {
    const edit = this.fieldTracking.manualEdit();
    const media = edit?.target.timeline.medias[0];
    const file = this.fieldTracking.result(media?.id);
    return file ? { length: file.fieldLengthM, width: file.fieldWidthM } : null;
  });
  protected readonly fieldPlanPoints = computed(() => {
    const dimensions = this.fieldPlanDimensions();
    return dimensions ? footballLandmarkPlan(dimensions.length, dimensions.width) : [];
  });
  protected readonly fieldPicking = signal(false);
  protected readonly fieldSaving = signal(false);
  protected readonly fieldCalibrationMessage = signal('');
  private readonly _canvasMenu = inject(ContextMenuService);
  private readonly _popups = inject(BlockingPopupService);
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
  /** Tracking de Jugadores en el menú del video: iniciar o detener, y mover un jugador del dibujo al clic. */
  private _followMenu(anchoring: AnnotationDocument | null, event: MouseEvent): ContextMenuElement[] {
    const mediaId = this._workspaceTimeline()?.timeline.medias[0]?.id;
    if (this._playerTracking.isFollowing(mediaId)) return [{ id: 'player-follow-stop', label: 'Detener tracking de jugadores' }];
    if (!anchoring) return [];
    const ids = trackIdsOf(anchoring).map(Number);
    const uv = this._canvasController?.videoUvAt(event.clientX, event.clientY) ?? null;
    const move = uv && ids.length
      ? [{ id: 'player-follow-move', label: 'Mover jugador aquí', children: ids.map((id) => ({ id: `player-follow-move-${id}`, label: this._playerTracking.playerName(mediaId, id) ?? `Jugador ${id}` })) }]
      : [];
    this._pendingMove = uv;
    return [
      { id: 'player-follow-start', label: 'Iniciar Tracking Automático de Jugadores', disabled: !ids.length },
      ...move,
    ];
  }
  private _pendingMove: [number, number] | null = null;

  protected openCanvasMenu(event: MouseEvent): void {
    // Clic derecho sobre la caja de un jugador del tracking: su menú de corrección.
    const anchoring = this._anchoring();
    const trackId = this._playerTracking.showHint() || this.session.playerPickId() ? (this._canvasController?.playerTrackAt(event.clientX, event.clientY) ?? null) : null;
    if (trackId !== null) {
      event.preventDefault();
      this.openPlayerTrackMenu(trackId, event);
      return;
    }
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
        { id: 'player-tracking-hint', label: 'Mostrar Indicación de Tracking de Jugadores', checked: this._playerTracking.showHint() },
        { id: 'player-tracking-segment', label: 'Procesar tracking de jugadores: tramo aquí (±10 s)', disabled: !this._workspaceTimeline() || this._playerTracking.isRunning(this._workspaceTimeline()?.timeline.medias[0]?.id) },
        ...(anchoring ? [{ id: 'pick-player', label: this.session.playerPickId() ? 'Cancelar elección de jugador' : 'Vincular jugador en el vídeo' }] : []),
        ...this._followMenu(anchoring, event),
        { id: ContextMenuSeparator, label: '' },
        { id: 'record-clip', label: 'Grabar Clip', shortcutLabel: 'R' },
        { id: 'save-clip', label: 'Guardar Clip', shortcutLabel: 'S' },
        { id: 'record-clip-in-container', label: 'Grabar Clip en la Carpeta Seleccionada', shortcutLabel: 'Ctrl+Mayús+R' },
        { id: 'save-clip-in-container', label: 'Guardar Clip en la Carpeta Seleccionada', shortcutLabel: 'Ctrl+Mayús+S' },
        { id: 'save-clip-settings', label: 'Ajustes de Guardar Clip...', shortcutLabel: 'Ctrl+Alt+Mayús+S' },
        { id: ContextMenuSeparator, label: '' },
        { id: 'clip-description-hint', label: 'Mostrar Descripción del Clip', checked: canvas.showClipDescription() },
        { id: 'clip-description-settings', label: 'Descripción del clip…' },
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
      if (id.startsWith('player-follow-move-') && this._pendingMove) return this._movePlayer(Number(id.slice('player-follow-move-'.length)), this._pendingMove);
      switch (id) {
        case 'anchor-point-visualization': return canvas.toggleAnchorPoint();
        case 'pick-player': return anchoring ? this.session.togglePlayerPick(anchoring._id) : undefined;
        case 'player-tracking-hint': return this._playerTracking.toggleHint();
        case 'player-follow-start': return anchoring ? this._startFollow(anchoring) : undefined;
        case 'player-follow-stop': {
          const target = this._workspaceTimeline();
          return target ? void this._playerTracking.cancelFollow(target) : undefined;
        }
        case 'player-tracking-segment': {
          const target = this._workspaceTimeline();
          const seconds = this._video()?.nativeElement.currentTime;
          if (target && seconds !== undefined) void this._playerTracking.startSegment(target, seconds).catch((error) => this._failed('No se pudo iniciar el tramo', error));
          return;
        }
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

  /**
   * Corrección del tracking de clip completo (como la página del prototipo): rol,
   * nombre o dorsal, partir en este cuadro, unir con otro número, confirmar una
   * unión dudosa, borrar y deshacer. Cada cambio se guarda en el resultado.
   */
  /**
   * Dibujo al que se pueden anclar jugadores con un clic (como `isManualEnabled` de la
   * referencia): uno solo elegido, con «Tracking de Jugadores» marcado, sin reproducir y
   * con tracking en el video.
   */
  private readonly _anchoring = computed(() => {
    const ids = this.session.selection();
    if (ids.length !== 1 || this.playing() || this.preview()) return null;
    const item = this.session.items().find((v) => v._id === ids[0]);
    if (!item?.options?.['isTracking']?.checked) return null;
    const mediaId = this._workspaceTimeline()?.timeline.medias[0]?.id;
    // Sin tracking de clip completo también: un clic donde no hay caja crea al jugador.
    return mediaId && !this._playerTracking.isFollowing(mediaId) && !this._playerTracking.isRunning(mediaId) ? item : null;
  });

  /** Se están eligiendo, uno tras otro, los jugadores que une un dibujo. */
  protected readonly linking = computed(() => {
    const id = this.session.playerPickId();
    const items = this.session.items();
    const item = id ? items.find((v) => v._id === id) : null;
    return item && linksPlayers(items, item) ? { count: new Set(trackIdsOf(item)).size } : null;
  });

  private _onPlayerPick(itemId: string, pick: PlayerPick): void {
    if (this.session.playerPickId() !== itemId) return;
    // Lo que une a varios sigue esperando al siguiente hasta «Listo», Intro o Escape.
    if (!this.linking()) this.session.playerPickId.set(null);
    else if (!('trackId' in pick) && this.session.playerPickBoxesOnly() && this._playerTracking.result(this._workspaceTimeline()?.timeline.medias[0]?.id)) {
      this._statusBar.setMessage(FollowStatusId, 'Ahí no hay un jugador detectado: haz clic dentro de un recuadro');
      return;
    }
    if ('trackId' in pick) {
      this._anchorPlayer(itemId, pick.trackId);
      return;
    }
    const target = this._workspaceTimeline();
    const seconds = this._video()?.nativeElement.currentTime;
    if (!target || seconds === undefined) return;
    this._statusBar.setMessage(FollowStatusId, 'Buscando al jugador en este cuadro…');
    void this._playerTracking.addPlayerAt(target, seconds, pick.u, pick.v)
      .then(({ id, detected }) => {
        const item = this.session.items().find((v) => v._id === itemId);
        if (item) this.editor.setTrackIds(target, itemId, [...trackIdsOf(item), String(id)]);
        this._extendDrawing(target, itemId, seconds);
        this._statusBar.setMessage(FollowStatusId, detected
          ? `Jugador ${id} agregado`
          : `Jugador ${id} agregado sin detectarlo: ajústalo con clic derecho → «Mover jugador ${id} aquí»`);
      })
      .catch((error) => this._failed('No se pudo crear el jugador', error));
  }

  /** Como la referencia: si ese momento queda fuera del dibujo, el dibujo se alarga hasta ahí. */
  private _extendDrawing(target: WorkspaceTimeline, itemId: string, mediaSeconds: number): void {
    const item = this.session.items().find((v) => v._id === itemId);
    if (!item) return;
    const ms = timelineTimeAt(mediaSeconds * 1000 - (target.timeline.medias[0]?.video.fromTime ?? 0), this._pauses());
    if (ms >= item.startTime && ms <= item.endTime) return;
    this.editor.updateInterval(target, itemId, Math.min(item.startTime, ms), Math.max(item.endTime, ms));
  }

  /** Inicia el tracking automático de los jugadores del dibujo desde el cuadro actual. */
  private _startFollow(item: AnnotationDocument): void {
    const target = this._workspaceTimeline();
    const seconds = this._video()?.nativeElement.currentTime;
    if (!target || seconds === undefined) return;
    this.playback()?.pause();
    void this._playerTracking.startFollow(target, trackIdsOf(item).map(Number), seconds, item._id)
      .then(({ skipped }) => this._statusBar.setMessage(FollowStatusId, `Siguiendo jugadores… (cualquier clic o tecla lo detiene)${skipped.length ? ` · sin caja en este cuadro: ${skipped.join(', ')}` : ''}`))
      .catch((error) => this._failed('No se pudo iniciar el tracking de jugadores', error));
  }

  /** Mueve a un jugador del dibujo al punto del clic derecho (corrige antes de seguir otra vez). */
  private _movePlayer(trackId: number, uv: [number, number]): void {
    const target = this._workspaceTimeline();
    const seconds = this._video()?.nativeElement.currentTime;
    if (!target || seconds === undefined) return;
    void this._playerTracking.movePlayerTo(target, trackId, seconds, uv[0], uv[1])
      .then((detected) => this._statusBar.setMessage(FollowStatusId, detected ? `Jugador ${trackId} movido` : `Jugador ${trackId} movido (no se detectó a nadie ahí: caja aproximada)`))
      .catch((error) => this._failed('No se pudo mover el jugador', error));
  }
  private _failed(title: string, error: unknown): void {
    this._notifications.addNotification({ type: NotificationType.Error, title, description: [error instanceof Error ? error.message : String(error)] });
  }

  private _anchorPlayer(itemId: string, trackId: number): void {
    const target = this._workspaceTimeline();
    const item = this.session.items().find((v) => v._id === itemId);
    if (!target || !item) return;
    this.editor.setTrackIds(target, itemId, toggleTrack(trackIdsOf(item), String(trackId)));
  }

  private openPlayerTrackMenu(trackId: number, event: MouseEvent): void {
    const target = this._workspaceTimeline();
    const media = target?.timeline.medias[0];
    const tracking = this._playerTracking;
    const track = tracking.track(media?.id, trackId);
    if (!target || !media || !track) return;
    tracking.select(trackId);
    this._canvasController?.refreshPlayerTracks();
    const seconds = this._video()?.nativeElement.currentTime ?? 0;
    const title = track.name ? `Jugador ${trackId} · ${track.name}` : `Jugador ${trackId}`;
    const roles: TrackRole[] = ['team0', 'team1', 'referee', 'other'];
    const menu: ContextMenuElement = {
      id: 'player-track', label: title, children: [
        { id: 'title', label: title, disabled: true },
        { id: ContextMenuSeparator, label: '' },
        ...roles.map((role) => ({ id: `role:${role}`, label: TrackRoleNames[role], checked: track.role === role })),
        { id: ContextMenuSeparator, label: '' },
        { id: 'rename', label: 'Nombre o dorsal…' },
        { id: 'split', label: 'Partir aquí (desde este cuadro es otro jugador)' },
        { id: 'merge', label: 'Unir con otro número…' },
        ...(tracking.hasReviewNear(media.id, trackId, seconds) ? [{ id: 'review-ok', label: 'La unión dudosa está bien' }] : []),
        { id: ContextMenuSeparator, label: '' },
        { id: 'delete', label: 'Borrar este jugador' },
        { id: 'undo', label: 'Deshacer la última corrección', disabled: !tracking.canUndo(media.id) },
      ],
    };
    const done = (promise: Promise<unknown>) => promise
      .catch((error) => this._failed('No se pudo corregir al jugador', error))
      .finally(() => this._canvasController?.refreshPlayerTracks());
    this._canvasMenu.open(event.clientX, event.clientY, menu, (id) => {
      if (id.startsWith('role:')) return void done(tracking.setRole(target, trackId, id.slice(5) as TrackRole));
      switch (id) {
        case 'rename':
          return void this._popups.askText(`Nombre o dorsal del jugador ${trackId}`, track.name ?? '', { optional: true })
            .then((name) => name === null ? undefined : done(tracking.rename(target, trackId, name)));
        case 'split':
          return void done(tracking.split(target, trackId, seconds).then((created) => tracking.select(created)));
        case 'merge':
          return void this._popups.askText(`Unir al jugador ${trackId} con otro número`, '', { action: 'Unir', hint: '¿Con qué número? El otro número desaparece.' })
            .then((answer) => answer && Number.isInteger(Number(answer)) ? done(tracking.merge(target, trackId, Number(answer))) : undefined);
        case 'review-ok': return void done(tracking.confirmReview(target, trackId, seconds));
        case 'delete':
          return void this._popups.showActionPopup(ActionPopupType.ConfirmDeleteElement, { title: `Borrar al jugador ${trackId}`,
            descriptions: ['Se puede deshacer con «Deshacer la última corrección».'],
            buttons: [{ id: 'cancel', label: 'Cancelar', isDefault: true }, { id: 'ok', label: 'Borrar' }] })
            .then(({ actionType }) => actionType === 'ok' ? done(tracking.removeTrack(target, trackId)) : undefined);
        case 'undo': return void done(tracking.undo(target));
      }
    });
  }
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
  protected readonly presentationName = computed(() => this._workspaceTimeline()?.timeline.name || 'Sin clip');
  protected readonly activeTimelineId = computed(() => this._workspaceTimeline()?.timeline._id ?? null);
  /** Diapositiva, imagen o tablero táctico: su fondo es un dibujo, no hay vídeo que falte (como la referencia). */
  protected readonly drawsOwnBackground = computed(() => {
    const type = this._workspaceTimeline()?.timeline.medias[0]?.type;
    return type === MediaType.Slide || type === MediaType.TacticalBoard;
  });
  protected readonly playing = toSignal(this._from((p) => p.playing$), { initialValue: false });
  protected readonly speed = toSignal(this._from((p) => p.speed$), { initialValue: 1 });
  protected readonly muted = toSignal(this._from((p) => p.mute$), { initialValue: false });
  protected readonly Math = Math;
  protected readonly timeText = toSignal(this._from((p) => createTimeCodeText$(p)), { initialValue: '00:00:00' });
  /** El fotograma va aparte y en pequeño: «28:10:00» se leía como horas. */
  protected readonly clock = computed(() => splitFrame(this.timeText()));
  protected readonly clockEnd = computed(() => splitFrame(this.endText()));
  protected readonly endText = toSignal(this._from((p) => p.timeCodeState$.pipe(map((state) => formatTimeCodeText(state.timeCodeEndFocus, state.timeCodeEndFocus)))), { initialValue: '00:00:00' });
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
  /** Siguiendo el borde en vivo: se muestra la vista previa de la fuente. */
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
  /** Qué hacer con lo que está activo en la barra; sin nada activo, no hay nada que explicar. */
  protected readonly hint = computed(() => {
    if (this.linking()) return 'Haz clic en cada jugador que quieras unir · Otro clic en el último lo quita · Intro para terminar';
    if (this.session.playerPickId()) return 'Elige un jugador · Clic en el césped crea uno · Esc para cancelar';
    const armed = this.tray.armed();
    const brush = this.tray.brush();
    if (brush) return `Dibuja sobre el vídeo · Esc para soltar el ${brush === 'pen' ? 'lápiz' : 'resaltador'}`;
    switch (this.session.gesture()) {
      case 'lasso': return 'Rodea los dibujos que quieras elegir';
      case 'eraser': return 'Pásalo sobre los dibujos que quieras quitar';
      case 'laser': return 'Mantén pulsado para dejar estela · No se guarda';
      case 'place': return `${armed ? this.tray.name(armed) : 'Visualización'}: haz clic en un jugador o en el punto donde va`;
    }
    const tool = this.session.tool();
    if (!tool) return '';
    if (tool === 'polygon') return this.session.polygonPoints() ? '' : 'Clic en cada vértice · Doble clic para cerrarlo';
    if (['text', 'image', 'ring', 'halo', 'radar', 'shape3d', 'magnifier'].includes(tool)) return 'Clic para ponerlo o arrastra para darle tamaño';
    if (tool === 'dragger') return 'Arrastra desde el jugador hasta donde debería estar';
    return 'Arrastra para dibujar · Esc para cancelar';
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
  /** Este vídeo se está presentando en la ventana del Showcase: el sonido sale de allí. */
  protected readonly presentedElsewhere = computed(() => !this.compact() && !this.showcaseWindow() && this._showcaseWindowService.playbackId() === this.playbackId());
  /** Se pidió ver el vídeo también aquí mientras se presenta. */
  protected readonly watchHere = signal(false);
  /** Mientras se presenta en otra ventana, ésta suelta el vídeo: las dos a la vez saturan el decodificador. */
  protected readonly resting = computed(() => this.presentedElsewhere() && !this.watchHere());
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
  private _fieldEditKey = '';
  /** El cuadro que se corrige a mano. */
  private _fieldSample: FieldSample | null = null;

  constructor() {
    effect(() => {
      const selection = this.session.selection().join();
      // Mientras se eligen los jugadores que une, el panel taparía a algunos: se abre al terminar.
      if (this.playerFull() && this.studio.enabled() && !this.linking()) untracked(() => this._followSelection(selection));
    });
    effect(() => {
      const edit = this.fieldTracking.manualEdit();
      if (!edit) {
        this._fieldEditKey = '';
        return;
      }
      const media = edit.target.timeline.medias[0];
      const file = this.fieldTracking.result(media?.id);
      if (!media || !file) return;
      const key = `${media.id}|${edit.timelineTimeMs}`;
      if (key === this._fieldEditKey) return;
      this._fieldEditKey = key;
      const timestamp = fieldCalibrationTimestamp(file, mediaTimeAt(edit.timelineTimeMs, this._pauses()), media.video.fromTime ?? 0);
      const start = this.fieldTracking.editAt(edit.target, timestamp);
      if (!start) return;
      untracked(() => {
        this._fieldSample = start.sample;
        this.playback()?.pause();
        // Los puntos se marcan sobre la misma imagen que se midió.
        this.playback()?.seekTime(edit.timelineTimeMs + start.sample.timeMs - timestamp);
        this.fieldCalibration.begin(start.frame, start.suggested);
        this.fieldCalibration.select(this.fieldCalibration.manualPoints()[0]?.landmark ?? FootballLandmarks[0].id);
        this.fieldCalibrationMessage.set(fieldEditMessage(start));
      });
    });
    effect(() => {
      this.canvasActive();
      const edit = this.fieldTracking.manualEdit();
      const points = this.fieldCalibration.manualPoints();
      const selected = this.fieldCalibration.selected();
      const media = edit?.target.timeline.medias[0];
      const file = this.fieldTracking.result(media?.id);
      untracked(() => {
        if (!edit || !file) this._canvasController?.clearFieldCalibrationPoints();
        else this._canvasController?.setFieldCalibrationPoints(
          points,
          file.videoWidth,
          file.videoHeight,
          points.findIndex((point) => point.landmark === selected),
        );
      });
    });
    effect(() => {
      if (!this.presentedElsewhere()) this.watchHere.set(false);
    });
    effect(() => {
      const resting = this.resting();
      const playback = this.playback();
      if (playback && !this.compact()) playback.relaxed = resting;
      if (this.canvasActive()) untracked(() => this._canvasController?.engine.setResting(resting, this.playback()?.timeCode ?? null));
    });
    // «Renderizado directo en GPU» se aplica en el momento al lienzo abierto.
    effect(() => {
      const playback = this.playback();
      const kind = playback?.type === PlaybackKind.Coding ? 'Coding' : 'Annotation';
      const enabled = this._canvasOptions.isDirectGpuRenderingEnabled(kind);
      untracked(() => this._canvasController?.setDirectGpuRendering(enabled));
    });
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
      const own = this._tracks.drawings(this.session.items());
      if (this.showcase.active() && !this.compact()) {
        this._canvasController?.setAnnotations([...own.map(lockedForShowcase), ...this.showcase.liveItems(target)]);
      } else this._canvasController?.setAnnotations(own);
    });
    effect(() => {
      this.canvasActive();
      this._canvasController?.setVideoVisible(!this._tracks.isHidden('video'));
    });
    // Miniaturas de los presets del Showcase.
    effect(() => {
      if (!this.showcase.active()) return;
      const presets = this.showcasePresets();
      untracked(() => presets.forEach((preset) => this._presetThumbnails.request(preset)));
    });
    effect(() => {
      this._workspaceTimeline();
      this.setDrawingTool(null).catch((error) => console.warn('No se pudo soltar la herramienta de dibujo', error));
    });
    // Opciones del lienzo.
    effect(() => {
      this.canvasActive();
      this._canvasController?.setShowAnchorPoint(this._canvasOptions.showAnchorPoint());
    });
    // Mientras este reproductor muestre la secuencia, su tracking y su cancha siguen en memoria.
    const shownMediaId = computed(() => this._workspaceTimeline()?.timeline.medias[0]?.id);
    effect((onCleanup) => {
      const id = shownMediaId();
      onCleanup(this._playerTracking.hold(id));
      onCleanup(this.fieldTracking.hold(id));
    });
    // Reemplazaron en el disco una imagen que se está usando.
    effect(() => {
      const changed = this._sources.changedImages();
      if (changed.size) untracked(() => this._canvasController?.reloadImages(changed));
    });
    // Indicación de tracking de jugadores: se carga el resultado guardado del media al abrir la secuencia.
    // Solo depende de la secuencia: cargar anota el estado del último proceso, y si el efecto también
    // dependiera de eso, tras cancelar uno se cargaría sin parar.
    effect(() => {
      const target = this._workspaceTimeline();
      if (target && !this.preview()) void untracked(() => this._playerTracking.load(target)).catch((error) => console.warn('No se pudo leer el tracking de jugadores', error));
    });
    effect(() => {
      const target = this._workspaceTimeline();
      if (target && !this.preview()) void untracked(() => this.fieldTracking.load(target)).catch((error) => console.warn('No se pudo leer la calibración de campo', error));
    });
    effect(() => {
      this.canvasActive();
      const mediaId = this._workspaceTimeline()?.timeline.medias[0]?.id;
      const draw = this.fieldTracking.shouldDrawLines({
        editingPlayer: !this.preview() && !this.secondScreen() && !this.showcaseWindow(),
        presenting: this.showcase.active(),
      });
      const player = this.fieldTracking.player(mediaId);
      untracked(() => this._canvasController?.setFieldCalibrationPlayer(player, draw));
    });
    effect(() => {
      this.canvasActive();
      // Al poner una visualización también: sin los recuadros, el clic no sabe sobre qué jugador cae.
      const show = this._playerTracking.showHint() || !!this.session.playerPickId() || this.session.gesture() === 'place';
      const mediaId = this._workspaceTimeline()?.timeline.medias[0]?.id;
      const hasResult = !!this._playerTracking.result(mediaId);
      this._canvasController?.setPlayerTrackSource(show && hasResult ? this._playerTracking : null);
    });
    // Dibujos con «Tracking de Jugadores»: siguen a sus jugadores aunque no se muestren las cajas.
    effect(() => {
      this.canvasActive();
      const mediaId = this._workspaceTimeline()?.timeline.medias[0]?.id;
      const hasResult = !!this._playerTracking.result(mediaId);
      untracked(() => this._canvasController?.setPlayerPositionSource(hasResult ? this._playerTracking : null));
    });
    // Tracking de Jugadores: al terminar, alarga el dibujo, salta al cuadro donde se detuvo y avisa.
    effect(() => {
      const done = this._playerTracking.lastFollow();
      const target = untracked(() => this._workspaceTimeline());
      if (!done || !target || target.timeline.medias[0]?.id !== done.mediaId) return;
      untracked(() => {
        if (done.itemId) this._extendDrawing(target, done.itemId, done.reachedSeconds);
        const fromTime = target.timeline.medias[0]?.video.fromTime ?? 0;
        this.playback()?.seekTime(timelineTimeAt(done.stopSeconds * 1000 - fromTime, this._pauses()));
        this._statusBar.setMessage(FollowStatusId, describeFollow(done, (id) => this._playerTracking.playerName(done.mediaId, id) ?? `Jugador ${id}`));
      });
    });
    // Al volver a detectar: avisa de los dibujos que seguían a alguien que ya no aparece.
    effect(() => {
      const done = this._playerTracking.lastDetection();
      const target = untracked(() => this._workspaceTimeline());
      if (!done?.lost.length || !target || target.timeline.medias[0]?.id !== done.mediaId) return;
      untracked(() => {
        const message = describeLostPlayers(this.editor.items(target), done.lost);
        if (message) this._statusBar.setMessage(FollowStatusId, message);
      });
    });
    // Como la referencia: mientras sigue, cualquier clic, tecla o rueda lo detiene.
    effect((onCleanup) => {
      const target = this._workspaceTimeline();
      if (!target || !this._playerTracking.isFollowing(target.timeline.medias[0]?.id)) return;
      const stop = () => void this._playerTracking.cancelFollow(target);
      const options = { capture: true } as const;
      window.addEventListener('pointerdown', stop, options);
      window.addEventListener('keydown', stop, options);
      window.addEventListener('wheel', stop, options);
      onCleanup(() => {
        window.removeEventListener('pointerdown', stop, options);
        window.removeEventListener('keydown', stop, options);
        window.removeEventListener('wheel', stop, options);
      });
    });
    // Solo interceptar clics cuando se pidió vincular un jugador explícitamente.
    effect((onCleanup) => {
      this.canvasActive();
      const item = this._anchoring();
      this._playerTracking.setAnchoredTracks(trackIdsOf(item));
      const requested = this.session.playerPickId();
      const id = requested && requested === item?._id && !this.session.pickingColor() && !this.session.gesture() ? requested : null;
      if (requested && !id && !this.compact() && !this.preview()) this.session.playerPickId.set(null);
      untracked(() => this._canvasController?.setPlayerPick(id ? (pick) => this._onPlayerPick(id, pick) : null, this.session.playerPickBoxesOnly()));
      if (!id) return;
      const cancel = (event: KeyboardEvent) => {
        const done = event.key === 'Enter' && !!this.linking() && !(event.target as Element | null)?.closest?.('button, input, textarea, select, [contenteditable=true]');
        if ((event.key !== 'Escape' && !done) || event.defaultPrevented || document.querySelector(':popover-open, dialog[open], app-context-menu .menu, app-select-field [role=listbox]')) return;
        event.preventDefault();
        event.stopPropagation();
        this.session.playerPickId.set(null);
      };
      document.addEventListener('keydown', cancel, true);
      onCleanup(() => document.removeEventListener('keydown', cancel, true));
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
      // Al abrir o cerrar la presentación se vuelve a montar: descansa, o cambia quién lleva el sonido.
      this.presentedElsewhere();
      const resting = this.resting();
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
        if (!key || !workspaceTimeline || !media || livePreview || resting) {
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
    // Se compara la posición dentro del archivo cargado (`currentTime`), no el tiempo de la
    // secuencia: con un inicio desplazado (`fromTime`) o pausas de dibujos no coinciden, y el
    // video se congelaba al final de lo cargado o se recargaba cada segundo y medio.
    if (shouldReloadLiveSnapshot(element.currentTime * 1000, element.duration * 1000, this.live.elapsed())) this._liveSnapshot.update((n) => n + 1);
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
    this.destroyedPlayer = true;
    if (this.playerFull()) {
      if (this.ownsFullscreen) void setWindowFullscreen(false);
      this.restorePlayer();
    }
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
    // Suelta el archivo ya: quitado de la pantalla, el navegador lo guardaba hasta su siguiente limpieza.
    const video = this._video()?.nativeElement;
    if (video) {
      video.removeAttribute('src');
      video.load();
    }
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
  protected endPresentation(): void {
    void this._showcaseWindowService.close();
  }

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
    if (!this.playerFull() && (!this.showcase.active() || this.showcase.touchMode())) return;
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
    this._sync = new MediaElementSync(playback, element, { fromTime: media?.video.fromTime ?? 0, pauses: () => this._pauses(), alwaysMuted: this.secondScreen() || this.presentedElsewhere() });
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

  protected selectFieldLandmark(landmark: FootballLandmark | null): void {
    this.fieldCalibration.select(landmark);
  }

  protected fieldLabel(landmark: FootballLandmark): string {
    return FootballLandmarks.find((item) => item.id === landmark)?.label ?? landmark;
  }

  protected async pickFieldPoint(): Promise<void> {
    const selected = this.fieldCalibration.selected();
    const edit = this.fieldTracking.manualEdit();
    const media = edit?.target.timeline.medias[0];
    const player = this.fieldTracking.player(media?.id);
    const sample = this._fieldSample;
    if (!selected || !player || !sample || !this._canvasController) return;
    this.fieldPicking.set(true);
    this.fieldCalibrationMessage.set('Haz clic exactamente sobre la referencia elegida.');
    try {
      const uv = await this._canvasController.pickVideoPoint();
      if (!uv) {
        this.fieldCalibrationMessage.set('El clic quedó fuera de la imagen del video.');
        return;
      }
      const clicked = { x: uv[0] * player.file.videoWidth, y: uv[1] * player.file.videoHeight };
      const point = player.carry(clicked, this._canvasController.shownVideoMs ?? sample.timeMs, sample.timeMs);
      this.fieldCalibration.setPoint(selected, point.x, point.y);
      this.fieldCalibration.selectNext();
      this.fieldCalibrationMessage.set('Punto actualizado. Puedes arrastrar la vista y seguir marcando.');
    } finally {
      this.fieldPicking.set(false);
    }
  }

  protected removeFieldPoint(): void {
    const selected = this.fieldCalibration.selected();
    if (selected) this.fieldCalibration.remove(selected);
  }

  protected async saveFieldCalibration(): Promise<void> {
    const edit = this.fieldTracking.manualEdit();
    if (!edit || !this._fieldSample || !this.fieldCalibration.canPreview()) return;
    this.fieldSaving.set(true);
    try {
      const frame = await this.fieldTracking.saveManualAt(edit.target, this._fieldSample, this.fieldCalibration.manualPoints());
      this.fieldCalibrationMessage.set(frame.state === 'confirmed'
        ? 'Ancla manual confirmada. Tobby la está propagando hacia delante y atrás.'
        : 'Vista previa guardada. Añade al menos seis puntos bien distribuidos para confirmar.');
    } catch (error) {
      this.fieldCalibrationMessage.set(`No se pudo guardar: ${error}`);
    } finally {
      this.fieldSaving.set(false);
    }
  }

  protected closeFieldCalibration(): void {
    this._canvasController?.cancelVideoPointPick();
    this.fieldTracking.closeManual();
    this.fieldPicking.set(false);
  }

  protected async toggleShowcase(): Promise<void> {
    if (this.playerFull()) await this.togglePlayerFullscreen();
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
        this.setDrawingTool(null).catch((error) => console.warn('No se pudo soltar la herramienta de dibujo', error));
        this.showcase.start(target, this.playback());
      }
    } finally { this._settingFullscreen = false; }
  }

  private async _syncShowcaseFullscreen(): Promise<void> {
    if (this.playerFull() && isTauri() && !this._settingFullscreen) {
      const full = await getCurrentWindow().isFullscreen().catch(() => true);
      if (!full && this.playerFull() && !this._settingFullscreen) this.restorePlayer();
      return;
    }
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

  protected fail(reason: unknown): never {
    throw reason instanceof Error ? reason : new Error(String(reason));
  }

  /** Clic con una visualización lista en la barra: si es sobre un jugador, queda siguiéndolo. */
  protected placeArmed(at: { clientX: number; clientY: number }): void {
    const id = this.tray.armed();
    if (id) this.placeVisualization(id, at);
  }

  /** Pone una visualización con el color de la barra, en un solo paso de deshacer. */
  protected placeVisualization(id: string, at: { clientX: number; clientY: number } | null = null): void {
    const target = this._workspaceTimeline();
    const controller = this._canvasController;
    if (!target || !controller) return;
    const track = at ? controller.playerTrackAt(at.clientX, at.clientY, true) : null;
    const point = at ? controller.input.worldPoint(at.clientX, at.clientY) : null;
    this.playback()?.pause();
    void this._visualizations.buildPresetInteractive(id, target, this.session.currentTime(), this.session.aspect(), point).then((documents) => {
      if (!documents.length) return;
      this.tray.dress(documents);
      if (track !== null) this.tray.follow(documents, String(track));
      this.tray.lengthen(documents);
      this.editor.save(target, documents);
      this._visualizations.rememberPreset(id);
      const roots = documents.filter((item) => !item.parentId);
      this.session.select(roots.map((item) => item._id));
      // Lo que une a varios jugadores no termina en el primero.
      if (at && roots.length === 1 && linksPlayers(documents, roots[0])) this.session.togglePlayerPick(roots[0]._id, true);
    }).catch((error: unknown) => this.act(() => this.fail(error)));
  }

  /** Pone el preset: en Showcase en la capa temporal; si no, en el proyecto. */
  private _placePreset(presetId: string, target: NonNullable<ReturnType<typeof this._workspaceTimeline>>, at: { x: number; y: number } | null): void {
    const time = this.session.currentTime();
    const aspect = this.session.aspect();
    if (this.showcase.active()) {
      void this._visualizations.buildPresetInteractive(presetId, target, time, aspect, at).then((documents) => {
        if (!documents.length) return;
        this.showcase.saveLive(target, documents);
        this._visualizations.rememberPreset(presetId);
        this.session.select(documents.filter((item) => !item.parentId).map((item) => item._id));
      }).catch((error: unknown) => this.act(() => { throw error; }));
      return;
    }
    void this._visualizations.insertPresetInteractive(presetId, target, time, aspect, at).then((ids) => {
      if (!ids.length) return;
      this.session.select(ids);
      if (this._playerTracking.result(target.timeline.medias[0]?.id)) this.session.pickLinked(ids);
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
    if (this.playerFull() && event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      void this.togglePlayerFullscreen();
      return;
    }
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
      // Las mismas pausas que congelan el video: la calibración y el tracking se leen en el tiempo del video.
      pauses: () => this._pauses(),
      newAnnotation: (tool) => {
        const target = this._workspaceTimeline();
        const presetId = this.session.presetDrawing();
        if (!target) return null;
        const extra = tool === 'image' && this._imagePath ? { sprite: { path: this._imagePath } } : {};
        const created = presetId
          ? this._visualizations.drawingSource(presetId, target, playback.time, controller.engine.getAspectRatio())
          : this.editor.create(target, tool, playback.time, controller.engine.getAspectRatio(), false, extra);
        // Lo del catálogo conserva sus colores; lo que sale de la barra lleva el suyo.
        if (created && !this.showcase.active() && (!presetId || this.tray.armed())) this.tray.dress([created]);
        return created;
      },
      saveAnnotation: (document) => {
        const target = this._workspaceTimeline();
        if (target && document.timelineId === target.timeline._id && document.workspaceId === target.workspace.id) {
          // Lo que va colgado de una visualización dibujada (ej. el texto de la distancia).
          const companions = this.session.presetDrawing() ? this._visualizations.takeDrawingCompanions(document._id) : [];
          const created = [document, ...companions.map(companion => {
            if (companion.parentId !== document._id || companion.innerType !== 'text' || !companion.options?.['text']?.text?.includes('%distance.')) return companion;
            return { ...companion, startTime: document.startTime, endTime: document.endTime,
              options: { ...companion.options, startTime: document.startTime, endTime: document.endTime } };
          })];
          if (this.showcase.active() && !this.compact()) this.showcase.saveLive(target, created);
          else this.editor.save(target, created);
          const preset = this.session.presetDrawing();
          if (preset) this._visualizations.rememberPreset(preset);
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
        // El lápiz sigue en la mano (y sin elegir cada trazo) hasta soltarlo.
        if (this.tray.brush()) {
          controller.input.setSelection([]);
          return 'freehand';
        }
        this.session.tool.set(null);
        this.session.presetDrawing.set(null);
        return null;
      },
      onDrawingRejected: (reason) => {
        if (reason === 'field-calibration-required') {
          this._notifications.addNotification({
            type: NotificationType.Warning,
            title: 'Visualización 3D no creada',
            description: ['Este vídeo no tiene una calibración de cancha válida en el cuadro actual. Calibra el vídeo o abre el clip calibrado antes de crearla.'],
          });
        }
      },
      onImageFailed: (path) => this._notifications.addNotification({
        type: NotificationType.Warning, title: 'No se pudo cargar la imagen de un dibujo',
        description: [`El dibujo se ve sin ella. Vuelve a elegirla en Propiedades o devuelve el archivo a su sitio: ${path}`],
      }),
      resolveFileUrl: (path) => this._sources.getFileUrl(path),
      getUnits: () => ({ speedUnit: this._canvasOptions.speedUnit(), distanceUnit: this._canvasOptions.distanceUnit() }),
    });
    const size = stage.getBoundingClientRect();
    this._stageWidth.set(size.width);
    controller.engine.on('zoom', () => this._cameraZoom.set(controller.engine.getCamera2dZoom()));
    // Como la referencia: el lienzo mide en píxeles de pantalla (con la escala de Windows), no de interfaz.
    const scale = canvasDisplayScale(window.devicePixelRatio);
    const pixels = canvasPixelSize(size.width, size.height, scale);
    controller.engine.setDisplayScale(scale);
    canvas.width = pixels.width;
    canvas.height = pixels.height;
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
      const ratio = window.devicePixelRatio;
      const scale = canvasDisplayScale(ratio);
      const box = entry.devicePixelContentBoxSize?.[0];
      const pixels = canvasPixelSize(width, height, scale, box ? { width: box.inlineSize, height: box.blockSize } : null, ratio);
      controller.engine.setDisplayScale(scale);
      canvas.width = pixels.width;
      canvas.height = pixels.height;
      controller.resize(pixels.width, pixels.height);
    });
    // En píxeles de pantalla: también avisa si la ventana pasa a un monitor con otra escala.
    try {
      this._resizeObserver.observe(stage, { box: 'device-pixel-content-box' });
    } catch {
      this._resizeObserver.observe(stage);
    }
  }

  private _from<T>(select: (p: Playback) => Observable<T>): Observable<T> {
    return this._playback$.pipe(switchMap((p) => (p ? select(p) : EMPTY)));
  }
}

/** De dónde salen los puntos con que se abre la corrección a mano de la cancha. */
export function fieldEditMessage({ frame, suggested }: Pick<FieldEditStart, 'frame' | 'suggested'>): string {
  if (frame?.observations.length) {
    return frame.source === 'manual' ? 'Editando la ancla manual existente.' : 'Se cargó la propuesta del modelo; corrige solamente lo necesario.';
  }
  return suggested.length
    ? 'Estos puntos son de la calibración actual. Si está corrida, marca al menos seis bien distribuidos: se guardarán solo los tuyos.'
    : 'Aquí no hay cancha calibrada: marca al menos seis puntos bien distribuidos.';
}

const FollowStatusId = 'player-follow';
const StopReasons: Readonly<Record<string, string>> = { perdido: 'se perdió', duda: 'dudó entre dos jugadores parecidos', cambio: 'pudo cambiar de persona (no coincidió al verificar hacia atrás)', fin: 'llegó al final del clip', detenido: 'lo detuviste' };

/** Aviso tras volver a detectar: qué dibujos seguían a un jugador que ya no aparece (`null`: ninguno). */
export function describeLostPlayers(items: readonly AnnotationDocument[], lost: readonly number[]): string | null {
  const gone = new Set(lost.map(String));
  const affected = items.map((item) => ({ item, ids: trackIdsOf(item).filter((id) => gone.has(id)) })).filter(({ ids }) => ids.length);
  // Las piezas de un grupo siguen a los mismos: se nombra solo el grupo.
  const own = new Set(affected.map(({ item }) => item._id));
  const shown = affected.filter(({ item }) => !item.parentId || !own.has(item.parentId));
  if (!shown.length) return null;
  const names = shown.slice(0, 3).map(({ item, ids }) => `«${item.name}» (${ids.map((id) => `Jugador ${id}`).join(', ')})`).join(', ');
  const more = shown.length > 3 ? ` y ${shown.length - 3} más` : '';
  return `Sin su jugador en la detección nueva: ${names}${more}. Elige otro en Propiedades.`;
}

/** Aviso al terminar el Tracking de Jugadores: cuánto siguió y por qué se detuvo cada uno. */
export function describeFollow(done: FollowSummary, name: (id: number) => string): string {
  const seconds = Math.max(0, done.reachedSeconds - done.startSeconds).toFixed(1);
  const problems = done.stops.filter((s) => s.reason === 'perdido' || s.reason === 'duda' || s.reason === 'cambio');
  const head = done.canceled ? `Tracking de jugadores detenido (${seconds} s)` : `Tracking de jugadores: ${seconds} s seguidos`;
  if (!problems.length) return head;
  return `${head} · ${problems.map((s) => `${name(s.id)} ${StopReasons[s.reason] ?? s.reason}`).join(' · ')}: corrígelo con un clic y vuelve a iniciar`;
}
