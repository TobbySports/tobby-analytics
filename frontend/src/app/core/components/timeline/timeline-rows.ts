import type { TimelineItem, TimelineLane } from './timeline.component';

/** Una fila: un encabezado o varias barras que no se superponen. */
export interface TimelineRow {
  key: string;
  heading?: 'event' | 'drawing' | 'pause';
  items: TimelineItem[];
  depth: number;
  lane?: TimelineLane;
  /** Pista a la que pertenece, y si es su primera fila. */
  track?: 'event' | 'drawing';
  first?: boolean;
}

interface Interval { start: number; end: number }
/** Dónde quedó una barra: su fila (`row`) y la que es suya (`home`), si otra la empujó. */
interface RowSlot extends Interval { row: number; home: number }
export type TimelineRowMemory = ReadonlyMap<string, RowSlot>;

/** Filas de un bloque de hermanos: cada una con sus barras en orden y sin superponerse. */
class RowGrid {
  readonly rows: { item: TimelineItem; start: number; end: number }[][] = [];

  private indexOf(row: number, start: number): number {
    const bars = this.rows[row] ?? [];
    let low = 0;
    let high = bars.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (bars[middle].start < start) low = middle + 1; else high = middle;
    }
    return low;
  }

  fits(row: number, { start, end }: Interval): boolean {
    const bars = this.rows[row];
    if (!bars?.length) return true;
    const at = this.indexOf(row, start);
    return (at === 0 || bars[at - 1].end <= start) && (at === bars.length || bars[at].start >= end);
  }

  add(row: number, item: TimelineItem, { start, end }: Interval): void {
    while (this.rows.length <= row) this.rows.push([]);
    this.rows[row].splice(this.indexOf(row, start), 0, { item, start, end });
  }

  remove(row: number, item: TimelineItem): void {
    this.rows[row].splice(this.rows[row].findIndex(bar => bar.item === item), 1);
  }
}

/**
 * Reparte un bloque sin mover lo que el usuario no tocó: la barra que cambió se queda en su
 * fila y solo baja la que le estorba, que vuelve a la suya cuando se libera. Lo nuevo va a la
 * primera fila donde entre.
 */
function placeBlock(block: readonly TimelineItem[], memory: Map<string, RowSlot>, intervalOf: (item: TimelineItem) => Interval): TimelineItem[][] {
  const grid = new RowGrid();
  const placed = new Map<TimelineItem, number>();
  const put = (item: TimelineItem, row: number) => { grid.add(row, item, intervalOf(item)); placed.set(item, row); };
  const slots = new Map(block.map(item => [item, memory.get(item.id)]));
  const changed = (item: TimelineItem) => {
    const slot = slots.get(item);
    const { start, end } = intervalOf(item);
    return !!slot && (slot.start !== start || slot.end !== end);
  };
  const known = block.filter(item => slots.get(item));
  const pushed: TimelineItem[] = [];
  for (const item of [...known.filter(changed), ...known.filter(item => !changed(item))]) {
    const { row } = slots.get(item)!;
    if (grid.fits(row, intervalOf(item))) put(item, row); else pushed.push(item);
  }
  for (const [item, row] of [...placed]) {
    const { home } = slots.get(item)!;
    if (home === row || changed(item) || !grid.fits(home, intervalOf(item))) continue;
    grid.remove(row, item);
    put(item, home);
  }
  for (const item of pushed) {
    const { row, home } = slots.get(item)!;
    const interval = intervalOf(item);
    const below = [home];
    for (let next = row + 1; next < grid.rows.length; next++) below.push(next);
    const free = below.find(next => grid.fits(next, interval)) ?? grid.rows.findIndex((_, next) => grid.fits(next, interval));
    put(item, free < 0 ? grid.rows.length : free);
  }
  for (const item of block) {
    if (slots.get(item)) continue;
    const free = grid.rows.findIndex((_, row) => grid.fits(row, intervalOf(item)));
    put(item, free < 0 ? grid.rows.length : free);
  }
  // Las filas que quedaron vacías se quitan; lo demás conserva su orden.
  const compact = new Map<number, number>();
  grid.rows.forEach((bars, row) => { if (bars.length) compact.set(row, compact.size); });
  for (const [item, at] of placed) {
    const slot = slots.get(item);
    const row = compact.get(at)!;
    const wasPushed = !!slot && !changed(item) && at !== slot.home;
    memory.set(item.id, { ...pickInterval(intervalOf(item)), row, home: wasPushed ? compact.get(slot.home) ?? row : row });
  }
  return grid.rows.filter(bars => bars.length).map(bars => bars.map(bar => bar.item));
}

const pickInterval = ({ start, end }: Interval): Interval => ({ start, end });

/**
 * Filas como en Metrica: los hermanos que no se superponen comparten fila;
 * un grupo desplegado va en su propia fila con sus hijos debajo, un nivel más
 * adentro. Con la memoria del reparto anterior, las barras no cambian de fila
 * al editar otra.
 */
export function layoutTimelineRows(
  items: readonly TimelineItem[], kind: 'event' | 'drawing' | 'pause', previous: TimelineRowMemory = new Map(),
  intervalOf: (item: TimelineItem) => Interval = item => item,
): { rows: TimelineRow[]; memory: TimelineRowMemory } {
  const ids = new Set(items.map(item => item.id));
  const children = new Map<string | null, TimelineItem[]>();
  for (const item of items) {
    const parent = item.parentId && ids.has(item.parentId) ? item.parentId : null;
    const list = children.get(parent);
    if (list) list.push(item); else children.set(parent, [item]);
  }
  const memory = new Map(previous);
  const rows: TimelineRow[] = [];
  const visit = (parent: string | null, depth: number) => {
    let block: TimelineItem[] = [];
    let blocks = 0;
    const flush = () => {
      if (!block.length) return;
      placeBlock(block, memory, intervalOf).forEach((bars, index) => rows.push({ key: `${kind}:${parent ?? 'root'}:${blocks}:${index}`, items: bars, depth }));
      block = [];
      blocks++;
    };
    const siblings = (children.get(parent) ?? []).map(item => ({ item, ...pickInterval(intervalOf(item)) }))
      .sort((a, b) => a.start - b.start || a.end - b.end);
    for (const { item } of siblings) {
      if (item.hasChildren && item.expanded && depth < 32) {
        flush();
        rows.push({ key: `${kind}:group:${item.id}`, items: [item], depth });
        visit(item.id, depth + 1);
      } else block.push(item);
    }
    flush();
  };
  visit(null, 0);
  return { rows, memory };
}

/** Reparto desde cero. */
export function packTimelineRows(items: readonly TimelineItem[], kind: 'event' | 'drawing' | 'pause'): TimelineRow[] {
  return layoutTimelineRows(items, kind).rows;
}
