import { inject, Injectable, InjectionToken, Injector } from '@angular/core';
import { BehaviorSubject, combineLatest, distinctUntilChanged, map, Observable, of, switchMap } from 'rxjs';
import { isDesktop } from '../../libs/platform';
import { PlaybackShortcutAction } from '../../models/shortcuts/shortcut-actions.model';
import { generateObjectId } from '../../utils/object-id.utils';
import { LocalStorageService } from '../local-storage/local-storage.service';
import { MediaDataPlayerService } from '../media-data-player.service';
import { OrganizerService } from '../organizer/organizer.service';
import { OrganizerPlaybackBridge, PlaybackKind, WorkspaceTimeline } from '../organizer/organizer-bridges';
import { ShortcutService } from '../shortcut.service';
import { Playback } from './playback.class';
import { MainPlaybackIdByType, isMainPlaybackId } from './playback.model';
import { createAppPlaybackSettings } from './playback-settings';
import { PlaybackSyncChannel, TauriPlaybackSyncChannel } from './playback-sync';
import { PlaybackNavigationSource, PlaybackTimelineBridge } from './playback-timeline-bridge.class';
import { generateShortcutDescriptors, getPlaybackShortcutScopes } from './playback.utils';
import { hasLiveAnimationsAnywhere } from './live-animations';

/** Bucle de animacion (en tests se reemplaza por uno manual). */
export interface AnimationFrameScheduler {
  request(callback: () => void): number;
  cancel(handle: number): void;
}

/** Pantalla completa de la ventana (lo implementa Tauri en escritorio). */
export interface FullScreenController {
  toggle(): Promise<void>;
  exit(): Promise<void>;
}

export const PLAYBACK_SYNC_CHANNEL = new InjectionToken<PlaybackSyncChannel | null>('PLAYBACK_SYNC_CHANNEL', {
  providedIn: 'root',
  factory: () => (isDesktop ? new TauriPlaybackSyncChannel() : null),
});

export const PLAYBACK_ANIMATION_FRAME = new InjectionToken<AnimationFrameScheduler>('PLAYBACK_ANIMATION_FRAME', {
  providedIn: 'root',
  factory: () => ({ request: (callback) => requestAnimationFrame(callback), cancel: (handle) => cancelAnimationFrame(handle) }),
});

/** Entre ticks con todo en pausa (ver `_animate`). */
const IdleTickMs = 100;

export const PLAYBACK_NOW = new InjectionToken<() => number>('PLAYBACK_NOW', { providedIn: 'root', factory: () => () => performance.now() });

export const PLAYBACK_FULL_SCREEN = new InjectionToken<FullScreenController | null>('PLAYBACK_FULL_SCREEN', {
  providedIn: 'root',
  factory: () =>
    isDesktop
      ? {
          toggle: async () => {
            const { getCurrentWindow } = await import('@tauri-apps/api/window');
            const window = getCurrentWindow();
            await window.setFullscreen(!(await window.isFullscreen()));
          },
          exit: async () => {
            const { getCurrentWindow } = await import('@tauri-apps/api/window');
            await getCurrentWindow().setFullscreen(false);
          },
        }
      : null,
});

/**
 * Lleva todos los reproductores de la ventana: los crea y destruye, sabe
 * cual esta enfocado (y cual por tipo), corre un solo bucle de animacion para
 * todos y registra los atajos del enfocado. Tambien es el puente que usa el
 * organizer para abrir timelines.
 */
@Injectable({ providedIn: 'root' })
export class MetaPlaybackService implements OrganizerPlaybackBridge {
  private readonly _injector = inject(Injector);
  private readonly _localStorage = inject(LocalStorageService);
  private readonly _shortcuts = inject(ShortcutService);
  private readonly _medias = inject(MediaDataPlayerService);
  private readonly _channel = inject(PLAYBACK_SYNC_CHANNEL);
  private readonly _animationFrame = inject(PLAYBACK_ANIMATION_FRAME);
  private readonly _now = inject(PLAYBACK_NOW);
  private readonly _fullScreen = inject(PLAYBACK_FULL_SCREEN);

