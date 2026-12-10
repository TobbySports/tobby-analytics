import { Injectable, OnDestroy, inject, signal } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { Subscription, combineLatest, of, switchMap } from 'rxjs';
import { DatabaseService } from '../database/database-service/database.service';
import type { WorkspaceTimeline } from '../organizer/organizer-bridges';
import { MetaPlaybackService } from '../playback/meta-playback.service';
import { AnnotationEditorService } from '../rendering/annotation-editor.service';
import { secondScreenState } from '../second-screen/second-screen.service';
import { SECOND_SCREEN_HOST } from '../second-screen/second-screen.service';
import { ShowcaseListService } from './showcase-list.service';
import {
  ShowcaseWindowEvents, ShowcaseWindowLabel, showcaseWindowUrl,
  type ShowcaseListState, type ShowcaseWindowCommand, type ShowcaseWindowState,
} from './showcase-window.model';

/** Tamaño con el que se abre la ventana (y maximizada, como la del Showcase de la referencia). */
const ShowcaseWindowSize = { width: 1280, height: 760, maximized: true };

/**
 * Ventana del Showcase, lado de la ventana principal (como «Abrir Panel de
 * Showcase» de la referencia, que abre su propia ventana): pausa, abre la
 * ventana y, cuando ella avisa que está lista, le manda la secuencia, sus
 * dibujos y la lista de clips, y reenvía el estado del reproductor. Mientras
 * está abierta, cada cambio se le vuelve a mandar; sus pedidos (abrir un clip,
 * entrar o salir de una carpeta) se atienden aquí, que tiene el proyecto.
 */
@Injectable({ providedIn: 'root' })
export class ShowcaseWindowService implements OnDestroy {
  private readonly _host = inject(SECOND_SCREEN_HOST);
  private readonly _meta = inject(MetaPlaybackService);
  private readonly _databases = inject(DatabaseService);
  private readonly _editor = inject(AnnotationEditorService);
  private readonly _list = inject(ShowcaseListService);

  /** Reproductor que muestra la ventana abierta (`null`: cerrada). */
  readonly playbackId = signal<string | null>(null);
  readonly available = this._host !== null;

  private readonly _changes: Subscription;
  private _unlisten: (() => void)[] = [];
  private _opening = false;
  private _lastList: ShowcaseListState = { items: [], hasParent: false };

  constructor() {
    const revision$ = toObservable(this._editor.revision);
    this._changes = toObservable(this.playbackId)
      .pipe(switchMap((id) => {
        const target$ = id ? this._meta.getBridge(id)?.workspaceTimeline$ : null;
        return id && target$ ? combineLatest([target$, revision$, this._list.list$(target$)]) : of(null);
      }))
      .subscribe((value) => {
        const id = this.playbackId();
        if (!value || !id) return;
        this._lastList = value[2];
        void this._send(id, value[0]);
      });
  }

  ngOnDestroy(): void {
    this._changes.unsubscribe();
    this._unlisten.forEach((unlisten) => unlisten());
  }

  get isOpen(): boolean {
    return this.playbackId() !== null;
  }

  /** «Abrir Panel de Showcase»: si ya está abierta, la trae al frente. */
  async open(playbackId: string): Promise<void> {
    const host = this._host;
    if (!host || this._opening) return;
    if (this.playbackId()) {
      await host.focus(ShowcaseWindowLabel);
      return;
    }
    const playback = this._meta.getPlaybackById(playbackId);
    if (!playback) return;
    this._opening = true;
    try {
      // Como la referencia: se pausa mientras carga la otra ventana.
      playback.pause();
      if (!this._unlisten.length) {
        this._unlisten = [
          await host.listen(ShowcaseWindowEvents.ready, () => this._onReady()),
          await host.listen(ShowcaseWindowEvents.command, (payload) => void this._onCommand(payload as ShowcaseWindowCommand)),
        ];
      }
      const opened = await host.open(ShowcaseWindowLabel, showcaseWindowUrl(playbackId), 'Tobby Analytics · Showcase', () => this.playbackId.set(null), ShowcaseWindowSize);
      if (opened) this.playbackId.set(playbackId);
    } finally {
      this._opening = false;
    }
  }

  async close(): Promise<void> {
    if (!this._host || !this.playbackId()) return;
    await this._host.close(ShowcaseWindowLabel);
    this.playbackId.set(null);
  }

  /** Pedidos de la ventana: abrir un clip o moverse por las carpetas. */
  private async _onCommand(command: ShowcaseWindowCommand): Promise<void> {
    const id = this.playbackId();
    const target = id ? this._meta.getBridge(id)?.workspaceTimeline ?? null : null;
    const playback = id ? this._meta.getPlaybackById(id) : null;
    if (!target || !playback) return;
    if (command.type === 'open') await this._list.open(target, command.id, playback.type);
    else if (command.type === 'enter') this._list.enter(target.workspace.id, command.id);
    else this._list.up(target.workspace.id);
  }

  /** La ventana ya escucha: todo lo que tiene que mostrar y el estado del reproductor. */
  private _onReady(): void {
    const id = this.playbackId();
    if (!id) return;
    void this._send(id, this._meta.getBridge(id)?.workspaceTimeline ?? null).then(() => this._meta.getPlaybackById(id)?.broadcastState());
  }

  private async _send(playbackId: string, target: WorkspaceTimeline | null): Promise<void> {
    const state: ShowcaseWindowState = { ...secondScreenState(playbackId, target, this._databases), list: this._lastList };
    await this._host?.emit(ShowcaseWindowEvents.state, state);
  }
}
