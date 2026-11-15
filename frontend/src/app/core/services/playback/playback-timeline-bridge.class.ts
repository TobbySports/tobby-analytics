import { BehaviorSubject, distinctUntilChanged, map, Observable, of, pairwise, startWith, Subscription, switchMap } from 'rxjs';
import type { TimelineMedia } from '../../models/database/media.model';
import { framesToMilliseconds } from '../../utils/time.utils';
import type { MediaDataPlayerService } from '../media-data-player.service';
import type { WorkspaceTimeline } from '../organizer/organizer-bridges';
import type { Playback } from './playback.class';
import { DefaultPlaybackFps } from './playback.model';

/** Lo que el puente necesita del organizer (si hay elemento anterior/siguiente). */
export interface PlaybackNavigationSource {
  canNavigate$(workspaceId: string): Observable<boolean>;
}

/**
 * Une un reproductor con el timeline que muestra. Cuando el organizer abre
 * otro timeline (o cambia el abierto) actualiza los tiempos del reproductor,
 * sus medias y si se puede navegar al elemento anterior/siguiente.
 */
export class PlaybackTimelineBridge {
  private readonly _workspaceTimeline$ = new BehaviorSubject<WorkspaceTimeline | null>(null);
  private _source: Observable<WorkspaceTimeline | null> | null = null;
  private _subscriptions: Subscription | null = null;

  constructor(
    private readonly _playback: Playback,
    private readonly _medias: MediaDataPlayerService,
    private readonly _navigation: PlaybackNavigationSource | null = null,
  ) {}

  get workspaceTimeline(): WorkspaceTimeline | null {
    return this._workspaceTimeline$.value;
  }
  get workspaceTimeline$(): Observable<WorkspaceTimeline | null> {
    return this._workspaceTimeline$.asObservable();
  }
  /** `[actual, anterior]` en cada cambio. */
  get workspaceTimelineChange$(): Observable<[WorkspaceTimeline | null, WorkspaceTimeline | null]> {
    return this._workspaceTimeline$.pipe(
      startWith(null),
      pairwise(),
      map(([previous, current]): [WorkspaceTimeline | null, WorkspaceTimeline | null] => [current, previous]),
    );
  }
  get timelineId(): string | null {
    return this._workspaceTimeline$.value?.timeline._id ?? null;
  }

  /** Sigue ese observable de timeline (el mismo observable dos veces no hace nada). */
  setWorkspaceTimeline(workspaceTimeline$: Observable<WorkspaceTimeline | null>): void {
    if (this._source === workspaceTimeline$) {
      return;
    }
    this._source = workspaceTimeline$;
    this._subscriptions?.unsubscribe();
    const subscriptions = new Subscription();
    this._subscriptions = subscriptions;
    subscriptions.add(workspaceTimeline$.subscribe((workspaceTimeline) => this._apply(workspaceTimeline)));
    if (this._navigation) {
      const navigation = this._navigation;
      subscriptions.add(
        workspaceTimeline$
          .pipe(
            distinctUntilChanged((a, b) => a?.workspace.id === b?.workspace.id),
            switchMap((workspaceTimeline) => (workspaceTimeline ? navigation.canNavigate$(workspaceTimeline.workspace.id) : of(false))),
          )
          .subscribe((canNavigate) => this._playback.setCanNavigate(canNavigate)),
      );
    }
  }

  tearDown(): void {
    this._subscriptions?.unsubscribe();
    this._subscriptions = null;
    this._source = null;
    this._medias.removePlayback(this._playback.id);
    this._workspaceTimeline$.complete();
  }

  private _apply(workspaceTimeline: WorkspaceTimeline | null): void {
    const previous = this._workspaceTimeline$.value;
    const isSameTimeline = previous?.timeline._id === workspaceTimeline?.timeline._id;
    if (!isSameTimeline) {
      // Cambia de timeline: se pausa sin sincronizar ni avisar (las otras
      // ventanas hacen lo mismo al recibir el timeline).
      this._playback.pause(false, false);
      if (previous && !workspaceTimeline) {
        this._playback.stopAnimation();
      } else if (workspaceTimeline && !previous) {
        this._playback.startAnimation();
      }
    }
    if (workspaceTimeline) {
      const { timeline } = workspaceTimeline;
      this._playback.setTimelineType(timeline.timelineType);
      this._playback.setTimes(timeline._id, { start: timeline.start, startOffset: timeline.startOffset, end: timeline.end, endOffset: timeline.endOffset, fps: timeline.fps, length: timeline.length }, false);
      this._medias.setMedias(this._playback.id, new Map(timeline.medias.map((media): [string, TimelineMedia] => [media.id, media])));
    } else {
      this._playback.setTimelineType(null);
      this._playback.setTimes(null, { start: 0, startOffset: 0, end: 0, endOffset: 0, fps: DefaultPlaybackFps, length: framesToMilliseconds(1, DefaultPlaybackFps) }, false);
      this._medias.setMedias(this._playback.id, new Map());
    }
    this._workspaceTimeline$.next(workspaceTimeline);
  }
}
