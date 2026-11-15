import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DatabaseType } from '../../core/models/database/database-type.model';
import { MediaType } from '../../core/models/database/media.model';
import { ExportStatus } from '../../core/models/export/base-export.model';
import { VideoCodecType, VideoQualityType } from '../../core/models/media/media-settings.model';
import type { TimelineDocument } from '../../core/services/database/timeline-database';
import type { WorkspaceDatabases } from '../../core/services/database/workspace-databases';
import { ExportVideoService, type ExportJob } from '../../core/services/export/export-video.service';
import { ExportLayers, timelineRange, type ExportItem } from '../../core/services/export/export-video.utils';
import { TimelineThumbnailService } from '../../core/services/export/timeline-thumbnail.service';
import { FileDialogService } from '../../core/services/file-dialog.service';
import { LocalStorageService } from '../../core/services/local-storage/local-storage.service';
import { ExportVideoLocalStorage, type ExportVideoSettings } from '../../core/services/local-storage/settings-local-storages';
import { formatSequenceTime } from '../../core/utils/time.utils';
import { SelectFieldComponent, type EditEvent, type SelectOption } from '../../core/components/controls';

/** Tamaños de salida: "como el video" usa el más repetido de lo elegido. */
const Sizes: readonly { id: string; label: string }[] = [
  { id: 'most-repeated', label: 'Como el video' },
  { id: '3840x2160', label: '4K (3840 × 2160)' },
  { id: '1920x1080', label: 'Full HD (1920 × 1080)' },
  { id: '1280x720', label: 'HD (1280 × 720)' },
  { id: '854x480', label: '480p (854 × 480)' },
] as const;
const Rates: readonly { id: string; label: string }[] = [
  { id: 'most-repeated', label: 'Como el video' },
  { id: '25', label: '25' },
  { id: '30', label: '30' },
  { id: '50', label: '50' },
  { id: '60', label: '60' },
] as const;
const Qualities: readonly { id: string; label: string }[] = [
  { id: VideoQualityType.Highest, label: 'Máxima' },
  { id: VideoQualityType.High, label: 'Alta' },
  { id: VideoQualityType.Medium, label: 'Media' },
  { id: VideoQualityType.Low, label: 'Baja' },
  { id: VideoQualityType.Lowest, label: 'Mínima' },
] as const;

const duration = formatSequenceTime;

/**
 * Exportar secuencias a video: qué secuencias, cómo (solo video o con los
 * dibujos, tamaño, calidad…) y la cola con el progreso de cada archivo.
 */
