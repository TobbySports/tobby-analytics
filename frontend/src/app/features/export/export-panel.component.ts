import { MessageComponent } from '../../shared/ui/message.component';
import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DatabaseType } from '../../core/models/database/database-type.model';
import { MediaType } from '../../core/models/database/media.model';
import { ExportStatus } from '../../core/models/export/base-export.model';
import { VideoCodecType, VideoQualityType } from '../../core/models/media/media-settings.model';
import { ExportFileNamePartType } from '../../core/models/export/export-file-name.model';
import type { TimelineDocument } from '../../core/services/database/timeline-database';
import type { WorkspaceDatabases } from '../../core/services/database/workspace-databases';
import { ExportVideoService, type ExportJob, type ExportJobOrigin } from '../../core/services/export/export-video.service';
import { ExportLayers, PreviewFps, outputFps, previewName, previewSettings, timelineRange, type ExportItem } from '../../core/services/export/export-video.utils';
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
  { id: 'custom', label: 'Personalizado…' },
] as const;
const Rates: readonly { id: string; label: string }[] = [
  { id: 'most-repeated', label: 'Como el video' },
  { id: '25', label: '25' },
  { id: '30', label: '30' },
  { id: '50', label: '50' },
  { id: '60', label: '60' },
  { id: '59.94', label: '59,94' },
  { id: '29.97', label: '29,97' },
  { id: '24', label: '24' },
  { id: 'custom', label: 'Personalizado…' },
] as const;
const Qualities: readonly { id: string; label: string }[] = [
  { id: VideoQualityType.Highest, label: 'Máxima' },
  { id: VideoQualityType.High, label: 'Alta' },
  { id: VideoQualityType.Medium, label: 'Media' },
  { id: VideoQualityType.Low, label: 'Baja' },
  { id: VideoQualityType.Lowest, label: 'Mínima' },
  { id: 'custom', label: 'Bitrate manual' },
] as const;

const NamePartLabels: Record<ExportFileNamePartType, string> = {
  [ExportFileNamePartType.Name]: 'Nombre', [ExportFileNamePartType.ContainerName]: 'Proyecto',
  [ExportFileNamePartType.Notes]: 'Notas', [ExportFileNamePartType.Tags]: 'Etiquetas',
  [ExportFileNamePartType.StartTime]: 'Hora inicial', [ExportFileNamePartType.Order]: 'Orden',
  [ExportFileNamePartType.FreeText]: 'Texto libre',
};

const duration = formatSequenceTime;

/**
 * Exportar secuencias a video: qué secuencias, cómo (solo video o con los
 * dibujos, tamaño, calidad…) y la cola con el progreso de cada archivo.
 */
