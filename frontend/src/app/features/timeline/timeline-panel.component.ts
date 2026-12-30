import { MessageComponent } from '../../shared/ui/message.component';
import { CodingFiltersComponent } from '../coding-search/coding-filters.component';
import { DefaultCodingFilters, filterCodingEvents, hasActiveCodingFilter, type CodingFilters } from '../coding-search/utils/coding-filter.utils';
import { Component, computed, effect, inject, input, OnDestroy, OnInit, signal, untracked, viewChild } from '@angular/core';
import { ExportVideoService } from '../../core/services/export/export-video.service';
import { ExportContainerService } from '../../core/services/export/export-container.service';
import { ShareClipsService } from '../../core/services/communication/share-clips.service';
import { CommunicationService } from '../../core/services/communication/communication.service';
import { Subscription } from 'rxjs';
import { TimelineComponent, timelineShortcutLabel, type TabMenuItem, type TimelineLane, type TimelineLaneEvent, type TimelineLaneMenuEvent, type TimelineLaneMoveEvent, type TimelineLaneToolEvent, type TimelineLaneTools, type TimelineStrip, type TimelineCommand, type TimelineIntervalEdit, type TimelineItem, type TimelineMenuEvent, type TimelineTrack, type TimelineTrackEvent, type TimelineTrackHead, type TimelineView, type TimelineWorkspaceTab } from '../../core/components/timeline/timeline.component';
import type { MergeSequenceMode, MergeSequenceStopConditions } from '../../core/services/coding/utils/coding-merge-sequences.utils';
import { OrganizerService } from '../../core/services/organizer/organizer.service';
import { CodingPadService } from '../../core/services/coding/coding-pad.service';
import { TimelineType } from '../../core/models/database/timeline.model';
import { VideoConversionService } from '../../core/services/export/video-conversion.service';

/** Filtro de la secuencia (como el de Metrica): los eventos que no pasan se ven apagados. */
type CodingFilter = CodingFilters;
const NoFilter: CodingFilter = DefaultCodingFilters;
/** Brechas máximas que ofrece la referencia para fusionar (ms; `null`: sin límite). */
const MergeGaps: readonly { id: string; label: string; value: number | null }[] = [
  { id: 'none', label: 'Sin brecha máxima', value: null }, { id: '5s', label: 'Brecha máxima: 5 s', value: 5000 },
  { id: '15s', label: 'Brecha máxima: 15 s', value: 15000 }, { id: '30s', label: 'Brecha máxima: 30 s', value: 30000 },
  { id: '1min', label: 'Brecha máxima: 1 min', value: 60000 }, { id: '2min', label: 'Brecha máxima: 2 min', value: 120000 },
  { id: '5min', label: 'Brecha máxima: 5 min', value: 300000 },
];
const MergeModes: readonly { id: string; label: string; tooltip: string; mode: MergeSequenceMode }[] = [
  { id: 'ordered-strict', label: 'Ordenado estricto', tooltip: 'Los eventos deben seguir el orden exacto de los códigos', mode: { ordered: true, strict: true } },
  { id: 'ordered-loose', label: 'Ordenado flexible', tooltip: 'En el orden de los códigos, pero se pueden saltar códigos', mode: { ordered: true, strict: false } },
  { id: 'unordered-strict', label: 'Sin orden estricto', tooltip: 'Tienen que estar todos los códigos, en cualquier orden', mode: { ordered: false, strict: true } },
  { id: 'unordered-loose', label: 'Sin orden flexible', tooltip: 'Cualquier combinación de los códigos, en cualquier orden', mode: { ordered: false, strict: false } },
];
import { CanvasService } from '../../core/services/canvas.service';
import { StudioState } from '../../core/services/studio-state';
import { TimelineTracksService, type TimelineTrackId } from '../../core/services/timeline-tracks.service';
import { quickColors, quickPieces, quickSymbol } from '../../core/services/rendering/element-settings/quick-settings';
import { drawingIcon } from '../../shared/ui/drawing-icon';
import { LocalStorageService } from '../../core/services/local-storage/local-storage.service';
import type { PitchSizePopupData, RenamePopupData } from '../../core/components/blocking-popup/blocking-popup.component';
import { ActionPopupType, ComponentPopupType } from '../../core/models/blocking-popup/blocking-popup.model';
import { BlockingPopupService } from '../../core/services/blocking-popup.service';
import { ContextMenuSeparator, ContextMenuService, type ContextMenuElement } from '../../core/services/context-menu.service';
import { VisualizationService } from '../../core/services/visualization.service';
import { DatabaseService } from '../../core/services/database/database-service/database.service';
import { DatabaseType } from '../../core/models/database/database-type.model';
import { FlexibleLayoutService } from '../../core/services/flexible-layout.service';
import { MediaType } from '../../core/models/database/media.model';
import { CodingService } from '../../core/services/coding/coding.service';
import type { Playback } from '../../core/services/playback/playback.class';
import { mediaTimeAt, timelineTimeAt } from '../../core/services/playback/pauses';
import { AnnotationEditorService } from '../../core/services/rendering/annotation-editor.service';
import { DrawingSessionService } from '../../core/services/rendering/drawing-session.service';
import { ComponentType } from '../../core/models/flexible-layout/component-type.model';
import { CodingTimelineShortcutAction, VideoShortcutAction } from '../../core/models/shortcuts/shortcut-actions.model';
import { ContainerActionType } from '../../core/services/coding/models/container-action.model';
import { ClipRecorderService } from '../../core/services/recording/clip-recorder.service';
import { ShortcutService } from '../../core/services/shortcut.service';
import { StatusBarService } from '../../core/services/status-bar.service';
import { AutomatedTrackingDataService } from '../../core/services/automated-tracking-data.service';
import { errorText } from '../../core/utils/describe-error';
import { describeHidden, trackIdsOf } from '../../core/services/rendering/element-settings/track-list';
import type { WorkspaceTimeline } from '../../core/services/organizer/organizer-bridges';
import {
  FieldCalibrationSecondsPerVideoSecond, FieldTrackingService, LongFieldCalibrationMs, fieldCalibrationRange, fieldCalibrationSequenceMs,
} from '../../core/services/field-tracking.service';
import { pitchLabel, pitchOrigin, type PitchDimensions } from '../../core/services/pitch-size';
import { DuplicateCodingImportError } from '../../core/services/coding/coding-import';
import { FileDialogService } from '../../core/services/file-dialog.service';
import { CodingTemplateExtension } from '../../core/services/coding/coding-export';
import { containerActionOfMenuId, flashStatus, saveAsClipMenuItems, saveEventsAsClips, type ClipMenuTarget } from '../coding-events/save-events-as-clips';
import { drawingTimelineVisual } from './timeline-drawing.utils';
import { trackedRanges } from './player-tracking-band.utils';
import { RecordingService } from '../../core/services/recording/recording.service';
import { LiveCaptureService } from '../../core/services/capture/live-capture.service';
import { timelineWorkspaceTabs } from './timeline-workspace-tabs.utils';
import { FieldCalibrationVersion } from '../../core/services/rendering/binary-data/local-field-calibration.model';
import { fieldCalibrationStripVisuals, fieldCancelLabel, misalignedRanges } from './field-calibration-strip.utils';

/** Nombre de cada pista, como en su columna. */
const TrackNames: Record<TimelineTrackId, string> = { video: 'Vídeo', event: 'Eventos', drawing: 'Dibujos', field: 'Calibración', players: 'Jugadores' };
/** Lo que cambia o borra lo que ya hay en una pista (con el candado puesto no se hace). */
const DrawingEdits: ReadonlySet<string> = new Set(['delete', 'cut', 'rename', 'group', 'group-standard', 'group-parental', 'ungroup', 'bringFront', 'sendBack', 'snapIn', 'snapOut', 'alignIn', 'alignOut', 'split']);
const EventEdits: ReadonlySet<string> = new Set(['delete', 'rename', 'duplicate', 'snapIn', 'snapOut', 'alignIn', 'alignOut', 'syncAll', 'syncClicked', 'merge-overlapping']);
/** Órdenes de teclado que, con eventos elegidos en la vista de pistas, son para ellos. */
const EventCommands: ReadonlySet<TimelineCommand> = new Set(['delete', 'selectAll', 'snapIn', 'snapOut', 'alignIn', 'alignOut', 'exportVideo', 'exportContainer']);

/** Conecta los carriles reutilizables con la secuencia abierta y su reproductor. */
@Component({
  selector: 'app-timeline-panel',
  imports: [TimelineComponent, CodingFiltersComponent, MessageComponent],
  template: `
    <app-timeline [items]="items()" [start]="range().start" [end]="range().end" [time]="time()" [fps]="playback().fps" [playing]="playing()"
      [focusStart]="focus().start" [focusEnd]="focus().end" [focusMax]="baseRange().end"
      [showMedia]="!!media()" [recordingStart]="clips.state()?.recordingStartTime ?? null" [lanes]="lanes()" (laneChoose)="chooseLane($event)" (laneMenu)="openLaneMenu($event)"
      (seek)="seek($event)" (scrub)="seek($event)" (focusEdit)="editFocus($event)" (choose)="choose($event)" (chooseMany)="chooseMany($event)" (itemToggle)="toggle($event)"
      (clearSelection)="clearSelection()" (toggleExpand)="toggleExpand($event)" (menu)="openMenu($event)" (shortcutCommand)="runCommand($event)" [mediaLabel]="mediaLabel()" [mediaTitle]="drawings.target()?.timeline?.name ?? ''" [mediaNote]="mediaNote()"
      [tracks]="tracks()" (trackAct)="onTrack($event)" [strips]="strips()" (bandRun)="runBand($event)" [chips]="chips()" (chipMenu)="onChip($event)"
      [magnet]="trackState.magnet()" (magnetToggle)="trackState.toggleMagnet()" [canSplit]="canSplit()" (split)="splitAtNeedle()" [tabMenus]="tabMenus()" (tabMenuAction)="tabMenuAction($event)" (edit)="edit($event)" (editMany)="editMany($event)" (lockedDrag)="explainLock($event)" (viewChange)="view.set($event)"
      [contextKey]="contextKey()" [sequence]="sequence()" (trackChange)="track.set($event)"
      (activate)="onActivate($event)" [codingActive]="!!coding.timeline()" [laneTools]="laneTools()" (laneTool)="onLaneTool($event)" (laneMove)="onLaneMove($event)">
      @if (coding.timeline() && filter().enabled) {
        <app-coding-filters [filters]="filter()" [passingDurations]="passingDurations()" (filtersChange)="setFilter($event)" (add)="openFilterAddMenu($event)" />
      }
    </app-timeline>
    <tb-message style="margin:0 8px" [text]="error() || clips.error()" [closable]="true" (closed)="error.set(''); clips.error.set('')"/>
  `,
})
export class TimelinePanelComponent implements OnInit, OnDestroy {
  readonly playback = input.required<Playback>();
  protected readonly coding = inject(CodingService);
  protected readonly drawings = inject(DrawingSessionService);
  private readonly editor = inject(AnnotationEditorService);
  private readonly contextMenu = inject(ContextMenuService);
  private readonly popups = inject(BlockingPopupService);
  private readonly visualizations = inject(VisualizationService);
  private readonly layout = inject(FlexibleLayoutService);
  private readonly databases = inject(DatabaseService);
  protected readonly clips = inject(ClipRecorderService);
  private readonly shortcuts = inject(ShortcutService);
  private readonly statusBar = inject(StatusBarService);
  /** Tracking de clip completo (motor de Rust). */
  private readonly playerTracking = inject(AutomatedTrackingDataService);
  private readonly fieldTracking = inject(FieldTrackingService);
  private readonly canvas = inject(CanvasService);
  private readonly studio = inject(StudioState);
  protected readonly trackState = inject(TimelineTracksService);
  private readonly dialogs = inject(FileDialogService);
  private addedShortcuts: ReturnType<ShortcutService['addByScopes']> | null = null;
  /** Nombre de la secuencia de codificación abierta (para los archivos que se exportan). */
  private readonly codingTitle = computed(() => {
    const ref = this.coding.timeline();
    if (!ref) return '';
    this.editor.revision();
    const doc = this.databases.get(ref.workspaceId)?.getById(DatabaseType.Timeline, ref._id) as { name?: string } | null | undefined;
    return doc?.name ?? '';
  });
  // -- Pistas --------------------------------------------------------------------------

  /** Las pistas de la secuencia abierta: qué se ve en el reproductor y qué está protegido. */
  protected readonly tracks = computed<readonly TimelineTrackHead[]>(() => {
    if (!this.drawings.target()) return [];
    const head = (id: TimelineTrackId, eye: string, lock: string, visible = !this.trackState.isHidden(id)): TimelineTrackHead =>
      ({ id, label: TrackNames[id], eye, lock, visible, locked: this.trackState.isLocked(id) });
    return [
      head('video', 'la imagen del vídeo (al exportar sale igual)', 'las pausas y el tramo de reproducción'),
      head('event', 'el nombre de los eventos sobre el vídeo', 'los eventos', this.canvas.showCodingEventDescription()),
      head('drawing', 'los dibujos sobre el vídeo (al exportar salen igual)', 'los dibujos'),
      head('field', 'las líneas de la cancha (I)', 'la calibración', this.fieldTracking.linesVisible()),
      head('players', 'los recuadros de los jugadores (U)', 'los jugadores detectados', this.playerTracking.showHint()),
    ];
  });

