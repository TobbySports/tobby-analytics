import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { emit, listen } from '@tauri-apps/api/event';
import { BehaviorSubject } from 'rxjs';
import { ContextMenuComponent } from '../../core/components/context-menu/context-menu.component';
import { DatabaseService } from '../../core/services/database/database-service/database.service';
import { LanguageService } from '../../core/services/language.service';
import { LocalStorageService } from '../../core/services/local-storage/local-storage.service';
import { PlaybackKind, type WorkspaceTimeline } from '../../core/services/organizer/organizer-bridges';
import { MainPlaybackIdByType } from '../../core/services/playback/playback.model';
import { MetaPlaybackService } from '../../core/services/playback/meta-playback.service';
import { AnnotationEditorService } from '../../core/services/rendering/annotation-editor.service';
import { applySecondScreenState } from '../../core/services/second-screen/second-screen-mirror';
import { ShowcaseService } from '../../core/services/showcase.service';
import { ShowcaseWindowClientService } from '../../core/services/showcase-window/showcase-window-client.service';
import { ShowcaseWindowEvents, showcaseWindowPlaybackId, type ShowcaseWindowState } from '../../core/services/showcase-window/showcase-window.model';
import { PlaybackPanelComponent } from '../playback/playback-panel.component';

/** El tipo de reproductor por su id (los principales tienen uno fijo por tipo). */
function playbackKindOf(id: string): PlaybackKind {
  const entry = Object.entries(MainPlaybackIdByType).find(([, mainId]) => mainId === id);
  return (entry?.[0] as PlaybackKind | undefined) ?? PlaybackKind.Coding;
}

/**
 * La ventana del Showcase (como el «Panel de Showcase» de la referencia, que se
 * abre en su propia ventana): sólo la presentación, con su lista de clips, sus
 * controles y sus presets. El reproductor es el mismo que el de la principal
 * (mismo id) y se sincroniza por el canal de siempre. La secuencia, sus dibujos
 * y la lista llegan de la principal; lo que se dibuja aquí queda en la capa
 * temporal de esta ventana y nunca toca el proyecto. Cerrar la ventana termina
 * la presentación.
 */
@Component({
  selector: 'app-root',
  imports: [PlaybackPanelComponent, ContextMenuComponent],
  template: `
    @if (ready()) {
      <app-playback-panel [playbackId]="playbackId" [showcaseWindow]="true" />
    }
    <app-context-menu />
  `,
  styles: `:host { display: block; height: 100vh; background: #0c1221; }`,
})
export class ShowcaseRootComponent implements OnInit, OnDestroy {
  protected readonly playbackId = showcaseWindowPlaybackId(location.search) ?? MainPlaybackIdByType[PlaybackKind.Coding];
  protected readonly ready = signal(false);
  private readonly _storage = inject(LocalStorageService);
  private readonly _language = inject(LanguageService);
  private readonly _meta = inject(MetaPlaybackService);
  private readonly _databases = inject(DatabaseService);
  private readonly _editor = inject(AnnotationEditorService);
  private readonly _showcase = inject(ShowcaseService);
  private readonly _client = inject(ShowcaseWindowClientService);
  private readonly _timeline$ = new BehaviorSubject<WorkspaceTimeline | null>(null);
  private _unlisten: (() => void) | null = null;

  async ngOnInit(): Promise<void> {
    document.title = 'Tobby Analytics · Showcase';
    this._client.active.set(true);
    // Ajustes de la principal (presets, ajustes de Showcase, unidades...), de sólo lectura aquí.
    await this._storage.setup(false);
    await this._language.setup(false);
    this._meta.setup(false);
    this._meta.createInstance(this.playbackId, playbackKindOf(this.playbackId), true);
    await this._meta.setWorkspaceTimeline(this.playbackId, this._timeline$);
    // Nada de esta ventana se guarda en el proyecto: lo de la presentación va a su capa temporal.
    this._editor.forwardSavesTo(() => undefined);
    this._unlisten = await listen<ShowcaseWindowState>(ShowcaseWindowEvents.state, (event) => this._apply(event.payload));
    this.ready.set(true);
    await emit(ShowcaseWindowEvents.ready, { playbackId: this.playbackId });
  }

  ngOnDestroy(): void {
    this._editor.forwardSavesTo(null);
    this._unlisten?.();
    void this._showcase.stop();
    this._meta.tearDown();
  }

  private _apply(state: ShowcaseWindowState): void {
    if (state.playbackId !== this.playbackId) return;
    this._client.list.set(state.list);
    const db = state.workspace ? this._databases.mirror(state.workspace) : null;
    const target = applySecondScreenState(db, state);
    this._editor.revision.update((v) => v + 1);
    const previous = this._timeline$.value;
    if (target && !this._showcase.active()) this._showcase.start(target, this._meta.getPlaybackById(this.playbackId));
    // La misma secuencia sin cambios en su documento no se vuelve a aplicar (no hace falta pausar ni recargar el vídeo).
    if (previous && target && previous.timeline._id === target.timeline._id && JSON.stringify(previous.timeline) === JSON.stringify(target.timeline)) return;
    this._timeline$.next(target);
  }
}
