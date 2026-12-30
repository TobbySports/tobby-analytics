import { Injectable, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { of, Subject, switchMap } from 'rxjs';
import { LayoutState, movePanel, normalizeLayout, nudgePanel, resizeColumns, toggleCollapsed } from './flexible-layout.utils';
import { LocalStorageService } from './local-storage/local-storage.service';
import { StudioState } from './studio-state';

/** Un panel que se puede acomodar. */
export interface LayoutPanelDefinition {
  id: string;
  title: string;
}

/** Disposición inicial: video y codificación a la izquierda; dibujos a la derecha. */
export const DefaultLayout: LayoutState = {
  columns: [
    { width: 0.62, panels: [{ id: 'player', collapsed: false }, { id: 'timeline', collapsed: false }, { id: 'coding', collapsed: false }, { id: 'events', collapsed: false }] },
    {
      width: 0.38,
      panels: [
        { id: 'organizer', collapsed: false },
        { id: 'annotations', collapsed: false },
        { id: 'inspector', collapsed: false },
        { id: 'presets', collapsed: false },
        { id: 'canvas-options', collapsed: true },
        { id: 'export', collapsed: true },
        { id: 'capture', collapsed: true },
        { id: 'communication', collapsed: true },
      ],
    },
  ],
};

export interface LayoutPreset {
  name: string;
  description: string;
  layout: LayoutState;
}

const panel = (id: string, collapsed = false) => ({ id, collapsed });

/**
 * Nueve espacios de trabajo propios. Conservan la idea de Metrica de cambiar
 * rápidamente de tarea, pero usan los módulos y los flujos reales de Tobby.
 */
export const LayoutPresets: readonly LayoutPreset[] = [
  { name: 'Análisis', description: 'Reproductor, línea de tiempo y dibujos.', layout: DefaultLayout },
  { name: 'Codificación', description: 'Panel de codificación grande y eventos al lado.', layout: { columns: [
    { width: .7, panels: [panel('coding'), panel('timeline')] },
    { width: .3, panels: [panel('events'), panel('organizer'), panel('player', true), panel('annotations', true), panel('inspector', true), panel('presets', true), panel('canvas-options', true), panel('export', true), panel('capture', true), panel('communication', true)] },
  ] } },
  { name: 'Vídeo y dibujos', description: 'Reproductor amplio con catálogo y propiedades.', layout: { columns: [
    { width: .72, panels: [panel('player'), panel('timeline')] },
    { width: .28, panels: [panel('annotations'), panel('inspector'), panel('presets'), panel('canvas-options'), panel('organizer', true), panel('coding', true), panel('events', true), panel('export', true), panel('capture', true), panel('communication', true)] },
  ] } },
  { name: 'Presentación', description: 'Reproductor protagonista y controles secundarios plegados.', layout: { columns: [
    { width: 1, panels: [panel('player'), panel('timeline'), panel('annotations', true), panel('inspector', true), panel('presets', true), panel('canvas-options', true), panel('organizer', true), panel('coding', true), panel('events', true), panel('export', true), panel('capture', true), panel('communication', true)] },
  ] } },
  { name: 'Secuencia', description: 'Eventos y línea de tiempo para revisar una codificación.', layout: { columns: [
    { width: .58, panels: [panel('timeline'), panel('events'), panel('coding', true)] },
    { width: .42, panels: [panel('player'), panel('organizer'), panel('annotations', true), panel('inspector', true), panel('presets', true), panel('canvas-options', true), panel('export', true), panel('capture', true), panel('communication', true)] },
  ] } },
  { name: 'Live', description: 'Captura, codificación y comunicación en primer plano.', layout: { columns: [
    { width: .65, panels: [panel('player'), panel('coding'), panel('timeline')] },
    { width: .35, panels: [panel('capture'), panel('communication'), panel('events'), panel('organizer', true), panel('annotations', true), panel('inspector', true), panel('presets', true), panel('canvas-options', true), panel('export', true)] },
  ] } },
  { name: 'Exportación', description: 'Revisión y cola de exportación.', layout: { columns: [
    { width: .62, panels: [panel('player'), panel('timeline'), panel('events', true)] },
    { width: .38, panels: [panel('export'), panel('organizer'), panel('coding', true), panel('annotations', true), panel('inspector', true), panel('presets', true), panel('canvas-options', true), panel('capture', true), panel('communication', true)] },
  ] } },
  { name: 'Organización', description: 'Proyecto y eventos con previsualización.', layout: { columns: [
    { width: .35, panels: [panel('organizer'), panel('events'), panel('coding', true)] },
    { width: .65, panels: [panel('player'), panel('timeline'), panel('annotations', true), panel('inspector', true), panel('presets', true), panel('canvas-options', true), panel('export', true), panel('capture', true), panel('communication', true)] },
  ] } },
  { name: 'Revisión completa', description: 'Tres columnas para vídeo, datos y dibujos.', layout: { columns: [
    { width: .5, panels: [panel('player'), panel('timeline')] },
    { width: .25, panels: [panel('coding'), panel('events'), panel('organizer', true)] },
    { width: .25, panels: [panel('annotations'), panel('inspector'), panel('presets'), panel('canvas-options', true), panel('export', true), panel('capture', true), panel('communication', true)] },
  ] } },
];

/**
 * Paneles acoplables: en qué columna y orden va cada panel, el ancho de las
 * columnas y cuáles están plegados. Se guarda en las preferencias del
 * perfil (antes de abrir un proyecto solo vive en memoria).
 */
@Injectable({ providedIn: 'root' })
export class FlexibleLayoutService {
  readonly studio = inject(StudioState);
  readonly trackingMenu = new Subject<{ id: 'field-tracking' | 'player-tracking' | 'clip-tracking'; x: number; y: number }>();
  private readonly _storage = inject(LocalStorageService);
  private readonly _saved = toSignal(this._storage.ready$.pipe(switchMap((ready) => (ready ? this._storage.flexibleLayout.data$ : of(null)))), { initialValue: null });
  private readonly _local = signal<LayoutState | null>(null);
  private readonly _panels = signal<readonly LayoutPanelDefinition[]>([]);
  private readonly _titles = signal<Readonly<Record<string, string>>>({});
  private readonly _focusedPanelId = signal<string | null>(null);

  readonly panels = this._panels.asReadonly();
  readonly focusedPanelId = this._focusedPanelId.asReadonly();
  readonly presets = LayoutPresets;
  readonly layout = computed<LayoutState>(() => {
    const ids = this._panels().map((p) => p.id);
    return normalizeLayout(this._local() ?? this._saved()?.layout ?? null, ids, DefaultLayout);
  });

  /** Los paneles que muestra la pantalla (los que no están, se ignoran en la disposición). */
  setPanels(panels: readonly LayoutPanelDefinition[]): void {
    this._panels.set(panels);
  }

  title(id: string): string {
    return this._titles()[id] ?? this._panels().find((p) => p.id === id)?.title ?? id;
  }

  /** Título que pone el propio panel (ej. «Configuración de Elemento: Forma»); `null` vuelve al de siempre. */
  setTitle(id: string, title: string | null): void {
    // `update` no lee la señal como dependencia: se puede llamar desde un efecto.
    this._titles.update((titles) => {
      if ((titles[id] ?? null) === title) return titles;
      const { [id]: _previous, ...rest } = titles;
      return title ? { ...rest, [id]: title } : rest;
    });
  }

  move(id: string, column: number, index: number, newColumn = false): void {
    this._set(movePanel(this.layout(), id, column, index, newColumn));
  }

  nudge(id: string, direction: 'up' | 'down' | 'left' | 'right'): void {
    this._set(nudgePanel(this.layout(), id, direction));
  }

  resize(index: number, delta: number): void {
    this._set(resizeColumns(this.layout(), index, delta), false);
  }

  /** Guarda el ancho al terminar de arrastrar el separador. */
  commitResize(): void {
    this._persist(this.layout());
  }

  /** El panel está a la vista: abierto en el estudio, o sin plegar en los paneles libres. */
  isShown(id: string): boolean {
    if (this.studio.enabled()) return this.studio.isShown(id);
    const panel = this.layout().columns.flatMap((column) => column.panels).find((p) => p.id === id);
    return !!panel && !panel.collapsed;
  }

  toggle(id: string): void {
    if (this.studio.enabled()) return this.studio.toggle(id);
    this._set(toggleCollapsed(this.layout(), id));
  }

  focus(id: string): void {
    if (this._panels().some((panel) => panel.id === id)) this._focusedPanelId.set(id);
  }

  /** El equivalente a cerrar el módulo seleccionado: lo pliega sin destruir su estado. */
  closeFocused(): void {
    const id = this._focusedPanelId();
    if (!id) return;
    if (this.studio.enabled()) return this.studio.close(id);
    const current = this.layout().columns.flatMap((column) => column.panels).find((p) => p.id === id);
    if (current && !current.collapsed) this.toggle(id);
  }

  applyPreset(index: number): void {
    const preset = LayoutPresets[index];
    if (!preset) throw new Error('Disposición desconocida');
    this.studio.enabled.set(false);
    const ids = this._panels().map((p) => p.id);
    this._set(normalizeLayout(preset.layout, ids, DefaultLayout));
    this._focusedPanelId.set(null);
  }

  /** Despliega el panel (si estaba plegado) y lo lleva a la vista. */
  reveal(id: string): void {
    if (this.studio.enabled()) {
      this.studio.reveal(id);
      return;
    }
    const panel = this.layout().columns.flatMap((column) => column.panels).find((p) => p.id === id);
    if (panel?.collapsed) this.toggle(id);
    setTimeout(() => document.querySelector(`[data-panel-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }

  reset(): void {
    this._local.set(null);
    this._persist(null);
  }

  private _set(state: LayoutState, persist = true): void {
    this._local.set(state);
    if (persist) this._persist(state);
  }

  private _persist(state: LayoutState | null): void {
    if (this._saved()) this._storage.flexibleLayout.update({ layout: state });
  }
}