  private readonly _playbacks$ = new BehaviorSubject<Playback[]>([]);
  private readonly _bridges = new Map<string, PlaybackTimelineBridge>();
  private readonly _focusedPlaybackId$ = new BehaviorSubject<string | null>(null);
  private readonly _focusedPlaybackIdByType$ = new BehaviorSubject<ReadonlyMap<PlaybackKind, string>>(new Map());
  private _unsetPlaybackShortcuts: (() => void) | null = null;
  private _unsetCrossShortcuts: (() => void) | null = null;
  private _animationHandle = 0;
  private _idleTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private _isMainWindow = true;
  private _isSetup = false;
  private _isShowcaseWindow = false;

  // -- Ciclo de vida ---------------------------------------------------------

  setup(isMainWindow: boolean): void {
    this._isMainWindow = isMainWindow;
    this._isSetup = true;
    for (const playback of this._playbacks$.value) {
      playback.setup(isMainWindow);
    }
    const scopes = Object.values(PlaybackKind).flatMap((type) => getPlaybackShortcutScopes(type));
    const added = this._shortcuts.addByScopes([...new Set(scopes)], [
      { shortcut: PlaybackShortcutAction.ToggleFullScreenMode, handler: () => void this._toggleFullScreen() },
      { shortcut: PlaybackShortcutAction.ExitFullScreenMode, handler: () => void this._exitFullScreen() },
    ]);
    this._unsetCrossShortcuts = () => this._shortcuts.removeByScopes(added);
  }

  tearDown(): void {
    this._unsetPlaybackShortcuts?.();
    this._unsetPlaybackShortcuts = null;
    this._unsetCrossShortcuts?.();
    this._unsetCrossShortcuts = null;
    for (const playback of [...this._playbacks$.value]) {
      this.destroyInstance(playback.id);
    }
    this._cancelAnimation();
    this._isSetup = false;
  }

  /** Esta ventana es la de presentacion (sus timelines van al reproductor de presentacion). */
  setShowcaseWindow(isShowcaseWindow: boolean): void {
    this._isShowcaseWindow = isShowcaseWindow;
  }

  // -- Instancias ------------------------------------------------------------

  /** Crea un reproductor; sin id usa `playback-<tipo>|<id nuevo>`. */
  createInstance(id: string | null, type: PlaybackKind, focus = true): Playback {
    const playbackId = id ?? `playback-${type}|${generateObjectId()}`;
    const existing = this.getPlaybackById(playbackId);
    if (existing) {
      if (focus) {
        this._setFocusedPlayback(existing);
      }
      return existing;
    }
    const playback = new Playback(playbackId, type, {
      now: this._now,
      settings: isMainPlaybackId(playbackId) ? createAppPlaybackSettings(() => this._localStorage.app) : null,
      channel: isMainPlaybackId(playbackId) ? this._channel : null,
      onAnimationChange: this._onAnimationChange,
    });
    if (this._isSetup) {
      playback.setup(this._isMainWindow);
    }
    this._bridges.set(playbackId, new PlaybackTimelineBridge(playback, this._medias, this._navigationSource()));
    this._playbacks$.next([...this._playbacks$.value, playback]);
    if (!this._focusedPlaybackIdByType$.value.has(type)) {
      this._setFocusedPlaybackByType(playback);
    }
    if (focus) {
      this._setFocusedPlayback(playback);
    }
    return playback;
  }

  /** Cierra un reproductor; si era el enfocado, no queda ninguno enfocado. */
  destroyInstance(id: string): void {
    const playback = this.getPlaybackById(id);
    if (!playback) {
      return;
    }
    this._bridges.get(id)?.tearDown();
    this._bridges.delete(id);
    playback.tearDown();
    this._playbacks$.next(this._playbacks$.value.filter((v) => v.id !== id));
    if (this._focusedPlaybackIdByType$.value.get(playback.type) === id) {
      const byType = new Map(this._focusedPlaybackIdByType$.value);
      const replacement = this._playbacks$.value.find((v) => v.type === playback.type);
      if (replacement) {
        byType.set(playback.type, replacement.id);
      } else {
        byType.delete(playback.type);
      }
      this._focusedPlaybackIdByType$.next(byType);
    }
    if (this._focusedPlaybackId$.value === id) {
      this._unsetPlaybackShortcuts?.();
      this._unsetPlaybackShortcuts = null;
      this._focusedPlaybackId$.next(null);
    }
  }

