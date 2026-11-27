import { Component, HostListener, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { emit, listen } from '@tauri-apps/api/event';
import { BehaviorSubject } from 'rxjs';
import { ContextMenuComponent } from '../../core/components/context-menu/context-menu.component';
import { DatabaseService } from '../../core/services/database/database-service/database.service';
import { LanguageService } from '../../core/services/language.service';
import { LocalStorageService } from '../../core/services/local-storage/local-storage.service';
import { PlaybackKind, type WorkspaceTimeline } from '../../core/services/organizer/organizer-bridges';
import { MetaPlaybackService } from '../../core/services/playback/meta-playback.service';
import { MainPlaybackIdByType } from '../../core/services/playback/playback.model';
import { AnnotationEditorService } from '../../core/services/rendering/annotation-editor.service';
import { applySecondScreenState } from '../../core/services/second-screen/second-screen-mirror';
import { SecondScreenEvents, secondScreenPlaybackId, type SecondScreenHistoryAction, type SecondScreenState } from '../../core/services/second-screen/second-screen.model';
import { PlaybackPanelComponent } from '../playback/playback-panel.component';

/** El tipo de reproductor por su id (los principales tienen uno fijo por tipo). */
function playbackKindOf(id: string): PlaybackKind {
  const entry = Object.entries(MainPlaybackIdByType).find(([, mainId]) => mainId === id);
  return (entry?.[0] as PlaybackKind | undefined) ?? PlaybackKind.Coding;
}

/**
 * La ventana «Segunda Pantalla» (como la referencia): sólo el lienzo de la
 * secuencia abierta en la principal, con sus controles de reproducción. El
 * reproductor es el mismo (mismo id) y se sincroniza por el canal de siempre:
 * lo que se haga aquí (reproducir, saltar...) pasa también en la principal.
 * Los dibujos llegan de la principal; lo que se edita aquí (mover, borrar,
 * copiar...) se ve al instante y lo guarda la principal, con su deshacer.
 */
@Component({
  selector: 'app-root',
  imports: [PlaybackPanelComponent, ContextMenuComponent],
  template: `
    @if (ready()) {
      <app-playback-panel [playbackId]="playbackId" [secondScreen]="true" />
    }
    <app-context-menu />
  `,
  styles: `:host { display: block; height: 100vh; background: #0b1115; }`,
})
export class SecondScreenRootComponent implements OnInit, OnDestroy {
  protected readonly playbackId = secondScreenPlaybackId(location.search) ?? MainPlaybackIdByType[PlaybackKind.Coding];
  protected readonly ready = signal(false);
  private readonly _storage = inject(LocalStorageService);
  private readonly _language = inject(LanguageService);
  private readonly _meta = inject(MetaPlaybackService);
  private readonly _databases = inject(DatabaseService);
  private readonly _editor = inject(AnnotationEditorService);
  private readonly _timeline$ = new BehaviorSubject<WorkspaceTimeline | null>(null);
  private _unlisten: (() => void) | null = null;

  async ngOnInit(): Promise<void> {
    document.title = 'Tobby Analytics · Segunda pantalla';
    // Ajustes de la principal (unidades, descripción del clip...), de sólo lectura aquí.
    await this._storage.setup(false);
    await this._language.setup(false);
    this._meta.setup(false);
    this._meta.createInstance(this.playbackId, playbackKindOf(this.playbackId), true);
    await this._meta.setWorkspaceTimeline(this.playbackId, this._timeline$);
    this._editor.forwardSavesTo((save) => void emit(SecondScreenEvents.save, save));
    this._unlisten = await listen<SecondScreenState>(SecondScreenEvents.state, (event) => this._apply(event.payload));
    this.ready.set(true);
    await emit(SecondScreenEvents.ready, { playbackId: this.playbackId });
  }

  /** Ctrl+Z / Ctrl+Mayús+Z (y Ctrl+Y): deshace o rehace en la principal, que lleva la historia. */
  @HostListener('document:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (!(event.ctrlKey || event.metaKey) || target?.closest('input, textarea, select, [contenteditable]')) return;
    const key = event.key.toLowerCase();
    const action: SecondScreenHistoryAction | null = key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : key === 'y' ? 'redo' : null;
    if (!action) return;
    event.preventDefault();
    void emit(SecondScreenEvents.history, action);
  }

  ngOnDestroy(): void {
    this._editor.forwardSavesTo(null);
    this._unlisten?.();
    this._meta.tearDown();
  }

  private _apply(state: SecondScreenState): void {
    if (state.playbackId !== this.playbackId) return;
    const db = state.workspace ? this._databases.mirror(state.workspace) : null;
    const target = applySecondScreenState(db, state);
    this._editor.revision.update((v) => v + 1);
    const previous = this._timeline$.value;
    // La misma secuencia sin cambios en su documento no se vuelve a aplicar (no hace falta pausar ni recargar el vídeo).
    if (previous && target && previous.timeline._id === target.timeline._id && JSON.stringify(previous.timeline) === JSON.stringify(target.timeline)) return;
    this._timeline$.next(target);
  }
}