  protected onTrack({ id, action, x, y }: TimelineTrackEvent): void {
    if (action === 'menu') return this.openTrackMenu(id, x, y);
    if (action === 'lock') return this.trackState.toggleLocked(id);
    if (id === 'event') this.canvas.toggleCodingEventDescription();
    else if (id === 'field') this.fieldTrackingAction('lines');
    else if (id === 'players') this.playerTracking.toggleHint();
    else this.trackState.toggleHidden(id);
  }

  /** Con el candado puesto se dice por qué no pasa nada. */
  private blocked(id: TimelineTrackId): boolean {
    if (!this.trackState.isLocked(id)) return false;
    flashStatus(this.statusBar, `La pista «${TrackNames[id]}» está bloqueada: quítale el candado para cambiarla`);
    return true;
  }

  protected explainLock({ kind, label }: TimelineItem): void {
    if (kind === 'pause') flashStatus(this.statusBar, 'Las pausas no se arrastran: quítala con clic derecho y ponla con P donde esté la aguja');
    else if (!this.blocked(kind)) flashStatus(this.statusBar, `«${label}» está bloqueado: quítale el candado en Propiedades`);
  }

  protected openTrackMenu(id: TimelineTrackId, x: number, y: number): void {
    if (id === 'field') return this.openFieldTrackingMenu(x, y);
    if (id === 'players') return this.openPlayersMenu(x, y);
    if (id !== 'video') return this.openMenu({ item: null, time: this.time(), x, y, track: id });
    const colors = this.drawings.chromaColors().length;
    this.contextMenu.open(x, y, { id, label: TrackNames[id], children: [
      { id: 'addPause', label: 'Añadir pausa en la aguja (5 s)', shortcutLabel: timelineShortcutLabel('addPause') },
      { id: ContextMenuSeparator, label: '' },
      { id: 'chroma', label: colors ? `Ajustes de croma (${colors} color${colors > 1 ? 'es' : ''})…` : 'Ajustes de croma…', disabled: !this.media(), shortcutLabel: timelineShortcutLabel('chroma') },
      ...(this.media() ? [] : [{ id: 'link-video', label: 'Añadir vídeo a la secuencia…' }]),
    ] }, (choice) => (choice === 'link-video' ? void this.linkVideo() : void this.menuAction(choice, this.time())));
  }

  /** Calibración y jugadores, a lo largo del vídeo. */
  protected readonly strips = computed<readonly TimelineStrip[]>(() => [this.fieldBand(), this.playersBand()]);
  /** El croma vuelve a pintar lo que no es césped por encima de los dibujos: se avisa en la pista del vídeo. */
  protected readonly mediaNote = computed(() => (this.drawings.chromaColors().length ? 'Croma' : ''));
  /** Lo que está en marcha o falló: en la cabecera se ve aunque su pista no esté a la vista. */
  protected readonly chips = computed<readonly TimelineWorkspaceTab[]>(() => [
    ...this.strips().flatMap(({ id, label, progress, error, hint }): TimelineWorkspaceTab[] =>
      (progress != null ? [{ id, label, badge: `${(progress * 100).toFixed(0)} %`, hint }] : error ? [{ id, label, badge: 'Error', error: true, hint: error }] : [])),
    ...timelineWorkspaceTabs(this.recording.state(), this.recording.error(), this.exportVideo.jobs()),
  ]);

  protected onChip({ id, x, y }: { id: string; x: number; y: number }): void {
    if (id === 'live' || id === 'export') this.layout.reveal(id === 'live' ? 'capture' : 'export');
    else this.openTrackMenu(id as TimelineTrackId, x, y);
  }

  /** El botón de una pista que todavía no tiene resultado. */
  protected runBand(id: TimelineTrackId): void {
    if (id === 'field') this.fieldTrackingAction('process');
    else this.clipTrackingAction('process');
  }

  /** Momento de la secuencia en que se ve un instante del archivo: con sus pausas y desde donde empieza el recorte. */
  private sequenceTime(from: number): (ms: number) => number {
    const target = this.drawings.target();
    const pauses = target ? this.editor.sequencePauses(target) : [];
    return (ms) => timelineTimeAt(ms - from, pauses);
  }

  private fieldBand(): TimelineStrip {
    const media = this.drawings.target()?.timeline.medias[0];
    const job = this.fieldTracking.job(media?.id);
    const result = this.fieldTracking.result(media?.id);
    const base = { id: 'field', label: TrackNames.field, action: 'Calibrar la cancha' };
    if (!this.media() || !media) return { ...base, disabled: true, hint: 'La secuencia no tiene vídeo' };
    if (job?.status === 'running') {
      const percent = (job.progress * 100).toFixed(0);
      // Mientras mide la cancha aún no hay porcentaje que mostrar.
      const running = percent === '0' && job.message ? job.message[0].toUpperCase() + job.message.slice(1) : `Calibrando la cancha · ${percent} %`;
      return { ...base, progress: job.progress, running, hint: `${running}${job.message && percent !== '0' ? ` · ${job.message}` : ''}. En el menú de la pista se puede cancelar` };
    }
    const error = job?.status === 'error' ? `No se pudo calibrar: ${job.message ?? 'error'}` : undefined;
    if (!result) return { ...base, error, hint: error ?? 'Encuentra la cancha en cada cuadro: hace falta para medir y para fijar dibujos al césped' };
    const visuals = fieldCalibrationStripVisuals(result);
    const { start, end } = this.baseRange();
    // Como al leer la calibración: si sus tiempos ya son los de la secuencia, no se descuenta el recorte.
    const at = this.sequenceTime(result.startMs < end && result.endMs > start ? 0 : media.video.fromTime ?? 0);
    const misalignedMs = misalignedRanges(result.alignment ?? []).reduce((total, range) => total + range.end - range.start, 0);
    const summary = `${result.confirmedAnchors} puntos medidos, ${result.propagatedFrames} cuadros seguidos y ${result.gaps} huecos${misalignedMs > 0 ? ` · ${(misalignedMs / 1000).toFixed(1)} s desalineados` : ''}`;
    // Las de antes se dibujan corridas y nada lo decía: parecía que fallaba la calibración de hoy.
    const old = result.version < FieldCalibrationVersion;
    return { ...base, error, ...(old ? { renew: 'Calibración antigua: volver a calibrar' } : {}),
      hint: old ? `Se hizo con una versión anterior de Tobby y las líneas pueden quedar corridas. ${summary}` : summary, segments: visuals.segments.map((segment) => ({ ...segment, start: at(segment.start), end: at(segment.end) })),
      markers: visuals.markers.map((marker) => ({ ...marker, time: at(marker.time) })) };
  }

  /** Dibujo elegido con «Tracking de Jugadores» marcado (sus jugadores son los que se siguen). */
  private followItem() {
    const ids = this.drawings.selection();
    if (ids.length !== 1) return null;
    const item = this.drawings.items().find((v) => v._id === ids[0]);
    return item?.options?.['isTracking']?.checked ? item : null;
  }

  private playersBand(): TimelineStrip {
    const media = this.drawings.target()?.timeline.medias[0];
    const base = { id: 'players', label: TrackNames.players, action: 'Detectar jugadores' };
    if (!this.media() || !media) return { ...base, disabled: true, hint: 'La secuencia no tiene vídeo' };
    const follow = this.playerTracking.followJob(media.id);
    if (follow?.status === 'running') {
      const span = Math.max(follow.endSeconds - follow.startSeconds, 1e-3);
      const players = `${follow.trackIds.length} jugador${follow.trackIds.length > 1 ? 'es' : ''}`;
      const back = follow.message === 'verificando';
      // La vuelta va del final al principio: el avance es lo que ya se revisó.
      const done = back ? follow.endSeconds - follow.seconds : follow.seconds - follow.startSeconds;
      return { ...base, progress: Math.min(1, Math.max(0, done / span)), running: back ? `Comprobando a ${players}` : `Siguiendo a ${players} · ${done.toFixed(1)} s`,
        hint: `${back ? `Verificando hacia atrás a ${players} (que no haya cambiado de persona)` : `Siguiendo a ${players}`}. Cualquier clic o tecla lo detiene` };
    }
    const job = this.playerTracking.job(media.id);
    if (job?.status === 'running') {
      const running = job.message ? job.message[0].toUpperCase() + job.message.slice(1) : `Detectando jugadores · ${(job.progress * 100).toFixed(0)} %`;
      return { ...base, progress: job.progress, running, hint: `${running}. En el menú de la pista se puede cancelar` };
    }
    const failed = follow?.status === 'error' ? follow : job?.status === 'error' ? job : null;
    const error = failed ? `No se pudo seguir a los jugadores: ${failed.message ?? 'error'}` : undefined;
    const result = this.playerTracking.result(media.id);
    if (!result) return { ...base, error, hint: error ?? 'Encuentra y sigue a todos los jugadores del clip' };
    const s = result.tracks.stats;
    const label = `${s.tracks} jugadores: ${s.team0} y ${s.team1} por equipo, ${s.referees} árbitros y ${s.others} otros`;
    const at = this.sequenceTime(media.video.fromTime ?? 0);
    return { ...base, error, hint: label, segments: trackedRanges(result).map(({ startMs, endMs }) => ({ start: at(startMs), end: at(endMs), kind: 'confirmed' as const, label })) };
  }