  getInstances(): Playback[] {
    return [...this._playbacks$.value];
  }

  getPlaybacks$(): Observable<Playback[]> {
    return this._playbacks$.asObservable();
  }

  getPlaybacksByType(type: PlaybackKind): Playback[] {
    return this._playbacks$.value.filter((v) => v.type === type);
  }

  getPlaybacks$ByType(type: PlaybackKind): Observable<Playback[]> {
    return this._playbacks$.pipe(
      map((playbacks) => playbacks.filter((v) => v.type === type)),
      distinctUntilChanged((a, b) => a.length === b.length && a.every((v, i) => v.id === b[i].id)),
    );
  }

  getPlaybackById(id: string | null): Playback | null {
    return id ? (this._playbacks$.value.find((v) => v.id === id) ?? null) : null;
  }

  getBridge(playbackId: string): PlaybackTimelineBridge | null {
    return this._bridges.get(playbackId) ?? null;
  }

  isMainPlayback(id: string): boolean {
    return isMainPlaybackId(id);
  }

  /** El reproductor que muestra ese timeline, si hay alguno. */
  getPlaybackTimelineIsPlayingOn(timelineId: string): Playback | null {
    return this._playbacks$.value.find((v) => this._bridges.get(v.id)?.timelineId === timelineId) ?? null;
  }

  // -- Foco ------------------------------------------------------------------

  focusPlaybackById(id: string): void {
    const playback = this.getPlaybackById(id);
    if (playback) {
      this._setFocusedPlayback(playback);
    }
  }

  focusPlaybackByType(type: PlaybackKind): void {
    const playback = this._playbacks$.value.find((v) => v.type === type);
    if (playback) {
      this._setFocusedPlayback(playback);
    }
  }

  getFocusedPlayback(): Playback | null {
    return this.getPlaybackById(this._focusedPlaybackId$.value);
  }

  getFocusedPlayback$(): Observable<Playback | null> {
    return combineLatest([this._playbacks$, this._focusedPlaybackId$]).pipe(
      map(([playbacks, id]) => (id ? (playbacks.find((v) => v.id === id) ?? null) : null)),
      distinctUntilChanged(),
    );
  }

  getFocusedPlaybackByType(type: PlaybackKind): Playback | null {
    return this.getPlaybackById(this._focusedPlaybackIdByType$.value.get(type) ?? null);
  }

  getFocusedPlayback$ByType(type: PlaybackKind): Observable<Playback | null> {
    return this._focusedPlaybackIdByType$.pipe(
      map((byType) => byType.get(type) ?? null),
      distinctUntilChanged(),
      switchMap((id) => (id ? this._playbacks$.pipe(map((playbacks) => playbacks.find((v) => v.id === id) ?? null)) : of(null))),
      distinctUntilChanged(),
    );
  }

  /** El enfocado de ese tipo; si no hay, crea el principal (sin robar el foco). */
  getOrCreateFocusedPlaybackByType(type: PlaybackKind): Playback {
    return this.getFocusedPlaybackByType(type) ?? this.createInstance(MainPlaybackIdByType[type], type, false);
  }

  // -- Puente con el organizer -----------------------------------------------

  getPlaybackId(kind: PlaybackKind): string {
    return this.getOrCreateFocusedPlaybackByType(kind).id;
  }

  getFocusedKind(): PlaybackKind {
    return this.getFocusedPlayback()?.type ?? PlaybackKind.Annotation;
  }

  getFocusedWorkspaceTimeline(kind: PlaybackKind): WorkspaceTimeline | null {
    const playback = this.getFocusedPlaybackByType(kind);
    return playback ? (this._bridges.get(playback.id)?.workspaceTimeline ?? null) : null;
  }

  async setWorkspaceTimeline(playbackId: string, workspaceTimeline$: Observable<WorkspaceTimeline | null>): Promise<void> {
    this._bridges.get(playbackId)?.setWorkspaceTimeline(workspaceTimeline$);
  }

