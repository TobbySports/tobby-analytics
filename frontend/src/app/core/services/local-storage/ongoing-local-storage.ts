import { invoke } from '@tauri-apps/api/core';
import { LocalStorageType } from '../../models/local-storage/local-storage.model';
import { BaseLocalStorage } from './base/base-local-storage';
import type { LocalStorageBackend } from './base/local-storage-backend';

/** Datos de una captura en curso de un timeline (para retomarla si la app se cierra). */
export interface CaptureTimelineData {
  hlsPath?: string;
  [key: string]: unknown;
}

export interface OngoingTimelineData {
  timelineId: string;
  workspaceId: string;
}

export interface OngoingMetadataSettings {
  captureByTimelineId: Record<string, CaptureTimelineData>;
  timelinesData: OngoingTimelineData[];
}

/** Lo que esta "en curso" (capturas, timelines abiertos). No necesita observables. */
export class OngoingMetadataLocalStorage extends BaseLocalStorage<OngoingMetadataSettings> {
  static GetDefaultData(): OngoingMetadataSettings {
    return { captureByTimelineId: {}, timelinesData: [] };
  }

  constructor(
    storage: LocalStorageBackend,
    private readonly _removePath: (path: string) => Promise<void> = (path) => invoke('remove_path', { path }),
  ) {
    super(storage, LocalStorageType.OngoingMetadata);
  }

  getDefaultData(): OngoingMetadataSettings {
    return OngoingMetadataLocalStorage.GetDefaultData();
  }

  getCaptureTimeline(timelineId: string): CaptureTimelineData | null {
    return this.data.captureByTimelineId[timelineId] ?? null;
  }

  setCaptureTimeline(timelineId: string, data: CaptureTimelineData): void {
    const captureTimeline = this.data.captureByTimelineId[timelineId] || {};
    this.update({ captureByTimelineId: { ...this.data.captureByTimelineId, [timelineId]: { ...captureTimeline, ...data } } });
  }

  /** Olvida la captura y borra sus archivos HLS temporales. */
  async removeCaptureTimeline(timelineId: string): Promise<void> {
    const captureByTimelineId = { ...this.data.captureByTimelineId };
    const hlsPathToRemove = captureByTimelineId[timelineId]?.hlsPath;
    delete captureByTimelineId[timelineId];
    if (hlsPathToRemove) {
      try {
        await this._removePath(hlsPathToRemove);
      } catch (error) {
        console.warn(`Error removing HLS files: ${error}`);
      }
    }
    this.update({ captureByTimelineId });
  }

  addTimelineData(timelineId: string, workspaceId: string): void {
    const data = this.data.timelinesData;
    if (data.some((v) => v.timelineId === timelineId && v.workspaceId === workspaceId)) {
      return;
    }
    this.update({ timelinesData: [...data, { timelineId, workspaceId }] });
  }

  removeTimelineData(timelineId: string): void {
    this.update({ timelinesData: this.data.timelinesData.filter((v) => v.timelineId !== timelineId) });
  }

  getTimelineData(): readonly OngoingTimelineData[] {
    return this.data.timelinesData;
  }
}
