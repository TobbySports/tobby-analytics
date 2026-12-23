import { CodingFiltersComponent } from '../coding-search/coding-filters.component';
import { DefaultCodingFilters, filterCodingEvents, hasActiveCodingFilter, type CodingFilters } from '../coding-search/utils/coding-filter.utils';
import { Component, computed, effect, inject, input, OnDestroy, OnInit, signal, untracked, viewChild } from '@angular/core';
import { ExportVideoService } from '../../core/services/export/export-video.service';
import { ExportContainerService } from '../../core/services/export/export-container.service';
import { ShareClipsService } from '../../core/services/communication/share-clips.service';
import { CommunicationService } from '../../core/services/communication/communication.service';
import { Subscription } from 'rxjs';
import { TimelineComponent, timelineShortcutLabel, type TabMenuItem, type TimelineLane, type TimelineLaneEvent, type TimelineLaneMenuEvent, type TimelineLaneMoveEvent, type TimelineLaneToolEvent, type TimelineLaneTools, type TimelineStrip, type TimelineCommand, type TimelineIntervalEdit, type TimelineItem, type TimelineMenuEvent, type TimelineTrack, type TimelineView } from '../../core/components/timeline/timeline.component';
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
import { getContrastColor } from '../../core/utils/color.utils';
import { LocalStorageService } from '../../core/services/local-storage/local-storage.service';
import type { RenamePopupData } from '../../core/components/blocking-popup/blocking-popup.component';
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
import { AnnotationEditorService } from '../../core/services/rendering/annotation-editor.service';
import { DrawingSessionService } from '../../core/services/rendering/drawing-session.service';
import { ComponentType } from '../../core/models/flexible-layout/component-type.model';
import { CodingTimelineShortcutAction } from '../../core/models/shortcuts/shortcut-actions.model';
import { ContainerActionType } from '../../core/services/coding/models/container-action.model';
import { ClipRecorderService } from '../../core/services/recording/clip-recorder.service';
import { ShortcutService } from '../../core/services/shortcut.service';
import { StatusBarService } from '../../core/services/status-bar.service';
import { AutomatedTrackingDataService } from '../../core/services/automated-tracking-data.service';
import { trackIdsOf } from '../../core/services/rendering/element-settings/track-list';
import type { WorkspaceTimeline } from '../../core/services/organizer/organizer-bridges';
import {
  FieldCalibrationSecondsPerVideoSecond, FieldTrackingService, LongFieldCalibrationMs, fieldCalibrationRange, fieldCalibrationSequenceMs,
} from '../../core/services/field-tracking.service';
import { DuplicateCodingImportError } from '../../core/services/coding/coding-import';
import { FileDialogService } from '../../core/services/file-dialog.service';
import { CodingTemplateExtension } from '../../core/services/coding/coding-export';
import { containerActionOfMenuId, flashStatus, saveAsClipMenuItems, saveEventsAsClips, type ClipMenuTarget } from '../coding-events/save-events-as-clips';
import { drawingTimelineVisual } from './timeline-drawing.utils';
import { RecordingService } from '../../core/services/recording/recording.service';
import { LiveCaptureService } from '../../core/services/capture/live-capture.service';
import { timelineWorkspaceTabs } from './timeline-workspace-tabs.utils';
import { fieldCalibrationStripVisuals, misalignedRanges } from './field-calibration-strip.utils';

/** Dueño del mensaje de la barra de estado que pone la línea de tiempo. */
const HintId = 'timeline-hint';

