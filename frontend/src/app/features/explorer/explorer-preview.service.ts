import { Injectable, computed, inject, signal } from '@angular/core';
import { BehaviorSubject, Subscription } from 'rxjs';
import { PlaybackKind, type WorkspaceTimeline } from '../../core/services/organizer/organizer-bridges';
import { MetaPlaybackService } from '../../core/services/playback/meta-playback.service';
import type { Playback } from '../../core/services/playback/playback.class';
import { generateObjectId } from '../../core/utils/object-id.utils';
import { ExplorerService } from './core/explorer.service';

/**
 * «Vista Previa del Evento» del Explorador (como PreviewHandler de la
 * referencia): un reproductor propio, que no es el del organizador, muestra
 * la secuencia del evento acotada a su tramo; anterior y siguiente recorren
 * los resultados en su orden.
 */
@Injectable({ providedIn: 'root' })
export class ExplorerPreviewService {
  private readonly _explorer = inject(ExplorerService);
  private readonly _meta = inject(MetaPlaybackService);
  private readonly _timeline$ = new BehaviorSubject<WorkspaceTimeline | null>(null);
  private _playback: Playback | null = null;
  private _subscription: Subscription | null = null;

  /** Evento en la vista previa (`null`: cerrada). */
  readonly activeEventId = signal<string | null>(null);
  readonly playbackId = signal<string | null>(null);
  readonly event = computed(() => {
    const id = this.activeEventId();
    return id ? (this._explorer.data()?.events.get(id) ?? null) : null;
  });
  readonly canPrevious = computed(() => {
    const id = this.activeEventId();
    return !!id && this._explorer.results.orderedEventIds().indexOf(id) > 0;
  });
  readonly canNext = computed(() => {
    const id = this.activeEventId();
    const ids = this._explorer.results.orderedEventIds();
    const index = id ? ids.indexOf(id) : -1;
    return index >= 0 && index < ids.length - 1;
  });

  /** Abre (o cambia) la vista previa en ese evento: su secuencia, acotada al tramo, desde el inicio. */
  open(eventId: string): void {
    const data = this._explorer.data();
    const event = data?.events.get(eventId);
    const timeline = event ? data?.timelines.get(event.timelineId) : undefined;
    const workspace = timeline ? this._explorer.loadedWorkspaces().find((w) => w.id === timeline.workspaceId) : undefined;
    if (!event || !timeline || !workspace) return;
    const playback = this._ensurePlayback();
    playback.pause(false, false);
    if (this._timeline$.value?.timeline._id !== timeline._id) this._timeline$.next({ workspace: workspace.db.workspace, timeline });
    this.activeEventId.set(eventId);
    playback.setFocusTimes(event.startTime, event.endTime, false);
    playback.seekTime(event.startTime, false, false, true);
  }

  close(): void {
    this._playback?.pause(false, false);
    this.activeEventId.set(null);
  }

  previous(): void {
    const ids = this._explorer.results.orderedEventIds();
    const index = ids.indexOf(this.activeEventId() ?? '');
    if (index > 0) this.open(ids[index - 1]);
  }

  next(): void {
    const ids = this._explorer.results.orderedEventIds();
    const index = ids.indexOf(this.activeEventId() ?? '');
    if (index >= 0 && index < ids.length - 1) this.open(ids[index + 1]);
  }

  /** Al cerrar el Explorador: el reproductor de la vista previa se va. */
  dispose(): void {
    this.activeEventId.set(null);
    this._timeline$.next(null);
    this._subscription?.unsubscribe();
    this._subscription = null;
    const id = this.playbackId();
    if (id) this._meta.destroyInstance(id);
    this._playback = null;
    this.playbackId.set(null);
  }

  private _ensurePlayback(): Playback {
    if (this._playback) return this._playback;
    // Sin enfocar: no es el reproductor del organizador ni recibe sus atajos.
    const playback = this._meta.createInstance(`explorer-preview|${generateObjectId()}`, PlaybackKind.Coding, false);
    void this._meta.setWorkspaceTimeline(playback.id, this._timeline$);
    // Sus botones de elemento anterior/siguiente recorren los resultados.
    this._subscription = new Subscription();
    this._subscription.add(playback.previousElement$.subscribe(() => this.previous()));
    this._subscription.add(playback.nextElement$.subscribe(() => this.next()));
    this._playback = playback;
    this.playbackId.set(playback.id);
    return playback;
  }
}
