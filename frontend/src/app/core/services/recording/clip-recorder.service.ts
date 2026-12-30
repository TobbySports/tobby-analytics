import { Injectable, Injector, inject, signal } from '@angular/core';
import type { Subscription } from 'rxjs';
import { isEqual } from '../../utils/object.utils';
import type { SaveClipSettingsPopupData } from '../../components/blocking-popup/blocking-popup.component';
import { ComponentPopupType } from '../../models/blocking-popup/blocking-popup.model';
import type { TimelineDocument } from '../database/timeline-database';
import { ComponentType } from '../../models/flexible-layout/component-type.model';
import { PlaybackShortcutAction, TimelineShortcutAction } from '../../models/shortcuts/shortcut-actions.model';
import { DefaultShortcuts } from '../../models/shortcuts/shortcut-layout.model';
import { CodingService } from '../coding/coding.service';
import { LocalStorageService } from '../local-storage/local-storage.service';
import { OrganizerService } from '../organizer/organizer.service';
import { MetaPlaybackService } from '../playback/meta-playback.service';
import type { Playback } from '../playback/playback.class';
import { PlaybackKind } from '../organizer/organizer-bridges';
import { generateShortcutFromEvent, type Shortcut } from '../shortcut-service.utils';
import { type ActionDescriptor, ShortcutService } from '../shortcut.service';

/** Grabación de clip en curso: desde dónde y a qué carpeta irá. */
export interface ClipRecordingState {
  recordingStartTime: number;
  toSelectedContainer: boolean;
  playbackId: string;
}


/** Atajos que NO cortan la grabación (moverse por el vídeo, R y S), como en Metrica. */
const RecordingShortcuts: Shortcut[] = [
  PlaybackShortcutAction.Forward1Frame, PlaybackShortcutAction.Forward1Second, PlaybackShortcutAction.Forward5Seconds, PlaybackShortcutAction.Forward15Seconds,
  PlaybackShortcutAction.Backward1Frame, PlaybackShortcutAction.Backward1Second, PlaybackShortcutAction.Backward5Seconds, PlaybackShortcutAction.Backward15Seconds,
  PlaybackShortcutAction.FastForwardDecreaseFastRewind, PlaybackShortcutAction.FastRewindDecreaseFastForward,
  TimelineShortcutAction.RecordClip, TimelineShortcutAction.SaveClip,
].flatMap((action) => (DefaultShortcuts as Record<string, Shortcut[]>)[action] ?? []);

/**
 * Clips desde el reproductor, como el RecordingService de Metrica:
 * - R: empieza a marcar un clip (y reproduce); otra tecla, un clic, la rueda
 *   o la pausa lo terminan y lo guardan en el organizador.
 * - S: guarda al instante un clip alrededor del momento actual (antes/después
 *   configurables con Ctrl+Alt+Shift+S). Si se está sobre un evento de codificación,
 *   guarda ese evento.
 * - Ctrl+Shift+R / Ctrl+Shift+S: lo mismo, a la carpeta seleccionada.
 * El clip no copia el vídeo: es otra secuencia con su inicio y su fin.
 */
@Injectable({ providedIn: 'root' })
export class ClipRecorderService {
  private readonly _playbacks = inject(MetaPlaybackService);
  private readonly _organizer = inject(OrganizerService);
  private readonly _coding = inject(CodingService);
  private readonly _storage = inject(LocalStorageService);
  private readonly _shortcuts = inject(ShortcutService);
  private readonly _injector = inject(Injector);
  private readonly _state = signal<ClipRecordingState | null>(null);
  /** La grabación en curso (para pintarla en la línea de tiempo). */
  readonly state = this._state.asReadonly();
  /** Último error al guardar (p. ej. secuencia sin vídeo). */
  readonly error = signal('');
  private _unlisten: (() => void) | null = null;
  private _pauseSubscription: Subscription | null = null;
  private _added: ReturnType<ShortcutService['addByScopes']> | null = null;