@Component({
  selector: 'app-export-panel',
  imports: [SelectFieldComponent],
  template: `
    <section aria-label="Exportar video">
      <fieldset>
        <legend>Secuencias</legend>
        <ul class="timelines">
          @for (timeline of timelines(); track timeline._id) {
            <li [class.disabled]="!hasVideo(timeline)">
              <label>
                <input type="checkbox" [disabled]="!hasVideo(timeline)" [checked]="isSelected(timeline)" (change)="toggle(timeline, $any($event.target).checked)">
                @if (thumbnail(timeline); as url) { <img [src]="url" alt=""> } @else { <span class="thumb"></span> }
                <span class="name">{{ timeline.name || 'Sin nombre' }}</span>
                <span class="length">{{ hasVideo(timeline) ? length(timeline) : 'sin video' }}</span>
              </label>
            </li>
          } @empty {
            <li>No hay secuencias en el proyecto.</li>
          }
        </ul>
      </fieldset>
      <fieldset>
        <legend>Ajustes</legend>
        <div class="selects">
          <app-select-field label="Contenido" [options]="layerOptions" [value]="settings().layers.selected" (edit)="onSelect($event, layerChange)" />
          <app-select-field label="Tamaño" [options]="sizeOptions" [value]="sizeId()" [favorites]="settings().favoriteSizes" (favoritesChange)="set({ favoriteSizes: $any($event) })" (edit)="onSelect($event, sizeChange)" />
          <app-select-field label="Cuadros por segundo" [options]="rateOptions" [value]="settings().videoFrameRateType.selected" [favorites]="settings().favoriteRates" (favoritesChange)="set({ favoriteRates: $any($event) })" (edit)="onSelect($event, rateChange)" />
          <app-select-field label="Calidad" [options]="qualityOptions" [value]="settings().videoQualityType.selected" (edit)="onSelect($event, qualityChange)" />
          <app-select-field label="Formato" [options]="codecOptions" [value]="settings().videoCodec.selected" (edit)="onSelect($event, codecChange)" />
        </div>
        <label><input type="checkbox" [checked]="settings().hasAudio.checked" (change)="set({ hasAudio: { checked: $any($event.target).checked } })"> Con audio</label>
        @if (settings().layers.selected !== layers.Video) {
          <label><input type="checkbox" [checked]="settings().hasClipDescription.checked" (change)="set({ hasClipDescription: { checked: $any($event.target).checked } })"> Con la descripción del clip</label>
        }
        <label><input type="checkbox" [checked]="settings().singleFile.checked" (change)="set({ singleFile: { checked: $any($event.target).checked } })"> Todo en un solo archivo</label>
        @if (settings().singleFile.checked) {
          <label>Nombre del archivo <input [value]="singleName()" (input)="singleName.set($any($event.target).value)" placeholder="Nombre de la primera secuencia"></label>
        }
        <div class="folder">
          <span class="path" [title]="settings().location.path">{{ settings().location.path || 'Sin carpeta elegida' }}</span>
          <button (click)="chooseFolder()">Elegir carpeta…</button>
        </div>
        <p class="hint">{{ summary() }}</p>
        <button class="primary" [disabled]="!items().length || !settings().location.path" (click)="start()">Exportar</button>
      </fieldset>
      <fieldset>
        <legend>Cola</legend>
        @if (exports.jobs().length) {
          <ul class="jobs">
            @for (job of exports.jobs(); track job.id) {
              <li [attr.data-status]="job.status">
                <div class="row">
                  <strong>{{ job.name }}</strong>
                  <span>{{ statusLabel(job) }}</span>
                </div>
                @if (isActive(job)) {
                  <progress max="1" [value]="job.progress" [attr.aria-label]="'Progreso de ' + job.name"></progress>
                }
                @if (job.message) { <p role="alert" class="message">{{ job.message }}</p> }
                <div class="row actions">
                  @if (isActive(job)) { <button (click)="exports.cancel(job.id)">Cancelar</button> }
                  @if (job.status === status.Finished) { <button (click)="exports.openFolder(job)">Abrir carpeta</button> }
                </div>
              </li>
            }
          </ul>
          <button [disabled]="!hasFinished()" (click)="exports.clearFinished()">Limpiar terminados</button>
        } @else {
          <p class="hint">Todavía no exportaste nada.</p>
        }
      </fieldset>
      @if (error()) { <p role="alert">{{ error() }}</p> }
    </section>
  `,
  styles: `
    section { padding: .25rem; display: flex; flex-direction: column; gap: .3rem; }
    fieldset { display: flex; flex-direction: column; gap: .35rem; margin: 0; }
    label { display: flex; align-items: center; gap: .4rem; flex-wrap: wrap; }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .25rem; }
    .timelines { max-height: 16rem; overflow: auto; }
    .timelines label { flex-wrap: nowrap; }
    .timelines img, .thumb { width: 64px; height: 36px; object-fit: cover; border-radius: 3px; background: #1f2937; flex: none; }
    .timelines .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .timelines .length { font-variant-numeric: tabular-nums; opacity: .75; }
    .disabled { opacity: .5; }
    .selects { display: flex; flex-wrap: wrap; gap: .4rem .75rem; }
    .folder { display: flex; align-items: center; gap: .4rem; }
    .path { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: .85; }
    .hint { margin: 0; opacity: .75; font-size: .9em; }
    .primary { align-self: flex-start; font-weight: 600; }
    .jobs li { border: 1px solid #ffffff22; border-radius: 4px; padding: .35rem; display: flex; flex-direction: column; gap: .25rem; }
    .row { display: flex; justify-content: space-between; gap: .4rem; align-items: center; }
    .row strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .actions { justify-content: flex-start; }
    progress { width: 100%; }
    .message { margin: 0; font-size: .85em; white-space: pre-wrap; max-height: 6rem; overflow: auto; }
    [data-status='error'] { border-color: #ef444488; }
    [data-status='finished'] { border-color: #22c55e66; }
  `,
})
export class ExportPanelComponent {
  readonly workspace = input<WorkspaceDatabases | null>(null);
  /** Secuencia abierta: queda elegida al abrir el panel. */
  readonly currentTimelineId = input<string | null>(null);