  async createPlayback(kind: PlaybackKind, workspaceTimeline$: Observable<WorkspaceTimeline | null>): Promise<void> {
    const playback = this.createInstance(null, kind);
    this._bridges.get(playback.id)?.setWorkspaceTimeline(workspaceTimeline$);
  }

  isShowcaseWindow(): boolean {
    return this._isShowcaseWindow;
  }

  // -- Animacion -------------------------------------------------------------

  private readonly _onAnimationChange = (): void => {
    if (this._playbacks$.value.some((v) => v.isAnimated)) {
      // Si estaba en ticks lentos (todo en pausa), vuelve a 60 Hz enseguida.
      if (this._idleTimer) {
        clearTimeout(this._idleTimer);
        this._idleTimer = 0;
      }
      if (!this._animationHandle) {
        this._animationHandle = this._animationFrame.request(this._animate);
      }
    } else {
      this._cancelAnimation();
    }
  };

  private readonly _animate = (): void => {
    this._animationHandle = 0;
    const animated = this._playbacks$.value.filter((v) => v.isAnimated);
    for (const playback of animated) {
      playback.animate();
    }
    // Se pide el siguiente frame recien despues de procesar todos.
    if (this._playbacks$.value.some((v) => v.isAnimated)) {
      // Todo en pausa y sin animaciones «en vivo»: nada cambia entre cuadros, alcanza
      // con ~10 ticks por segundo (a 60 Hz el navegador se despertaba en cada refresco).
      // Play, saltos, vivo y buffer despiertan el bucle al instante (_onAnimationChange).
      const smooth = animated.some((v) => v.needsSmoothTicks) || hasLiveAnimationsAnywhere();
      if (smooth) {
        this._animationHandle = this._animationFrame.request(this._animate);
      } else {
        this._idleTimer = setTimeout(() => {
          this._idleTimer = 0;
          if (!this._animationHandle) this._animationHandle = this._animationFrame.request(this._animate);
        }, IdleTickMs);
      }
    }
  };

  private _cancelAnimation(): void {
    if (this._idleTimer) {
      clearTimeout(this._idleTimer);
      this._idleTimer = 0;
    }
    if (this._animationHandle) {
      this._animationFrame.cancel(this._animationHandle);
      this._animationHandle = 0;
    }
  }

  // -- Internos --------------------------------------------------------------

  private _setFocusedPlayback(playback: Playback): void {
    if (this._focusedPlaybackId$.value !== playback.id) {
      this._focusedPlaybackId$.next(playback.id);
      this._unsetPlaybackShortcuts?.();
      const added = this._shortcuts.addByScopes(getPlaybackShortcutScopes(playback.type), generateShortcutDescriptors(playback));
      this._unsetPlaybackShortcuts = () => this._shortcuts.removeByScopes(added);
    }
    this._setFocusedPlaybackByType(playback);
  }

  private _setFocusedPlaybackByType(playback: Playback): void {
    if (this._focusedPlaybackIdByType$.value.get(playback.type) === playback.id) {
      return;
    }
    const byType = new Map(this._focusedPlaybackIdByType$.value);
    byType.set(playback.type, playback.id);
    this._focusedPlaybackIdByType$.next(byType);
  }

  /** El organizer se pide al usarlo: el organizer tambien depende de este servicio. */
  private _navigationSource(): PlaybackNavigationSource {
    return { canNavigate$: (workspaceId) => this._injector.get(OrganizerService).getCanNavigateFocusedPath$ByWorkspaceId(workspaceId) };
  }

  /** Pantalla completa solo si el reproductor enfocado tiene algo abierto. */
  private async _toggleFullScreen(): Promise<void> {
    if (this._focusedHasTimeline()) {
      await this._fullScreen?.toggle();
    }
  }

  private async _exitFullScreen(): Promise<void> {
    if (this._focusedHasTimeline()) {
      await this._fullScreen?.exit();
    }
  }

  private _focusedHasTimeline(): boolean {
    const focused = this.getFocusedPlayback();
    return !!focused && !!this._bridges.get(focused.id)?.workspaceTimeline;
  }
}
