import { Injectable, Injector, inject, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { NotificationType } from '../../components/notifications-center/notification-center.model';
import { ExportStatus } from '../../models/export/base-export.model';
import { VideoCodecType, VideoQualityType } from '../../models/media/media-settings.model';
import { ComponentPopupType } from '../../models/blocking-popup/blocking-popup.model';
import type { TimelineDocument } from '../database/timeline-database';
import { ExportLayers, timelineRange, type ExportItem } from '../export/export-video.utils';
import { ExportVideoService, type ExportJob } from '../export/export-video.service';
import { LocalStorageService } from '../local-storage/local-storage.service';
import { ExportVideoLocalStorage, type ExportVideoSettings } from '../local-storage/settings-local-storages';
import { NotificationsCenterService } from '../notifications-center.service';
import type { WorkspaceTimeline } from '../organizer/organizer-bridges';
import { CommunicationService, type SharedClip } from './communication.service';

/** Cada cuánto se mira si terminaron los videos a compartir. */
const JobsPollMs = 500;

/**
 * Ajustes para compartir, como los de la referencia: video y dibujos, H.264,
 * sin audio y sin descripción del clip, un archivo por clip.
 */
export function shareSettings(base: ExportVideoSettings, folder: string, sharing: SharingChoice | null = null): ExportVideoSettings {
  return {
    ...base,
    layers: { selected: sharing?.layers === ExportLayers.Video ? ExportLayers.Video : ExportLayers.VideoAnnotations },
    ...(sharing ? { videoQualityType: { selected: sharing.quality as VideoQualityType } } : {}),
    videoCodec: { selected: VideoCodecType.H264 },
    hasAudio: { checked: sharing?.hasAudio ?? false },
    hasClipDescription: { checked: false },
    singleFile: { checked: false },
    location: { path: folder },
  };
}

/** Lo que el usuario elige en «Ajustes de compartir clips». */
export interface SharingChoice { layers: string; quality: string; hasAudio: boolean }

/** Lo que se le cuenta al celular de cada clip. */
export function sharedClip(timeline: TimelineDocument, job: Pick<ExportJob, 'id' | 'outputPath'>, sequenceName: string): SharedClip {
  const { start, end } = timelineRange(timeline);
  return {
    fileId: job.id,
    fileName: job.outputPath.slice(Math.max(job.outputPath.lastIndexOf('/'), job.outputPath.lastIndexOf('\\')) + 1),
    name: timeline.name, sequenceName, notes: timeline.notes ?? '', tags: [...(timeline.tags ?? [])],
    startTime: start, endTime: end, durationMs: end - start,
  };
}

/**
 * «Compartir a Nexus Mobile» de la referencia, para las apps propias: exporta
 * cada clip a MP4 (con los dibujos) y, cuando termina, se lo ofrece a los
 * celulares de la sala local, que lo bajan por partes.
 */
@Injectable({ providedIn: 'root' })
export class ShareClipsService {
  private readonly _exports = inject(ExportVideoService);
  private readonly _storage = inject(LocalStorageService);
  private readonly _communication = inject(CommunicationService);
  private readonly _notifications = inject(NotificationsCenterService);
  private readonly _busy = signal(false);
  /** Hay clips preparándose para compartir. */
  readonly busy = this._busy.asReadonly();

  private readonly _injector = inject(Injector);

  /** Ajustes guardados de compartir (por defecto: vídeo con dibujos, calidad media, sin audio, como la referencia). */
  settings(): SharingChoice {
    const saved = this._storage.sharing?.data.settings;
    return {
      layers: saved?.layers?.selected === ExportLayers.Video ? ExportLayers.Video : ExportLayers.VideoAnnotations,
      quality: saved?.videoQualityType?.selected ?? VideoQualityType.Medium,
      hasAudio: !!saved?.hasAudio?.checked,
    };
  }

  /** «Mostrar Ajustes de Compartir Clips…»: abre la ventana y guarda lo elegido. `true` si se guardó. */
  async showSettings(): Promise<boolean> {
    const { BlockingPopupService } = await import('../blocking-popup.service');
    const result = await this._injector.get(BlockingPopupService).showComponentPopup<SharingChoice>(ComponentPopupType.SharingSettings, this.settings());
    const choice = result.actionType === 'ok' ? result.returnData : null;
    const storage = this._storage.sharing;
    if (!choice || !storage) return false;
    storage.update({ settings: { ...storage.data.settings, layers: { selected: choice.layers }, videoQualityType: { selected: choice.quality as VideoQualityType }, hasAudio: { checked: choice.hasAudio } } as typeof storage.data.settings });
    return true;
  }

  /** Comparte esos tramos de la secuencia `source`. Devuelve cuántos clips ofreció. */
  async share(source: WorkspaceTimeline, timelines: readonly TimelineDocument[], sourceTimelineId: string): Promise<number> {
    if (!this._communication.room()) throw new Error('Abre la sala local para el celular primero');
    if (this._busy()) throw new Error('Ya se están preparando clips para compartir');
    this._busy.set(true);
    try {
      const folder = await invoke<string>('make_temp_dir', { prefix: 'compartir' });
      const base = this._storage.exportVideo?.data ?? ExportVideoLocalStorage.GetDefaultData();
      const items: ExportItem[] = timelines.map((timeline) => ({ workspace: source.workspace, timeline, sourceTimelineId }));
      const jobs = this._exports.export(items, shareSettings(base, folder, this.settings()));
      const finished = await this._waitFor(jobs.map((job) => job.id));
      const ready = jobs.flatMap((job, index) => (finished.get(job.id) === ExportStatus.Finished ? [{ job, timeline: timelines[index] }] : []));
      if (!ready.length) throw new Error('No se pudo preparar ningún clip');
      await this._communication.share(
        ready.map(({ job, timeline }) => sharedClip(timeline, job, source.timeline.name)),
        ready.map(({ job }) => ({ id: job.id, path: job.outputPath })),
      );
      const missing = jobs.length - ready.length;
      this._notifications.addNotification({
        type: missing ? NotificationType.Warning : NotificationType.Info,
        title: `${ready.length} clip${ready.length === 1 ? '' : 's'} compartido${ready.length === 1 ? '' : 's'} con el celular`,
        description: missing ? [`${missing} no se pudo${missing === 1 ? '' : 'ieron'} preparar`] : [],
      });
      return ready.length;
    } catch (error) {
      // Como la referencia: avisa que no se pudo compartir con el celular.
      this._notifications.notifyError(error, 'videoShare', {}, 'error');
      throw error;
    } finally {
      this._busy.set(false);
    }
  }

  /** Espera a que esos trabajos terminen (bien, con error o cancelados). */
  private _waitFor(ids: readonly string[]): Promise<Map<string, ExportStatus>> {
    const done = (status: ExportStatus) => status === ExportStatus.Finished || status === ExportStatus.Error || status === ExportStatus.Canceled;
    // Último estado visto de cada trabajo: si el usuario limpia la lista de trabajos terminados
    // antes del siguiente sondeo, uno que desaparece no deja la espera colgada para siempre.
    const seen = new Map<string, ExportStatus>();
    return new Promise((resolve) => {
      const check = () => {
        const current = new Map(this._exports.jobs().map((job) => [job.id, job.status]));
        for (const id of ids) {
          const status = current.get(id);
          if (status !== undefined) seen.set(id, status);
          // Desapareció sin haberlo visto terminar: no se sabe si quedó bien, se da por fallido.
          else if (!seen.has(id) || !done(seen.get(id)!)) seen.set(id, ExportStatus.Error);
        }
        if (ids.every((id) => done(seen.get(id)!))) {
          clearInterval(timer);
          resolve(new Map(ids.map((id) => [id, seen.get(id)!])));
        }
      };
      const timer = setInterval(check, JobsPollMs);
      check();
    });
  }
}
