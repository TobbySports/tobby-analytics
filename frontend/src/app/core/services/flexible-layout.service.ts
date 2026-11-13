import { Injectable, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { of, switchMap } from 'rxjs';
import { LayoutState, movePanel, normalizeLayout, nudgePanel, resizeColumns, toggleCollapsed } from './flexible-layout.utils';
import { LocalStorageService } from './local-storage/local-storage.service';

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

/**
 * Paneles acoplables: en qué columna y orden va cada panel, el ancho de las
 * columnas y cuáles están plegados. Se guarda en las preferencias del
 * perfil (antes de abrir un proyecto solo vive en memoria).
 */
@Injectable({ providedIn: 'root' })
export class FlexibleLayoutService {
  private readonly _storage = inject(LocalStorageService);
  private readonly _saved = toSignal(this._storage.ready$.pipe(switchMap((ready) => (ready ? this._storage.flexibleLayout.data$ : of(null)))), { initialValue: null });
  private readonly _local = signal<LayoutState | null>(null);
  private readonly _panels = signal<readonly LayoutPanelDefinition[]>([]);
  private readonly _titles = signal<Readonly<Record<string, string>>>({});

  readonly panels = this._panels.asReadonly();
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

  toggle(id: string): void {
    this._set(toggleCollapsed(this.layout(), id));
  }

  /** Despliega el panel (si estaba plegado) y lo lleva a la vista. */
  reveal(id: string): void {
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
