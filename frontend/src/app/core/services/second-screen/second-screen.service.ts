import { Injectable, InjectionToken, OnDestroy, inject, signal } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { isTauri } from '@tauri-apps/api/core';
import { Subscription, combineLatest, of, switchMap } from 'rxjs';
import { DatabaseIndexName } from '../../models/database/database-index.model';
import { DatabaseType } from '../../models/database/database-type.model';
import type { AnnotationDocument } from '../database/annotation-database';
import { DatabaseService } from '../database/database-service/database.service';
import type { TimelineDocument } from '../database/timeline-database';
import type { WorkspaceTimeline } from '../organizer/organizer-bridges';
import { MetaPlaybackService } from '../playback/meta-playback.service';
import { AnnotationEditorService, type ForwardedAnnotationSave } from '../rendering/annotation-editor.service';
import { UndoRedoService } from '../undo-redo.service';
import { SecondScreenEvents, SecondScreenWindowLabel, secondScreenUrl, type SecondScreenHistoryAction, type SecondScreenState } from './second-screen.model';

/** Lo que hace falta de Tauri para la ventana (en los tests se simula). */
export interface SecondScreenHost {
  /** Abre la ventana; avisa cuando se cierra. Devuelve `false` si no se pudo. */
  open(label: string, url: string, title: string, onClosed: () => void, size?: HostWindowSize): Promise<boolean>;
  focus(label: string): Promise<void>;
  close(label: string): Promise<void>;
  emit(event: string, payload: unknown): Promise<void>;
  listen(event: string, handler: (payload: unknown) => void): Promise<() => void>;
}

/** Tamaño de la ventana que se abre (por defecto, chica: 960 × 600). */
export interface HostWindowSize {
  width: number;
  height: number;
  maximized?: boolean;
}

const TauriHost: SecondScreenHost = {
  async open(label, url, title, onClosed, size) {
    const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    // Chica para que entre en cualquier pantalla (con la barra de tareas); se lleva al otro monitor y se maximiza.
    const window = new WebviewWindow(label, {
      url, title, width: size?.width ?? 960, height: size?.height ?? 600, maximized: size?.maximized ?? false,
      minWidth: 480, minHeight: 320, center: true, focus: true,
    });
    const created = await new Promise<boolean>((resolve) => {
      void window.once('tauri://created', () => resolve(true));
      void window.once('tauri://error', (error) => {
        console.warn('No se pudo abrir la segunda pantalla', error);
        resolve(false);
      });
    });
    if (created) void window.once('tauri://destroyed', () => onClosed());
    // La opción «maximized» al crear no siempre ocupa toda la pantalla: se maximiza ya creada.
    if (created && size?.maximized) await window.maximize().catch((error: unknown) => console.warn('No se pudo maximizar la ventana', error));
    return created;
  },
  async focus(label) {
    const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    const window = await WebviewWindow.getByLabel(label);
    await window?.unminimize();
    await window?.setFocus();
  },
  async close(label) {
    const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    await (await WebviewWindow.getByLabel(label))?.close();
  },
  async emit(event, payload) {
    const { emit } = await import('@tauri-apps/api/event');
    await emit(event, payload);
  },
  async listen(event, handler) {
    const { listen } = await import('@tauri-apps/api/event');
    return listen(event, (e) => handler(e.payload));
  },
};

export const SECOND_SCREEN_HOST = new InjectionToken<SecondScreenHost | null>('SECOND_SCREEN_HOST', {
  providedIn: 'root',
  factory: () => (isTauri() ? TauriHost : null),
});

/**
 * Segunda pantalla, lado de la ventana principal (como la referencia,
 * `openCanvasWindow`): pausa, abre la ventana y, cuando ella avisa que está
 * lista, le manda la secuencia con sus dibujos y reenvía el estado del
 * reproductor. Mientras está abierta, cada cambio de secuencia o de dibujos
 * se le vuelve a mandar.
 */
@Injectable({ providedIn: 'root' })
export class SecondScreenService implements OnDestroy {
  private readonly _host = inject(SECOND_SCREEN_HOST);
  private readonly _meta = inject(MetaPlaybackService);
  private readonly _databases = inject(DatabaseService);
  private readonly _editor = inject(AnnotationEditorService);
  private readonly _history = inject(UndoRedoService);

  /** Reproductor que muestra la segunda pantalla abierta (`null`: cerrada). */
  readonly playbackId = signal<string | null>(null);
  readonly available = this._host !== null;

  private readonly _changes: Subscription;
  private _unlistenReady: (() => void) | null = null;
  private _unlistenEdits: (() => void)[] = [];
  private _opening = false;

