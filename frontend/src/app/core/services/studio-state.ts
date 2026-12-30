import { Injectable, computed, signal } from '@angular/core';

export const studioModes = [
  { label: 'Análisis', panels: ['inspector', 'presets', 'annotations', 'canvas-options'] },
  { label: 'Codificación', panels: ['coding', 'events'] },
  { label: 'En vivo', panels: ['capture', 'communication'] },
  { label: 'Exportar', panels: ['export'] },
] as const;

/** v2: la línea de tiempo con pistas necesita más alto que la de antes. */
const TimelineShareKey = 'tobby.studio.timeline.v2';
const ProjectWidthKey = 'tobby.studio.project-width.v1';
const PlayerToolsKey = 'tobby.studio.player-tools.v1';

/** Esquina superior izquierda del panel flotante, en fracciones de la pantalla. */
export interface PanelPlace { x: number; y: number }

function readPlayerTools(): { pinned: boolean; place: PanelPlace | null } {
  try {
    const saved = JSON.parse(localStorage.getItem(PlayerToolsKey) ?? 'null') as { pinned?: unknown; place?: Partial<PanelPlace> | null } | null;
    const { x, y } = saved?.place ?? {};
    const valid = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;
    return { pinned: saved?.pinned === true, place: valid(x) && valid(y) ? { x, y } : null };
  } catch { return { pinned: false, place: null }; }
}

/** Navegación del estudio independiente de la distribución personalizada. */
@Injectable({ providedIn: 'root' })
export class StudioState {
  /** La barra de dibujo está desplegada sobre el vídeo: trae su Deshacer y la cabecera no lo repite. */
  readonly drawingBar = signal(false);
  readonly enabled = signal(true);
  readonly active = signal('inspector');
  readonly mode = computed(() => studioModes.find(m => m.panels.some(id => id === this.active())) ?? studioModes[0]);
  readonly project = signal(true);
  /** Preferencia en píxeles. Sin preferencia, el ancho se adapta a la ventana. */
  readonly projectWidth = signal<number | null>(Number(localStorage.getItem(ProjectWidthKey)) || null);
  readonly inspector = signal(true);
  readonly playerFullscreen = signal(false);
  private beforeFullscreen?: { visible: boolean; panel: string };
  /** En pantalla completa las herramientas flotan sobre el vídeo o, fijadas, van a su lado. */
  readonly toolsPinned = signal(readPlayerTools().pinned);
  readonly toolsPlace = signal<PanelPlace | null>(readPlayerTools().place);
  /** Sin sitio elegido, a la derecha; a la izquierda si allí taparía lo que se acaba de tocar. */
  readonly toolsLeft = signal(false);

  pinTools(pinned: boolean): void {
    this.toolsPinned.set(pinned);
    this._savePlayerTools();
  }

  placeTools(place: PanelPlace | null): void {
    this.toolsPlace.set(place);
    this._savePlayerTools();
  }

  private _savePlayerTools(): void {
    localStorage.setItem(PlayerToolsKey, JSON.stringify({ pinned: this.toolsPinned(), place: this.toolsPlace() }));
  }

  enterPlayer(): void {
    if (this.playerFullscreen()) return;
    this.beforeFullscreen = { visible: this.inspector(), panel: this.active() };
    this.inspector.set(false);
    this.playerFullscreen.set(true);
  }

  leavePlayer(): void {
    const previous = this.beforeFullscreen;
    if (!previous) return;
    this.beforeFullscreen = undefined;
    this.playerFullscreen.set(false);
    this.active.set(previous.panel);
    this.inspector.set(previous.visible);
  }
  /** Propiedades: lo que más se usa, o todos los ajustes. */
  readonly level = signal<'quick' | 'advanced'>('quick');
  readonly timeline = signal(true);
  /** Alto de la línea de tiempo, en % del estudio. Sin preferencia, se adapta a la ventana. */
  readonly timelineShare = signal<number | null>(Number(localStorage.getItem(TimelineShareKey)) || null);
  readonly visited = signal(['inspector']);
  /** Vídeo ampliado: sin paneles a los lados ni línea de tiempo. */
  readonly wide = computed(() => !this.project() && !this.inspector() && !this.timeline());
  private _beforeWide = { project: true, inspector: true, timeline: true };
  private _beforeExport = 'inspector';

  /** Amplía el vídeo o devuelve los paneles que había. */
  toggleWide(): void {
    const next = this.wide() ? this._beforeWide : { project: false, inspector: false, timeline: false };
    if (!this.wide()) this._beforeWide = { project: this.project(), inspector: this.inspector(), timeline: this.timeline() };
    this.project.set(next.project);
    this.inspector.set(next.inspector);
    this.timeline.set(next.timeline);
  }

  /** Cambia el alto de la línea de tiempo y lo recuerda; sin valor, vuelve al original. */
  resizeTimeline(share: number | null = null): void {
    this.timelineShare.set(share === null ? null : Math.round(10 * Math.min(62, Math.max(18, share))) / 10);
    if (share === null) localStorage.removeItem(TimelineShareKey);
    else localStorage.setItem(TimelineShareKey, String(this.timelineShare()));
  }

  resizeProject(width: number | null = null): void {
    this.projectWidth.set(width);
    if (width === null) localStorage.removeItem(ProjectWidthKey);
    else localStorage.setItem(ProjectWidthKey, String(width));
  }

  reveal(id: string): void {
    if (id === 'timeline') this.timeline.set(true);
    if (id === 'organizer') this.project.set(true);
    if (!studioModes.some(m => m.panels.some(panel => panel === id))) return;
    if (id === 'export' && this.active() !== id) this._beforeExport = this.active();
    this.visited.update(ids => ids.includes(id) ? ids : [...ids, id]);
    this.active.set(id);
    this.inspector.set(true);
  }

  /** Cierra la exportación y vuelve al panel que había. */
  leaveExport(): void {
    this.reveal(this._beforeExport);
  }

  /** Si terminó un diálogo de inserción, respeta el panel que el usuario dejó abierto. */
  inspectInserted(): void {
    if (this.enabled() && this.inspector() && this.active() === 'presets') this.reveal('inspector');
  }

  /** Muestra un panel, o lo cierra si ya está a la vista. */
  toggle(id: string): void {
    if (this.isShown(id)) this.close(id); else this.reveal(id);
  }

  isShown(id: string): boolean {
    if (id === 'organizer') return this.project();
    if (id === 'timeline') return this.timeline();
    return this.inspector() && this.active() === id;
  }

  close(id: string): void {
    if (id === 'organizer') this.project.set(false);
    if (id === 'timeline') this.timeline.set(false);
    if (id === this.active()) this.inspector.set(false);
  }
}