  private readonly storage = inject(LocalStorageService);
  /** Ocultar los códigos sin eventos (como «Ocultar códigos vacíos» de la referencia; se recuerda). */
  protected readonly hideEmptyCodes = signal(false);
  /** Vista abierta: 'drawing', las pistas; 'event', una fila por código. */
  protected readonly track = signal<TimelineTrack>('drawing');
  /** Eventos por código, ordenados como los numera la referencia (por inicio; a igual inicio, por id). */
  private readonly eventsByCode = computed(() => {
    const byCode = new Map<string, ReturnType<CodingService['events']>[number][]>();
    for (const event of this.coding.events()) {
      const list = byCode.get(event.codeId);
      if (list) list.push(event); else byCode.set(event.codeId, [event]);
    }
    for (const list of byCode.values()) list.sort((a, b) => a.startTime - b.startTime || (a._id < b._id ? -1 : a._id > b._id ? 1 : 0));
    return byCode;
  });
  private readonly organizer = inject(OrganizerService);
  private readonly padService = inject(CodingPadService);
  private readonly exportVideo = inject(ExportVideoService);
  private readonly recording = inject(RecordingService);
  protected readonly sequence = computed(() => this.drawings.target()?.timeline._id ?? this.coding.timeline()?._id ?? '');
  protected readonly contextKey = computed(() => `${this.drawings.target()?.workspace.id ?? ''}|${this.drawings.target()?.timeline._id ?? ''}|${this.coding.timeline()?._id ?? ''}|${this.track()}`);
  protected readonly containers = inject(ExportContainerService);
  protected readonly sharing = inject(ShareClipsService);
  protected readonly communication = inject(CommunicationService);
  private readonly conversion = inject(VideoConversionService);
  private readonly timelineView = viewChild(TimelineComponent);
  /** Filtro de cada secuencia (se conserva al cambiar de una a otra mientras la app está abierta). */
  private readonly filters = signal<ReadonlyMap<string, CodingFilter>>(new Map());
  protected readonly filter = computed(() => this.filters().get(this.coding.timeline()?._id ?? '') ?? NoFilter);
  /** El filtro está encendido y elige algo. */
  private readonly filterActive = computed(() => hasActiveCodingFilter(this.filter()));
  /** Eventos que pasan el filtro (todos si no está activo). */
  private readonly passingEventIds = computed(() => {
    const events = this.coding.events();
    if (!this.filterActive()) return new Set(events.map((event) => event._id));
    // Como la referencia (filterCodingEvents): por id y por texto en códigos, etiquetas y notas.
    return new Set(filterCodingEvents(events, this.filter(), {
      codesById: new Map(this.coding.codes().map((item) => [item._id, item])),
      tagsById: new Map(this.coding.tags().map((item) => [item._id, item])),
      tagGroupsById: new Map(this.coding.tagGroups().map((item) => [item._id, item])),
    }).map((event) => event._id));
  });
  /** Duración de cada evento que pasa el filtro (para el resumen del bloque «Filtros»). */
  protected readonly passingDurations = computed(() => {
    const passing = this.passingEventIds();
    return this.coding.events().filter((event) => passing.has(event._id)).map((event) => event.endTime - event.startTime);
  });
  /** Estado de los botones de la columna de códigos. */
  protected readonly laneTools = computed<TimelineLaneTools | null>(() => {
    if (!this.coding.timeline()) return null;
    return { recording: !this.padService.editing(), pad: this.layout.isShown('coding'), filter: this.filter().enabled, hideEmpty: this.hideEmptyCodes(),
      hidden: this.coding.codes().length - this.lanes().length };
  });
  /** Una fila por código, en el orden de la secuencia: número original, nombre y cuántos eventos tiene. */
  protected readonly lanes = computed<readonly TimelineLane[]>(() => {
    const byCode = this.eventsByCode();
    const selected = new Set(this.coding.selectedCodeIds());
    const hideEmpty = this.hideEmptyCodes();
    // Con el filtro activo, como la referencia: solo los códigos elegidos y, si se ocultan los vacíos, los que tienen eventos que pasan.
    const active = this.filterActive();
    const passing = this.passingEventIds();
    const codeFilter = active ? this.filter().codeIds : [];
    const hasEvents = (codeId: string) => (active ? (byCode.get(codeId) ?? []).some((event) => passing.has(event._id)) : byCode.has(codeId));
    // Grabando, como la referencia, cada código muestra su atajo.
    const recording = !this.padService.editing();
    return this.coding.codes().filter((code) => (!codeFilter.length || codeFilter.includes(code._id)) && (!hideEmpty || hasEvents(code._id))).map((code) => {
      const color = String((code.options as Record<string, any>)['color']?.color ?? '#2e4580');
      const number = (code.originalOrder ?? code.order) + 1;
      return {
        id: code._id, label: code.name, color, selected: selected.has(code._id),
        number, count: byCode.get(code._id)?.length ?? 0, hint: `#${number} ${code.name}`,
        shortcut: recording ? String((code.options as Record<string, any>)['shortcut']?.text ?? '') || undefined : undefined,
      };
    });
  });
  private readonly subscriptions = new Subscription();
  protected readonly time = signal(0);
  protected readonly playing = signal(false);
  protected readonly error = signal('');
  protected readonly baseRange = signal({ start: 0, end: 60_000 });
  protected readonly focus = signal({ start: 0, end: 60_000 });
  /** Grupos desplegados en la línea de tiempo (empiezan plegados, como en Metrica). */
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());
  protected readonly mediaLabel = computed(() => {
    const target = this.drawings.target();
    const video = target?.timeline.medias.find((item) => item.type === MediaType.Video && item.video.filePath);
    return video ? (video.name || video.video.filePath.split(/[\/]/).pop() || '') : '';
  });
  protected readonly view = signal<TimelineView>({ start: 0, end: 30_000, zoom: 24 });
  /** La secuencia tiene video (se muestra su fila con el nombre). */
  protected readonly media = computed(() => !!this.drawings.target()?.timeline.medias.some((item) => item.type === MediaType.Video && item.video.filePath));
  /** Con qué color y figura se reconoce cada dibujo (los mismos de Propiedades). Solo cambia al editarlos. */
  private readonly looks = computed(() => {
    const all = this.drawings.items();
    return new Map(all.map((item) => [item._id, { color: quickColors(quickPieces(all, item))[0]?.color ?? '#8b93a1', icon: drawingIcon(quickSymbol(all, item)) }]));
  });
  protected readonly items = computed<readonly TimelineItem[]>(() => {
    const locked = { event: this.trackState.isLocked('event'), drawing: this.trackState.isLocked('drawing') };
    const looks = this.looks();
    const lanes = new Map(this.lanes().map((lane) => [lane.id, lane]));
    const names = this.coding.codeNames();
    const tagNames = new Map(this.coding.tags().map((tag) => [tag._id, tag.name]));
    const selectedEvents = new Set(this.coding.selectedEventIds());
    const selection = new Set(this.drawings.selection());
    const target = this.drawings.target();
    const expanded = this.expanded();
    const all = this.drawings.items();
    const parents = new Set(all.map((item) => item.parentId).filter((id): id is string => !!id));
    const active = this.filterActive();
    const passing = this.passingEventIds();
    const played = this.coding.eventIdPlayed();
    // Como Metrica: cada evento muestra su número dentro del código; el texto emergente dice «#n Código: orden › etiquetas».
    const events = [...this.eventsByCode().values()].flatMap((list) => list.map((event, index) => {
      const lane = lanes.get(event.codeId);
      const order = String(index + 1);
      const hint = [`#${lane?.number ?? ''} ${names.get(event.codeId) ?? 'Evento'}: ${order}`, ...event.tagIds.flatMap((id) => tagNames.get(id) ?? [])].join(' › ');
      return {
        id: event._id, kind: 'event' as const, label: order, name: names.get(event.codeId) ?? 'Evento', locked: locked.event, laneId: event.codeId, hint,
        start: event.startTime, end: event.endTime, color: event.options.color?.color || '#08788a', selected: selectedEvents.has(event._id),
        dimmed: active && !passing.has(event._id), playing: event._id === played,
      };
    }));
    return [
      ...events,
      // Pausas: no se arrastran (correrían todo lo de después); se agregan o se quitan.
      ...(target ? this.editor.pauses(target) : []).map((pause) => ({
        id: pause._id, kind: 'pause' as const, label: `Pausa ${((pause.endTime - pause.startTime) / 1000).toLocaleString('es', { maximumFractionDigits: 1 })} s`,
        start: pause.startTime, end: pause.endTime, color: '#c97a1e', locked: true,
      })),
      ...this.drawings.items().map((item) => {
        const hasChildren = parents.has(item._id);
        const visual = drawingTimelineVisual(item, hasChildren);
        return {
          id: item._id, kind: 'drawing' as const, label: item.name || 'Dibujo',
          start: item.startTime, end: item.endTime, ...looks.get(item._id)!, hidden: item.options?.['isVisible']?.checked === false,
          // Como en Metrica: en la línea de tiempo sólo frena el bloqueo (grupos y visualizaciones también se mueven).
          locked: locked.drawing || !item.options || !!item.options['isLocked']?.checked, selected: selection.has(item._id),
          parentId: item.parentId, hasChildren, expanded: expanded.has(item._id),
          transitionIn: visual.transitionIn, transitionOut: visual.transitionOut, hint: visual.hint,
        };
      }),
    ];
  });
  protected readonly range = computed(() => ({
    start: this.baseRange().start,
    end: this.items().reduce((end, item) => Math.max(end, item.end), this.baseRange().end),
  }));

  ngOnInit(): void {
    this.subscriptions.add(this.drawings.revealDrawing$.subscribe(id => this.timelineView()?.revealDrawing(id)));
    this.subscriptions.add(this.layout.trackingMenu.subscribe(({ id, x, y }) => this.openTrackMenu(id === 'field-tracking' ? 'field' : 'players', x, y)));
    this.hideEmptyCodes.set(!!this.storage.coding?.data?.filters?.hideEmpty);
    const playback = this.playback();
    const sync = () => {
      this.time.set(playback.time);
      this.playing.set(playback.isPlaying);
      const start = playback.start;
      const end = Math.max(start + 1, playback.end);
      if (start !== this.baseRange().start || end !== this.baseRange().end) this.baseRange.set({ start, end });
      if (playback.startFocus !== this.focus().start || playback.endFocus !== this.focus().end)
        this.focus.set({ start: playback.startFocus, end: playback.endFocus });
    };
    sync();
    // Como la referencia: con «Pausar evento al final» guardado, el evento en reproducción se detiene en su fin.
    this.subscriptions.add(playback.update$.subscribe(() => this.pauseAtEventEnd()));
    // Anterior / siguiente elemento: en codificación, recorre los eventos (los elegidos primero).
    this.subscriptions.add(playback.nextElement$.subscribe(() => this.navigateEvents('next')));
    this.subscriptions.add(playback.previousElement$.subscribe(() => this.navigateEvents('previous')));
    this.subscriptions.add(playback.update$.subscribe(sync));
    this.subscriptions.add(playback.seek$.subscribe(sync));
    this.subscriptions.add(playback.times$.subscribe(sync));
    // Como Metrica: los eventos elegidos se guardan como clips con Shift+C (carpeta actual),
    // Alt+Shift+C (última carpeta) y Ctrl+Shift+C (lista nueva).
    this.addedShortcuts = this.shortcuts.addByScopes([ComponentType.CodingTimeline], [
      { shortcut: CodingTimelineShortcutAction.SaveAsClipToCurrentContainer, handler: () => void this.saveEvents(ContainerActionType.Current) },
      { shortcut: CodingTimelineShortcutAction.SaveAsClipToLastContainer, handler: () => void this.saveEvents(ContainerActionType.Last) },
      { shortcut: CodingTimelineShortcutAction.SaveAsClipToNewContainer, handler: () => void this.saveEvents(ContainerActionType.New) },
      // También con el ratón sobre el video, que es donde se ven.
      { shortcut: VideoShortcutAction.PlayerTrackingHint, handler: () => this.playerTrackingAction('hint') },
      { shortcut: VideoShortcutAction.FieldTrackingHint, handler: () => this.fieldTrackingAction('lines') },
    ]);
  }

  /** Guarda los eventos elegidos como clips del organizador y avisa cuántos. */
  private async saveEvents(action: ClipMenuTarget): Promise<void> {
    try {
      const created = await saveEventsAsClips(this.coding, this.popups, action);
      this.error.set('');
      if (created) flashStatus(this.statusBar, `${created} clip${created === 1 ? '' : 's'} guardado${created === 1 ? '' : 's'} en el organizador`);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected clearSelection(): void {
    this.drawings.select([]);
    this.coding.selectEvents([]);
    this.coding.selectCodes([]);
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
    if (this.addedShortcuts) this.shortcuts.removeByScopes(this.addedShortcuts);
  }

  /** Doble clic o Ctrl+clic en un evento: queda «en reproducción» (el reproductor ya fue a su inicio). */
  protected onActivate(item: TimelineItem): void {
    if (item.kind === 'event') this.coding.setEventIdPlayed(item.id);
  }

  private navigateEvents(direction: 'next' | 'previous'): void {
    if (!this.coding.timeline() || !this.coding.events().length) {
      // Como la referencia: fuera de una codificación con eventos, anterior / siguiente pasa a la
      // secuencia vecina del organizador (así se recorre una lista de clips).
      const workspaceId = this.organizer.focusedWorkspaceId;
      if (workspaceId) void (direction === 'next' ? this.organizer.nextElement(workspaceId) : this.organizer.previousElement(workspaceId));
      return;
    }
    const event = this.coding.adjacentEvent(direction, this.playback().time, this.playback().fps, this.filterActive() ? this.passingEventIds() : null);
    if (!event) return;
    this.drawings.select([]);
    // Como la referencia: solo mueve la aguja (si se estaba reproduciendo, sigue).
    this.playback().seekTime(event.startTime);
    this.time.set(this.playback().time);
    const codeId = this.coding.events().find((item) => item._id === event._id)?.codeId ?? null;
    this.timelineView()?.reveal(codeId, event.startTime);
  }

  private pauseAtEventEnd(): void {
    const played = this.coding.eventIdPlayed();
    const playback = this.playback();
    if (!played || !playback.isPlaying || !this.storage.app?.data?.autoPauseAtEventEnd) return;
    const event = this.coding.events().find((item) => item._id === played);
    if (event && playback.time >= event.endTime) playback.pause();
  }

  constructor() {
    const shownMediaId = computed(() => this.drawings.target()?.timeline.medias[0]?.id);
    effect((onCleanup) => {
      const id = shownMediaId();
      onCleanup(this.playerTracking.hold(id));
      onCleanup(this.fieldTracking.hold(id));
    });
    effect(() => {
      const target = this.drawings.target();
      if (target) untracked(() => void this.fieldTracking.load(target).catch((error) => console.warn('No se pudo leer la calibración de campo', error)));
    });
    // Si el evento en reproducción deja de estar elegido, deja de estar en reproducción (como la referencia).
    effect(() => {
      const played = this.coding.eventIdPlayed();
      const selected = this.coding.selectedEventIds();
      if (played && !selected.includes(played)) untracked(() => this.coding.setEventIdPlayed(null));
    });
    // Live, como la referencia: al empezar se codifica sobre la secuencia en vivo con el modo
    // «grabar» encendido, y al terminar la secuencia queda abierta en codificación.
    effect(() => {
      const state = this.live.state();
      const liveId = this.live.timelineId();
      untracked(() => {
        if (state === 'recording' && liveId && liveId !== this.liveCodingFor) {
          this.liveCodingFor = liveId;
          this.showView('event');
          this.padService.editing.set(false);
        } else if (state === 'idle' && this.liveCodingFor) {
          this.liveCodingFor = null;
          this.showView('event');
        }
      });
    });
    // El modo del estudio elige la vista: Codificación, una fila por código; Análisis, las pistas. Después se cambia a mano.
    let mode: string | null = null;
    effect(() => {
      const next = this.studio.mode().label;
      const changed = mode !== null && mode !== next;
      mode = next;
      if (changed && (next === 'Codificación' || next === 'Análisis')) untracked(() => this.showView(next === 'Codificación' ? 'event' : 'drawing'));
    });
    // Dibujar algo con la pista oculta la vuelve a mostrar: si no, parecería que no se dibujó.
    let known: { sequence: string; ids: ReadonlySet<string> } | null = null;
    effect(() => {
      const now = { sequence: this.sequence(), ids: new Set(this.drawings.items().map((item) => item._id)) };
      const added = known?.sequence === now.sequence && [...now.ids].some((id) => !known!.ids.has(id));
      known = now;
      untracked(() => { if (added && this.trackState.isHidden('drawing')) this.trackState.toggleHidden('drawing'); });
    });
  }
  private readonly live = inject(LiveCaptureService);

  /** Cambia de vista (también en la línea de tiempo, que puede dibujarse después). */
  private showView(track: 'drawing' | 'event'): void {
    this.track.set(track);
    const apply = () => this.timelineView()?.setTrack(track);
    apply();
    setTimeout(apply);
  }
  /** Secuencia en vivo a la que ya se pasó a codificación (para hacerlo una sola vez por captura). */
  private liveCodingFor: string | null = null;

  /** «Exportar como vídeo» de los eventos elegidos: los manda al panel Exportar sin crear clips. */
  private exportEventsAsVideo(): void {
    const target = this.drawings.target();
    const built = this.coding.eventExportTimelines();
    if (!target || !built) return;
    this.exportVideo.requestedEventItems.set({
      title: built.title,
      items: built.timelines.map((timeline) => ({ workspace: target.workspace, timeline, sourceTimelineId: built.sourceTimelineId })),
    });
    this.layout.reveal('export');
  }

  /** «Exportar como contenedor» de los eventos elegidos: un `.tobbycontainer` con un video recortado por evento. */
  private exportEventsAsContainer(): void {
    const target = this.drawings.target();
    const built = this.coding.eventExportTimelines();
    if (!target || !built) return;
    this.containers.prepareTimelines(target, built.timelines, built.title);
    flashStatus(this.statusBar, `Revisa ${built.timelines.length} elemento${built.timelines.length === 1 ? '' : 's'} del contenedor`);
  }

  /** «Compartir al móvil»: exporta los eventos elegidos y se los ofrece a los celulares de la sala. */
  private async shareEventsToMobile(): Promise<void> {
    const target = this.drawings.target();
    const built = this.coding.eventExportTimelines();
    if (!target || !built) return;
    try {
      flashStatus(this.statusBar, `Preparando ${built.timelines.length} clip${built.timelines.length === 1 ? '' : 's'} para el celular…`);
      await this.sharing.share(target, built.timelines, built.sourceTimelineId);
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  /** Botones de la columna de códigos y acciones de los estados vacíos (como Metrica). */
  protected onLaneTool({ id, x, y }: TimelineLaneToolEvent): void {
    switch (id) {
      case 'record': return this.padService.editing.set(false);
      case 'edit': return this.padService.editing.set(true);
      case 'pad': return this.layout.toggle('coding');
      case 'filter': return this.setFilter({ ...this.filter(), enabled: !this.filter().enabled });
      case 'empty': return this.toggleHideEmptyCodes();
      case 'add':
        // «Nuevo elemento» de la referencia: código nuevo y cargar plantilla.
        this.contextMenu.open(x, y, { id: 'new-element', label: 'Nuevo elemento', children: [
          { id: 'new-element', label: 'Código nuevo', shortcutLabel: timelineShortcutLabel('addCode') },
          { id: ContextMenuSeparator, label: '' },
          { id: 'load-template', label: 'Cargar plantilla…' },
          { id: 'import-xml', label: 'Importar XML…' },
        ] }, (choice) => void this.codeAction(choice, null));
        return;
      case 'new-sequence': return void this.newCodingSequence();
      case 'link-video': return void this.linkVideo();
    }
  }

  /** Como la referencia: la secuencia nueva nace en el organizador y se abre. */
  private async newCodingSequence(): Promise<void> {
    const workspaceId = this.drawings.target()?.workspace.id ?? this.organizer.getWorkspaceIds()[0];
    try {
      const workspace = workspaceId ? this.databases.getWorkspace(workspaceId) : null;
      if (!workspaceId || !workspace) throw new Error('Abre un proyecto primero');
      // Va a la carpeta abierta del organizador, como «Nueva secuencia de codificación» de la ventana principal.
      const [created] = await this.organizer.addCodingSequence(workspaceId, this.organizer.getFocusedContainerByWorkspaceId(workspaceId).id);
      if (created) {
        this.coding.selectTimeline(created);
        await this.organizer.setTimeline(created, workspace, { timelineType: TimelineType.Coding });
      }
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  private async linkVideo(): Promise<void> {
    const target = this.drawings.target();
    try {
      if (!target) throw new Error('No hay una secuencia abierta');
      await this.conversion.linkTimelineVideo(target);
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  /** Código arrastrado: si estaba elegido, se mueven todos los elegidos (en un paso de deshacer). */
  protected onLaneMove({ lane, beforeId }: TimelineLaneMoveEvent): void {
    const selected = this.coding.selectedCodeIds();
    const ids = selected.includes(lane.id) ? selected : [lane.id];
    if (beforeId && ids.includes(beforeId)) return;
    this.run(() => this.coding.moveCodes(ids, beforeId ? { before: beforeId } : 'bottom'));
  }

  private toggleHideEmptyCodes(): void {
    const hide = !this.hideEmptyCodes();
    this.hideEmptyCodes.set(hide);
    try {
      const coding = this.storage.coding;
      coding.update({ filters: { ...coding.data.filters, hideEmpty: hide } });
    } catch { /* sin preferencias (pruebas o ventana sin sesión): vale para esta vez */ }
  }

  /** Eventos que empiezan a la izquierda o derecha de la aguja (o todos). */
  private eventsTo(direction: 'both' | 'left' | 'right'): string[] {
    const now = this.time();
    // Como la referencia: con el filtro activo solo se eligen los que pasan.
    const passing = this.passingEventIds();
    return this.coding.events().filter((event) => passing.has(event._id) && (direction === 'both' || (direction === 'left' ? event.startTime <= now : event.startTime >= now))).map((event) => event._id);
  }

  // -- Filtrar (como la referencia) ---------------------------------------------

  protected setFilter(next: CodingFilter): void {
    const id = this.coding.timeline()?._id;
    if (!id) return;
    this.filters.update((map) => new Map(map).set(id, next));
  }

  private filterMenu(): ContextMenuElement {
    const f = this.filter();
    const codes = this.coding.codes();
    const tags = this.coding.tags();
    const groups = new Map(this.coding.tagGroups().map((group) => [group._id, group.name]));
    const byGroup = new Map<string, typeof tags>();
    for (const tag of tags) {
      const key = tag.groupId && groups.has(tag.groupId) ? tag.groupId : '';
      byGroup.set(key, [...(byGroup.get(key) ?? []), tag]);
    }
    const imports = this.coding.imports();
    const any = codes.length > 0 || tags.length > 0 || imports.length > 0;
    return { id: 'filter', label: 'Filtrar', disabled: !any, children: [
      { id: 'filter-codes', label: 'Código', disabled: !codes.length,
        children: codes.map((code) => ({ id: `filter-code:${code._id}`, label: code.name, checked: f.codeIds.includes(code._id), keepOpen: true })) },
      { id: 'filter-tags', label: 'Etiqueta', disabled: !tags.length, children: [...byGroup].map(([groupId, list]) => ({
        id: `filter-group:${groupId || 'ungrouped'}`, label: groups.get(groupId) ?? 'Sin grupo',
        children: list.map((tag) => ({ id: `filter-tag:${tag._id}`, label: tag.name, checked: f.tagIds.includes(tag._id), keepOpen: true })),
      })) },
      { id: 'filter-imports', label: 'Importación', disabled: !imports.length,
        children: imports.map((item) => ({ id: `filter-import:${item._id}`, label: item.name || 'Importación', checked: f.importIds.includes(item._id), keepOpen: true })) },
      { id: ContextMenuSeparator, label: '' },
      { id: 'filter-reset', label: 'Restablecer filtro', disabled: !f.codeIds.length && !f.tagIds.length && !f.importIds.length && !f.eventIds.length && !f.searchString },
    ] };
  }

  /** «+» del bloque «Filtros»: el mismo menú de códigos, etiquetas e importaciones. */
  protected openFilterAddMenu(event: MouseEvent): void {
    const menu = this.filterMenu();
    this.contextMenu.open(event.clientX, event.clientY, menu, (id) => this.filterAction(id));
  }

  /** Marca o desmarca un código, etiqueta o importación del filtro y lo enciende (como la referencia). */
  private filterAction(id: string): boolean {
    const f = this.filter();
    if (id === 'filter-reset') { this.setFilter({ ...f, codeIds: [], tagIds: [], importIds: [], eventIds: [], searchString: '' }); return true; }
    const [kind, target] = id.split(':');
    const toggle = (list: readonly string[]) => (list.includes(target) ? list.filter((item) => item !== target) : [...list, target]);
    if (kind === 'filter-code') this.setFilter({ ...f, enabled: true, codeIds: toggle(f.codeIds) });
    else if (kind === 'filter-tag') this.setFilter({ ...f, enabled: true, tagIds: toggle(f.tagIds) });
    else if (kind === 'filter-import') this.setFilter({ ...f, enabled: true, importIds: toggle(f.importIds) });
    else return false;
    return true;
  }

  // -- Fusionar (como la referencia) --------------------------------------------

  private mergeStop(): MergeSequenceStopConditions {
    const stored = this.storage.coding?.data?.mergeStopConditions;
    return { maxGap: stored?.maxGap ?? 60000, interruptOnForeignEvent: !!stored?.interruptOnForeignEvent };
  }

  private mergeMenu(): ContextMenuElement {
    const stop = this.mergeStop();
    const selectedEvents = new Set(this.coding.selectedEventIds());
    const involved = new Set(this.coding.events().filter((event) => selectedEvents.has(event._id)).map((event) => event.codeId));
    const modes = (prefix: string) => MergeModes.map((mode) => ({ id: `${prefix}:${mode.id}`, label: mode.label, tooltip: mode.tooltip }));
    return { id: 'merge', label: 'Fusionar', children: [
      { id: 'merge-overlapping', label: 'Fusionar eventos superpuestos', tooltip: 'Une los eventos que se pisan dentro de cada código' },
      { id: ContextMenuSeparator, label: '' },
      { id: 'merge-codes-menu', label: 'Crear a partir de códigos elegidos', disabled: this.coding.selectedCodeIds().length < 2, children: modes('merge-codes') },
      { id: 'merge-events-menu', label: 'Crear a partir de eventos elegidos', disabled: involved.size < 2, children: modes('merge-events') },
      { id: ContextMenuSeparator, label: '' },
      { id: 'merge-stop', label: 'Condiciones de parada', children: [
        { id: 'merge-stop-interrupt-foreign', label: 'Interrumpir en evento ajeno', checked: stop.interruptOnForeignEvent, keepOpen: true,
          tooltip: 'Corta la secuencia cuando aparece un evento de un código no elegido' },
        { id: 'merge-stop-max-gap', label: 'Brecha máxima', children: MergeGaps.map((gap) => ({ id: `merge-gap:${gap.id}`, label: gap.label, checked: stop.maxGap === gap.value, keepOpen: true })) },
      ] },
    ] };
  }

  private mergeAction(id: string): boolean {
    const stop = this.mergeStop();
    const save = (next: MergeSequenceStopConditions) => {
      try { this.storage.coding.updateMergeStopConditions(next); } catch { /* sin preferencias: no se recuerda */ }
    };
    const report = (promise: Promise<number>) => void promise.then((count) => {
      this.error.set('');
      flashStatus(this.statusBar, count ? `${count} evento${count === 1 ? '' : 's'} fusionado${count === 1 ? '' : 's'} en un código nuevo` : 'No se encontraron secuencias para fusionar');
    }, (error) => this.error.set(error instanceof Error ? error.message : String(error)));
    if (id === 'merge-overlapping') {
      if (this.blocked('event')) return true;
      this.run(() => { const removed = this.coding.mergeOverlappingEvents(); flashStatus(this.statusBar, removed ? `${removed} evento${removed === 1 ? '' : 's'} unido${removed === 1 ? '' : 's'} a otro` : 'No hay eventos superpuestos'); });
      return true;
    }
    if (id === 'merge-stop-interrupt-foreign') { save({ ...stop, interruptOnForeignEvent: !stop.interruptOnForeignEvent }); return true; }
    const [kind, target] = id.split(':');
    if (kind === 'merge-gap') { save({ ...stop, maxGap: MergeGaps.find((gap) => gap.id === target)?.value ?? null }); return true; }
    const mode = MergeModes.find((item) => item.id === target)?.mode;
    if (!mode) return false;
    if (kind === 'merge-codes') report(this.coding.mergeSequences([...this.coding.selectedCodeIds()], mode, stop));
    else if (kind === 'merge-events') report(this.coding.mergeSequencesFromEvents(this.coding.selectedEventIds(), mode, stop));
    else return false;
    return true;
  }

  private selectEventsOnly(ids: readonly string[]): void {
    this.drawings.select([]);
    this.coding.selectCodes([]);
    this.coding.selectEvents(ids);
  }

  /** Submenú «Seleccionar» de la referencia: todo, a un lado de la aguja, o por código. */
  private selectMenu(): ContextMenuElement {
    return { id: 'select', label: 'Seleccionar', children: [
      { id: 'select-all', label: 'Seleccionar todo', shortcutLabel: timelineShortcutLabel('selectAll') },
      { id: ContextMenuSeparator, label: '' },
      { id: 'select-all-left', label: 'Seleccionar a la izquierda' },
      { id: 'select-all-right', label: 'Seleccionar a la derecha' },
      { id: ContextMenuSeparator, label: '' },
      { id: 'select-codes', label: 'Código', disabled: !this.coding.codes().length,
        children: this.coding.codes().map((code) => ({ id: `select-code:${code._id}`, label: code.name })) },
    ] };
  }

  /** Acciones compartidas por los menús de la secuencia (seleccionar y exportar). Devuelve si la atendió. */
  private sharedCodingAction(id: string): boolean {
    if (id === 'select-all') this.selectEventsOnly(this.eventsTo('both'));
    else if (id === 'select-all-left') this.selectEventsOnly(this.eventsTo('left'));
    else if (id === 'select-all-right') this.selectEventsOnly(this.eventsTo('right'));
    else if (id.startsWith('select-code:')) {
      const codeId = id.slice('select-code:'.length);
      this.selectEventsOnly(this.coding.events().filter((event) => event.codeId === codeId).map((event) => event._id));
    } else if (id === 'export-as-xml' || id === 'export-as-csv') void this.fileAction(id);
    else return this.filterAction(id) || this.mergeAction(id);
    return true;
  }

  protected seek(time: number): void {
    this.playback().pause(false);
    this.playback().seekTime(time);
    this.time.set(this.playback().time);
  }

  protected editFocus({ start, end }: { start: number; end: number }): void {
    if (this.blocked('video')) return;
    this.playback().setFocusTimes(start, end);
    this.focus.set({ start: this.playback().startFocus, end: this.playback().endFocus });
  }

  /** Lo que se agrega a «Más opciones» en cada vista: clips (los atajos de siempre), pausa y ocultar. */
  protected readonly tabMenus = computed(() => {
    const clipItems: TabMenuItem[] = [
      { id: 'record-clip', label: 'Grabar clip', shortcut: 'R' },
      { id: 'save-clip', label: 'Guardar clip', shortcut: 'S' },
      { id: 'record-clip-in-container', label: 'Grabar clip en la carpeta elegida', shortcut: 'Ctrl+Mayús+R' },
      { id: 'save-clip-in-container', label: 'Guardar clip en la carpeta elegida', shortcut: 'Ctrl+Mayús+S' },
      { id: 'clip-settings', label: 'Ajustes de guardar clip…', shortcut: 'Ctrl+Alt+Mayús+S' },
    ];
    const close: TabMenuItem = { id: 'close', label: 'Ocultar la línea de tiempo' };
    const sep: TabMenuItem = { id: 'sep', label: '' };
    const pause: TabMenuItem = { id: 'addPause', label: 'Añadir pausa', shortcut: 'P' };
    return {
      event: [...clipItems, sep, close],
      drawing: [pause, sep, ...clipItems, sep, close],
      all: [pause, sep, ...clipItems, sep, close],
    };
  });

  protected tabMenuAction(id: string): void {
    switch (id) {
      case 'addPause': return void this.menuAction('addPause', this.time(), null, false, true);
      case 'record-clip': return this.clips.startRecording();
      case 'save-clip': return void this.clips.saveClip();
      case 'record-clip-in-container': return this.clips.startRecording(true);
      case 'save-clip-in-container': return void this.clips.saveClip(true);
      case 'clip-settings': return void this.clips.setClipSettings();
      case 'close': return this.layout.toggle('timeline');
    }
  }

  protected chooseLane({ lane, additive, events }: TimelineLaneEvent): void {
    if (events) {
      // Como Metrica: Ctrl+clic elige los eventos del código; con Mayús los suma (o los quita si ya estaban todos).
      const own = this.coding.events().filter((event) => event.codeId === lane.id).map((event) => event._id);
      const current = this.coding.selectedEventIds();
      if (!additive) return this.selectEventsOnly(own);
      const all = own.every((id) => current.includes(id));
      return this.selectEventsOnly(all ? current.filter((id) => !own.includes(id)) : [...new Set([...current, ...own])]);
    }
    const current = this.coding.selectedCodeIds();
    this.coding.selectCodes(additive ? (current.includes(lane.id) ? current.filter((id) => id !== lane.id) : [...current, lane.id]) : [lane.id]);
  }

  protected choose(item: TimelineItem): void {
    if (item.kind === 'drawing') {
      this.drawings.select([item.id]);
      this.coding.selectEvents([]);
    } else if (item.kind === 'event') {
      this.coding.selectEvents([item.id]);
      this.drawings.select([]);
    }
  }

  // -- Clic derecho y atajos (como Metrica) ---------------------------------------------

  protected openMenu({ item, time, x, y, track, laneId }: TimelineMenuEvent): void {
    const key = (command: TimelineCommand) => timelineShortcutLabel(command);
    if (item?.kind === 'pause') {
      this.contextMenu.open(x, y, { id: 'pause', label: item.label, children: [
        { id: 'seek', label: 'Ir al inicio', icon: '⏱', shortcutLabel: 'Doble clic' },
        { id: ContextMenuSeparator, label: '' },
        { id: 'remove', label: 'Quitar pausa', color: '#b42318' },
      ] }, (id) => this.run(() => {
        const target = this.drawings.target();
        if (id === 'seek') this.seek(item.start);
        else if (id === 'remove' && target && !this.blocked('video')) this.editor.removePause(target, item.id);
      }));
      return;
    }
    if (item?.kind === 'event') {
      const many = this.coding.selectedEventIds().length > 1;
      const code = this.coding.codeNames().get(this.coding.events().find((event) => event._id === item.id)?.codeId ?? '') ?? '';
      const name = `${code} ${item.label}`.trim();
      this.contextMenu.open(x, y, { id: 'event', label: name, children: [
        { id: 'delete', label: many ? `Eliminar ${this.coding.selectedEventIds().length} eventos` : 'Eliminar evento', color: '#b42318', shortcutLabel: key('delete') },
        { id: ContextMenuSeparator, label: '' },
        { id: 'snapIn', label: 'Ajustar inicio a la aguja', shortcutLabel: key('snapIn') },
        { id: 'snapOut', label: 'Ajustar fin a la aguja', shortcutLabel: key('snapOut') },
        { id: 'split', label: 'Dividir en la aguja', disabled: !this.canSplit() },
        { id: 'alignIn', label: `Alinear inicios con «${name}»`, disabled: !many, shortcutLabel: key('alignIn') },
        { id: 'alignOut', label: `Alinear fines con «${name}»`, disabled: !many, shortcutLabel: key('alignOut') },
        { id: ContextMenuSeparator, label: '' },
        { id: 'syncAll', label: 'Sincronizar eventos elegidos con la aguja' },
        { id: 'syncClicked', label: 'Sincronizar con la aguja a partir de este evento', disabled: !many },
        { id: ContextMenuSeparator, label: '' },
        this.mergeMenu(),
        { id: ContextMenuSeparator, label: '' },
        ...saveAsClipMenuItems(this.coding, this.coding.selectedEventIds().length),
        { id: ContextMenuSeparator, label: '' },
        this.filterMenu(),
        this.selectMenu(),
        { id: 'export-as-container', label: 'Exportar como contenedor…', disabled: !this.media() || !!this.containers.progress(), shortcutLabel: key('exportContainer') },
        { id: 'export-as-video', label: 'Exportar como vídeo…', disabled: !this.media(), shortcutLabel: key('exportVideo') },
        { id: 'export-as-xml', label: 'Exportar como XML…' },
        { id: 'export-as-csv', label: 'Exportar como CSV…' },
        { id: ContextMenuSeparator, label: '' },
        // Como «Compartir a Nexus Mobile»: con un celular emparejado en la sala local.
        { id: 'share-to-mobile', label: 'Compartir al móvil', disabled: !this.media() || !this.communication.devices().length || this.sharing.busy(),
          tooltip: !this.communication.room() ? 'Abre la sala local para el celular' : !this.communication.devices().length ? 'No hay ningún celular emparejado' : !this.communication.clients() ? 'Se enviará cuando el celular vuelva a conectarse' : undefined },
        { id: 'share-settings', label: 'Mostrar ajustes de compartir clips…' },
        { id: ContextMenuSeparator, label: '' },
        { id: 'seek', label: 'Ir al inicio', icon: '⏱', shortcutLabel: 'Doble clic' },
      ] }, (id) => {
        const action = containerActionOfMenuId(id);
        if (action) void this.saveEvents(action);
        else if (id === 'delete') void this.deleteSelectedEvents(true);
        else if (id === 'export-as-video') this.run(() => this.exportEventsAsVideo());
        else if (id === 'export-as-container') this.exportEventsAsContainer();
        else if (id === 'share-to-mobile') void this.shareEventsToMobile();
        else if (id === 'share-settings') void this.sharing.showSettings();
        else if (id === 'split') this.splitAtNeedle();
        else if (!this.sharedCodingAction(id)) this.run(() => this.eventAction(id, item));
      });
      return;
    }
    if (!item && track === 'event' && laneId) {
      // Hueco en la fila de un código: como la referencia, añadir un evento de ese código en la aguja.
      const lane = this.lanes().find((candidate) => candidate.id === laneId);
      this.contextMenu.open(x, y, { id: 'code-lane', label: lane?.label ?? 'Código', children: [
        { id: 'add-event', label: 'Añadir evento en la aguja' },
        { id: ContextMenuSeparator, label: '' },
        this.filterMenu(),
        this.selectMenu(),
        this.mergeMenu(),
        { id: ContextMenuSeparator, label: '' },
        { id: 'export-as-xml', label: 'Exportar como XML…', disabled: !this.coding.codes().length },
        { id: 'export-as-csv', label: 'Exportar como CSV…', disabled: !this.coding.codes().length },
      ] }, (id) => {
        if (id === 'add-event') this.run(() => {
          const time = Math.round(this.time());
          this.selectEventsOnly([this.coding.addEventAt(laneId, time)]);
          this.timelineView()?.reveal(laneId, time);
        });
        else this.sharedCodingAction(id);
      });
      return;
    }
    if (!item && track === 'event') {
      const codes: ContextMenuElement[] = this.track() === 'event' ? [] : [{ id: 'codes', label: 'Ver una fila por código' }, { id: ContextMenuSeparator, label: '' }];
      this.contextMenu.open(x, y, { id: 'coding', label: 'Secuencia de codificación', children: [...codes, ...this.codingMenu(null)] },
        (id) => (id === 'codes' ? this.showView('event') : void this.codeAction(id, null)));
      return;
    }
    if (!item) {
      this.contextMenu.open(x, y, { id: 'timeline', label: 'Línea de tiempo', children: [
        { id: 'paste', label: 'Pegar aquí', shortcutLabel: key('paste') },
        { id: 'selectAll', label: 'Seleccionar todo', shortcutLabel: key('selectAll') },
        { id: 'deselect', label: 'Deseleccionar', shortcutLabel: key('deselect'), disabled: !this.drawings.selection().length },
        { id: ContextMenuSeparator, label: '' },
        { id: 'addPause', label: 'Añadir pausa aquí (5 s)', shortcutLabel: key('addPause') },
      ] }, (id) => void this.menuAction(id, time));
      return;
    }
    const selected = this.drawings.selectedItems();
    const many = selected.length > 1;
    const locked = selected.length > 0 && selected.every((doc) => !!doc.options?.['isLocked']?.checked);
    const menu: ContextMenuElement = { id: 'drawing', label: item.label, children: [
      { id: 'delete', label: many ? `Eliminar ${selected.length} dibujos` : 'Eliminar', color: '#b42318', shortcutLabel: key('delete') },
      { id: 'cut', label: 'Cortar', shortcutLabel: key('cut') },
      { id: 'copy', label: 'Copiar', shortcutLabel: key('copy') },
      { id: 'paste', label: 'Pegar', shortcutLabel: key('paste') },
      { id: 'duplicate', label: 'Duplicar', shortcutLabel: key('duplicate') },
      { id: 'rename', label: 'Renombrar…', disabled: many, shortcutLabel: key('rename') },
      { id: ContextMenuSeparator, label: '' },
      { id: 'group', label: 'Agrupar', disabled: !this.drawings.canGroup() && !this.drawings.canGroupParental(item?.id ?? ''), children: [
        { id: 'group-standard', label: 'Estándar (sin padre)', disabled: !this.drawings.canGroup(), shortcutLabel: key('group') },
        { id: 'group-parental', label: `Parental ('${item?.label ?? ''}')`, disabled: !this.drawings.canGroupParental(item?.id ?? ''), shortcutLabel: key('group-parental') },
      ] },
      { id: 'ungroup', label: 'Desagrupar', disabled: !this.drawings.canUngroup(), shortcutLabel: key('ungroup') },
      { id: 'locked', label: 'Bloqueado en el lienzo', checked: locked },
      ...(item.hasChildren ? [{ id: 'expand', label: item.expanded ? 'Plegar' : 'Desplegar', shortcutLabel: key(item.expanded ? 'collapse' : 'expand') }] : []),
      { id: 'preset', label: 'Guardar como preset…', shortcutLabel: key('preset') },
      ...(this.updatePresetEligible(item) ? [{ id: 'update-preset', label: 'Actualizar preset' }] : []),
      { id: ContextMenuSeparator, label: '' },
      { id: 'snapIn', label: 'Ajustar inicio a la aguja', shortcutLabel: key('snapIn') },
      { id: 'snapOut', label: 'Ajustar fin a la aguja', shortcutLabel: key('snapOut') },
      { id: 'split', label: 'Dividir en la aguja', disabled: !this.canSplit() },
      { id: 'alignIn', label: 'Alinear inicios con el primero', disabled: !many },
      { id: 'alignOut', label: 'Alinear fines con el primero', disabled: !many },
      { id: ContextMenuSeparator, label: '' },
      { id: 'order', label: 'Orden', children: [
        { id: 'bringFront', label: 'Encima', icon: '↑', shortcutLabel: key('bringFront') },
        { id: 'sendBack', label: 'Debajo', icon: '↓', shortcutLabel: key('sendBack') },
      ] },
    ] };
    this.contextMenu.open(x, y, menu, (id) => void this.menuAction(id, time, item, locked));
  }

  /** Opciones sobre la secuencia de codificación; con `lane` también las del código. */
  private codingMenu(lane: TimelineLane | null): ContextMenuElement[] {
    const codes = this.coding.codes();
    const selected = this.coding.selectedCodeIds();
    const many = selected.length > 1;
    return [
      ...(lane ? [
        { id: 'rename', label: 'Renombrar…', disabled: many, shortcutLabel: timelineShortcutLabel('rename') },
        { id: 'duplicate', label: many ? `Duplicar ${selected.length} códigos` : 'Duplicar', shortcutLabel: timelineShortcutLabel('duplicate') },
        { id: 'delete', label: many ? `Eliminar ${selected.length} códigos` : 'Eliminar', color: '#b42318', shortcutLabel: timelineShortcutLabel('delete') },
        { id: ContextMenuSeparator, label: '' },
        { id: 'new-above', label: 'Código nuevo arriba' },
        { id: 'new-below', label: 'Código nuevo abajo' },
        { id: 'move', label: 'Mover', disabled: codes.length < 2, children: (() => {
          const others = codes.filter((code) => !selected.includes(code._id));
          return [
            { id: 'move-top', label: 'Al principio' },
            { id: 'move-bottom', label: 'Al final' },
            { id: ContextMenuSeparator, label: '' },
            { id: 'move-before-menu', label: 'Mover antes de', disabled: !others.length, children: others.map((code) => ({ id: `move-before:${code._id}`, label: code.name })) },
            { id: 'move-after-menu', label: 'Mover después de', disabled: !others.length, children: others.map((code) => ({ id: `move-after:${code._id}`, label: code.name })) },
          ];
        })() },
      ] : []),
      { id: 'new-element', label: 'Código nuevo', shortcutLabel: timelineShortcutLabel('addCode') },
      { id: ContextMenuSeparator, label: '' },
      { id: 'sort', label: 'Ordenar códigos', disabled: codes.length < 2, children: [
        { id: 'sort-a-z', label: 'Alfabéticamente (A-Z)' },
        { id: 'sort-z-a', label: 'Alfabéticamente (Z-A)' },
        { id: 'sort-events', label: 'Por número de eventos (más primero)' },
        { id: 'sort-events-reverse', label: 'Por número de eventos (menos primero)' },
        { id: 'sort-color', label: 'Por color' },
        { id: 'sort-color-reverse', label: 'Por color (al revés)' },
        { id: ContextMenuSeparator, label: '' },
        { id: 'sort-reset', label: 'Orden original' },
      ] },
      { id: 'reassign-order', label: 'Reasignar orden', disabled: !codes.length },
      { id: 'toggle-view-empty-codes', label: 'Ocultar códigos vacíos', checked: this.hideEmptyCodes(), shortcutLabel: timelineShortcutLabel('toggleEmptyCodes') },
      { id: ContextMenuSeparator, label: '' },
      this.filterMenu(),
      this.selectMenu(),
      this.mergeMenu(),
      { id: ContextMenuSeparator, label: '' },
      { id: 'load-template', label: 'Cargar plantilla…' },
      { id: 'save-template', label: 'Guardar plantilla…', disabled: !codes.length },
      { id: ContextMenuSeparator, label: '' },
      { id: 'import-xml', label: 'Importar XML…' },
      { id: 'export-as-xml', label: 'Exportar como XML…', disabled: !codes.length },
      { id: 'export-as-csv', label: 'Exportar como CSV…', disabled: !codes.length },
    ];
  }

  protected openLaneMenu({ lane, x, y }: TimelineLaneMenuEvent): void {
    this.contextMenu.open(x, y, { id: 'code', label: lane.label, children: this.codingMenu(lane) }, (id) => void this.codeAction(id, lane));
  }

  private async codeAction(id: string, lane: TimelineLane | null): Promise<void> {
    const codes = this.coding.codes();
    const selected = this.coding.selectedCodeIds();
    const index = lane ? codes.findIndex((code) => code._id === lane.id) : -1;
    const askName = async (title: string, name: string, action?: string): Promise<string | null> => {
      const data: RenamePopupData = { title, name, action };
      const result = await this.popups.showComponentPopup<string>(ComponentPopupType.Rename, data);
      return result.actionType === 'ok' && result.returnData?.trim() ? result.returnData.trim() : null;
    };
    switch (id) {
      case 'new-element':
      case 'new-above':
      case 'new-below': {
        // Como la referencia: propone «Código nuevo N».
        const name = await askName('Crear código', `Código nuevo ${codes.length + 1}`, 'Crear');
        if (!name) return;
        return this.run(() => {
          const created = this.coding.addCodeAt(name, id === 'new-element' || index < 0 ? null : id === 'new-above' ? index : index + 1);
          this.coding.selectCodes([created]);
          // Un código nuevo no tiene eventos: con los vacíos ocultos no se vería.
          if (this.hideEmptyCodes()) this.toggleHideEmptyCodes();
          // Como Metrica: la vista baja hasta el código nuevo (después de dibujar su fila).
          setTimeout(() => this.timelineView()?.reveal(created));
        });
      }
      case 'rename': {
        const code = codes.find((item) => item._id === (lane?.id ?? selected[0]));
        const name = code ? await askName('Renombrar código', code.name) : null;
        if (code && name) this.run(() => this.coding.renameCode(code._id, name));
        return;
      }
      case 'duplicate': return this.run(() => { this.coding.selectCodes(this.coding.duplicateCodes()); });
      case 'delete': {
        // Con el código se van sus eventos.
        if (this.blocked('event')) return;
        if ((await this.popups.showActionPopup(ActionPopupType.ConfirmDeleteElement)).actionType !== 'ok') return;
        return this.run(() => void this.coding.removeCodes());
      }
      case 'move-top': return this.run(() => this.coding.moveCodes(selected, 'top'));
      case 'move-bottom': return this.run(() => this.coding.moveCodes(selected, 'bottom'));
      case 'sort-a-z': return this.run(() => this.coding.sortCodes('name', 'asc'));
      case 'sort-z-a': return this.run(() => this.coding.sortCodes('name', 'desc'));
      case 'sort-events': return this.run(() => this.coding.sortCodes('events', 'desc'));
      case 'sort-events-reverse': return this.run(() => this.coding.sortCodes('events', 'asc'));
      case 'sort-color': return this.run(() => this.coding.sortCodes('color', 'asc'));
      case 'sort-color-reverse': return this.run(() => this.coding.sortCodes('color', 'desc'));
      case 'sort-reset': return this.run(() => this.coding.resetCodeOrder());
      case 'reassign-order': return this.run(() => this.coding.reassignCodeOrder());
      case 'toggle-view-empty-codes': return this.toggleHideEmptyCodes();
      case 'load-template':
      case 'save-template':
      case 'import-xml':
      case 'export-as-xml':
      case 'export-as-csv': return this.fileAction(id);
      default: {
        const [kind, target] = id.split(':');
        if (target && (kind === 'move-before' || kind === 'move-after')) {
          return this.run(() => this.coding.moveCodes(selected, kind === 'move-before' ? { before: target } : { after: target }));
        }
        this.sharedCodingAction(id);
      }
    }
  }

  /** Plantillas y exportaciones: piden el archivo y avisan el resultado. */
  private async fileAction(id: string): Promise<void> {
    const name = this.codingTitle() || 'codificacion';
    try {
      let message: string | null = null;
      if (id === 'import-xml') {
        const path = await this.dialogs.showOpenDialog('Importar XML', [{ name: 'XML', extensions: ['xml'] }]);
        if (path) {
          let imported: number;
          try {
            imported = await this.coding.importFile(path);
          } catch (error) {
            // Como en el panel de eventos: los repetidos solo entran si se confirma.
            if (!(error instanceof DuplicateCodingImportError)) throw error;
            const answer = await this.popups.showActionPopup(ActionPopupType.ConfirmDeleteElement, { title: 'Eventos repetidos',
              descriptions: [`${error.count} evento${error.count === 1 ? ' ya existe' : 's ya existen'} en esta secuencia. ¿Importarlos igual?`],
              buttons: [{ id: 'cancel', label: 'Cancelar' }, { id: 'ok', label: 'Importar duplicados', isDefault: true }] });
            if (answer.actionType !== 'ok') return;
            imported = await this.coding.importFile(path, undefined, true);
          }
          message = `${imported} evento${imported === 1 ? '' : 's'} importado${imported === 1 ? '' : 's'}`;
        }
      } else if (id === 'load-template') {
        const path = await this.dialogs.showOpenDialog('Cargar plantilla de códigos', [{ name: 'Plantilla de códigos', extensions: [CodingTemplateExtension] }]);
        if (path) { const added = await this.coding.importTemplate(path); message = added ? `Plantilla cargada: ${added} elemento${added === 1 ? '' : 's'} nuevo${added === 1 ? '' : 's'}` : 'La plantilla no traía nada nuevo'; }
      } else if (id === 'save-template') {
        const path = await this.dialogs.showSaveDialog('Guardar plantilla de códigos', [{ name: 'Plantilla de códigos', extensions: [CodingTemplateExtension] }], `${name}.${CodingTemplateExtension}`);
        if (path) { const codes = await this.coding.exportTemplate(path); message = `Plantilla guardada con ${codes} código${codes === 1 ? '' : 's'}`; }
      } else if (id === 'export-as-xml') {
        const path = await this.dialogs.showSaveDialog('Exportar como XML', [{ name: 'XML', extensions: ['xml'] }], `${name}.xml`);
        if (path) { const events = await this.coding.exportXml(path); message = `XML exportado con ${events} evento${events === 1 ? '' : 's'}`; }
      } else {
        const path = await this.dialogs.showSaveDialog('Exportar como CSV', [{ name: 'CSV', extensions: ['csv'] }], `${name}.csv`);
        if (path) { const events = await this.coding.exportCsv(path); message = `CSV exportado con ${events} evento${events === 1 ? '' : 's'}`; }
      }
      this.error.set('');
      if (message) flashStatus(this.statusBar, message);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  /** «Actualizar preset» solo para un dibujo elegido, sin padre, que vino de un preset guardado (como Metrica). */
  private updatePresetEligible(item: TimelineItem | null): boolean {
    if (!item || item.kind !== 'drawing' || this.drawings.selection().length !== 1) return false;
    const doc = this.drawings.items().find((d) => d._id === item.id);
    return !!doc?.presetId && !doc.parentId && this.visualizations.presets().some((p) => p.id === doc.presetId);
  }

  /** Lo que hace la franja de los jugadores, desde su menú o con el teclado (que no muestra qué está apagado: se dice). */
  private playerTrackingAction(id: string): void {
    if (id === 'hint') return this.playerTracking.toggleHint();
    const target = this.drawings.target();
    const media = target?.timeline.medias[0];
    if (!target || !media) return;
    const item = this.followItem();
    const ids = trackIdsOf(item).map(Number);
    if (id === 'stop') void this.playerTracking.cancelFollow(target);
    else if (this.blocked('players')) return;
    else if (!item || !ids.length) flashStatus(this.statusBar, 'Elige un dibujo asignado a los jugadores que quieres seguir');
    else if (this.playerTracking.isRunning(media.id)) flashStatus(this.statusBar, 'Los jugadores de este video ya se están procesando');
    else {
      void this.playerTracking.startFollow(target, ids, this.playerTracking.mediaSecondsAt(target, this.time(), this.editor.sequencePauses(target)), item._id)
        .then(({ skipped }) => { if (skipped.length) this.statusBar.setMessage('player-follow', `Sin caja en este cuadro (no se siguen): ${skipped.join(', ')}`); })
        .catch((error) => this.statusBar.setMessage('player-follow', `No se pudo iniciar: ${error instanceof Error ? error.message : error}`));
    }
  }

  private openFieldTrackingMenu(x: number, y: number): void {
    const target = this.drawings.target();
    const media = target?.timeline.medias[0];
    const running = this.fieldTracking.isRunning(media?.id);
    const result = this.fieldTracking.result(media?.id);
    const job = this.fieldTracking.job(media?.id);
    const children = [
      ...(job?.status === 'error' && job.message ? [{ id: 'error', label: job.message, disabled: true }, { id: ContextMenuSeparator, label: '' }] : []),
      running
        ? { id: 'cancel', label: fieldCancelLabel(job) }
        : { id: 'process', label: result ? 'Volver a calibrar el clip' : 'Calibrar campo automáticamente', disabled: !target || !media, shortcutLabel: timelineShortcutLabel('field-automatic') },
      { id: 'pitch', label: `Medidas de la cancha: ${pitchLabel(this.fieldTracking.pitchDimensions(target))}…`, disabled: !target || !media || running },
      { id: 'manual', label: 'Corregir cuadro manualmente', disabled: !result || running, shortcutLabel: timelineShortcutLabel('field-manual') },
      { id: 'improve', label: 'Mejorar este cuadro con W18', disabled: !result || running, shortcutLabel: timelineShortcutLabel('field-improve') },
      { id: 'lines', label: 'Mostrar líneas de calibración', checked: this.fieldTracking.linesVisible(), disabled: !result, shortcutLabel: 'I' },
      { id: ContextMenuSeparator, label: '' },
      { id: 'delete', label: 'Borrar calibración de campo', disabled: !result || running },
    ];
    this.contextMenu.open(x, y, { id: 'field-tracking', label: TrackNames.field, children }, (id) => this.fieldTrackingAction(id));
  }

  /** Lo que hace la franja de la cancha, desde su menú o con el teclado (que no muestra qué está apagado: se dice). */
  private fieldTrackingAction(id: string): void {
    const target = this.drawings.target();
    const media = target?.timeline.medias[0];
    if (!target || !media) return;
    if (!['lines', 'cancel'].includes(id) && this.blocked('field')) return;
    if (['manual', 'improve', 'lines'].includes(id) && !this.fieldTracking.result(media.id)) return flashStatus(this.statusBar, 'Primero calibra la cancha de este clip');
    if (['process', 'manual', 'improve'].includes(id) && this.fieldTracking.isRunning(media.id)) return flashStatus(this.statusBar, 'La cancha de este clip se está calibrando');
    if (id === 'process') void this.startFieldCalibration(target);
    else if (id === 'cancel') void this.fieldTracking.cancel(target);
    else if (id === 'pitch') void this.editPitchSize(target);
    else if (id === 'manual') this.fieldTracking.requestManual(target, this.time());
    else if (id === 'improve') void this.fieldTracking.improveAt(target, mediaTimeAt(this.time(), this.editor.sequencePauses(target))).catch((error) => this.statusBar.setMessage('field-tracking', `No se pudo mejorar el cuadro: ${error}`));
    else if (id === 'lines') this.fieldTracking.setLinesVisible(!this.fieldTracking.linesVisible());
    else if (id === 'delete') void this.deleteFieldTracking(target);
  }

  private hiddenBy(target: WorkspaceTimeline, without: 'field' | 'players'): string[] {
    const text = describeHidden(this.editor.items(target), without);
    return text ? [text] : [];
  }

  /** Como el de los jugadores: se confirma, porque no se puede deshacer. */
  private async deleteFieldTracking(target: WorkspaceTimeline): Promise<void> {
    const answer = await this.popups.showActionPopup(ActionPopupType.ConfirmDeleteElement, { title: 'Borrar calibración de campo',
      descriptions: ['Se borrará la calibración de la cancha de este clip, con sus correcciones a mano. Para recuperarla habrá que volver a calibrarlo.', ...this.hiddenBy(target, 'field')],
      buttons: [{ id: 'cancel', label: 'Cancelar', isDefault: true }, { id: 'ok', label: 'Borrar' }] });
    if (answer.actionType !== 'ok') return;
    // El aviso de un intento anterior ya no vale.
    this.statusBar.unsetMessage('field-tracking');
    await this.fieldTracking.remove(target).catch((error) => this.statusBar.setMessage('field-tracking', errorText(error)));
  }

  /** Ver o cambiar lo que mide la cancha, o medirla otra vez con el video. */
  private async editPitchSize(target: WorkspaceTimeline): Promise<void> {
    const data: PitchSizePopupData = { ...this.fieldTracking.pitchDimensions(target), origin: pitchOrigin(this.fieldTracking.pitchSize(target)) };
    const { actionType, returnData } = await this.popups.showComponentPopup<PitchDimensions>(ComponentPopupType.PitchSize, data);
    if (actionType === 'measure') return this.startFieldCalibration(target, true);
    if (actionType !== 'ok' || !returnData) return;
    const outdated = await this.fieldTracking.savePitchSize(target, returnData).catch((error) => {
      this.statusBar.setMessage('field-tracking', `No se pudieron guardar las medidas de la cancha: ${error}`);
      return false;
    });
    if (outdated) await this.startFieldCalibration(target);
  }

  /**
   * Como la referencia: se calibra la secuencia abierta (más 10 s a cada lado) y, si dura más
   * de 3 minutos, se pide confirmación antes, con la duración y un tiempo estimado.
   */
  private async startFieldCalibration(target: WorkspaceTimeline, remeasure = false): Promise<void> {
    const sequenceMs = fieldCalibrationSequenceMs(target);
    if (sequenceMs > LongFieldCalibrationMs) {
      const { startMs, endMs } = fieldCalibrationRange(target);
      const minutes = Math.round(sequenceMs / 60_000);
      const estimate = Math.max(1, Math.round(((endMs - startMs) * FieldCalibrationSecondsPerVideoSecond) / 60_000));
      const answer = await this.popups.showActionPopup(ActionPopupType.ConfirmLongTask, {
        title: 'Calibración larga',
        descriptions: [
          `Esta secuencia dura ${minutes} min. Calibrar el campo de toda la secuencia puede tardar unos ${estimate} min o más, y ocupa el procesador mientras tanto.`,
          'Para analizar una jugada, abre antes su clip: así se calibra solo ese tramo.',
        ],
        buttons: [{ id: 'cancel', label: 'Cancelar', isDefault: true }, { id: 'ok', label: 'Calibrar igualmente' }],
      });
      if (answer.actionType !== 'ok') return;
    }
    await this.fieldTracking.start(target, remeasure).catch((error) => this.statusBar.setMessage('field-tracking', `No se pudo iniciar la calibración: ${error}`));
  }

  /** Todo lo de los jugadores: detectarlos en el clip, seguir a los de un dibujo, ver sus recuadros y borrarlos. */
  private openPlayersMenu(x: number, y: number): void {
    const target = this.drawings.target();
    const media = target?.timeline.medias[0];
    const running = this.playerTracking.isRunning(media?.id);
    const result = this.playerTracking.result(media?.id);
    const job = this.playerTracking.job(media?.id);
    const chosen = trackIdsOf(this.followItem()).length;
    const separator = { id: ContextMenuSeparator, label: '' };
    const children: ContextMenuElement[] = [
      ...(job?.status === 'error' ? [{ id: 'error', label: `Último intento falló: ${job.message ?? 'error'}`, disabled: true }, separator] : []),
      running
        ? { id: 'cancel', label: `Cancelar la detección (${((job?.progress ?? 0) * 100).toFixed(0)} %)` }
        : { id: 'process', label: result ? 'Volver a detectar en todo el clip' : 'Detectar jugadores en todo el clip', disabled: !target || !media },
      { id: 'segment', label: 'Detectar solo cerca de la aguja (±10 s)', disabled: !target || !media || running },
      separator,
      this.playerTracking.isFollowing(media?.id)
        ? { id: 'stop', label: 'Dejar de seguir', shortcutLabel: timelineShortcutLabel('follow-players') }
        : { id: 'auto', label: chosen ? `Seguir a los del dibujo elegido (${chosen})` : 'Seguir a los del dibujo elegido', shortcutLabel: timelineShortcutLabel('follow-players'), disabled: !target || !media || !chosen || running,
            tooltip: chosen ? undefined : 'Elige un dibujo con «Tracking de jugadores» y haz clic sobre los jugadores' },
      separator,
      { id: 'hint', label: 'Mostrar los recuadros de los jugadores', checked: this.playerTracking.showHint(), shortcutLabel: 'U' },
      { id: 'delete', label: 'Borrar los jugadores detectados', disabled: !result || running },
    ];
    this.contextMenu.open(x, y, { id: 'player-tracking', label: TrackNames.players, children },
      (id) => (['hint', 'stop', 'auto'].includes(id) ? this.playerTrackingAction(id) : this.clipTrackingAction(id)));
  }

  private clipTrackingAction(id: string): void {
    const target = this.drawings.target();
    if (!target) return;
    if (id === 'cancel') return void this.playerTracking.cancel(target);
    if (this.blocked('players')) return;
    if (id === 'process') void this.processClipTracking(target, !!this.playerTracking.result(target.timeline.medias[0]?.id));
    else if (id === 'delete') void this.deleteClipTracking(target);
    else if (id === 'segment') {
      void this.playerTracking.startSegment(target, this.playerTracking.mediaSecondsAt(target, this.time(), this.editor.sequencePauses(target)))
        .catch((error) => this.statusBar.setMessage('clip-tracking', `No se pudo iniciar el tramo: ${error}`));
    }
  }

  /** Como la referencia: si ya hay tracking, procesar otra vez lo reemplaza y se confirma antes. */
  private async processClipTracking(target: WorkspaceTimeline, replaces: boolean): Promise<void> {
    if (replaces) {
      const answer = await this.popups.showActionPopup(ActionPopupType.ConfirmDeleteElement, { title: 'Volver a procesar',
        descriptions: ['Los jugadores de este video se detectarán otra vez y se perderá lo corregido a mano. Cada uno conserva su número, y tus dibujos lo siguen.'],
        buttons: [{ id: 'cancel', label: 'Cancelar' }, { id: 'ok', label: 'Volver a procesar', isDefault: true }] });
      if (answer.actionType !== 'ok') return;
    }
    await this.playerTracking.start(target).catch((error) => this.statusBar.setMessage('clip-tracking', `No se pudo iniciar el tracking: ${error}`));
  }

  private async deleteClipTracking(target: WorkspaceTimeline): Promise<void> {
    const answer = await this.popups.showActionPopup(ActionPopupType.ConfirmDeleteElement, { title: 'Borrar tracking de jugadores',
      descriptions: ['Se borrarán los jugadores seguidos de este video. Para recuperarlos habrá que volver a procesar el clip.', ...this.hiddenBy(target, 'players')],
      buttons: [{ id: 'cancel', label: 'Cancelar', isDefault: true }, { id: 'ok', label: 'Borrar' }] });
    if (answer.actionType !== 'ok') return;
    // El aviso de un intento anterior ya no vale.
    this.statusBar.unsetMessage('clip-tracking');
    await this.playerTracking.remove(target).catch((error) => this.statusBar.setMessage('clip-tracking', errorText(error)));
  }

  protected runCommand(command: TimelineCommand): void {
    // Croma, cancha y jugadores son del vídeo: valen en las dos vistas.
    const ofVideo = command === 'chroma' || command === 'follow-players' || command.startsWith('field-');
    if (this.track() === 'event' && !ofVideo) return this.codingCommand(command);
    if (command === 'deselect') return this.clearSelection();
    // En pistas, lo que haya elegido: dibujos o eventos.
    if (EventCommands.has(command) && !this.drawings.selection().length && this.coding.selectedEventIds().length) return this.codingCommand(command);
    void this.menuAction(command, this.time(), null, false, true);
  }

  /** Atajos en la secuencia de codificación (como su panel en Metrica): actúan sobre eventos o códigos, nunca sobre dibujos. */
  private codingCommand(command: TimelineCommand): void {
    const events = this.coding.selectedEventIds();
    const codes = this.coding.selectedCodeIds();
    const now = Math.round(this.time());
    const first = this.coding.events().find((event) => event._id === events[0]);
    if (EventEdits.has(command) && (events.length || codes.length) && this.blocked('event')) return;
    switch (command) {
      case 'selectAll': return this.selectEventsOnly(this.eventsTo('both'));
      case 'deselect': return this.selectEventsOnly([]);
      case 'addCode':
        // Como la referencia: grabando, «C» no crea códigos si es el atajo de un código (el pad graba con ella).
        if (!this.padService.editing() && this.coding.codes().some((code) => String((code.options as Record<string, any>)['shortcut']?.text ?? '').toLowerCase() === 'c')) return;
        return void this.codeAction('new-element', null);
      case 'toggleEmptyCodes': return this.toggleHideEmptyCodes();
      case 'exportVideo': if (events.length && this.media()) this.run(() => this.exportEventsAsVideo()); return;
      case 'exportContainer': if (events.length && this.media() && !this.containers.progress()) this.exportEventsAsContainer(); return;
      case 'delete':
        if (events.length) void this.deleteSelectedEvents(false);
        else if (codes.length) void this.codeAction('delete', null);
        return;
      case 'snapIn': return this.run(() => void this.coding.setEventsEdges(events, now, null));
      case 'snapOut': return this.run(() => void this.coding.setEventsEdges(events, null, now));
      case 'alignIn': if (first && events.length > 1) this.run(() => void this.coding.setEventsEdges(events, first.startTime, null)); return;
      case 'alignOut': if (first && events.length > 1) this.run(() => void this.coding.setEventsEdges(events, null, first.endTime)); return;
      case 'rename':
      case 'duplicate': if (codes.length && !events.length) void this.codeAction(command, null); return;
      default: return;
    }
  }

  private async menuAction(id: string, time: number, item: TimelineItem | null = null, locked = false, fromKeyboard = false): Promise<void> {
    const target = this.drawings.target();
    if (!target) return;
    const ids = this.drawings.selection();
    if ((DrawingEdits.has(id) && ids.length && this.blocked('drawing')) || (id === 'addPause' && this.blocked('video'))) return;
    switch (id) {
      case 'split': return this.splitAtNeedle();
      // Con el teclado, en la aguja; desde el menú, donde se hizo clic.
      case 'addPause': return this.run(() => void this.editor.addPause(target, fromKeyboard ? this.time() : time));
      case 'delete': {
        if (!ids.length) return;
        // Con el teclado se borra directo (se puede deshacer), como en el lienzo; desde el menú se confirma, como en la lista.
        if (!fromKeyboard && (await this.popups.showActionPopup(ActionPopupType.ConfirmDeleteElement)).actionType !== 'ok') return;
        return this.run(() => this.drawings.remove());
      }
      case 'cut': return this.run(() => { if (ids.length && this.drawings.copy()) this.drawings.remove(); });
      case 'copy': return this.run(() => void this.drawings.copy());
      // Pegar desde el menú va al tiempo donde se hizo clic; con el teclado, a la aguja.
      case 'paste': return this.run(() => { if (!fromKeyboard) this.seek(time); this.drawings.paste(); });
      case 'duplicate': return this.run(() => { if (ids.length) this.drawings.duplicate(); });
      case 'selectAll': return this.drawings.select(this.drawings.items().filter((doc) => doc.options?.['isSelectable']?.checked !== false).map((doc) => doc._id));
      case 'deselect': return this.drawings.select([]);
      case 'group':
      case 'group-standard': return this.run(() => { if (this.drawings.canGroup()) this.drawings.group(); });
      // El padre es el del menú o, con el teclado, el primero que se eligió (como Metrica).
      case 'group-parental': return this.run(() => { const parent = item?.id ?? ids[0]; if (this.drawings.canGroupParental(parent)) this.drawings.groupParental(parent); });
      case 'ungroup': return this.run(() => { if (this.drawings.canUngroup()) this.drawings.ungroup(); });
      case 'locked': return this.run(() => this.editor.setLocked(target, ids, !locked));
      case 'expand':
      case 'collapse': {
        // El menú muestra uno u otro; con el teclado, sólo si el elegido está al revés (como Metrica).
        const bar = item ?? (ids.length === 1 ? this.items().find((candidate) => candidate.id === ids[0]) : null);
        if (bar?.hasChildren && (item || !!bar.expanded === (id === 'collapse'))) this.toggleExpand(bar);
        return;
      }
      case 'chroma': if (this.media()) this.layout.reveal('canvas-options'); return;
      case 'field-automatic': return this.fieldTrackingAction('process');
      case 'field-manual': return this.fieldTrackingAction('manual');
      case 'field-improve': return this.fieldTrackingAction('improve');
      case 'follow-players': return this.playerTrackingAction(this.playerTracking.isFollowing(target.timeline.medias[0]?.id) ? 'stop' : 'auto');
      case 'bringFront':
      case 'sendBack': return this.run(() => this.editor.moveOrder(target, ids, id === 'bringFront' ? 'up' : 'down'));
      case 'snapIn': return this.run(() => { if (ids.length) this.editor.setEdges(target, ids, this.time(), null); });
      case 'snapOut': return this.run(() => { if (ids.length) this.editor.setEdges(target, ids, null, this.time()); });
      case 'alignIn':
      case 'alignOut': {
        // Como Metrica: la referencia es el primero de la selección.
        const first = this.drawings.items().find((doc) => doc._id === ids[0]);
        if (!first || ids.length < 2) return;
        return this.run(() => this.editor.setEdges(target, ids, id === 'alignIn' ? first.startTime : null, id === 'alignOut' ? first.endTime : null));
      }
      case 'rename': {
        const doc = ids.length === 1 ? this.drawings.selectedItems()[0] : null;
        if (!doc) return;
        const data: RenamePopupData = { title: 'Renombrar dibujo', name: doc.name };
        const result = await this.popups.showComponentPopup<string>(ComponentPopupType.Rename, data);
        if (result.actionType === 'ok' && result.returnData?.trim()) this.run(() => this.editor.rename(target, doc._id, result.returnData!));
        return;
      }
      case 'update-preset': {
        // Como la referencia: el dibujo elegido y sus hijos reemplazan el contenido del preset del que vino.
        if (!item) return;
        const doc = this.drawings.items().find((d) => d._id === item.id);
        if (!doc?.presetId || !this.updatePresetEligible(item)) return;
        const all = this.drawings.items();
        const chosen = new Set([doc._id]);
        let grew = true;
        while (grew) { grew = false; for (const d of all) if (d.parentId && chosen.has(d.parentId) && !chosen.has(d._id)) { chosen.add(d._id); grew = true; } }
        return this.run(() => this.visualizations.updatePreset(doc.presetId!, all.filter((d) => chosen.has(d._id))));
      }
      case 'preset': {
        const docs = this.drawings.selectedItems();
        if (!docs.length) return;
        const data: RenamePopupData = { title: 'Guardar como preset', action: 'Guardar', name: docs.length === 1 ? docs[0].name : 'Visualización' };
        const result = await this.popups.showComponentPopup<string>(ComponentPopupType.Rename, data);
        if (result.actionType !== 'ok' || !result.returnData?.trim()) return;
        // El preset lleva también los hijos de los grupos elegidos.
        const all = this.drawings.items();
        const chosen = new Set(docs.map((doc) => doc._id));
        let grew = true;
        while (grew) {
          grew = false;
          for (const doc of all) if (doc.parentId && chosen.has(doc.parentId) && !chosen.has(doc._id)) { chosen.add(doc._id); grew = true; }
        }
        return this.run(() => void this.visualizations.savePreset(result.returnData!.trim(), all.filter((doc) => chosen.has(doc._id))));
      }
    }
  }

  /** Elimina los eventos elegidos (desde el menú se confirma; con la tecla, directo y se puede deshacer). */
  private async deleteSelectedEvents(confirm: boolean): Promise<void> {
    const ids = this.coding.selectedEventIds();
    if (!ids.length || this.blocked('event')) return;
    if (confirm && (await this.popups.showActionPopup(ActionPopupType.ConfirmDeleteElement)).actionType !== 'ok') return;
    this.run(() => void this.coding.removeEvents(ids));
  }

  private eventAction(id: string, item: TimelineItem): void {
    if (EventEdits.has(id) && this.blocked('event')) return;
    const now = Math.round(this.time());
    const ids = this.coding.selectedEventIds().length ? this.coding.selectedEventIds() : [item.id];
    // Como la referencia: ajustar actúa sobre todos los elegidos; alinear toma como referencia el evento clicado.
    if (id === 'syncAll') this.coding.syncEventsToTime(now);
    else if (id === 'syncClicked') this.coding.syncEventsToTime(now, item.id);
    else if (id === 'alignIn') this.coding.setEventsEdges(ids, item.start, null);
    else if (id === 'alignOut') this.coding.setEventsEdges(ids, null, item.end);
    else if (id === 'seek') this.seek(item.start);
    else if (id === 'snapIn') this.coding.setEventsEdges(ids, now, null);
    else if (id === 'snapOut') this.coding.setEventsEdges(ids, null, now);
  }

  /** Lo elegido que la aguja puede partir en dos: dibujos o, si no hay ninguno, eventos. */
  private readonly splittable = computed<{ drawings: readonly string[]; events: readonly string[] }>(() => {
    const at = Math.round(this.time());
    const crosses = (item: { startTime: number; endTime: number }) => item.startTime < at && item.endTime > at;
    const drawings = this.drawings.selectedItems();
    if (drawings.length) {
      const free = this.trackState.isLocked('drawing') ? [] : drawings.filter((item) => item.options && !item.options['isLocked']?.checked && crosses(item));
      return { drawings: free.map((item) => item._id), events: [] };
    }
    const chosen = new Set(this.trackState.isLocked('event') ? [] : this.coding.selectedEventIds());
    return { drawings: [], events: chosen.size ? this.coding.events().filter((event) => chosen.has(event._id) && crosses(event)).map((event) => event._id) : [] };
  });
  protected readonly canSplit = computed(() => this.splittable().drawings.length + this.splittable().events.length > 0);

  /** Parte en la aguja lo elegido y deja elegida la parte de la derecha. */
  protected splitAtNeedle(): void {
    const target = this.drawings.target();
    const { drawings, events } = this.splittable();
    this.run(() => {
      if (target && drawings.length) this.drawings.select(this.editor.split(target, drawings, this.time()));
      else if (events.length) this.coding.selectEvents(this.coding.splitEvents(events, this.time()));
    });
  }

  private run(action: () => void): void {
    try {
      action();
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected toggleExpand(item: TimelineItem): void {
    const next = new Set(this.expanded());
    if (next.has(item.id)) next.delete(item.id); else next.add(item.id);
    this.expanded.set(next);
  }

  /** Shift+clic: suma o quita la barra de la selección (dibujos con dibujos, eventos con eventos). */
  protected toggle(item: TimelineItem): void {
    if (item.kind === 'event') {
      const events = this.coding.selectedEventIds();
      this.drawings.select([]);
      return this.coding.selectEvents(events.includes(item.id) ? events.filter((id) => id !== item.id) : [...events, item.id]);
    }
    if (item.kind !== 'drawing') return this.choose(item);
    this.coding.selectEvents([]);
    const selection = this.drawings.selection();
    this.drawings.select(selection.includes(item.id) ? selection.filter((id) => id !== item.id) : [...selection, item.id]);
  }

  /** Recuadro de selección: reemplaza lo elegido o, con Mayús, se suma. */
  protected chooseMany({ items, additive }: { items: readonly TimelineItem[]; additive: boolean }): void {
    const ids = items.map((item) => item.id);
    if (items[0]?.kind === 'event') return this.selectEventsOnly(additive ? [...new Set([...this.coding.selectedEventIds(), ...ids])] : ids);
    this.coding.selectEvents([]);
    this.drawings.select(additive ? [...new Set([...this.drawings.selection(), ...ids])] : ids);
  }

  /** Mover o recortar varias barras: los dibujos en un solo paso de deshacer. */
  protected editMany(edits: TimelineIntervalEdit[]): void {
    try {
      const target = this.drawings.target();
      const drawings = edits.filter((edit) => edit.item.kind === 'drawing');
      if (drawings.length) {
        if (!target) throw new Error('No hay una secuencia de dibujos abierta');
        this.editor.updateIntervals(target, drawings.map(({ item, start, end }) => ({ id: item.id, ...this.clip(start, end) })), true, drawings[0].step ?? null);
      }
      // Los eventos, juntos en un paso de deshacer (y con su código nuevo si se soltaron en otra fila).
      const events = edits.filter((edit) => edit.item.kind === 'event')
        .map(({ item, start, end, laneId }) => ({ id: item.id, ...this.clip(start, end), ...(laneId ? { codeId: laneId } : {}) }));
      const moved = edits.some((edit) => edit.start !== edit.item.start && edit.end !== edit.item.end);
      if (events.length) this.coding.moveEvents(events, moved || edits.some((edit) => !!edit.laneId), edits[0].step ?? null);
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  private clip(start: number, end: number): { startTime: number; endTime: number } {
    const lower = this.range().start;
    const upper = this.range().end;
    const startTime = Math.max(lower, Math.min(upper - 1, Math.round(start)));
    return { startTime, endTime: Math.max(startTime + 1, Math.min(upper, Math.round(end))) };
  }

  protected edit({ item, start, end, laneId, step }: TimelineIntervalEdit): void {
    try {
      const lower = this.range().start;
      const upper = this.range().end;
      const clippedStart = Math.max(lower, Math.min(upper - 1, Math.round(start)));
      const clippedEnd = Math.max(clippedStart + 1, Math.min(upper, Math.round(end)));
      if (item.kind === 'event' && laneId) this.coding.moveEvents([{ id: item.id, startTime: clippedStart, endTime: clippedEnd, codeId: laneId }]);
      else if (item.kind === 'event') this.coding.setEventInterval(item.id, clippedStart, clippedEnd, step ?? null);
      else {
        const target = this.drawings.target();
        if (!target) throw new Error('No hay una secuencia de dibujos abierta');
        this.editor.updateIntervals(target, [{ id: item.id, startTime: clippedStart, endTime: clippedEnd }], true, step ?? null);
      }
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }
}
