import { IconComponent } from '../../shared/ui/icon.component';
import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, ElementRef, TemplateRef, afterNextRender, computed, inject, input, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { of } from 'rxjs';
import { ContextMenuService } from '../../core/services/context-menu.service';
import { FlexibleLayoutService } from '../../core/services/flexible-layout.service';
import { MetaPlaybackService } from '../../core/services/playback/meta-playback.service';
import { PlaybackKind } from '../../core/services/organizer/organizer-bridges';
import { PanelPlace, studioModes } from '../../core/services/studio-state';
import { ResolutionFactorOptions } from '../../core/utils/zoom-levels.utils';

@Component({
  selector: 'app-studio',
  imports: [IconComponent, NgTemplateOutlet],
  templateUrl: './studio.component.html',
  styleUrl: './studio.component.css',
  host: { '[style.--share.%]': 'state.timelineShare()' },
})
export class StudioComponent {
  readonly templates = input.required<ReadonlyMap<string, TemplateRef<unknown>>>();
  protected readonly layout = inject(FlexibleLayoutService);
  protected readonly state = this.layout.studio;
  protected readonly modes = studioModes;
  protected readonly labels: Record<string, string> = {
    inspector: 'Propiedades', presets: 'Catálogo', annotations: 'Capas',
    'canvas-options': 'Lienzo', coding: 'Panel', events: 'Eventos',
    capture: 'Captura', communication: 'Compartir', export: 'Exportar vídeo',
  };

  private readonly _menu = inject(ContextMenuService);
  private readonly _meta = inject(MetaPlaybackService);
  private readonly _playback = this._meta.getOrCreateFocusedPlaybackByType(PlaybackKind.Coding);
  private readonly _target = toSignal(this._meta.getBridge(this._playback.id)?.workspaceTimeline$ ?? of(null), { initialValue: null });
  private readonly _factor = toSignal(this._playback.resolutionFactor$, { initialValue: 1 });
  private readonly _videoHeight = computed(() => this._target()?.timeline.medias[0]?.video.height ?? 0);
  /** Líneas con que se ve el vídeo ahora (0 = no hay vídeo). */
  protected readonly height = computed(() => Math.round(this._videoHeight() * this._factor()));

  private readonly studioWidth = signal(window.innerWidth);
  private readonly dragWidth = signal<number | null>(null);
  protected readonly projectMin = 210;
  // En escritorios estrechos se reservan 450 px para el vídeo y 270 para las herramientas.
  protected readonly projectMax = computed(() => {
    const width = this.studioWidth();
    return Math.max(this.projectMin, Math.floor(Math.min(540, width * .4, width - (this.state.inspector() ? 720 : 450))));
  });
  protected readonly projectWidth = computed(() => {
    const automatic = Math.min(360, Math.max(244, this.studioWidth() * .205));
    return this.constrainWidth(this.dragWidth() ?? this.state.projectWidth() ?? automatic);
  });

  /** Pantalla completa con las herramientas sueltas sobre el vídeo. */
  protected readonly floating = computed(() => this.state.playerFullscreen() && !this.state.toolsPinned());
  private readonly _dragPlace = signal<PanelPlace | null>(null);
  protected readonly place = computed(() => this.floating() ? this._dragPlace() ?? this.state.toolsPlace() : null);
  protected readonly panelTitle = computed(() => {
    const id = this.state.active();
    return id === 'inspector' && this.state.level() === 'advanced' ? 'Propiedades avanzadas' : this.labels[id];
  });

  protected openPanels(title: HTMLElement): void {
    const { left, bottom } = title.getBoundingClientRect();
    const children = this.state.mode().panels.map(id => ({ id, label: this.labels[id], checked: id === this.state.active() }));
    this._menu.open(left, bottom + 4, { id: 'panels', label: 'Panel', children }, id => this.state.reveal(id));
  }

  private toolsPlace(panel: HTMLElement, left: number, top: number): PanelPlace {
    const inside = (value: number, room: number, total: number) => Math.min(Math.max(8, room), Math.max(8, value)) / total;
    // Abajo se dejan 300 px: el panel se acorta para no tapar los controles.
    return { x: inside(left, innerWidth - panel.offsetWidth - 8, innerWidth), y: inside(top, innerHeight - 300, innerHeight) };
  }

