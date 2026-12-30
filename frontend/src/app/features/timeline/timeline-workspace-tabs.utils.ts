import { ExportStatus } from '../../core/models/export/base-export.model';
import type { ExportJob } from '../../core/services/export/export-video.service';
import type { TimelineWorkspaceTab } from '../../core/components/timeline/timeline.component';

/** Grabación en vivo y exportaciones: solo cuando hay algo en marcha o que falló. */
export function timelineWorkspaceTabs(recordingState: string, recordingError: string | null, jobs: readonly ExportJob[]): readonly TimelineWorkspaceTab[] {
  const active = jobs.filter((job) => job.status === ExportStatus.Pending || job.status === ExportStatus.Running).length;
  const errors = jobs.filter((job) => job.status === ExportStatus.Error).length;
  return [
    {
      id: 'live', label: 'En vivo',
      badge: recordingState === 'recording' ? '● Grabando' : recordingState === 'saving' ? 'Guardando' : recordingError ? 'Error' : '',
      error: recordingState === 'error' || !!recordingError,
    },
    {
      id: 'export', label: 'Exportación',
      badge: active ? `${active} activa${active === 1 ? '' : 's'}` : errors ? `${errors} error${errors === 1 ? '' : 'es'}` : '',
      error: !active && errors > 0,
    },
  ].filter((tab) => tab.badge);
}
