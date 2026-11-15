import { ClipRecorderService } from '../../core/services/recording/clip-recorder.service';
import { ContextMenuSeparator, ContextMenuService, type ContextMenuElement } from '../../core/services/context-menu.service';
import { DistanceType, SpeedType } from '../../core/models/units.model';
import { AfterViewInit, Component, computed, effect, ElementRef, inject, input, OnDestroy, signal, untracked, viewChild } from '@angular/core';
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
  imports: [FormsModule],
  template: `
    @if (playback(); as p) {
      <section class="playback" [class.showcase]="showcase.active()" [class.touch]="showcase.active() && showcase.touchMode()" (focusin)="focus()">
        @if (canvasActive() && hasTimeline()) {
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
            <button [disabled]="!session.selection().length" (click)="act(() => session.duplicate())" title="Ctrl+D">Duplicar</button>
            <button [disabled]="!session.selection().length" (click)="act(() => session.copy())" title="Ctrl+C">Copiar</button>
            <button [disabled]="!editor.clipboardSize()" (click)="act(() => session.paste())" title="Ctrl+V">Pegar</button>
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
          @if (showcase.active() && showcasePresets().length) {
            <div class="toolbar" aria-label="Presets de la presentación">
              @for (preset of showcasePresets(); track preset.id) {
                <button (click)="act(() => insertPreset(preset.id))">{{ preset.name }}</button>
              }
            </div>
          }
        }
        <div class="stage-box">
        <div #stage class="stage" (keydown)="onStageKey($event)" (dragover)="onDragOver($event)" (drop)="onDrop($event)">
          <canvas #canvas [class.hidden]="!canvasActive()" aria-label="Lienzo de vídeo"
            title="Rueda: zoom · Con zoom, arrastrar el vídeo (o botón central, o espacio y arrastrar): desplazar · Doble clic: encuadrar · Supr, Ctrl+C, Ctrl+V, Ctrl+D: editar dibujos"></canvas>
          @if (videoUrl()) {
            <video #video [src]="videoUrl()" crossorigin="anonymous" preload="auto" [class.hidden]="canvasActive()"
              (loadedmetadata)="attach()" (error)="onVideoError()"></video>
          } @else if (!canvasActive()) {
            <div class="empty">{{ hasTimeline() ? 'Secuencia sin vídeo' : 'Sin secuencia abierta' }}</div>
          }
          @if (canvasActive() && !videoUrl()) {
            <div class="overlay">{{ hasTimeline() ? 'Secuencia sin vídeo' : 'Sin secuencia abierta' }}</div>
          }
          @if (eventDescription(); as text) {
            <div class="event-description" role="status">{{ text }}</div>
          }
        </div>
        </div>
        <input type="range" aria-label="Posición" [min]="startFocus()" [max]="endFocus()" step="1" [value]="time()"
          [disabled]="!hasTimeline()" (input)="scrub($event, true)" (change)="scrub($event, false)">
        <div class="controls">
          <button aria-label="Retroceder 5 segundos" (click)="p.seekBackward5Seconds()">−5 s</button>
          <button aria-label="Frame anterior" (click)="p.seekBackward1Frame()">◀|</button>
          <button aria-label="Reproducir hacia atrás" (click)="p.playReverse()">◀</button>
          <button [attr.aria-label]="playing() ? 'Pausar' : 'Reproducir'" (click)="p.togglePlay()">{{ playing() ? '❚❚' : '▶' }}</button>
          <button aria-label="Frame siguiente" (click)="p.seekForward1Frame()">|▶</button>
          <button aria-label="Avanzar 5 segundos" (click)="p.seekForward5Seconds()">+5 s</button>
          <output aria-label="Tiempo">{{ timeText() }}</output>
          <label>Velocidad
            <select [ngModel]="speed()" (ngModelChange)="p.setSpeedFactor(+$event)">
              @for (option of speeds; track option.value) { <option [ngValue]="option.value">{{ option.label }}</option> }
              @if (!isListedSpeed()) { <option [ngValue]="speed()">{{ speed() }}x</option> }
            </select>
          </label>
          <button [attr.aria-label]="muted() ? 'Activar sonido' : 'Silenciar'" (click)="p.toggleMute()">{{ muted() ? 'Sin sonido' : 'Sonido' }}</button>
        </div>
        @if (error()) { <p role="alert">{{ error() }}</p> }
        @if (conversion(); as c) {
          <p class="convert" role="status">{{ c.preparing ? 'Preparando la conversión…' : 'Convirtiendo el video a MP4… ' + (c.progress * 100).toFixed(0) + ' %' }}
            <progress max="1" [value]="c.preparing ? null : c.progress" aria-label="Progreso de la conversión"></progress>
            <button (click)="cancelConversion()">Cancelar</button></p>
        } @else if (canConvert()) {
          <p class="convert">Se puede convertir a MP4 (H.264) para reproducirlo. El original no se toca.
            <button (click)="convertVideo()">Convertir video</button></p>
        }
      </section>
    }
  `,
  styles: `
    .playback { display: grid; gap: 0.5rem; }
    /*
     * Siempre 16:9: los dibujos se guardan en unidades del lienzo y el video se
     * centra en él, así que si cambiara la proporción quedarían corridos. Con
     * "max-height" y "width: 100%" el navegador ignora "aspect-ratio": el
     * límite de alto se aplica achicando el ancho.
     */
    .stage { position: relative; width: min(100%, calc(50vh * 16 / 9)); aspect-ratio: 16 / 9; margin-inline: auto; background: #000; }
    /* En la presentación el video toma todo el espacio que dejan los botones, sin perder 16:9. */
    .showcase { position: fixed; inset: 0; z-index: 1000; display: flex; flex-direction: column; background: #0b1115; color: #e8eef0; padding: .5rem; box-sizing: border-box; overflow: hidden; }
    .showcase .stage-box { flex: 1; min-height: 0; container-type: size; }
    .showcase .stage { width: min(100cqw, calc(100cqh * 16 / 9)); }
    .touch button { min-width: 3rem; min-height: 3rem; font-size: 1.1rem; }
    canvas, video, .empty { position: absolute; inset: 0; width: 100%; height: 100%; }
    video { object-fit: contain; }
    .empty, .overlay { display: grid; place-items: center; color: #ccc; }
    .overlay { position: absolute; inset: 0; pointer-events: none; }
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

  private readonly _meta = inject(MetaPlaybackService);
  protected readonly editor = inject(AnnotationEditorService);
  protected readonly session = inject(DrawingSessionService);
  protected readonly showcase = inject(ShowcaseService);
  private readonly _visualizations = inject(VisualizationService);
  private readonly _canvasOptions = inject(CanvasService);
  private readonly _canvasMenu = inject(ContextMenuService);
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
        { id: 'clip-description-settings', label: 'Ajustes de Descripción del Clip...', ...soon },
        { id: ContextMenuSeparator, label: '' },
        { id: 'performance', label: 'Rendimiento', children: [
          { id: 'hardware-acceleration', label: 'Usar Aceleración por Hardware', checked: canvas.isHardwareAccelerationEnabled('Annotation') },
          { id: 'direct-gpu-rendering', label: 'Usar Renderizado Directo en GPU', ...soon },
        ] },
      ],
    };
    this._canvasMenu.open(event.clientX, event.clientY, menu, (id) => {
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
  /** Pausas de la secuencia abierta (el video se congela en ellas). */
  private readonly _pauses = computed(() => {
    const target = this._workspaceTimeline();
    return target ? this.editor.sequencePauses(target) : [];
  });

  protected readonly hasTimeline = computed(() => !!this._workspaceTimeline());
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
  protected readonly isListedSpeed = computed(() => this.speeds.some((v) => v.value === this.speed()));
  protected readonly videoUrl = signal<string | null>(null);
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
    effect(() => {
      this.canvasActive();
      const target = this._workspaceTimeline();
      this.session.target.set(target);
      this._canvasController?.setAnnotations(this.session.items());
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
      const settings = this._canvasOptions.showClipDescription() ? this._canvasOptions.clipDescriptionSettings() : null;
      this._canvasController?.setClipDescription(settings, { title: timeline?.name ?? '', notes: timeline?.notes ?? '', tags: (timeline?.tags ?? []).join(', ') });
    });
    effect(() => {
      this.canvasActive();
      this._canvasController?.setChromaKeyColors(this.session.chromaColors());
    });
    // Al cambiar de timeline se busca la URL del primer media con video.
    effect((onCleanup) => {
      const workspaceTimeline = this._workspaceTimeline();
      let cancelled = false;
      onCleanup(() => (cancelled = true));
      this._detach();
      this.error.set('');
      this.canConvert.set(false);
      this.videoUrl.set(null);
      const media = workspaceTimeline?.timeline.medias[0];
      if (!workspaceTimeline || !media) {
        return;
      }
      this._sources
        .getMediaUrl(workspaceTimeline.workspace, media)
        .then((url) => !cancelled && this.videoUrl.set(url))
        .catch((error) => !cancelled && this.error.set(`No se pudo abrir el vídeo: ${error}`));
    });
  }

  ngAfterViewInit(): void {
    this._setupCanvas();
    document.addEventListener('fullscreenchange', this._onDocumentFullscreenChange);
    try {
      void getCurrentWindow().onResized(() => void this._syncShowcaseFullscreen())
        .then((unlisten) => { this._unlistenWindowResize = unlisten; })
        .catch(() => undefined);
    } catch { /* Fuera de Tauri no hay evento de ventana. */ }
  }

  ngOnDestroy(): void {
    document.removeEventListener('fullscreenchange', this._onDocumentFullscreenChange);
    this._unlistenWindowResize?.();
    if (this.showcase.active()) {
      void this.showcase.stop();
      void setWindowFullscreen(false);
    }
    this._detach();
    this._selectionSubscription?.unsubscribe();
    this._resizeObserver?.disconnect();
    this._canvasController?.tearDown();
    this._canvasController = null;
    this.session.attach(null, null);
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
    this._sync = new MediaElementSync(playback, element, { fromTime: media?.video.fromTime ?? 0, pauses: () => this._pauses() });
    if (media) {
      this._attachedMediaId = media.id;
      this._canvasController?.setMediaElement(media.id, element);
    }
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
    const target = this._workspaceTimeline();
    if (!target) return;
    this._settingFullscreen = true;
    try {
      if (this.showcase.active()) {
        await this.showcase.stop();
        await setWindowFullscreen(false);
      } else {
        await setWindowFullscreen(true);
        this.showcase.start(target, this.playback());
      }
    } finally { this._settingFullscreen = false; }
  }

  private async _syncShowcaseFullscreen(): Promise<void> {
    if (!this.showcase.active() || this._settingFullscreen) return;
    let fullscreen = Boolean(document.fullscreenElement);
    try { fullscreen ||= await getCurrentWindow().isFullscreen(); }
    catch { /* En navegador se usa document.fullscreenElement. */ }
    if (!fullscreen && this.showcase.active() && !this._settingFullscreen) await this.showcase.stop();
  }

  protected insertPreset(presetId: string): void {
    const target = this._workspaceTimeline();
    if (!target) return;
    const tool = this._visualizations.drawingToolFor(presetId);
    if (tool) {
      this.session.startPresetDrawing(presetId, tool);
      return;
    }
    void this._visualizations.insertPresetInteractive(presetId, target, this.session.currentTime(), this.session.aspect()).then((ids) => {
      ids.forEach((id) => this.showcase.track(id));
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
    void this._visualizations.insertPresetInteractive(id, target, this.session.currentTime(), this.session.aspect(), point ? { x: point.x, y: point.y } : null).then((ids) => {
      ids.forEach((v) => this.showcase.track(v));
      if (ids.length) this.session.select(ids);
    }).catch((error: unknown) => this.act(() => { throw error; }));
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
    if (event.key === 'Delete' || event.key === 'Backspace') run(() => this.session.remove());
    else if (ctrl && event.key.toLowerCase() === 'c') run(() => this.session.copy());
    else if (ctrl && event.key.toLowerCase() === 'v') run(() => this.session.paste());
    else if (ctrl && event.key.toLowerCase() === 'd') run(() => this.session.duplicate());
    else if (event.key === 'Enter' && this.session.polygonPoints() > 0) run(() => this.finishPolygon());
    else if (event.key === 'Escape' && (this.session.polygonPoints() > 0 || this.session.pickingColor())) run(() => (this.session.pickingColor() ? this.cancelColorPick() : this.cancelDrawing()));
    else if (event.key === 'Escape' && this.showcase.active()) run(() => void this.toggleShowcase());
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
    const playback = this.playback();
    if (playback) {
      this._meta.focusPlaybackById(playback.id);
    }
  }

  private _detach(): void {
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
      allowEdition: true,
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
          this.editor.save(target, [document, ...companions]);
          this.showcase.track(document._id);
        }
      },
      duplicateAnnotation: (id, dx, dy) => {
        const target = this._workspaceTimeline();
        // Como la referencia, la selección sigue en el original.
        if (target) this.editor.duplicateAt(target, [id], dx, dy);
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
    this.session.attach(controller, playback);
    this._selectionSubscription = controller.input.selection$.subscribe((ids) => this.session.selection.set(ids));
    this.canvasActive.set(true);
    const element = this._video()?.nativeElement;
    const media = this._workspaceTimeline()?.timeline.medias[0];
    if (element && media && this._sync) {
      this._attachedMediaId = media.id;
      controller.setMediaElement(media.id, element);
    }
    this._resizeObserver = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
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
