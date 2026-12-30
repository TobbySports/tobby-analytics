import { Injectable, signal } from '@angular/core';
import type { AnnotationDocument } from './database/annotation-database';

/** Pistas de la línea de tiempo, de arriba abajo. */
export type TimelineTrackId = 'video' | 'event' | 'drawing' | 'field' | 'players';

const MagnetKey = 'tobby.timeline.magnet.v1';
function savedMagnet(): boolean {
  try { return localStorage.getItem(MagnetKey) !== '0'; } catch { return true; }
}

function toggled(ids: ReadonlySet<TimelineTrackId>, id: TimelineTrackId): ReadonlySet<TimelineTrackId> {
  const next = new Set(ids);
  if (!next.delete(id)) next.add(id);
  return next;
}

/**
 * Qué pistas se ven en el reproductor y cuáles no se pueden cambiar sin querer. Es una ayuda para
 * trabajar: ni el proyecto ni lo que se exporta cambian, y al abrir Tobby todo está a la vista y suelto.
 */
@Injectable({ providedIn: 'root' })
export class TimelineTracksService {
  private readonly _hidden = signal<ReadonlySet<TimelineTrackId>>(new Set());
  private readonly _locked = signal<ReadonlySet<TimelineTrackId>>(new Set());
  private _copies = new WeakMap<AnnotationDocument, AnnotationDocument>();
  private _copiedAs = '';

  isHidden(id: TimelineTrackId): boolean {
    return this._hidden().has(id);
  }

  isLocked(id: TimelineTrackId): boolean {
    return this._locked().has(id);
  }

  /** Al arrastrar, los bordes se pegan a la aguja y a las otras barras. Se recuerda. */
  readonly magnet = signal(savedMagnet());
  toggleMagnet(): void {
    this.magnet.update((on) => !on);
    try { localStorage.setItem(MagnetKey, this.magnet() ? '1' : '0'); } catch { /* sin almacenamiento */ }
  }

  toggleHidden(id: TimelineTrackId): void {
    this._hidden.update((ids) => toggled(ids, id));
  }

  toggleLocked(id: TimelineTrackId): void {
    this._locked.update((ids) => toggled(ids, id));
  }

  /** Los dibujos como se ven y se tocan en el reproductor. Los que no cambian conservan su copia. */
  drawings(items: readonly AnnotationDocument[]): readonly AnnotationDocument[] {
    const hidden = this.isHidden('drawing');
    const locked = this.isLocked('drawing');
    if (!hidden && !locked) return items;
    const as = `${hidden}|${locked}`;
    if (as !== this._copiedAs) {
      this._copies = new WeakMap();
      this._copiedAs = as;
    }
    return items.map((item) => {
      if (!item.options) return item;
      let copy = this._copies.get(item);
      if (!copy) {
        copy = { ...item, options: { ...item.options, ...(hidden ? { isVisible: { checked: false } } : {}), ...(locked ? { isLocked: { checked: true } } : {}) } };
        this._copies.set(item, copy);
      }
      return copy;
    });
  }
}
