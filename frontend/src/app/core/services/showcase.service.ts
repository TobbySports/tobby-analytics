import { Injectable, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { of, switchMap } from 'rxjs';
import { LocalStorageService } from './local-storage/local-storage.service';
import type { WorkspaceTimeline } from './organizer/organizer-bridges';
import type { Playback } from './playback/playback.class';
import type { AnnotationDocument } from './database/annotation-database';
import { LayoutPosition } from '../models/showcase.model';

/** Clave de una secuencia dentro de la presentación. */
export function showcaseKey(target: Pick<WorkspaceTimeline, 'workspace' | 'timeline'>): string {
  return `${target.workspace.id}:${target.timeline._id}`;
}

/**
 * Showcase (modo presentación), como el de la referencia. Lo que se dibuja o se
 * pone con los presets va a una capa temporal propia («live annotations» en la
 * referencia): se ve sobre el video pero nunca entra en el proyecto, no se
 * guarda en disco ni pasa por el historial de Deshacer del proyecto. Cada
 * secuencia recorrida tiene su capa y al salir se borra todo.
 */
@Injectable({ providedIn: 'root' })
export class ShowcaseService {
  private readonly _storage = inject(LocalStorageService);
  private readonly _settings = toSignal(this._storage.ready$.pipe(switchMap((ready) => (ready ? this._storage.showcase.data$ : of(null)))), { initialValue: null });
  private _target: WorkspaceTimeline | null = null;
  /** Capa temporal por secuencia. */
  private readonly _live = signal<ReadonlyMap<string, readonly AnnotationDocument[]>>(new Map());
  /** Lo creado en cada paso (para «Deshacer» de la presentación), por secuencia. */
  private readonly _steps = new Map<string, string[][]>();

  readonly active = signal(false);
  /**
   * Pedidos de presentación desde afuera del reproductor (el organizador:
   * «Reproducir en pantalla completa»). El reproductor los atiende.
   */
  readonly startRequest = signal(0);
  readonly touchMode = computed(() => this._settings()?.touchMode ?? true);
  readonly layoutPosition = computed(() => this._settings()?.layoutPosition ?? LayoutPosition.Left);
  readonly autoPlayMedias = computed(() => this._settings()?.autoPlayMedias ?? false);
  readonly autoAdvance = computed(() => this._settings()?.autoAdvance ?? false);
  readonly autoPlayPauses = computed(() => this._settings()?.autoPlayPauses ?? true);
  readonly autoClearAnnotations = computed(() => this._settings()?.autoClearAnnotations ?? true);
  readonly showPlayerTracks = computed(() => this._settings()?.showPlayerTracks ?? false);
  /** Toda la capa temporal (para dibujarla sobre el video). */
  readonly live = this._live.asReadonly();

  start(target: WorkspaceTimeline, playback: Playback | null): void {
    this._live.set(new Map());
    this._steps.clear();
    this.active.set(true);
    this.enterTimeline(target, playback);
  }

  /** Actualiza el clip activo sin reiniciar la sesión ni olvidar lo dibujado en clips anteriores. */
  enterTimeline(target: WorkspaceTimeline, playback: Playback | null): void {
    this._target = target;
    if (this.active() && this.autoPlayMedias() && playback && !playback.isPlaying) playback.togglePlay();
  }

  /** Pide al reproductor que entre en presentación con la secuencia abierta. */
  requestStart(): void {
    this.startRequest.update((v) => v + 1);
  }

  /** La capa temporal de esa secuencia. */
  liveItems(target: Pick<WorkspaceTimeline, 'workspace' | 'timeline'> | null): readonly AnnotationDocument[] {
    return target ? (this._live().get(showcaseKey(target)) ?? []) : [];
  }

  /** Si ese dibujo es de la capa temporal de la secuencia. */
  isLive(target: Pick<WorkspaceTimeline, 'workspace' | 'timeline'> | null, id: string): boolean {
    return this.liveItems(target).some((item) => item._id === id);
  }

  /**
   * Pone o actualiza dibujos en la capa temporal. Los nuevos forman un paso de
   * «Deshacer» de la presentación; mover o editar uno existente no.
   */
  saveLive(target: Pick<WorkspaceTimeline, 'workspace' | 'timeline'>, documents: readonly AnnotationDocument[]): void {
    if (!this.active() || !documents.length) return;
    const key = showcaseKey(target);
    const current = [...(this._live().get(key) ?? [])];
    const created: string[] = [];
    for (const document of documents) {
      const index = current.findIndex((item) => item._id === document._id);
      if (index >= 0) current[index] = document;
      else {
        current.push(document);
        created.push(document._id);
      }
    }
    if (created.length) this._steps.set(key, [...(this._steps.get(key) ?? []), created]);
    this._setKey(key, current);
  }

  /** Quita esos dibujos (y lo que cuelga de ellos) de la capa temporal. */
  removeLive(target: Pick<WorkspaceTimeline, 'workspace' | 'timeline'>, ids: readonly string[]): void {
    const key = showcaseKey(target);
    const current = this._live().get(key) ?? [];
    const gone = withDescendants(current, ids);
    if (!gone.size) return;
    this._setKey(key, current.filter((item) => !gone.has(item._id)));
    this._steps.set(key, (this._steps.get(key) ?? []).map((step) => step.filter((id) => !gone.has(id))).filter((step) => step.length));
  }

  /** Borra toda la capa temporal del clip actual (la papelera de la referencia). */
  clearCurrentAnnotations(): void {
    if (!this._target) return;
    const key = showcaseKey(this._target);
    this._steps.delete(key);
    this._setKey(key, []);
  }

  /** Deshace el último paso de la capa temporal del clip actual. */
  undoCurrentAnnotation(): void {
    if (!this._target) return;
    const key = showcaseKey(this._target);
    const steps = this._steps.get(key) ?? [];
    const last = steps.at(-1);
    if (!last) return;
    this._steps.set(key, steps.slice(0, -1));
    const current = this._live().get(key) ?? [];
    const gone = withDescendants(current, last);
    this._setKey(key, current.filter((item) => !gone.has(item._id)));
  }

  /** «Borrar Visualizaciones al Reproducir» de la referencia: al empezar a reproducir. */
  clearForPlayback(): void {
    if (this.autoClearAnnotations()) this.clearCurrentAnnotations();
  }

  async stop(): Promise<void> {
    this.active.set(false);
    this._target = null;
    // Lo de la presentación nunca pasa al proyecto: al salir se descarta todo.
    this._steps.clear();
    this._live.set(new Map());
  }

  setTouchMode(touchMode: boolean): void {
    this._settingsStore()?.setTouchMode(touchMode);
  }

  setLayoutPosition(position: LayoutPosition): void {
    this._settingsStore()?.setLayoutPosition(position);
  }

  setAutoPlayMedias(autoPlay: boolean): void {
    this._settingsStore()?.setAutoPlayMedias(autoPlay);
  }

  setAutoAdvance(autoAdvance: boolean): void {
    this._settingsStore()?.setAutoAdvance(autoAdvance);
  }

  setAutoPlayPauses(autoPlayPauses: boolean): void {
    this._settingsStore()?.setAutoPlayPauses(autoPlayPauses);
  }

  setAutoClearAnnotations(autoClear: boolean): void {
    this._settingsStore()?.setAutoClearAnnotations(autoClear);
  }

  setShowPlayerTracks(show: boolean): void {
    this._settingsStore()?.setShowPlayerTracks(show);
  }

  private _settingsStore() {
    return this._settings() ? this._storage.showcase : null;
  }

  private _setKey(key: string, items: readonly AnnotationDocument[]): void {
    this._live.update((map) => {
      const next = new Map(map);
      if (items.length) next.set(key, items);
      else next.delete(key);
      return next;
    });
  }
}

/** Esos ids más todo lo que cuelga de ellos (grupos y sus partes). */
function withDescendants(items: readonly AnnotationDocument[], ids: readonly string[]): Set<string> {
  const known = new Set(items.map((item) => item._id));
  const gone = new Set(ids.filter((id) => known.has(id)));
  let grew = gone.size > 0;
  while (grew) {
    grew = false;
    for (const item of items) {
      if (!gone.has(item._id) && item.parentId && gone.has(item.parentId)) {
        gone.add(item._id);
        grew = true;
      }
    }
  }
  return gone;
}