@Component({
  selector: 'app-export-panel',
  imports: [SelectFieldComponent, MessageComponent],
  template: `
    <section aria-label="Exportar video">
      @if (events(); as group) {
        <!-- «Exportar como vídeo» de eventos (como Metrica): tramos de la secuencia, sin crear clips en el organizador. -->
        <fieldset>
          <legend>Eventos de «{{ group.title }}»</legend>
          <ul class="timelines">
            @for (item of group.items; track item.timeline._id) {
              <li>
                <label>
                  <input type="checkbox" [checked]="group.chosen.has(item.timeline._id)" (change)="toggleEvent(item.timeline._id, $any($event.target).checked)">
                  <span class="name">{{ item.timeline.name }}</span>
                  <span class="length">{{ length(item.timeline) }}</span>
                </label>
              </li>
            }
          </ul>
          <button type="button" (click)="events.set(null)">Quitar los eventos</button>
        </fieldset>
      }
      <fieldset>
        <legend>Secuencias</legend>
        <ul class="timelines">
          @for (timeline of timelines(); track timeline._id) {
            <li [class.disabled]="!hasVideo(timeline)">
              <label>
                <input type="checkbox" [disabled]="!hasVideo(timeline)" [checked]="isSelected(timeline)" (change)="toggle(timeline, $any($event.target).checked)">
                @if (thumbnail(timeline); as url) { <img [src]="url" alt=""> } @else { <span class="thumb"></span> }
                <span class="name" [title]="timeline.name">{{ timeline.name || 'Sin nombre' }}</span>
                <span class="length">{{ hasVideo(timeline) ? length(timeline) : 'sin video' }}</span>
              </label>
              @if (isSelected(timeline)) {
                <span class="order-actions">
                  <button type="button" title="Subir en la exportación" (click)="moveSelected(timeline._id, -1)">↑</button>
                  <button type="button" title="Bajar en la exportación" (click)="moveSelected(timeline._id, 1)">↓</button>
                </span>
              }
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
        @if (settings().videoSizeType.selected === 'custom') {
          <label>Ancho <input type="number" min="2" max="7680" step="2" [value]="settings().videoResolution.x.value" (change)="setResolution(+$any($event.target).value, settings().videoResolution.y.value)"></label>
          <label>Alto <input type="number" min="2" max="4320" step="2" [value]="settings().videoResolution.y.value" (change)="setResolution(settings().videoResolution.x.value, +$any($event.target).value)"></label>
        }
        @if (settings().videoFrameRateType.selected === 'custom') {
          <label>FPS personalizado <input type="number" min="1" max="240" step="0.001" [value]="settings().customFrameRate.value" (change)="set({ customFrameRate: { value: clamp(+$any($event.target).value, 1, 240, 30) } })"></label>
        }
        @if (settings().videoQualityType.selected === 'custom') {
          <label>Bitrate (Mbps) <input type="number" min="0.1" max="200" step="0.1" [value]="settings().videoBitrate.value / 1000000" (change)="setBitrate(+$any($event.target).value)"></label>
        }
        <label><input type="checkbox" [checked]="settings().videoHardwareAcceleration.checked" (change)="set({ videoHardwareAcceleration: { checked: $any($event.target).checked } })"> Aceleración de codificación por hardware</label>
        <label><input type="checkbox" [checked]="settings().nativeClip?.checked ?? false" (change)="set({ nativeClip: { checked: $any($event.target).checked } })"> Motor rápido</label>
        @if (settings().nativeClip?.checked) {
          <small>Pone los dibujos sobre el video sin pasarlo por la pantalla. Funciona con cualquier tarjeta gráfica, tamaño, FPS y calidad. Las lupas, los arrastradores y los videos girados o con bandas van con el motor habitual, y se indica el motivo.</small>
        }
        <label><input type="checkbox" [checked]="settings().videoDirectGpuRendering.checked" (change)="set({ videoDirectGpuRendering: { checked: $any($event.target).checked } })"> Lectura asíncrona de la GPU</label>
        <label>Formato de píxel
          <select [value]="settings().videoPixelFormat.selected" (change)="set({ videoPixelFormat: { selected: $any($event.target).value } })">
            <option value="yuv420p">YUV420P</option>
            <option value="nv12" [disabled]="!settings().videoHardwareAcceleration.checked">NV12 (hardware)</option>
          </select>
        </label>
        @if (settings().hasAudio.checked) {
          <label>Frecuencia de audio
            <select [value]="settings().audioSampleRate.selected" (change)="set({ audioSampleRate: { selected: $any($event.target).value } })">
              @for (rate of audioRates; track rate) { <option [value]="rate" [selected]="rate === settings().audioSampleRate.selected">{{ rate }} kHz</option> }
            </select>
          </label>
        }
        @if (settings().layers.selected !== layers.Video) {
          <label><input type="checkbox" [checked]="settings().hasClipDescription.checked" (change)="set({ hasClipDescription: { checked: $any($event.target).checked } })"> Con la descripción del clip</label>
        }
        <label><input type="checkbox" [checked]="settings().singleFile.checked" (change)="set({ singleFile: { checked: $any($event.target).checked } })"> Todo en un solo archivo</label>
        @if (settings().singleFile.checked) {
          <label>Nombre del archivo <input [value]="singleName()" (input)="singleName.set($any($event.target).value)" placeholder="Nombre de la primera secuencia"></label>
        }
        @if (!settings().singleFile.checked) {
          <details>
            <summary>Componer nombres de archivo</summary>
            <ol class="name-parts">
              @for (part of settings().fileNameParts.parts; track $index) {
                <li>
                  <span>{{ namePartLabel(part.type) }}{{ part.type === nameParts.FreeText ? ': ' + (part.text || 'vacío') : '' }}</span>
                  <button type="button" (click)="moveNamePart($index, -1)">↑</button>
                  <button type="button" (click)="moveNamePart($index, 1)">↓</button>
                  <button type="button" (click)="removeNamePart($index)">Quitar</button>
                </li>
              }
            </ol>
            <label>Agregar
              <select #newPart><option value="name">Nombre</option><option value="container-name">Proyecto</option><option value="notes">Notas</option><option value="tags">Etiquetas</option><option value="start-time">Hora inicial</option><option value="order">Orden</option><option value="free-text">Texto libre</option></select>
            </label>
            <label>Texto <input #freeText type="text" placeholder="Solo para Texto libre"></label>
            <button type="button" (click)="addNamePart($any(newPart.value), freeText.value); freeText.value = ''">Agregar parte</button>
            <label>Separador
              <select [value]="settings().fileNameSeparator" (change)="set({ fileNameSeparator: $any($event.target).value })">
                <option value="hyphen">Guion</option><option value="underscore">Guion bajo</option><option value="dot">Punto</option><option value="none">Ninguno</option>
              </select>
            </label>
            <label><input type="checkbox" [checked]="settings().fileNameSpaces" (change)="set({ fileNameSpaces: $any($event.target).checked })"> Conservar espacios</label>
          </details>
        }
        <div class="folder">
          <span class="path" [title]="settings().location.path">{{ settings().location.path || 'Sin carpeta elegida' }}</span>
          <button (click)="chooseFolder()">Elegir carpeta…</button>
        </div>
        <p class="hint">{{ summary() }}</p>
        <button class="primary" tbButton="primary" [disabled]="!items().length || !settings().location.path || validating()" (click)="start()">{{ validating() ? 'Comprobando…' : 'Exportar' }}</button>
        @if (canPreview()) {
          <button type="button" title="Mismo tamaño y dibujos, con la mitad de cuadros o menos: para revisar antes de exportar. No cambia tus ajustes." [disabled]="!settings().location.path || validating()" (click)="start(true)">Vista previa rápida (25 cuadros por segundo)</button>
        }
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
                @if (tookLabel(job); as took) { <p class="hint" [title]="job.stages ?? ''">{{ took }}</p> }
                @if (job.fallback) { <p class="hint">Se usó el motor habitual: {{ job.fallback }}</p> }
                <tb-message [text]="job.message"/>
                @for (origin of job.origins ?? []; track origin.timelineId + ':' + origin.start + ':' + origin.end) {
                  <button type="button" [disabled]="!canOpenOrigin(origin)" [title]="canOpenOrigin(origin) ? 'Abrir la secuencia en este tramo' : 'El proyecto de origen no está abierto'"
                    (click)="openOrigin.emit(origin)">Ir a {{ origin.name }} · {{ duration(origin.start) }}–{{ duration(origin.end) }}</button>
                }
                <div class="row actions">
                  @if (isActive(job)) { <button (click)="exports.cancel(job.id)">Cancelar</button> }
                  @if (job.status === status.Finished) { <button (click)="exports.openFolder(job)">Abrir carpeta</button> }
                  @if (!isActive(job)) { <button (click)="exports.remove(job.id)">Quitar</button> }
                </div>
              </li>
            }
          </ul>
          <button [disabled]="!hasFinished()" (click)="exports.clearFinished()">Limpiar terminados</button>
        } @else {
          <p class="hint">Todavía no exportaste nada.</p>
        }
      </fieldset>
      <tb-message [text]="error()" [closable]="true" (closed)="error.set('')"/>
    </section>
  `,
  styles: `
    section { padding: .25rem; display: flex; flex-direction: column; gap: .3rem; }
    fieldset { display: flex; flex-direction: column; gap: .35rem; margin: 0; }
    label { display: flex; align-items: center; gap: .4rem; flex-wrap: wrap; }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .25rem; }
    .timelines { max-height: 16rem; overflow: hidden auto; }
    .timelines label { flex-wrap: nowrap; }
    .timelines li { min-width: 0; display: flex; align-items: center; gap: .25rem; }
    .timelines li > label { flex: 1; min-width: 0; }
    .order-actions { display: flex; gap: .15rem; }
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
    [data-status='error'] { border-color: #ef444488; }
    [data-status='finished'] { border-color: #22c55e66; }
    .name-parts li { display: flex; align-items: center; gap: .25rem; }
    .name-parts li span { flex: 1; }
  `,
})
export class ExportPanelComponent {
  readonly workspace = input<WorkspaceDatabases | null>(null);
  readonly openOrigin = output<ExportJobOrigin>();
  /** Secuencia abierta: queda elegida al abrir el panel. */
  readonly currentTimelineId = input<string | null>(null);

