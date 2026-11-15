/** Un panel dentro de una columna. */
export interface LayoutPanelState {
  id: string;
  collapsed: boolean;
}

/** Una columna: su ancho (fracción del total) y sus paneles de arriba a abajo. */
export interface LayoutColumn {
  width: number;
  panels: LayoutPanelState[];
}

export interface LayoutState {
  columns: LayoutColumn[];
}

/** Ancho mínimo de una columna (fracción). */
export const MinColumnWidth = 0.15;
/** Máximo de columnas (más no entran en pantallas comunes). */
export const MaxColumns = 4;

const clone = (state: LayoutState): LayoutState => structuredClone(state);

/** Anchos que suman 1, ninguno por debajo del mínimo. */
function normalizeWidths(columns: LayoutColumn[]): void {
  if (!columns.length) return;
  for (const column of columns) column.width = Number.isFinite(column.width) && column.width > 0 ? column.width : 1 / columns.length;
  const total = columns.reduce((sum, c) => sum + c.width, 0);
  for (const column of columns) column.width = Math.max(MinColumnWidth, column.width / total);
  const fixed = columns.reduce((sum, c) => sum + c.width, 0);
  for (const column of columns) column.width /= fixed;
}

/**
 * Deja una disposición válida para los paneles que existen: quita los que
 * ya no están, agrega los nuevos donde los pone `fallback`, saca columnas
 * vacías y corrige los anchos. Si `state` no sirve, devuelve `fallback`.
 */
export function normalizeLayout(state: unknown, knownIds: readonly string[], fallback: LayoutState): LayoutState {
  const known = new Set(knownIds);
  const candidate = state as LayoutState | null;
  if (!candidate || !Array.isArray(candidate.columns)) return normalizeLayout(fallback, knownIds, { columns: [{ width: 1, panels: knownIds.map((id) => ({ id, collapsed: false })) }] });
  const seen = new Set<string>();
  const columns: LayoutColumn[] = candidate.columns
    .filter((c) => c && Array.isArray(c.panels))
    .slice(0, MaxColumns)
    .map((c) => ({
      width: Number(c.width),
      panels: c.panels
        .filter((p) => p && known.has(p.id) && !seen.has(p.id) && seen.add(p.id))
        .map((p) => ({ id: p.id, collapsed: !!p.collapsed })),
    }));
  // Paneles nuevos: en la columna donde los tiene la disposición por defecto.
  for (const id of knownIds) {
    if (seen.has(id)) continue;
    const index = Math.max(0, fallback.columns.findIndex((c) => c.panels.some((p) => p.id === id)));
    while (columns.length <= Math.min(index, MaxColumns - 1)) columns.push({ width: fallback.columns[columns.length]?.width ?? 0.3, panels: [] });
    columns[Math.min(index, columns.length - 1)].panels.push({ id, collapsed: fallback.columns[index]?.panels.find((p) => p.id === id)?.collapsed ?? false });
    seen.add(id);
  }
  const result = columns.filter((c) => c.panels.length);
  if (!result.length) result.push({ width: 1, panels: [] });
  normalizeWidths(result);
  return { columns: result };
}

/** Dónde está un panel. */
export function findPanel(state: LayoutState, id: string): { column: number; index: number } | null {
  for (let column = 0; column < state.columns.length; column++) {
    const index = state.columns[column].panels.findIndex((p) => p.id === id);
    if (index !== -1) return { column, index };
  }
  return null;
}

/**
 * Mueve un panel a la columna `column`, en la posición `index` (al final si
 * se pasa). Con `newColumn` crea una columna nueva en esa posición.
 */
export function movePanel(state: LayoutState, id: string, column: number, index: number, newColumn = false): LayoutState {
  const from = findPanel(state, id);
  if (!from) return state;
  const next = clone(state);
  const [panel] = next.columns[from.column].panels.splice(from.index, 1);
  if (newColumn && next.columns.length < MaxColumns) {
    const at = Math.max(0, Math.min(column, next.columns.length));
    next.columns.splice(at, 0, { width: 1 / (next.columns.length + 1), panels: [panel] });
  } else {
    const target = next.columns[Math.max(0, Math.min(column, next.columns.length - 1))];
    target.panels.splice(Math.max(0, Math.min(index, target.panels.length)), 0, panel);
  }
  next.columns = next.columns.filter((c) => c.panels.length);
  normalizeWidths(next.columns);
  return next;
}

/** Mueve un panel un lugar (arriba/abajo en su columna, o a la columna de al lado). */
export function nudgePanel(state: LayoutState, id: string, direction: 'up' | 'down' | 'left' | 'right'): LayoutState {
  const from = findPanel(state, id);
  if (!from) return state;
  switch (direction) {
    case 'up':
      return from.index > 0 ? movePanel(state, id, from.column, from.index - 1) : state;
    case 'down':
      return from.index < state.columns[from.column].panels.length - 1 ? movePanel(state, id, from.column, from.index + 1) : state;
    case 'left':
      if (from.column > 0) return movePanel(state, id, from.column - 1, Number.MAX_SAFE_INTEGER);
      return state.columns[from.column].panels.length > 1 ? movePanel(state, id, 0, 0, true) : state;
    case 'right':
      if (from.column < state.columns.length - 1) return movePanel(state, id, from.column + 1, Number.MAX_SAFE_INTEGER);
      return state.columns[from.column].panels.length > 1 ? movePanel(state, id, state.columns.length, 0, true) : state;
  }
}

/** Corre el borde entre la columna `index` y la siguiente (`delta` en fracción del total). */
export function resizeColumns(state: LayoutState, index: number, delta: number): LayoutState {
  const left = state.columns[index];
  const right = state.columns[index + 1];
  if (!left || !right || !Number.isFinite(delta)) return state;
  const pair = left.width + right.width;
  const leftWidth = Math.min(pair - MinColumnWidth, Math.max(MinColumnWidth, left.width + delta));
  const next = clone(state);
  next.columns[index].width = leftWidth;
  next.columns[index + 1].width = pair - leftWidth;
  return next;
}

export function toggleCollapsed(state: LayoutState, id: string): LayoutState {
  const from = findPanel(state, id);
  if (!from) return state;
  const next = clone(state);
  const panel = next.columns[from.column].panels[from.index];
  panel.collapsed = !panel.collapsed;
  return next;
}