  protected readonly exports = inject(ExportVideoService);
  private readonly _thumbnails = inject(TimelineThumbnailService);
  private readonly _dialogs = inject(FileDialogService);
  private readonly _storage = inject(LocalStorageService);
  private readonly _selected = signal<ReadonlySet<string>>(new Set());
  private readonly _data = toSignal(this._storage.exportVideo.data$, { initialValue: this._storage.exportVideo.data });

  protected readonly layers = ExportLayers;
  protected readonly codecs = VideoCodecType;
  protected readonly status = ExportStatus;
  protected readonly singleName = signal('');
  protected readonly error = signal('');

  /** Lo guardado: los controles muestran esto. */
  protected readonly settings = computed<ExportVideoSettings>(() => this._data() ?? ExportVideoLocalStorage.GetDefaultData());
  /** Opción bajo el ratón en un desplegable: el resumen muestra cómo quedaría. */
  private readonly _preview = signal<Partial<ExportVideoSettings> | null>(null);
  protected readonly effectiveSettings = computed<ExportVideoSettings>(() => ({ ...this.settings(), ...(this._preview() ?? {}) }));

  protected readonly layerOptions: SelectOption[] = [
    { value: ExportLayers.VideoAnnotations, label: 'Video y dibujos', description: 'Como se ve en el lienzo' },
    { value: ExportLayers.Video, label: 'Solo el video', description: 'Más rápido' },
  ];
  protected readonly sizeOptions: SelectOption[] = Sizes.map((v) => ({ value: v.id, label: v.label }));
  protected readonly rateOptions: SelectOption[] = Rates.map((v) => ({ value: v.id, label: v.label }));
  protected readonly qualityOptions: SelectOption[] = Qualities.map((v) => ({ value: v.id, label: v.label }));
  protected readonly codecOptions: SelectOption[] = [
    { value: VideoCodecType.H264, label: 'H.264', description: 'Se abre en todos lados' },
    { value: VideoCodecType.H265, label: 'H.265', description: 'Archivo más chico' },
  ];
  protected readonly layerChange = (v: string): Partial<ExportVideoSettings> => ({ layers: { selected: v } });
  protected readonly sizeChange = (v: string): Partial<ExportVideoSettings> => {
    if (v === 'most-repeated') return { videoSizeType: { selected: 'most-repeated' } };
    const [x, y] = v.split('x').map(Number);
    return { videoSizeType: { selected: 'custom' }, videoResolution: { x: { value: x }, y: { value: y } } };
  };
  protected readonly rateChange = (v: string): Partial<ExportVideoSettings> => ({ videoFrameRateType: { selected: v } });
  protected readonly qualityChange = (v: string): Partial<ExportVideoSettings> => ({ videoQualityType: { selected: v as VideoQualityType } });
  protected readonly codecChange = (v: string): Partial<ExportVideoSettings> => ({ videoCodec: { selected: v as VideoCodecType } });

