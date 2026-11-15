import { Injectable, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { of, switchMap } from 'rxjs';
import { LocalStorageService } from './local-storage/local-storage.service';
import type { WorkspaceTimeline } from './organizer/organizer-bridges';
import type { Playback } from './playback/playback.class';
import { AnnotationEditorService } from './rendering/annotation-editor.service';

/**
 * Modo presentación: el reproductor a pantalla completa con los presets
 * marcados para presentar. Según las preferencias, al entrar arranca el
 * video, con botones más grandes para pantallas táctiles, y al salir borra
 * lo que se dibujó durante la presentación.
 */
@Injectable({ providedIn: 'root' })
export class ShowcaseService {
  private readonly _storage = inject(LocalStorageService);
  private readonly _editor = inject(AnnotationEditorService);
  private readonly _settings = toSignal(this._storage.ready$.pipe(switchMap((ready) => (ready ? this._storage.showcase.data$ : of(null)))), { initialValue: null });
  private _target: WorkspaceTimeline | null = null;
  private readonly _created = new Set<string>();

  readonly active = signal(false);
  /**
   * Pedidos de presentación desde afuera del reproductor (el organizador:
   * «Reproducir en pantalla completa»). El reproductor los atiende.
   */
  readonly startRequest = signal(0);
  readonly touchMode = computed(() => this._settings()?.touchMode ?? false);
  readonly autoPlayMedias = computed(() => this._settings()?.autoPlayMedias ?? false);
  readonly autoClearAnnotations = computed(() => this._settings()?.autoClearAnnotations ?? false);

  start(target: WorkspaceTimeline, playback: Playback | null): void {
    this._target = target;
    this._created.clear();
    this.active.set(true);
    if (this.autoPlayMedias() && playback && !playback.isPlaying) playback.togglePlay();
  }

  /** Pide al reproductor que entre en presentación con la secuencia abierta. */
  requestStart(): void {
    this.startRequest.update((v) => v + 1);
  }

  /** Lo dibujado durante la presentación (para borrarlo al salir si así se eligió). */
  track(id: string): void {
    if (this.active()) this._created.add(id);
  }

  async stop(): Promise<void> {
    const target = this._target;
    const created = [...this._created];
    this.active.set(false);
    this._target = null;
    this._created.clear();
    if (target && created.length && this.autoClearAnnotations()) {
      const existing = new Set(this._editor.items(target).map((item) => item._id));
      const ids = created.filter((id) => existing.has(id));
      if (ids.length) this._editor.remove(target, ids);
    }
  }

  setTouchMode(touchMode: boolean): void {
    this._settingsStore()?.setTouchMode(touchMode);
  }

  setAutoPlayMedias(autoPlay: boolean): void {
    this._settingsStore()?.setAutoPlayMedias(autoPlay);
  }

  setAutoClearAnnotations(autoClear: boolean): void {
    this._settingsStore()?.setAutoClearAnnotations(autoClear);
  }

  private _settingsStore() {
    return this._settings() ? this._storage.showcase : null;
  }
}