  protected startToolsDrag(event: PointerEvent, panel: HTMLElement): void {
    const target = event.target as HTMLElement;
    if (event.button !== 0 || !event.isPrimary || target.closest('button:not(.grip,.which)')) return;
    const handle = event.currentTarget as HTMLElement;
    const from = panel.getBoundingClientRect();
    handle.setPointerCapture(event.pointerId);
    handle.onpointermove = move => {
      const dx = move.clientX - event.clientX, dy = move.clientY - event.clientY;
      if (move.pointerId !== event.pointerId || (!this._dragPlace() && Math.hypot(dx, dy) < 4)) return;
      this._dragPlace.set(this.toolsPlace(panel, from.left + dx, from.top + dy));
    };
    handle.onpointercancel = () => this._dragPlace.set(null);
    // El asa captura el puntero y el botón del título no recibe su clic: si no se movió, se abre aquí.
    const title = target.closest<HTMLElement>('.which');
    if (title) handle.onpointerup = () => { if (!this._dragPlace()) this.openPanels(title); };
    handle.onlostpointercapture = () => {
      const place = this._dragPlace();
      if (place) this.state.placeTools(place);
      this._dragPlace.set(null);
      handle.onpointermove = handle.onpointercancel = handle.onpointerup = handle.onlostpointercapture = null;
    };
  }

  protected moveToolsByKey(event: KeyboardEvent, panel: HTMLElement): void {
    const step = event.shiftKey ? 40 : 10;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (by) {
      const { left, top } = panel.getBoundingClientRect();
      this.state.placeTools(this.toolsPlace(panel, left + by[0], top + by[1]));
    } else if (event.key === 'Enter') this.state.placeTools(null);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  constructor() {
    const host = inject(ElementRef<HTMLElement>);
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(([entry]) => this.studioWidth.set(entry.contentRect.width));
      observer.observe(host.nativeElement);
      destroy.onDestroy(() => observer.disconnect());
    });
  }

  private constrainWidth(width: number): number {
    return Math.min(this.projectMax(), Math.max(this.projectMin, Math.round(width)));
  }

  protected startProjectResize(event: PointerEvent): void {
    if (event.button !== 0 || !event.isPrimary) return;
    const handle = event.currentTarget as HTMLElement;
    const start = this.projectWidth();
    handle.setPointerCapture(event.pointerId);
    handle.onpointermove = move => {
      if (move.pointerId === event.pointerId) this.dragWidth.set(start + move.clientX - event.clientX);
    };
    handle.onlostpointercapture = end => {
      if (end.pointerId !== event.pointerId) return;
      if (this.dragWidth() !== null && start !== this.projectWidth()) this.state.resizeProject(this.projectWidth());
      this.dragWidth.set(null);
      handle.onpointermove = handle.onpointercancel = handle.onlostpointercapture = null;
    };
    handle.onpointercancel = cancel => {
      if (cancel.pointerId === event.pointerId) this.dragWidth.set(null);
    };
  }

  protected resizeProjectByKey(event: KeyboardEvent): void {
    const width = this.projectWidth();
    const step = event.shiftKey ? 32 : 8;
    switch (event.key) {
      case 'ArrowLeft': this.state.resizeProject(this.constrainWidth(width - step)); break;
      case 'ArrowRight': this.state.resizeProject(this.constrainWidth(width + step)); break;
      case 'Home': this.state.resizeProject(this.projectMin); break;
      case 'End': this.state.resizeProject(this.projectMax()); break;
      case 'Enter': this.state.resizeProject(); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  /** Arrastra el borde entre el vídeo y la línea de tiempo. */
  protected startResize(event: PointerEvent): void {
    const handle = event.currentTarget as HTMLElement;
    const studio = handle.parentElement!.getBoundingClientRect();
    handle.setPointerCapture(event.pointerId);
    handle.onpointermove = (move) => this.state.resizeTimeline((100 * (studio.bottom - move.clientY)) / studio.height);
    handle.onlostpointercapture = () => (handle.onpointermove = null);
  }

  protected nudge(event: Event, by: number): void {
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    this.state.resizeTimeline(100 * handle.nextElementSibling!.clientHeight / handle.parentElement!.clientHeight + by);
  }

  protected openResolutions(event: MouseEvent): void {
    const { left, bottom } = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const children = ResolutionFactorOptions.map(({ label, value }) => ({
      id: String(value), label: `${Math.round(this._videoHeight() * value)}p · ${value === 1 ? 'completa' : label}`, checked: value === this._factor(),
    }));
    this._menu.open(left, bottom + 4, { id: 'resolution', label: 'Resolución en pantalla', children }, (id) => this._playback.setResolutionFactor(Number(id)));
  }
}