  constructor() {
    const revision$ = toObservable(this._editor.revision);
    this._changes = toObservable(this.playbackId)
      .pipe(switchMap((id) => (id ? combineLatest([this._meta.getBridge(id)?.workspaceTimeline$ ?? of(null), revision$]) : of(null))))
      .subscribe((value) => {
        const id = this.playbackId();
        if (value && id) void this._send(id, value[0]);
      });
  }

  ngOnDestroy(): void {
    this._changes.unsubscribe();
    this._unlistenReady?.();
    this._unlistenEdits.forEach((unlisten) => unlisten());
  }

  get isOpen(): boolean {
    return this.playbackId() !== null;
  }

  /** «Abrir Segunda Pantalla»: si ya está abierta, la trae al frente. */
  async open(playbackId: string): Promise<void> {
    const host = this._host;
    if (!host || this._opening) return;
    if (this.playbackId()) {
      await host.focus(SecondScreenWindowLabel);
      return;
    }
    const playback = this._meta.getPlaybackById(playbackId);
    if (!playback) return;
    this._opening = true;
    try {
      // Como la referencia: se pausa mientras carga la otra ventana.
      playback.pause();
      this._unlistenReady ??= await host.listen(SecondScreenEvents.ready, () => this._onReady());
      if (!this._unlistenEdits.length) {
        this._unlistenEdits = [
          await host.listen(SecondScreenEvents.save, (payload) => this._onSave(payload as ForwardedAnnotationSave)),
          await host.listen(SecondScreenEvents.history, (payload) => void this._onHistory(payload as SecondScreenHistoryAction)),
        ];
      }
      const opened = await host.open(SecondScreenWindowLabel, secondScreenUrl(playbackId), 'Tobby Analytics · Segunda pantalla', () => this.playbackId.set(null));
      if (opened) this.playbackId.set(playbackId);
    } finally {
      this._opening = false;
    }
  }

  /** Con el reproductor enfocado (el del organizador al abrir una secuencia). */
  async openFocused(): Promise<void> {
    const playback = this._meta.getFocusedPlayback();
    if (playback) await this.open(playback.id);
  }

  async close(): Promise<void> {
    if (!this._host || !this.playbackId()) return;
    await this._host.close(SecondScreenWindowLabel);
    this.playbackId.set(null);
  }

  /**
   * Lo editado en la segunda pantalla se guarda aquí, con su paso de deshacer.
   * Sólo dibujos de la secuencia que ella muestra; si no, se le reenvía el
   * estado para que deshaga lo que mostró.
   */
  private _onSave(save: ForwardedAnnotationSave): void {
    const id = this.playbackId();
    const target = id ? this._meta.getBridge(id)?.workspaceTimeline : null;
    const ours = (v: { workspaceId: string; timelineId: string | null }) => !!target && v.workspaceId === target.workspace.id && v.timelineId === target.timeline._id;
    try {
      if (!target || save.workspaceId !== target.workspace.id || ![...save.documents, ...save.removed].every(ours)) throw new Error('Dibujo de otra secuencia');
      this._editor.saveInWorkspace(save.workspaceId, save.documents, save.removed, save.groupId, save.recordHistory);
    } catch (error) {
      console.warn('No se guardó lo editado en la segunda pantalla', error);
      if (id) void this._send(id, target ?? null);
    }
  }

  private async _onHistory(action: SecondScreenHistoryAction): Promise<void> {
    if (!this.playbackId()) return;
    if (action === 'undo') await this._history.undo();
    else await this._history.redo();
  }

  /** La ventana ya escucha: todo lo que tiene que dibujar y el estado del reproductor. */
  private _onReady(): void {
    const id = this.playbackId();
    if (!id) return;
    void this._send(id, this._meta.getBridge(id)?.workspaceTimeline ?? null).then(() => this._meta.getPlaybackById(id)?.broadcastState());
  }

  private async _send(playbackId: string, target: WorkspaceTimeline | null): Promise<void> {
    await this._host?.emit(SecondScreenEvents.state, secondScreenState(playbackId, target, this._databases));
  }
}

/** Lo que se manda: la secuencia como está guardada y sus dibujos. */
export function secondScreenState(playbackId: string, target: WorkspaceTimeline | null, databases: Pick<DatabaseService, 'get'>): SecondScreenState {
  const db = target ? databases.get(target.workspace.id) : null;
  if (!target || !db) return { playbackId, workspace: null, timeline: null, annotations: [] };
  const timeline = (db.getById(DatabaseType.Timeline, target.timeline._id) as TimelineDocument | null) ?? target.timeline;
  const annotations = db.getByIndex(DatabaseType.Annotation, DatabaseIndexName.TimelineId, timeline._id) as AnnotationDocument[];
  return { playbackId, workspace: { id: db.id, name: db.name, path: db.path }, timeline, annotations };
}
