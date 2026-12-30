import { inject, Injectable } from '@angular/core';
import { AutomatedTrackingDataService } from './automated-tracking-data.service';
import { LiveCaptureService } from './capture/live-capture.service';
import { ExportStatus } from '../models/export/base-export.model';
import { ExportVideoService } from './export/export-video.service';
import { VideoConversionService } from './export/video-conversion.service';
import { LocalFieldCalibrationQueue } from './rendering/binary-data/local-field-calibration-queue.class';

/** Cuánto se espera a que una exportación cancelada borre lo que llevaba. */
const StopTimeoutMs = 8000;

/** Lo que está en marcha y se perdería al cerrar la app. */
@Injectable({ providedIn: 'root' })
export class RunningWorkService {
  private readonly _exports = inject(ExportVideoService);
  private readonly _tracking = inject(AutomatedTrackingDataService);
  private readonly _field = inject(LocalFieldCalibrationQueue);
  private readonly _conversions = inject(VideoConversionService);
  private readonly _live = inject(LiveCaptureService);

  /** Una frase por trabajo, para preguntar antes de cerrar. */
  describe(): string[] {
    const running = (jobs: ReadonlyMap<string, { status: string }>) => [...jobs.values()].some((job) => job.status === 'running');
    const exporting = this._activeExports();
    return [
      ...(this._live.isCapturing() ? ['Se está grabando una captura en vivo: se detendrá y se guardará lo grabado.'] : []),
      ...(exporting.length === 1 ? [`Se está exportando «${exporting[0].name}»: se cancelará y se borrará lo que llevaba.`] : []),
      ...(exporting.length > 1 ? [`Hay ${exporting.length} exportaciones sin terminar: se cancelarán y se borrará lo que llevaban.`] : []),
      ...(running(this._tracking.jobs()) ? ['Se están detectando jugadores: habrá que empezar de nuevo.'] : []),
      ...(running(this._tracking.follows()) ? ['Se está siguiendo a jugadores: habrá que seguirlos de nuevo.'] : []),
      ...(this._conversions.active().length ? ['Se está convirtiendo o recortando un video: se cancelará.'] : []),
      ...(running(this._field.jobs()) ? ['Se está calibrando la cancha: se detendrá.'] : []),
    ];
  }

  /** Detiene lo que dejaría un archivo a medias: un video cortado se abre y parece terminado. */
  async stop(): Promise<void> {
    if (this._live.isCapturing()) await this._live.stop().catch(() => undefined);
    await Promise.all([this._conversions.cancelAll(), ...this._activeExports().map((job) => this._exports.cancel(job.id))]);
    const limit = performance.now() + StopTimeoutMs;
    while ((this._activeExports().length || this._conversions.active().length) && performance.now() < limit) await new Promise((resolve) => setTimeout(resolve, 50));
  }

  private _activeExports() {
    return this._exports.jobs().filter((job) => job.status === ExportStatus.Pending || job.status === ExportStatus.Running);
  }
}