  setup(): void {
    if (this._added) return;
    const descriptors: ActionDescriptor[] = [
      { shortcut: TimelineShortcutAction.RecordClip, handler: () => this.toggleRecording() },
      { shortcut: TimelineShortcutAction.SaveClip, handler: () => void this.saveClip() },
      { shortcut: TimelineShortcutAction.RecordClipToSelectedContainer, handler: () => this.startRecording(true) },
      { shortcut: TimelineShortcutAction.SaveClipToSelectedContainer, handler: () => void this.saveClip(true) },
      { shortcut: TimelineShortcutAction.SaveClipSettings, handler: () => void this.setClipSettings() },
    ];
    this._added = this._shortcuts.addByScopes(Object.values(ComponentType), descriptors);
  }

  tearDown(): void {
    if (this._added) this._shortcuts.removeByScopes(this._added);
    this._added = null;
    this._stopListening();
    this._state.set(null);
  }

  toggleRecording(toSelectedContainer = false): void {
    if (this._state()) void this.endRecording();
    else this.startRecording(toSelectedContainer);
  }

  startRecording(toSelectedContainer = false): void {
    if (this._state()) return;
    const playback = this._playbacks.getFocusedPlayback();
    if (!playback || playback.isPlayingReverse || !this._timelineOf(playback)) return;
    this._state.set({ recordingStartTime: playback.time, toSelectedContainer, playbackId: playback.id });
    if (!playback.isPlaying) playback.play();
    // Cualquier tecla (salvo moverse por el vídeo), clic o rueda termina la grabación.
    const end = () => void this.endRecording();
    const onKey = (event: KeyboardEvent) => {
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
      const shortcut = generateShortcutFromEvent(event);
      // R la maneja el servicio de atajos (toggle); el resto de los de grabación no cortan.
      if (RecordingShortcuts.some((v) => isEqual(v, shortcut))) return;
      if (!this._shortcuts.shouldHandleEvent(event)) return;
      end();
    };
    window.addEventListener('wheel', end, true);
    window.addEventListener('pointerdown', end, true);
    window.addEventListener('keydown', onKey, true);
    this._unlisten = () => {
      window.removeEventListener('wheel', end, true);
      window.removeEventListener('pointerdown', end, true);
      window.removeEventListener('keydown', onKey, true);
    };
    // Al subscribirse la reproducción ya arrancó: la próxima pausa cierra el clip.
    this._pauseSubscription = playback.pause$.subscribe(end);
  }

  /** Cierra la grabación y guarda el tramo [inicio, ahora] (o al revés si se retrocedió). */
  async endRecording(): Promise<TimelineDocument | null> {
    const state = this._state();
    if (!state) return null;
    this._stopListening();
    this._state.set(null);
    const playback = this._playbacks.getPlaybackById(state.playbackId);
    const timeline = playback ? this._timelineOf(playback) : null;
    if (!playback || !timeline) return null;
    const now = playback.time;
    const startTime = Math.min(state.recordingStartTime, now);
    const endTime = Math.max(state.recordingStartTime, now);
    return this._save(timeline, startTime, endTime, state.toSelectedContainer);
  }

  /** Clip instantáneo alrededor del momento actual; sobre un evento de codificación, ese evento. */
  async saveClip(toSelectedContainer = false): Promise<TimelineDocument | null> {
    const playback = this._playbacks.getFocusedPlayback();
    const timeline = playback ? this._timelineOf(playback) : null;
    if (!playback || !timeline) return null;
    if (playback.type === PlaybackKind.Coding || playback.type === PlaybackKind.Capture) {
      try {
        const fromEvent = await this._coding.saveFocusedClip(playback.time, toSelectedContainer);
        if (fromEvent) return fromEvent;
      } catch (error) {
        this.error.set(error instanceof Error ? error.message : String(error));
        return null;
      }
    }
    const { preTime, postTime } = this._storage.app.data;
    const now = playback.time;
    const startTime = now - Math.min(Math.max(preTime, 0), now);
    // Como la referencia: en Live el vídeo sigue creciendo, así que el fin no se recorta al momento actual.
    const capturing = !!timeline.medias[0]?.video?.isCapturing;
    const endTime = capturing ? now + Math.max(postTime, 0) : now + Math.min(Math.max(postTime, 0), Math.max(0, timeline.end - now));
    return this._save(timeline, startTime, endTime, toSelectedContainer);
  }