  protected readonly exports = inject(ExportVideoService);
  private readonly _thumbnails = inject(TimelineThumbnailService);
  private readonly _dialogs = inject(FileDialogService);
  private readonly _storage = inject(LocalStorageService);
  private readonly _selected = signal<ReadonlySet<string>>(new Set());
  /** Orden propio del lote; no modifica el orden de las secuencias del proyecto. */
  private readonly _selectionOrder = signal<readonly string[]>([]);
  private readonly _data = toSignal(this._storage.exportVideo.data$, { initialValue: this._storage.exportVideo.data });

  protected readonly layers = ExportLayers;
  protected readonly codecs = VideoCodecType;
  protected readonly status = ExportStatus;
  protected readonly singleName = signal('');
  protected readonly duration = duration;
  protected readonly error = signal('');
  protected readonly validating = signal(false);
  protected readonly nameParts = ExportFileNamePartType;
  protected readonly audioRates = ['96', '88.2', '64', '48', '44.1', '32', '24', '22.05', '16', '12', '11.025', '8', '7.35'];
  protected readonly clamp = (value: number, min: number, max: number, fallback: number) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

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
    if (v === 'custom') return { videoSizeType: { selected: 'custom' } };
    const [x, y] = v.split('x').map(Number);
    return { videoSizeType: { selected: v }, videoResolution: { x: { value: x }, y: { value: y } } };
  };
  protected readonly rateChange = (v: string): Partial<ExportVideoSettings> => ({ videoFrameRateType: { selected: v } });
  protected readonly qualityChange = (v: string): Partial<ExportVideoSettings> => ({ videoQualityType: { selected: v as VideoQualityType | 'custom' } });
  protected readonly codecChange = (v: string): Partial<ExportVideoSettings> => ({ videoCodec: { selected: v as VideoCodecType } });

  /** Desplegables: vista previa en el resumen; se guarda al elegir. */
  protected onSelect(event: EditEvent<string>, change: (value: string) => Partial<ExportVideoSettings>): void {
    if (event.phase === 'preview') this._preview.set(change(event.value));
    else this._preview.set(null);
    if (event.phase === 'end') this.set(change(event.value));
  }
  protected readonly sizeId = computed(() => {
    const s = this.settings();
    if (s.videoSizeType.selected === 'most-repeated') return 'most-repeated';
    if (s.videoSizeType.selected === 'custom') return 'custom';
    return `${s.videoResolution.x.value}x${s.videoResolution.y.value}`;
  });
  // La base no avisa sus cambios: las secuencias se leen en cada dibujo del panel.
  protected timelines(): TimelineDocument[] {
    const db = this.workspace();
    return db ? db.getAll(DatabaseType.Timeline).slice().sort((a, b) => a.order - b.order || a.dateCreation - b.dateCreation) : [];
  }
  /** Eventos pedidos desde la línea de tiempo de codificación (y cuáles siguen elegidos). */
  protected readonly events = signal<{ title: string; items: readonly ExportItem[]; chosen: ReadonlySet<string> } | null>(null);

  protected toggleEvent(id: string, checked: boolean): void {
    this.events.update((group) => {
      if (!group) return group;
      const chosen = new Set(group.chosen);
      if (checked) chosen.add(id); else chosen.delete(id);
      return { ...group, chosen };
    });
  }

  protected items(): ExportItem[] {
    const db = this.workspace();
    const group = this.events();
    const events = group ? group.items.filter((item) => group.chosen.has(item.timeline._id) && this.hasVideo(item.timeline)) : [];
    if (!db) return events;
    const selected = this._selected();
    const byId = new Map(this.timelines().filter((timeline) => selected.has(timeline._id) && this.hasVideo(timeline)).map((timeline) => [timeline._id, timeline]));
    const ordered = this._selectionOrder().map((id) => byId.get(id)).filter((timeline): timeline is TimelineDocument => !!timeline);
    for (const timeline of byId.values()) if (!ordered.includes(timeline)) ordered.push(timeline);
    return [...events, ...ordered.map((timeline) => ({ workspace: db.workspace, timeline }))];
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
      if (id) {
        this._selected.update((set) => (set.has(id) ? set : new Set(set).add(id)));
        this._selectionOrder.update((ids) => ids.includes(id) ? ids : [...ids, id]);
      }
    });
    // Eventos pedidos desde la codificación: se exportan solos (como Metrica), todos elegidos y en un archivo con su nombre si se pide uno solo.
    effect(() => {
      const requested = this.exports.requestedEventItems();
      if (!requested) return;
      untracked(() => {
        this.events.set({ ...requested, chosen: new Set(requested.items.map((item) => item.timeline._id)) });
        this._selected.set(new Set());
        this._selectionOrder.set([]);
        this.singleName.set(requested.title);
        this.exports.requestedEventItems.set(null);
      });
    });
    // Lo que pidió otro panel (el organizador) reemplaza la selección.
    effect(() => {
      const requested = this.exports.requestedTimelineIds();
      if (!requested) return;
      untracked(() => {
        this._selected.set(new Set(requested));
        this._selectionOrder.set([...requested]);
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
    this._selectionOrder.update((ids) => checked ? (ids.includes(timeline._id) ? ids : [...ids, timeline._id]) : ids.filter((id) => id !== timeline._id));
  }

  protected moveSelected(id: string, delta: number): void {
    this._selectionOrder.update((ids) => {
      const next = [...ids];
      const from = next.indexOf(id);
      const to = Math.min(next.length - 1, Math.max(0, from + delta));
      if (from < 0 || from === to) return ids;
      next.splice(to, 0, next.splice(from, 1)[0]);
      return next;
    });
  }

  protected setResolution(width: number, height: number): void {
    const even = (value: number, max: number, fallback: number) => Math.max(2, Math.round(this.clamp(value, 2, max, fallback) / 2) * 2);
    this.set({ videoSizeType: { selected: 'custom' }, videoResolution: { x: { value: even(width, 7680, 1920) }, y: { value: even(height, 4320, 1080) } } });
  }

  protected setBitrate(mbps: number): void {
    this.set({ videoQualityType: { selected: 'custom' }, videoBitrate: { value: Math.round(this.clamp(mbps, .1, 200, 20) * 1_000_000) } });
  }

  protected namePartLabel(type: ExportFileNamePartType): string { return NamePartLabels[type] ?? type; }

  protected addNamePart(type: ExportFileNamePartType, text: string): void {
    if (!Object.values(ExportFileNamePartType).includes(type)) return;
    const part = type === ExportFileNamePartType.FreeText ? { type, text: text.trim() } : { type };
    this.set({ fileNameParts: { parts: [...this.settings().fileNameParts.parts, part] } });
  }

  protected removeNamePart(index: number): void {
    const parts = this.settings().fileNameParts.parts.filter((_, i) => i !== index);
    this.set({ fileNameParts: { parts: parts.length ? parts : [{ type: ExportFileNamePartType.Name }] } });
  }

  protected moveNamePart(index: number, delta: number): void {
    const parts = [...this.settings().fileNameParts.parts];
    const to = Math.min(parts.length - 1, Math.max(0, index + delta));
    if (index < 0 || index >= parts.length || index === to) return;
    parts.splice(to, 0, parts.splice(index, 1)[0]);
    this.set({ fileNameParts: { parts } });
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

  /** La vista previa solo ahorra si el video sale a más de 25 cuadros por segundo. */
  protected canPreview(): boolean {
    const items = this.items();
    return items.length > 0 && this.settings().layers.selected !== ExportLayers.Video && outputFps(this.settings(), items) >= PreviewFps * 1.5;
  }

  /** `preview`: a 25 cuadros por segundo y con otro nombre; los ajustes elegidos no cambian. */
  protected async start(preview = false): Promise<void> {
    this.error.set('');
    const settings = preview ? previewSettings(this.settings(), new Date()) : this.settings();
    const singleName = preview ? previewName(this.singleName() || this.items()[0]?.timeline.name || '', new Date()) : this.singleName();
    this.validating.set(true);
    try {
      const issues = await this.exports.validate(this.items(), settings, singleName);
      if (issues.length) {
        this.error.set(`No se puede exportar:\n${issues.map((issue) => `• ${issue}`).join('\n')}`);
        return;
      }
      this.exports.export(this.items(), settings, singleName);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.validating.set(false);
    }
  }

  /** «Tardó 1:05» con el detalle por etapas al pasar el cursor. */
  protected tookLabel(job: ExportJob): string {
    if (job.status !== ExportStatus.Finished || !job.seconds) return '';
    const seconds = Math.max(1, Math.round(job.seconds));
    return `Tardó ${seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`}`;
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

  protected canOpenOrigin(origin: ExportJobOrigin): boolean {
    return this.workspace()?.workspace.id === origin.workspaceId;
  }

  private _lengthMs(timeline: TimelineDocument): number {
    const { start, end } = timelineRange(timeline);
    return end - start;
  }
}
