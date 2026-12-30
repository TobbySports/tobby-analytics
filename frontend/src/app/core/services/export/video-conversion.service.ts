import { Injectable, inject, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { DatabaseType } from '../../models/database/database-type.model';
import { generateObjectId } from '../../utils/object-id.utils';
import { getAbsolutePath } from '../../utils/workspace.utils';
import { DatabaseService } from '../database/database-service/database.service';
import { ORGANIZER_ANNOTATION_BRIDGE, type WorkspaceTimeline } from '../organizer/organizer-bridges';
import { MediaProcessService } from './media-process.service';
import { NotificationType } from '../../components/notifications-center/notification-center.model';
import { NotificationsCenterService } from '../notifications-center.service';
import { VideoExtensions, VideosPath } from '../../constants/app.constants';
import { CustomPopupType } from '../../models/blocking-popup/blocking-popup.model';
import type { TimelineDocument } from '../database/timeline-database';
import { BlockingPopupService } from '../blocking-popup.service';
import { FileDialogService } from '../file-dialog.service';
import { OrganizerService } from '../organizer/organizer.service';
import type { OrganizerElement } from '../../utils/organizer/organizer-item.utils';
import { trimEndChars } from '../../utils/trim-chars.utils';
import { joinPath } from '../../libs/path';
import type { TimelineMedia } from '../../models/database/media.model';
import { trimAnalysis } from '../../utils/analysis-files';
import { messageOf } from '../../utils/describe-error';
import { getUndoRedoId } from '../../utils/undo-redo.utils';
import { pitchSizeFileName } from '../pitch-size';

/** Una conversión en curso. */
export interface VideoConversion {
  id: string;
  /** Archivo original (ruta absoluta). */
  inputPath: string;
  outputPath: string;
  /** 0..1 */
  progress: number;
  preparing: boolean;
  /** Convertir el archivo entero o guardar sólo el tramo de una secuencia. */
  kind?: 'convert' | 'trim';
}

/** Datos que devuelve `probe_media`. */
interface MediaProbe {
  hasVideo: boolean;
  hasAudio: boolean;
  width: number;
  height: number;
  rotation: number;
  fps: number;
  durationMs: number;
}

/** `C:\videos\partido.avi` → `C:\videos\partido-convertido.mp4`. */
export function convertedPath(input: string): string {
  const cut = Math.max(input.lastIndexOf('\\'), input.lastIndexOf('/'));
  const dot = input.lastIndexOf('.');
  const base = dot > cut ? input.slice(0, dot) : input;
  return `${base}-convertido.mp4`;
}

/** Una secuencia es la fuente de su video si no salió de otra (los recortes guardan `sourceId`). */
export function isSourceTimeline(timeline: Pick<TimelineDocument, 'sourceId'>): boolean {
  return !timeline.sourceId;
}

/**
 * Tramo que se guarda al recortar: la ventana visible de la secuencia, en
 * tiempo de la secuencia y en tiempo del archivo (tiempo del archivo =
 * tiempo de la secuencia + `fromTime`), limitado a lo que tiene el archivo.
 */
export function trimRange(timeline: TimelineDocument): { from: number; to: number; fileFrom: number; fileTo: number } | null {
  const media = timeline.medias[0];
  if (!media) return null;
  const from = timeline.start + timeline.startOffset;
  const to = timeline.end - timeline.endOffset;
  const offset = media.video.fromTime ?? 0;
  const fileFrom = Math.max(0, from + offset);
  const fileTo = Math.min(media.video.length || Number.POSITIVE_INFINITY, to + offset);
  return fileTo > fileFrom ? { from: fileFrom - offset, to: fileTo - offset, fileFrom, fileTo } : null;
}

/** `C:/proyecto` + `partido.mp4` → `C:/proyecto/videos/partido-recortado-<id>.mp4`. */
export function trimmedPath(workspaceFolder: string, input: string, id: string): string {
  const name = input.slice(Math.max(input.lastIndexOf('\\'), input.lastIndexOf('/')) + 1).replace(/\.[^.]+$/, '');
  return `${trimEndChars(workspaceFolder, '\\/')}/${VideosPath}/${name}-recortado-${id}.mp4`;
}

/** El video elegido para enlazar no corresponde al original (otros cuadros por segundo o duración). */
export function linkMismatch(video: { filePath: string; fps: number; length: number }, probe: { fps: number; durationMs: number }): boolean {
  return !!video.filePath && (Math.abs(video.fps - probe.fps) > 0.01 || Math.abs(video.length - probe.durationMs) > 1000);
}

/**
 * Convierte videos que el reproductor no puede abrir (códec o formato raro)
 * a MP4 H.264 con FFmpeg, y cambia los timelines que usaban el original para
 * que usen el convertido.
 */
@Injectable({ providedIn: 'root' })
export class VideoConversionService {
  private readonly _processes = inject(MediaProcessService);
  private readonly _databases = inject(DatabaseService);
  private readonly _notifications = inject(NotificationsCenterService);
  private readonly _popups = inject(BlockingPopupService);
  private readonly _dialogs = inject(FileDialogService);
  private readonly _organizer = inject(OrganizerService);
  private readonly _annotations = inject(ORGANIZER_ANNOTATION_BRIDGE, { optional: true });
  private readonly _active = signal<readonly VideoConversion[]>([]);

  readonly active = this._active.asReadonly();

  /** Conversión en curso de ese archivo (si hay). */
  find(inputPath: string): VideoConversion | null {
    return this._active().find((c) => c.inputPath === inputPath) ?? null;
  }

  /** Convierte el video del timeline. Resuelve con la ruta nueva. */
  async convertTimelineVideo(target: WorkspaceTimeline): Promise<string> {
    const media = target.timeline.medias[0];
    if (!media?.video.filePath) throw new Error('La secuencia no tiene video');
    const inputPath = getAbsolutePath(target.workspace, media.video);
    const running = this.find(inputPath);
    if (running) throw new Error('Ese video ya se está convirtiendo');
    const conversion: VideoConversion = { id: generateObjectId(), inputPath, outputPath: convertedPath(inputPath), progress: 0, preparing: true };
    this._active.update((list) => [...list, conversion]);
    try {
      const result = await this._processes.run(
        conversion.id,
        () => invoke('convert_video_start', { id: conversion.id, input: inputPath, output: conversion.outputPath }),
        (event) => this._active.update((list) => list.map((c) => (c.id === conversion.id ? { ...c, progress: event.progress, preparing: false } : c))),
      );
      if (result.status === 'canceled') throw new Error('Conversión cancelada');
      if (result.status !== 'finished') throw new Error(result.message ?? 'No se pudo convertir el video');
      const probe = await invoke<MediaProbe>('probe_media', { path: conversion.outputPath });
      const used = this._useConverted(target.workspace, inputPath, conversion.outputPath, probe);
      this._notifyDone('Video convertido', conversion.outputPath, used);
      return conversion.outputPath;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== 'Conversión cancelada') this._notifications.addNotification({ type: NotificationType.Error, title: 'No se pudo convertir el video', description: [message] });
      throw error;
    } finally {
      this._active.update((list) => list.filter((c) => c.id !== conversion.id));
    }
  }

  /**
   * Guarda sólo el tramo de la secuencia como archivo nuevo en la carpeta
   * `videos` del proyecto y la secuencia pasa a usarlo. Los tiempos de la
   * secuencia (eventos, dibujos) no cambian: el archivo nuevo empieza donde
   * empieza el tramo. Resuelve con la ruta nueva.
   */
  async trimTimelineVideo(target: WorkspaceTimeline): Promise<string> {
    const timeline = target.timeline;
    const media = timeline.medias[0];
    if (!media?.video.filePath) throw new Error('La secuencia no tiene video');
    const range = trimRange(timeline);
    if (!range) throw new Error('El tramo de la secuencia queda fuera del video');
    const inputPath = getAbsolutePath(target.workspace, media.video);
    if (this._active().some((c) => c.kind === 'trim' && c.inputPath === inputPath)) throw new Error('Ese video ya se está recortando');
    const id = generateObjectId();
    const conversion: VideoConversion = { id, inputPath, outputPath: trimmedPath(target.workspace.folderPath, inputPath, id), progress: 0, preparing: true, kind: 'trim' };
    this._active.update((list) => [...list, conversion]);
    try {
      await invoke('ensure_dir', { path: `${trimEndChars(target.workspace.folderPath, '\\/')}/${VideosPath}` });
      const result = await this._processes.run(
        id,
        () => invoke('trim_video_start', { id, input: inputPath, output: conversion.outputPath, fromMs: range.fileFrom, toMs: range.fileTo }),
        (event) => this._active.update((list) => list.map((c) => (c.id === id ? { ...c, progress: event.progress, preparing: false } : c))),
      );
      if (result.status === 'canceled') throw new Error('Recorte cancelado');
      if (result.status !== 'finished') throw new Error(result.message ?? 'No se pudo recortar el video');
      const probe = await invoke<MediaProbe>('probe_media', { path: conversion.outputPath });
      // Otro medio: deshacer vuelve al video de antes con su análisis intacto.
      const mediaId = generateObjectId();
      if (this._openDatabase(target.workspace)) await this._carryAnalysis(target.workspace.folderPath, media, mediaId, conversion.outputPath, range.fileFrom, probe.durationMs);
      const used = this._useTrimmed(target.workspace, timeline._id, conversion.outputPath, range, probe, mediaId);
      this._notifyDone('Video recortado', conversion.outputPath, used);
      return conversion.outputPath;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== 'Recorte cancelado') this._notifications.addNotification({ type: NotificationType.Error, title: 'No se pudo recortar el video', description: [message] });
      throw error;
    } finally {
      this._active.update((list) => list.filter((c) => c.id !== id));
    }
  }

  /**
   * Volver a encontrar el video de una secuencia (se movió o se perdió):
   * se elige el archivo y, si corresponde al original, todas las secuencias
   * que usaban el anterior pasan a usarlo. Si no corresponde (otros cuadros
   * por segundo o más de un segundo de diferencia), se avisa y no se cambia.
   */
  async linkTimelineVideo(target: WorkspaceTimeline): Promise<boolean> {
    const media = target.timeline.medias[0];
    if (!media) return false;
    const path = await this._dialogs.showOpenDialog('dialogs.linkVideo', [{ name: 'dialogs.nameVideos', extensions: [...VideoExtensions] }]);
    if (!path) return false;
    const previous = media.video.filePath ? getAbsolutePath(target.workspace, media.video) : '';
    if (path === previous) return false;
    const probe = await invoke<MediaProbe>('probe_media', { path });
    if (linkMismatch(media.video, probe)) {
      await this._popups.showCustomPopup(CustomPopupType.LinkVideoNotMatch);
      return false;
    }
    const db = this._databases.get(target.workspace.id);
    if (!db) return false;
    const usesPrevious = (video: { filePath: string }) => !!video.filePath && getAbsolutePath(db.workspace, video) === previous;
    const targets = db.getAll(DatabaseType.Timeline).filter((timeline) => (previous ? timeline.medias.some((m) => usesPrevious(m.video)) : timeline._id === target.timeline._id));
    const changes = targets.map((timeline) => {
      const next = structuredClone(timeline);
      next.medias.forEach((m, index) => {
        if (previous ? !usesPrevious(m.video) : index !== 0) return;
        const fps = probe.fps || m.video.fps;
        const length = probe.durationMs || m.video.length;
        Object.assign(m.video, {
          filePath: path, exists: true, isChecked: false, needsConversion: false, warnConversion: false, isConverted: false,
          hasVideo: probe.hasVideo, hasAudio: probe.hasAudio, width: probe.width || m.video.width, height: probe.height || m.video.height,
          rotation: probe.rotation ?? 0, fps, length, frames: Math.round((length / 1000) * fps), dateUpdate: Date.now(),
        });
      });
      return next;
    });
    this._save(target.workspace.id, changes);
    this._notifications.addNotification({ type: NotificationType.Info, title: 'Video enlazado', description: [path] });
    return changes.length > 0;
  }

  cancel(inputPath: string): Promise<boolean> {
    const conversion = this.find(inputPath);
    return conversion ? this._processes.cancel(conversion.id) : Promise.resolve(false);
  }

  /** El proyecto donde se empezó, si sigue abierto: una copia puede tener el mismo identificador en otra carpeta. */
  private _openDatabase(workspace: WorkspaceTimeline['workspace']) {
    const db = this._databases.get(workspace.id);
    return db && db.workspace.folderPath === workspace.folderPath ? db : null;
  }

  private _notifyDone(title: string, outputPath: string, used: boolean): void {
    this._notifications.addNotification(used
      ? { type: NotificationType.Info, title, description: [outputPath] }
      : { type: NotificationType.Warning, title: `${title}, sin aplicar`, description: ['El proyecto ya no estaba abierto y sigue con el video de antes. El archivo nuevo quedó en:', outputPath] });
  }

  /** Todos los timelines del proyecto que usaban el original pasan al convertido. `false`: ya no está abierto. */
  private _useConverted(workspace: WorkspaceTimeline['workspace'], inputPath: string, outputPath: string, probe: MediaProbe): boolean {
    const db = this._openDatabase(workspace);
    if (!db) return false;
    const changes = db
      .getAll(DatabaseType.Timeline)
      .filter((timeline) => timeline.medias.some((m) => m.video.filePath && getAbsolutePath(db.workspace, m.video) === inputPath))
      .map((timeline) => {
        const next = structuredClone(timeline);
        for (const media of next.medias) {
          if (!media.video.filePath || getAbsolutePath(db.workspace, media.video) !== inputPath) continue;
          Object.assign(media.video, {
            filePath: outputPath,
            exists: true,
            needsConversion: false,
            warnConversion: false,
            isConverted: true,
            hasVideo: probe.hasVideo,
            hasAudio: probe.hasAudio,
            width: probe.width || media.video.width,
            height: probe.height || media.video.height,
            // Al copiar sin recodificar, el archivo nuevo conserva el giro.
            rotation: probe.rotation ?? 0,
            dateUpdate: Date.now(),
          });
        }
        return next;
      });
    this._save(workspace.id, changes);
    return true;
  }

  /** Cancha y jugadores pasan al video recortado, con sus horas. Si no se puede, el recorte sigue y se avisa. */
  private async _carryAnalysis(folderPath: string, media: TimelineMedia, mediaId: string, outputPath: string, shiftMs: number, lengthMs: number): Promise<void> {
    try {
      await trimAnalysis({ folderPath, mediaId: media.id }, { folderPath, mediaId }, { path: outputPath, shiftMs, lengthMs });
      const size = (path: string) => joinPath(joinPath(folderPath, 'tracking'), pitchSizeFileName(path));
      await invoke('copy_file', { from: size(media.video.filePath), to: size(outputPath) });
    } catch (error) {
      this._notifications.addNotification({ type: NotificationType.Warning, title: 'El recorte quedó sin análisis', description: [`Vuelve a calibrar la cancha y a detectar los jugadores: ${messageOf(error)}`] });
    }
  }

  /** Cancela lo que esté en curso (al cerrar la app). */
  async cancelAll(): Promise<void> {
    await Promise.all(this._active().map(({ id }) => this._processes.cancel(id).catch(() => false)));
  }

  /** La secuencia recortada usa el archivo nuevo y su ventana pasa a ser exactamente el tramo. `false`: ya no está abierta. */
  private _useTrimmed(workspace: WorkspaceTimeline['workspace'], timelineId: string, outputPath: string, range: { from: number; to: number }, probe: MediaProbe, mediaId: string): boolean {
    const db = this._openDatabase(workspace);
    const timeline = db?.getById(DatabaseType.Timeline, timelineId);
    if (!db || !timeline) return false;
    const next = structuredClone(timeline);
    next.start = range.from;
    next.end = range.to;
    next.startOffset = 0;
    next.endOffset = 0;
    next.medias[0].id = mediaId;
    const video = next.medias[0].video;
    const fps = probe.fps || video.fps;
    Object.assign(video, {
      filePath: `${VideosPath}/${outputPath.slice(outputPath.lastIndexOf('/') + 1)}`,
      exists: true, isChecked: true, needsConversion: false, warnConversion: false, isConverted: true,
      hasVideo: probe.hasVideo, hasAudio: probe.hasAudio, width: probe.width || video.width, height: probe.height || video.height, rotation: probe.rotation ?? 0,
      fps, length: probe.durationMs, frames: Math.round((probe.durationMs / 1000) * fps),
      // Tiempo del archivo = tiempo de la secuencia + fromTime: el archivo empieza en el tramo.
      fromTime: -range.from, fromFrame: -Math.round((range.from / 1000) * fps),
      dateUpdate: Date.now(),
    });
    const undoRedoId = getUndoRedoId('trim-video');
    this._save(workspace.id, [next], undoRedoId);
    this._annotations?.changeMedia?.(workspace.id, timelineId, mediaId, undoRedoId);
    return true;
  }

  /**
   * Guarda secuencias cambiadas a través del organizador, para que la lista,
   * el reproductor y deshacer/rehacer se enteren (un solo paso de deshacer).
   * Si el organizador no tiene cargado el proyecto, se escribe directo.
   */
  private _save(workspaceId: string, timelines: readonly TimelineDocument[], undoRedoId = getUndoRedoId('change-video')): void {
    if (!timelines.length) return;
    const inMemory = new Map(this._organizer.getElementsByWorkspaceId(workspaceId).map((e) => [e._id, e]));
    const previous = timelines.map((t) => inMemory.get(t._id));
    if (previous.every((e): e is OrganizerElement => !!e)) {
      this._organizer.updateElements(previous, timelines.map(({ medias, start, end, startOffset, endOffset }) => ({ medias, start, end, startOffset, endOffset }) as Partial<OrganizerElement>), true, undoRedoId);
      return;
    }
    this._databases.get(workspaceId)?.applyChanges(timelines.map((t) => ({ dbType: DatabaseType.Timeline, id: t._id, document: t })));
  }
}