/** Conecta los carriles reutilizables con la secuencia abierta y su reproductor. */
@Component({
  selector: 'app-timeline-panel',
  imports: [TimelineComponent, CodingFiltersComponent],
  template: `
    @if (coding.timeline() && filter().enabled) {
      <app-coding-filters [filters]="filter()" [passingDurations]="passingDurations()" (filtersChange)="setFilter($event)" (add)="openFilterAddMenu($event)" />
    }
    <app-timeline [items]="items()" [start]="range().start" [end]="range().end" [time]="time()" [fps]="playback().fps" [playing]="playing()"
      [focusStart]="focus().start" [focusEnd]="focus().end" [focusMax]="baseRange().end"
      [showMedia]="!!media()" [recordingStart]="clips.state()?.recordingStartTime ?? null" [lanes]="lanes()" (laneChoose)="chooseLane($event)" (laneMenu)="openLaneMenu($event)"
      (seek)="seek($event)" (scrub)="seek($event)" (focusEdit)="editFocus($event)" (choose)="choose($event)" (itemToggle)="toggle($event)"
      (clearSelection)="clearSelection()" (toggleExpand)="toggleExpand($event)" (menu)="openMenu($event)" (shortcutCommand)="runCommand($event)" [strips]="strips()" (stripMenu)="openStripMenu($event)" [mediaLabel]="mediaLabel()" [mediaTitle]="drawings.target()?.timeline?.name ?? ''" [codingTitle]="codingTitle()" [tabMenus]="tabMenus()" (tabMenuAction)="tabMenuAction($event)" (edit)="edit($event)" (editMany)="editMany($event)" (viewChange)="view.set($event)"
      [activeTab]="activeWorkspace()" [workspaceTabs]="workspaceTabs()" [contextKey]="contextKey()" (workspaceTab)="openWorkspace($event)"
      (trackChange)="selectTrack($event)" (hint)="showHint($event)"
      (activate)="onActivate($event)" [codingActive]="!!coding.timeline()" [laneTools]="laneTools()" (laneTool)="onLaneTool($event)" (laneMove)="onLaneMove($event)" />
    @if (error() || clips.error()) { <p role="alert">{{ error() || clips.error() }}</p> }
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
  private readonly dialogs = inject(FileDialogService);
  private addedShortcuts: ReturnType<ShortcutService['addByScopes']> | null = null;
  /** Nombre de la secuencia de codificación abierta (para su pestaña). */
  protected readonly codingTitle = computed(() => {
    const ref = this.coding.timeline();
    if (!ref) return '';
    this.editor.revision();
    const doc = this.databases.get(ref.workspaceId)?.getById(DatabaseType.Timeline, ref._id) as { name?: string } | null | undefined;
    return doc?.name ?? '';
  });
  /** Franjas de procesamiento encima de la línea de tiempo. */
  protected readonly strips = computed<readonly TimelineStrip[]>(() => {
    const chroma = this.drawings.chromaColors().length;
    return [
      { id: 'chroma', label: 'Croma', color: '#c3e64b', active: chroma > 0,
        hint: chroma ? `Croma: ${chroma} color${chroma > 1 ? 'es' : ''} recortado${chroma > 1 ? 's' : ''}` : 'Croma: sin colores' },
      this.fieldTrackingStrip(),
      this.playerTrackingStrip(),
      this.clipTrackingStrip(),
    ];
  });
  private fieldTrackingStrip(): TimelineStrip {
    const target = this.drawings.target();
    const media = target?.timeline.medias[0];
    const job = this.fieldTracking.job(media?.id);
    const result = this.fieldTracking.result(media?.id);
    const base = { id: 'field-tracking', label: 'Tracking de campo', color: '#ff4fc4' };
    if (!this.media() || !media) return { ...base, active: false, disabled: true, hint: 'Necesita una secuencia con video' };
    if (job?.status === 'running') return { ...base, active: false, progress: job.progress,
      hint: `Calibrando campo: ${(job.progress * 100).toFixed(1)} %${job.message ? ` · ${job.message}` : ''}` };
    if (job?.status === 'error') return { ...base, active: !!result, hint: `Falló la calibración: ${job.message ?? 'error'}` };
    if (result) {
      const usable = result.confirmedAnchors + result.propagatedFrames;
      const visuals = fieldCalibrationStripVisuals(result);
      const misalignedMs = misalignedRanges(result.alignment ?? []).reduce((total, range) => total + range.end - range.start, 0);
      return { ...base, active: usable > 0, segments: visuals.segments, markers: visuals.markers,
        hint: `${result.confirmedAnchors} anclas, ${result.propagatedFrames} propagados, ${result.gaps} huecos · ${result.device || 'dispositivo anterior'}${result.resumedFrames ? ` · ${result.resumedFrames} reutilizados` : ''}${misalignedMs > 0 ? ` · en rojo, ${(misalignedMs / 1000).toFixed(1)} s desalineados` : ''}` };
    }
    return { ...base, active: false, hint: 'Calibrar automáticamente el campo' };
  }
  /** Dibujo elegido con «Tracking de Jugadores» marcado (sus jugadores son los que se siguen). */
  private followItem() {
    const ids = this.drawings.selection();
    if (ids.length !== 1) return null;
    const item = this.drawings.items().find((v) => v._id === ids[0]);
    return item?.options?.['isTracking']?.checked ? item : null;
  }
  /** Franja del Tracking de Jugadores (elegidos con clics): con progreso mientras sigue. */
  private playerTrackingStrip(): TimelineStrip {
    const media = this.drawings.target()?.timeline.medias[0];
    const job = this.playerTracking.followJob(media?.id);
    const base = { id: 'player-tracking', label: 'Tracking de jugadores', color: '#ff8a00' };
    if (!this.media() || !media) return { ...base, active: false, disabled: true, hint: 'Necesita una secuencia con video' };
    if (job?.status === 'running') {
      const span = Math.max(job.endSeconds - job.startSeconds, 1e-3);
      const players = `${job.trackIds.length} jugador${job.trackIds.length > 1 ? 'es' : ''}`;
      if (job.message === 'verificando') {
        // La vuelta va del final al principio: el avance es lo que ya se revisó.
        return { ...base, active: true, progress: Math.min(1, Math.max(0, (job.endSeconds - job.seconds) / span)),
          hint: `Verificando hacia atrás a ${players} (que no haya cambiado de persona): falta ${(job.seconds - job.startSeconds).toFixed(1)} s. Cualquier clic o tecla lo detiene` };
      }
      return { ...base, active: true, progress: Math.min(1, (job.seconds - job.startSeconds) / span),
        hint: `Siguiendo a ${players}: ${(job.seconds - job.startSeconds).toFixed(1)} s. Cualquier clic o tecla lo detiene` };
    }
    if (job?.status === 'error') return { ...base, label: 'Tracking de jugadores ⚠', active: false, hint: `No se pudo seguir: ${job.message ?? 'error'}` };
    const item = this.followItem();
    const players = trackIdsOf(item).length;
    return { ...base, active: players > 0,
      hint: item ? (players ? `${players} jugador${players > 1 ? 'es' : ''} en el dibujo: abre el menú para seguirlos desde aquí` : 'Haz clic sobre los jugadores en el video para elegirlos')
        : 'Elige un dibujo con «Tracking de Jugadores» marcado y haz clic sobre los jugadores' };
  }
  /** Franja del tracking de clip completo: activa si el video ya tiene jugadores seguidos; con progreso mientras procesa. */
  private clipTrackingStrip(): TimelineStrip {
    const target = this.drawings.target();
    const media = target?.timeline.medias[0];
    const job = this.playerTracking.job(media?.id);
    const result = this.playerTracking.result(media?.id);
    const base = { id: 'clip-tracking', label: 'Tracking de clip completo', color: '#ffd84d' };
    if (!this.media() || !media) return { ...base, active: false, disabled: true, hint: 'Necesita una secuencia con video' };
    if (job?.status === 'running') {
      return { ...base, active: false, progress: job.progress, hint: `Procesando tracking de clip completo: ${(job.progress * 100).toFixed(1)} %. Abre el menú para cancelar` };
    }
    if (job?.status === 'error') return { ...base, label: 'Tracking de clip completo ⚠', active: !!result, hint: `No se pudo procesar: ${job.message ?? 'error'}` };
    if (result) {
      const s = result.tracks.stats;
      return { ...base, active: true, hint: `Tracking de clip completo: ${s.tracks} jugadores (${s.team0} + ${s.team1}, ${s.referees} árbitros, ${s.others} otros) en ${result.seconds.toFixed(0)} s con ${result.device}` };
    }
    return { ...base, active: false, hint: 'Procesar tracking de clip completo para fútbol' };
  }

  private readonly storage = inject(LocalStorageService);
  /** Ocultar los códigos sin eventos (como «Ocultar códigos vacíos» de la referencia; se recuerda). */
  protected readonly hideEmptyCodes = signal(false);
  /** Pestaña abierta en la línea de tiempo: los atajos actúan sobre ella. */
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
  protected readonly activeWorkspace = signal<'media' | 'coding' | 'live' | 'export'>('media');
  protected readonly workspaceTabs = computed(() => timelineWorkspaceTabs(this.recording.state(), this.recording.error(), this.exportVideo.jobs()));
  protected readonly contextKey = computed(() => `${this.drawings.target()?.workspace.id ?? ''}|${this.drawings.target()?.timeline._id ?? ''}|${this.coding.timeline()?._id ?? ''}|${this.activeWorkspace()}`);

  protected selectTrack(track: TimelineTrack): void {
    this.track.set(track);
    this.activeWorkspace.set(track === 'drawing' ? 'media' : 'coding');
  }

  protected openWorkspace(id: string): void {
    if (id !== 'live' && id !== 'export') return;
    this.activeWorkspace.set(id);
    this.layout.reveal(id === 'live' ? 'capture' : 'export');
  }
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
    const pad = this.layout.layout().columns.flatMap((column) => column.panels).find((panel) => panel.id === 'coding');
    return { recording: !this.padService.editing(), pad: !!pad && !pad.collapsed, filter: this.filter().enabled, hideEmpty: this.hideEmptyCodes() };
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
        id: code._id, label: code.name, color, textColor: getContrastColor(color), selected: selected.has(code._id),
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
  protected readonly items = computed<readonly TimelineItem[]>(() => {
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
    // Como Metrica: cada evento muestra su número dentro del código; la barra de estado dice «#n Código: orden › etiquetas».
    const events = [...this.eventsByCode().values()].flatMap((list) => list.map((event, index) => {
      const lane = lanes.get(event.codeId);
      const order = String(index + 1);
      const hint = [`#${lane?.number ?? ''} ${names.get(event.codeId) ?? 'Evento'}: ${order}`, ...event.tagIds.flatMap((id) => tagNames.get(id) ?? [])].join(' › ');
      return {
        id: event._id, kind: 'event' as const, label: order, laneId: event.codeId, hint,
        start: event.startTime, end: event.endTime, color: event.options.color?.color || '#08788a', selected: selectedEvents.has(event._id),
        textColor: getContrastColor(event.options.color?.color || '#08788a'), dimmed: active && !passing.has(event._id), playing: event._id === played,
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
          start: item.startTime, end: item.endTime, color: '#664399',
          // Como en Metrica: en la línea de tiempo sólo frena el bloqueo (grupos y visualizaciones también se mueven).
          locked: !item.options || !!item.options['isLocked']?.checked, selected: selection.has(item._id),
          parentId: item.parentId, hasChildren, expanded: expanded.has(item._id),
          transitionIn: visual.transitionIn, transitionOut: visual.transitionOut, states: visual.states, hint: visual.hint,
        };
      }),
    ];
  });
  protected readonly range = computed(() => ({
    start: this.baseRange().start,
    end: this.items().reduce((end, item) => Math.max(end, item.end), this.baseRange().end),
  }));

  ngOnInit(): void {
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
    ]);
  }

  /** Guarda los eventos elegidos como clips del organizador y avisa cuántos. */
  private async saveEvents(action: ClipMenuTarget): Promise<void> {
    try {
      const created = await saveEventsAsClips(this.coding, this.popups, action);
      this.error.set('');
      if (created) flashStatus(this.statusBar, `${created} clip${created === 1 ? '' : 's'} guardado${created === 1 ? '' : 's'} en el organizador`, 4000);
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
    this.statusBar.unsetMessage(HintId);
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
          this.showCodingTrack();
          this.padService.editing.set(false);
        } else if (state === 'idle' && this.liveCodingFor) {
          this.liveCodingFor = null;
          this.showCodingTrack();
        }
      });
    });
  }
  private readonly live = inject(LiveCaptureService);

  /** Muestra la secuencia de codificación (también en la línea de tiempo, que puede dibujarse después). */
  private showCodingTrack(): void {
    this.selectTrack('event');
    const apply = () => this.timelineView()?.setTrack('event');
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
    flashStatus(this.statusBar, `Revisa ${built.timelines.length} elemento${built.timelines.length === 1 ? '' : 's'} del contenedor`, 4000);
  }

  /** «Compartir al móvil»: exporta los eventos elegidos y se los ofrece a los celulares de la sala. */
  private async shareEventsToMobile(): Promise<void> {
    const target = this.drawings.target();
    const built = this.coding.eventExportTimelines();
    if (!target || !built) return;
    try {
      flashStatus(this.statusBar, `Preparando ${built.timelines.length} clip${built.timelines.length === 1 ? '' : 's'} para el celular…`, 4000);
      await this.sharing.share(target, built.timelines, built.sourceTimelineId);
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  /** Lo que está bajo el ratón (código o evento) en la barra de estado, como Metrica. */
  protected showHint(text: string | null): void {
    if (text) this.statusBar.setMessage(HintId, text);
    else this.statusBar.unsetMessage(HintId);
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
      flashStatus(this.statusBar, count ? `${count} evento${count === 1 ? '' : 's'} fusionado${count === 1 ? '' : 's'} en un código nuevo` : 'No se encontraron secuencias para fusionar', 4000);
    }, (error) => this.error.set(error instanceof Error ? error.message : String(error)));
    if (id === 'merge-overlapping') {
      this.run(() => { const removed = this.coding.mergeOverlappingEvents(); flashStatus(this.statusBar, removed ? `${removed} evento${removed === 1 ? '' : 's'} unido${removed === 1 ? '' : 's'} a otro` : 'No hay eventos superpuestos', 4000); });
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
    this.playback().setFocusTimes(start, end);
    this.focus.set({ start: this.playback().startFocus, end: this.playback().endFocus });
  }

  /** Opciones extra de los ≡ de las pestañas, como en Metrica: clips (los atajos de siempre) y, en medios, pausa y cerrar. */
  protected readonly tabMenus = computed(() => {
    const clipItems: TabMenuItem[] = [
      { id: 'record-clip', label: 'Grabar Clip', shortcut: 'R' },
      { id: 'save-clip', label: 'Guardar Clip', shortcut: 'S' },
      { id: 'record-clip-in-container', label: 'Grabar Clip en la Carpeta Seleccionada', shortcut: 'Ctrl+Mayús+R' },
      { id: 'save-clip-in-container', label: 'Guardar Clip en la Carpeta Seleccionada', shortcut: 'Ctrl+Mayús+S' },
      { id: 'clip-settings', label: 'Ajustes de Guardar Clip…', shortcut: 'Ctrl+Alt+Mayús+S' },
    ];
    const close: TabMenuItem = { id: 'close', label: 'Cerrar' };
    const sep: TabMenuItem = { id: 'sep', label: '' };
    const pause: TabMenuItem = { id: 'addPause', label: 'Añadir Pausa', shortcut: 'P' };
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
        else if (id === 'remove' && target) this.editor.removePause(target, item.id);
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
      this.contextMenu.open(x, y, { id: 'coding', label: 'Secuencia de codificación', children: this.codingMenu(null) },
        (id) => void this.codeAction(id, null));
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
        { id: 'group-parental', label: `Parental ('${item?.label ?? ''}')`, disabled: !this.drawings.canGroupParental(item?.id ?? '') },
      ] },
      { id: 'ungroup', label: 'Desagrupar', disabled: !this.drawings.canUngroup(), shortcutLabel: key('ungroup') },
      { id: 'locked', label: 'Bloqueado en el lienzo', checked: locked },
      ...(item.hasChildren ? [{ id: 'expand', label: item.expanded ? 'Plegar' : 'Desplegar' }] : []),
      { id: 'preset', label: 'Guardar como preset…' },
      ...(this.updatePresetEligible(item) ? [{ id: 'update-preset', label: 'Actualizar preset' }] : []),
      { id: ContextMenuSeparator, label: '' },
      { id: 'snapIn', label: 'Ajustar inicio a la aguja', shortcutLabel: key('snapIn') },
      { id: 'snapOut', label: 'Ajustar fin a la aguja', shortcutLabel: key('snapOut') },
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

  /** Plantillas y exportaciones: piden el archivo y avisan el resultado en la barra de estado. */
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
      if (message) flashStatus(this.statusBar, message, 5000);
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

  protected openStripMenu({ strip, x, y }: { strip: TimelineStrip; x: number; y: number }): void {
    if (strip.id === 'chroma') {
      this.contextMenu.open(x, y, { id: 'chroma', label: 'Croma', children: [
        { id: 'settings', label: 'Ir a ajustes de croma', disabled: !this.media() },
      ] }, (id) => { if (id === 'settings') this.layout.reveal('canvas-options'); });
      return;
    }
    if (strip.id === 'field-tracking') {
      this.openFieldTrackingMenu(strip, x, y);
      return;
    }
    if (strip.id === 'player-tracking') return this.openPlayerTrackingMenu(strip, x, y);
    this.openClipTrackingMenu(strip, x, y);
  }

  /** Como la referencia: iniciar el tracking automático de los jugadores del dibujo elegido, o detenerlo. */
  private openPlayerTrackingMenu(strip: TimelineStrip, x: number, y: number): void {
    const target = this.drawings.target();
    const media = target?.timeline.medias[0];
    const following = this.playerTracking.isFollowing(media?.id);
    const item = this.followItem();
    const ids = trackIdsOf(item).map(Number);
    const children = [
      following
        ? { id: 'stop', label: 'Detener Tracking de Jugadores' }
        : { id: 'auto', label: 'Iniciar Tracking Automático de Jugadores', disabled: !target || !media || !ids.length || this.playerTracking.isRunning(media?.id) },
      { id: ContextMenuSeparator, label: '' },
      { id: 'hint', label: 'Mostrar Indicación de Tracking de Jugadores', checked: this.playerTracking.showHint() },
    ];
    this.contextMenu.open(x, y, { id: strip.id, label: strip.label, children }, (id) => {
      if (!target) return;
      if (id === 'stop') void this.playerTracking.cancelFollow(target);
      else if (id === 'hint') this.playerTracking.toggleHint();
      else if (id === 'auto' && item) {
        void this.playerTracking.startFollow(target, ids, this.playerTracking.mediaSecondsAt(target, this.time(), this.editor.sequencePauses(target)), item._id)
          .then(({ skipped }) => { if (skipped.length) this.statusBar.setMessage('player-follow', `Sin caja en este cuadro (no se siguen): ${skipped.join(', ')}`); })
          .catch((error) => this.statusBar.setMessage('player-follow', `No se pudo iniciar: ${error instanceof Error ? error.message : error}`));
      }
    });
  }

  private openFieldTrackingMenu(strip: TimelineStrip, x: number, y: number): void {
    const target = this.drawings.target();
    const media = target?.timeline.medias[0];
    const running = this.fieldTracking.isRunning(media?.id);
    const result = this.fieldTracking.result(media?.id);
    const job = this.fieldTracking.job(media?.id);
    const children = [
      ...(job?.status === 'error' && job.message ? [{ id: 'error', label: job.message, disabled: true }, { id: ContextMenuSeparator, label: '' }] : []),
      running
        ? { id: 'cancel', label: `Cancelar calibración (${((job?.progress ?? 0) * 100).toFixed(0)} %)${job?.message ? ` · ${job.message}` : ''}` }
        : { id: 'process', label: result ? 'Volver a calibrar el clip' : 'Calibrar campo automáticamente', disabled: !target || !media },
      { id: 'manual', label: 'Corregir cuadro manualmente', disabled: !result || running },
      { id: 'improve', label: 'Mejorar este cuadro con W18', disabled: !result || running },
      { id: 'lines', label: 'Mostrar líneas de calibración', checked: this.fieldTracking.linesVisible(), disabled: !result },
      { id: ContextMenuSeparator, label: '' },
      { id: 'delete', label: 'Borrar calibración de campo', disabled: !result || running },
    ];
    this.contextMenu.open(x, y, { id: strip.id, label: strip.label, children }, (id) => {
      if (!target) return;
      if (id === 'process') void this.startFieldCalibration(target);
      else if (id === 'cancel') void this.fieldTracking.cancel(target);
      else if (id === 'manual') this.fieldTracking.requestManual(target, this.time());
      else if (id === 'improve') void this.fieldTracking.improveAt(target, this.time()).catch((error) => this.statusBar.setMessage('field-tracking', `No se pudo mejorar el cuadro: ${error}`));
      else if (id === 'lines') this.fieldTracking.setLinesVisible(!this.fieldTracking.linesVisible());
      else if (id === 'delete') void this.fieldTracking.remove(target);
    });
  }

  /**
   * Como la referencia: se calibra la secuencia abierta (más 10 s a cada lado) y, si dura más
   * de 3 minutos, se pide confirmación antes, con la duración y un tiempo estimado.
   */
  private async startFieldCalibration(target: WorkspaceTimeline): Promise<void> {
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
    await this.fieldTracking.start(target).catch((error) => this.statusBar.setMessage('field-tracking', `No se pudo iniciar la calibración: ${error}`));
  }

  /** Como la referencia («Tracking de Clip Completo»): procesar o cancelar, ver las cajas y borrar el resultado. */
  private openClipTrackingMenu(strip: TimelineStrip, x: number, y: number): void {
    const target = this.drawings.target();
    const media = target?.timeline.medias[0];
    const running = this.playerTracking.isRunning(media?.id);
    const result = this.playerTracking.result(media?.id);
    const job = this.playerTracking.job(media?.id);
    const failed = job?.status === 'error' ? [{ id: 'error', label: `Último intento falló: ${job.message ?? 'error'}`, disabled: true }, { id: ContextMenuSeparator, label: '' }] : [];
    const children = [
      ...failed,
      running
        ? { id: 'cancel', label: `Cancelar el procesamiento (${((job?.progress ?? 0) * 100).toFixed(0)} %)` }
        : { id: 'process', label: result ? 'Volver a procesar el clip completo' : 'Procesar el clip completo', disabled: !target || !media },
      { id: 'segment', label: 'Procesar tramo aquí (±10 s)', disabled: !target || !media || running },
      { id: ContextMenuSeparator, label: '' },
      { id: 'hint', label: 'Mostrar Indicación de Tracking de Jugadores', checked: this.playerTracking.showHint() },
      { id: 'delete', label: 'Borrar tracking de jugadores', disabled: !result || running },
    ];
    this.contextMenu.open(x, y, { id: strip.id, label: strip.label, children }, (id) => {
      if (!target) return;
      switch (id) {
        case 'process': return void this.processClipTracking(target, !!result);
        case 'segment':
          return void this.playerTracking.startSegment(target, this.playerTracking.mediaSecondsAt(target, this.time(), this.editor.sequencePauses(target)))
            .catch((error) => this.statusBar.setMessage('clip-tracking', `No se pudo iniciar el tramo: ${error}`));
        case 'cancel': return void this.playerTracking.cancel(target);
        case 'hint': return this.playerTracking.toggleHint();
        case 'delete': return void this.deleteClipTracking(target);
      }
    });
  }

  /** Como la referencia: si ya hay tracking, procesar otra vez lo reemplaza y se confirma antes. */
  private async processClipTracking(target: WorkspaceTimeline, replaces: boolean): Promise<void> {
    if (replaces) {
      const answer = await this.popups.showActionPopup(ActionPopupType.ConfirmDeleteElement, { title: 'Volver a procesar',
        descriptions: ['El tracking de jugadores de este video se reemplazará por el nuevo. ¿Continuar?'],
        buttons: [{ id: 'cancel', label: 'Cancelar' }, { id: 'ok', label: 'Volver a procesar', isDefault: true }] });
      if (answer.actionType !== 'ok') return;
    }
    await this.playerTracking.start(target).catch((error) => this.statusBar.setMessage('clip-tracking', `No se pudo iniciar el tracking: ${error}`));
  }

  private async deleteClipTracking(target: WorkspaceTimeline): Promise<void> {
    const answer = await this.popups.showActionPopup(ActionPopupType.ConfirmDeleteElement, { title: 'Borrar tracking de jugadores',
      descriptions: ['Se borrarán los jugadores seguidos de este video. Para recuperarlos habrá que volver a procesar el clip.'],
      buttons: [{ id: 'cancel', label: 'Cancelar', isDefault: true }, { id: 'ok', label: 'Borrar' }] });
    if (answer.actionType === 'ok') await this.playerTracking.remove(target);
  }

  protected runCommand(command: TimelineCommand): void {
    if (this.track() === 'event') return this.codingCommand(command);
    void this.menuAction(command, this.time(), null, false, true);
  }

  /** Atajos en la secuencia de codificación (como su panel en Metrica): actúan sobre eventos o códigos, nunca sobre dibujos. */
  private codingCommand(command: TimelineCommand): void {
    const events = this.coding.selectedEventIds();
    const codes = this.coding.selectedCodeIds();
    const now = Math.round(this.time());
    const first = this.coding.events().find((event) => event._id === events[0]);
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
    switch (id) {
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
      case 'group-parental': return this.run(() => { if (item && this.drawings.canGroupParental(item.id)) this.drawings.groupParental(item.id); });
      case 'ungroup': return this.run(() => { if (this.drawings.canUngroup()) this.drawings.ungroup(); });
      case 'locked': return this.run(() => ids.forEach((doc) => this.editor.setLocked(target, doc, !locked)));
      case 'expand': if (item) this.toggleExpand(item); return;
      case 'bringFront':
      case 'sendBack': return this.run(() => ids.forEach((doc) => this.editor.moveOrder(target, doc, id === 'bringFront' ? 'up' : 'down')));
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
        const data: RenamePopupData = { title: 'Guardar como preset', name: docs.length === 1 ? docs[0].name : 'Visualización' };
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
    if (!ids.length) return;
    if (confirm && (await this.popups.showActionPopup(ActionPopupType.ConfirmDeleteElement)).actionType !== 'ok') return;
    this.run(() => void this.coding.removeEvents(ids));
  }

  private eventAction(id: string, item: TimelineItem): void {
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

  /** Mover varias barras: los dibujos en un solo paso de deshacer. */
  protected editMany(edits: TimelineIntervalEdit[]): void {
    try {
      const target = this.drawings.target();
      const drawings = edits.filter((edit) => edit.item.kind === 'drawing');
      if (drawings.length) {
        if (!target) throw new Error('No hay una secuencia de dibujos abierta');
        this.editor.updateIntervals(target, drawings.map(({ item, start, end }) => ({ id: item.id, ...this.clip(start, end) })), true);
      }
      // Los eventos, juntos en un paso de deshacer (y con su código nuevo si se soltaron en otra fila).
      const events = edits.filter((edit) => edit.item.kind === 'event')
        .map(({ item, start, end, laneId }) => ({ id: item.id, ...this.clip(start, end), ...(laneId ? { codeId: laneId } : {}) }));
      if (events.length) this.coding.moveEvents(events);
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

  protected edit({ item, start, end, laneId }: TimelineIntervalEdit): void {
    try {
      const lower = this.range().start;
      const upper = this.range().end;
      const clippedStart = Math.max(lower, Math.min(upper - 1, Math.round(start)));
      const clippedEnd = Math.max(clippedStart + 1, Math.min(upper, Math.round(end)));
      if (item.kind === 'event' && laneId) this.coding.moveEvents([{ id: item.id, startTime: clippedStart, endTime: clippedEnd, codeId: laneId }]);
      else if (item.kind === 'event') this.coding.setEventInterval(item.id, clippedStart, clippedEnd);
      else {
        const target = this.drawings.target();
        if (!target) throw new Error('No hay una secuencia de dibujos abierta');
        this.editor.updateIntervals(target, [{ id: item.id, startTime: clippedStart, endTime: clippedEnd }], true);
      }
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }
}
