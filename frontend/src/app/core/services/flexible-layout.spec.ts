import { describe, expect, it } from 'vitest';
import { DefaultLayout, LayoutPresets } from './flexible-layout.service';
import { findPanel, LayoutState, MaxColumns, MinColumnWidth, movePanel, normalizeLayout, nudgePanel, resizeColumns, toggleCollapsed } from './flexible-layout.utils';

const ids = ['player', 'coding', 'events', 'annotations', 'inspector', 'presets', 'canvas-options'];
const base = (): LayoutState => normalizeLayout(null, ids, DefaultLayout);
const order = (state: LayoutState) => state.columns.map((c) => c.panels.map((p) => p.id));
const widths = (state: LayoutState) => state.columns.reduce((sum, c) => sum + c.width, 0);

describe('disposición de paneles', () => {
  it('sin nada guardado usa la inicial, con todos los paneles y anchos que suman 1', () => {
    const state = base();
    expect(order(state)).toEqual([['player', 'coding', 'events'], ['annotations', 'inspector', 'presets', 'canvas-options']]);
    expect(widths(state)).toBeCloseTo(1);
    expect(state.columns[1].panels.find((p) => p.id === 'presets')!.collapsed).toBe(false);
    expect(state.columns[1].panels.find((p) => p.id === 'canvas-options')!.collapsed).toBe(true);
  });

  it('lo guardado se corrige: quita paneles que ya no existen, agrega los nuevos y no repite', () => {
    const saved = { columns: [{ width: 3, panels: [{ id: 'viejo', collapsed: false }, { id: 'inspector', collapsed: true }, { id: 'inspector', collapsed: false }] }, { width: 1, panels: [] }] };
    const state = normalizeLayout(saved, ids, DefaultLayout);
    const all = state.columns.flatMap((c) => c.panels.map((p) => p.id));
    expect(all.sort()).toEqual([...ids].sort());
    expect(state.columns[findPanel(state, 'inspector')!.column].panels.find((p) => p.id === 'inspector')!.collapsed).toBe(true);
    expect(state.columns.every((c) => c.panels.length > 0)).toBe(true);
    expect(widths(state)).toBeCloseTo(1);
    expect(normalizeLayout('basura', ids, DefaultLayout)).toEqual(base());
  });

  it('mover entre columnas y crear una columna nueva; una columna que queda vacía desaparece', () => {
    let state = movePanel(base(), 'inspector', 0, 1);
    expect(order(state)[0]).toEqual(['player', 'inspector', 'coding', 'events']);
    state = movePanel(state, 'events', 2, 0, true);
    expect(state.columns).toHaveLength(3);
    expect(order(state)[2]).toEqual(['events']);
    state = movePanel(state, 'events', 0, 0);
    expect(state.columns).toHaveLength(2);
    expect(widths(state)).toBeCloseTo(1);
  });

  it('con los botones: arriba, abajo y a las columnas vecinas (en el borde crea columna)', () => {
    let state = nudgePanel(base(), 'coding', 'up');
    expect(order(state)[0]).toEqual(['coding', 'player', 'events']);
    state = nudgePanel(state, 'coding', 'down');
    expect(order(state)[0]).toEqual(['player', 'coding', 'events']);
    state = nudgePanel(state, 'coding', 'right');
    expect(order(state)[1].at(-1)).toBe('coding');
    state = nudgePanel(state, 'player', 'left');
    expect(state.columns).toHaveLength(3);
    expect(order(state)[0]).toEqual(['player']);
    // No pasa del máximo de columnas.
    for (let i = 0; i < 6; i++) state = nudgePanel(state, ids[i % ids.length], 'right');
    expect(state.columns.length).toBeLessThanOrEqual(MaxColumns);
  });

  it('cambiar el ancho respeta el mínimo y mantiene el total', () => {
    let state = resizeColumns(base(), 0, 0.1);
    expect(state.columns[0].width).toBeCloseTo(0.72);
    expect(widths(state)).toBeCloseTo(1);
    state = resizeColumns(state, 0, 5);
    expect(state.columns[1].width).toBeCloseTo(MinColumnWidth);
    expect(resizeColumns(state, 1, 0.1)).toBe(state);
  });

  it('plegar y desplegar', () => {
    const state = toggleCollapsed(base(), 'player');
    expect(state.columns[0].panels[0].collapsed).toBe(true);
    expect(toggleCollapsed(state, 'player').columns[0].panels[0].collapsed).toBe(false);
  });

  it('ofrece nueve disposiciones completas y válidas', () => {
    expect(LayoutPresets).toHaveLength(9);
    for (const preset of LayoutPresets) {
      const state = normalizeLayout(preset.layout, ids, DefaultLayout);
      expect(state.columns.flatMap((column) => column.panels.map((panel) => panel.id)).sort()).toEqual([...ids].sort());
      expect(widths(state)).toBeCloseTo(1);
      expect(state.columns.every((column) => column.panels.length > 0)).toBe(true);
    }
  });
});
