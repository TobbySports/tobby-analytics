import { describe, expect, it } from 'vitest';
import { ExportStatus } from '../../core/models/export/base-export.model';
import type { ExportJob } from '../../core/services/export/export-video.service';
import { timelineWorkspaceTabs } from './timeline-workspace-tabs.utils';

const job = (status: ExportStatus): ExportJob => ({ id: status, name: status, outputPath: '', status, progress: 0, detail: '', message: null, createdAt: 0, timelines: 1 });

describe('pestañas de espacios de la línea de tiempo', () => {
  it('muestra grabación, trabajos activos y errores reales', () => {
    const tabs = timelineWorkspaceTabs('recording', null, [job(ExportStatus.Running), job(ExportStatus.Pending), job(ExportStatus.Error)]);
    expect(tabs[0]).toMatchObject({ id: 'live', badge: '● Grabando', error: false });
    expect(tabs[1]).toMatchObject({ id: 'export', badge: '2 activas', error: false });
    expect(timelineWorkspaceTabs('error', 'cámara', [job(ExportStatus.Error)])).toMatchObject([
      { error: true, badge: 'Error' }, { error: true, badge: '1 error' },
    ]);
  });
});