  /** Desplegables: vista previa en el resumen; se guarda al elegir. */
  protected onSelect(event: EditEvent<string>, change: (value: string) => Partial<ExportVideoSettings>): void {
    if (event.phase === 'preview') this._preview.set(change(event.value));
    else this._preview.set(null);
    if (event.phase === 'end') this.set(change(event.value));
  }
  protected readonly sizeId = computed(() => {
    const s = this.settings();
    return s.videoSizeType.selected === 'most-repeated' ? 'most-repeated' : `${s.videoResolution.x.value}x${s.videoResolution.y.value}`;
  });
  // La base no avisa sus cambios: las secuencias se leen en cada dibujo del panel.
  protected timelines(): TimelineDocument[] {
    const db = this.workspace();
    return db ? db.getAll(DatabaseType.Timeline).slice().sort((a, b) => a.order - b.order || a.dateCreation - b.dateCreation) : [];
  }
  protected items(): ExportItem[] {
    const db = this.workspace();
    if (!db) return [];
    const selected = this._selected();
    return this.timelines()
      .filter((timeline) => selected.has(timeline._id) && this.hasVideo(timeline))
      .map((timeline) => ({ workspace: db.workspace, timeline }));
  }
  protected summary(): string {
    const items = this.items();
    if (!items.length) return 'Elige al menos una secuencia con video.';
    const total = items.reduce((sum, item) => sum + this._lengthMs(item.timeline), 0);
    const files = this.settings().singleFile.checked ? 1 : items.length;
    const plan = this.exports.plan(items, this.effectiveSettings(), this.singleName());
    const size = plan[0] ? `${plan[0].width} × ${plan[0].height}, ${plan[0].fps} cps` : '';
    return `${items.length} secuencia${items.length === 1 ? '' : 's'} · ${duration(total)} · ${files} archivo${files === 1 ? '' : 's'} · ${size}`;
  }
  protected readonly hasFinished = computed(() => this.exports.jobs().some((job) => !this.isActive(job)));

  constructor() {
    // La secuencia abierta queda elegida.
    effect(() => {
      const id = this.currentTimelineId();
      if (id) this._selected.update((set) => (set.has(id) ? set : new Set(set).add(id)));
    });
    // Lo que pidió otro panel (el organizador) reemplaza la selección.
    effect(() => {
      const requested = this.exports.requestedTimelineIds();
      if (!requested) return;
      untracked(() => {
        this._selected.set(new Set(requested));
        this.exports.requestedTimelineIds.set(null);
      });
    });
  }

  protected hasVideo(timeline: TimelineDocument): boolean {
    return timeline.medias.some((m) => m.type === MediaType.Video && !!m.video.filePath && m.video.hasVideo !== false);
  }

  protected isSelected(timeline: TimelineDocument): boolean {
    return this._selected().has(timeline._id);
  }

  protected toggle(timeline: TimelineDocument, checked: boolean): void {
    this._selected.update((set) => {
      const next = new Set(set);
      if (checked) next.add(timeline._id);
      else next.delete(timeline._id);
      return next;
    });
  }

  protected thumbnail(timeline: TimelineDocument): string | null {
    const db = this.workspace();
    return db && this.hasVideo(timeline) ? this._thumbnails.get(db.workspace, timeline) : null;
  }

  protected length(timeline: TimelineDocument): string {
    return duration(this._lengthMs(timeline));
  }

  protected set(changes: Partial<ExportVideoSettings>): void {
    this._storage.exportVideo.update(changes);
  }

  protected async chooseFolder(): Promise<void> {
    const path = await this._dialogs.showOpenDialog('Carpeta para los videos', [], true);
    if (path) this.set({ location: { path } });
  }

  protected start(): void {
    this.error.set('');
    try {
      this.exports.export(this.items(), this.settings(), this.singleName());
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected isActive(job: ExportJob): boolean {
    return job.status === ExportStatus.Pending || job.status === ExportStatus.Running;
  }

  protected statusLabel(job: ExportJob): string {
    switch (job.status) {
      case ExportStatus.Pending:
        return 'En cola';
      case ExportStatus.Running:
        return `${job.detail} · ${Math.round(job.progress * 100)} %`;
      case ExportStatus.Finished:
        return 'Listo';
      case ExportStatus.Canceled:
        return job.detail === 'Interrumpido' ? 'Interrumpido' : 'Cancelado';
      case ExportStatus.Error:
        return 'Error';
      default:
        return job.detail;
    }
  }

  private _lengthMs(timeline: TimelineDocument): number {
    const { start, end } = timelineRange(timeline);
    return end - start;
  }
}