  /** Ctrl+Alt+Shift+S: cuántos segundos antes y después toma el clip instantáneo. */
  async setClipSettings(): Promise<void> {
    const { BlockingPopupService } = await import('../blocking-popup.service');
    const popups = this._injector.get(BlockingPopupService);
    const { preTime, postTime } = this._storage.app.data;
    const data: SaveClipSettingsPopupData = { preTime, postTime };
    const result = await popups.showComponentPopup<SaveClipSettingsPopupData>(ComponentPopupType.SaveClipSettings, data);
    if (result.actionType === 'ok' && result.returnData) {
      this._storage.app.setEventSettings(result.returnData.preTime, result.returnData.postTime);
    }
  }

  private async _save(timeline: TimelineDocument, startTime: number, endTime: number, toSelectedContainer: boolean): Promise<TimelineDocument | null> {
    if (!timeline.medias.some((media) => media.video?.filePath)) {
      this.error.set('Los clips necesitan una secuencia con vídeo');
      return null;
    }
    if (endTime <= startTime) return null;
    this.error.set('');
    try {
      const cutout = { name: this._cutoutName(timeline, startTime, endTime, toSelectedContainer), startTime, endTime, notes: timeline.notes, tags: [...(timeline.tags ?? [])] };
      const created = await this._organizer.saveCutouts(timeline, [cutout], toSelectedContainer);
      const clip = created[0] ?? null;
      // Live: el fin pedido se cierra al terminar la captura (ver LiveCaptureService).
      if (clip && timeline.medias[0]?.video?.isCapturing) this._storage.ongoingMetadata.setCaptureTimeline(clip._id, { requestedEnd: endTime });
      return clip;
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  /** En la raíz, la jugada marcada en ese tramo («Presión alta 3») o «Clip N»; en una carpeta, «<carpeta> N». */
  private _cutoutName(timeline: TimelineDocument, startTime: number, endTime: number, toSelectedContainer: boolean): string {
    const elements = this._organizer.getElementsByWorkspaceId(timeline.workspaceId);
    const containerId = this._organizer.getDestinationContainerIdByWorkspaceId(timeline.workspaceId, timeline.parentId ?? null, toSelectedContainer);
    const container = containerId ? elements.find((v) => v._id === containerId) : null;
    if (!container) return `${this._playIn(timeline, startTime, endTime) ?? 'Clip'} ${elements.length + 1}`;
    return `${container.name} ${elements.filter((v) => v.parentId === containerId).length + 1}`;
  }

  /** El código marcado que más tiempo ocupa del tramo, si llega a la mitad del clip o del propio evento. */
  private _playIn(timeline: TimelineDocument, startTime: number, endTime: number): string | null {
    if (this._coding.timeline?.()?._id !== timeline._id) return null;
    let best = 0;
    let name: string | null = null;
    for (const event of this._coding.events()) {
      const shared = Math.min(endTime, event.endTime) - Math.max(startTime, event.startTime);
      const code = this._coding.codeNames().get(event.codeId);
      if (!code || shared <= best || shared < Math.min(endTime - startTime, event.endTime - event.startTime) / 2) continue;
      best = shared;
      name = code;
    }
    return name;
  }

  private _timelineOf(playback: Playback): TimelineDocument | null {
    return this._playbacks.getBridge(playback.id)?.workspaceTimeline?.timeline ?? null;
  }

  private _stopListening(): void {
    this._unlisten?.();
    this._unlisten = null;
    this._pauseSubscription?.unsubscribe();
    this._pauseSubscription = null;
  }
}
