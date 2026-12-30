import { IconComponent } from '../../shared/ui/icon.component';
import { MessageComponent } from '../../shared/ui/message.component';
import { AfterViewInit, Component, computed, ElementRef, inject, input, OnDestroy, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { estimateVideoBitrate, LiveCaptureService, type LiveSource, type LiveUrlProbe } from '../../core/services/capture/live-capture.service';
import { LocalStorageService } from '../../core/services/local-storage/local-storage.service';
import type { CaptureEncodingMode, CaptureProfile, CaptureQuality, CaptureSelection, CaptureSourceKind, CaptureVideoCodec } from '../../core/services/local-storage/capture-local-storage';
import { CaptureDevicesService, type CaptureDeviceSetting } from '../../core/services/capture/capture-devices.service';
import { FileDialogService } from '../../core/services/file-dialog.service';
import { TimelineComponent, type TabMenuItem, type TimelineItem } from '../../core/components/timeline/timeline.component';
import { formatSequenceTime } from '../../core/utils/time.utils';
import { invoke } from '@tauri-apps/api/core';
import { DatabaseService } from '../../core/services/database/database-service/database.service';
import { BlockingPopupService } from '../../core/services/blocking-popup.service';
import { ActionPopupType } from '../../core/models/blocking-popup/blocking-popup.model';
import { CodingService } from '../../core/services/coding/coding.service';
import { trimEndChars } from '../../core/utils/trim-chars.utils';

/** Carpeta del proyecto donde se proponen las grabaciones (como `captures` en la referencia) y nombre base. */
const CapturesFolder = 'capturas';
const RecordingBaseName = 'grabacion';

/** Ventana del zoom al grabar: lo que se ve de la grabación en curso (ms). */
export const ZoomWindowMs = 60_000;
/** Formato inicial del servidor; el usuario puede ajustarlo al formato que publicará. */
export const ServerFormat = { width: 1280, height: 720, fps: 30 } as const;
/** Formato de la secuencia de una captura sin vídeo (el de las secuencias de codificación vacías, a 30 cuadros). */
export const NoVideoFormat = { width: 1920, height: 1080, fps: 30 } as const;

const QualityLabels: readonly { id: CaptureQuality; label: string }[] = [
  { id: 'highest', label: 'Más alta' }, { id: 'high', label: 'Alta' }, { id: 'medium', label: 'Media' }, { id: 'low', label: 'Baja' }, { id: 'lowest', label: 'Más baja' },
];

/** Captura en vivo: fuente abierta con vista previa (cámara, URL o servidor) y su secuencia en el organizador desde que se graba. */
@Component({
  selector: 'app-capture-panel',
  imports: [FormsModule, TimelineComponent, MessageComponent, IconComponent],
  template: `
    <section aria-label="Captura en vivo">
      <div class="preview" aria-label="Vista previa de la fuente">
        @if (live.preview(); as image) {
          <img [src]="image" alt="Vista previa en vivo">
        } @else if (sourceOpen()) {
          <p role="status"><span class="tb-spinner" aria-hidden="true"></span>{{ sourceTitle() }}</p>
        } @else {
          <p><tb-icon name="film"/>{{ sourceTitle() }}</p>
        }
      </div>
      <div class="actions">
        @if (isLiveActive()) {
          <button type="button" tbButton="danger" (click)="stopRecording()">Terminar grabación</button>
          <button type="button" tbButton="outline" (click)="togglePause()">{{ live.state() === 'paused' ? 'Reanudar grabación' : 'Pausar grabación' }}</button>
        } @else {
          <button type="button" tbButton="primary" (click)="startRecording()" [disabled]="busy() || live.state() === 'saving'"><tb-icon name="record"/>Grabar</button>
          @if (sourceOpen()) {
            <button type="button" tbButton="outline" (click)="closeSource()" [disabled]="busy()">Cerrar fuente</button>
          } @else if (live.sourceState() === 'error') {
            <button type="button" tbButton="outline" (click)="reconnectSource()" [disabled]="busy()">Reconectar fuente</button>
          } @else {
            <button type="button" tbButton="outline" (click)="openSource()" [disabled]="busy()">Abrir fuente</button>
          }
        }
        <button type="button" tbButton="icon" class="last" title="Captura nueva: deja la actual y empieza otra" aria-label="Captura nueva" (click)="newCapture()" [disabled]="isLiveActive()"><tb-icon name="add"/></button>
        <button type="button" tbButton="icon" title="Ajustes de captura" aria-label="Ajustes de captura" (click)="openSettings()"><tb-icon name="settings"/></button>
      </div>
      @if (serverAddress() && sourceKind() === 'server' && sourceOpen()) { <p class="status">Transmite a <strong>{{ serverAddress() }}</strong></p> }
      @if (isLiveActive() || elapsed() > 0) {
        <app-timeline [items]="captureItems()" [start]="0" [end]="Math.max(10_000, elapsed())" [time]="elapsed()"
          eventLabel="Grabación" [showTrackTabs]="false" [followLive]="followLive()" [zoomWindowMs]="zoomWhileRecording()" [tabMenus]="tabMenus()" (tabMenuAction)="tabMenuAction($event)" />
        <p class="status" aria-live="polite">{{ elapsedLabel() }}</p>
      }
      <tb-message [text]="live.error()"/>
      <tb-message kind="warning" [text]="live.warning()"/>
      <tb-message kind="warning" [text]="savedDeviceMissing()"/>
      <tb-message [text]="message()" [closable]="true" (closed)="message.set('')"/>

      <dialog #settings class="tb-dialog" aria-labelledby="live-settings-title" (keydown.escape)="$event.preventDefault(); $event.stopPropagation(); closeSettings()">
        <header>
          <h2 id="live-settings-title">Ajustes de captura</h2>
          <button type="button" tbButton="icon" aria-label="Cerrar" title="Cerrar" (click)="closeSettings()"><tb-icon name="close"/></button>
        </header>
        <div class="content">
        <fieldset class="tb-form" [disabled]="sourceOpen()">
          <legend>Perfiles</legend>
          <label>Guardado
            <select [ngModel]="selectedProfileId()" (ngModelChange)="loadProfile($event)">
              <option value="">Configuración actual</option>
              @for (profile of profiles(); track profile.id) { <option [value]="profile.id">{{ profile.name }}</option> }
            </select>
          </label>
          <label>Nombre <input type="text" [ngModel]="profileName()" (ngModelChange)="profileName.set($event)" placeholder="Ej. Cámara táctica"></label>
          <div class="wide row"><button type="button" (click)="saveProfile()" [disabled]="!profileName().trim()">Guardar perfil</button>
          <button type="button" (click)="removeProfile()" [disabled]="!selectedProfileId()">Eliminar perfil</button></div>
        </fieldset>
        <fieldset class="tb-form" [disabled]="sourceOpen()">
          <legend>Fuente</legend>
          <label>Tipo
            <select #kind [ngModel]="sourceKind()" (ngModelChange)="setKind($event)">
              <option value="device">Dispositivo (cámara)</option>
              <option value="url">Transmisión por URL</option>
              <option value="server">Servidor de captura</option>
              <option value="none">Sin vídeo (solo codificar)</option>
            </select>
          </label>
          @if (sourceOpen()) { <p class="wide">Cierra la fuente para cambiarla.</p> }
        </fieldset>
        @if (sourceKind() === 'none') {
          <p>Se crea una secuencia de codificación que crece con el reloj. No se graba ningún archivo.</p>
        }
        @switch (sourceKind()) {
          @case ('device') {
            <fieldset class="tb-form" [disabled]="sourceOpen()">
              <legend>Dispositivo</legend>
              <label>Cámara
                <select [ngModel]="dsDevice()" (ngModelChange)="selectDsDevice($event)">
                  <option value="">Elegir…</option>
                  @for (device of dsVideoDevices(); track device.name) {
                    <option [value]="device.name">{{ device.name }}{{ device.isDeckLink ? ' (DeckLink)' : '' }}</option>
                  }
                </select>
              </label>
              <label>Formato
                <select [ngModel]="dsFormat()" (ngModelChange)="setFormat($event)" [disabled]="!dsFormats().length">
                  @for (format of dsFormats(); track format.label) {
                    <option [value]="format.label">{{ format.label }}</option>
                  }
                </select>
              </label>
              <label>Micrófono
                <select [ngModel]="dsAudio()" (ngModelChange)="setAudio($event)">
                  <option value="">Sin audio</option>
                  @for (device of dsAudioDevices(); track device.name) {
                    <option [value]="device.name">{{ device.name }}</option>
                  }
                </select>
              </label>
              <button type="button" (click)="devicesService.refresh()">Buscar dispositivos</button>
              <tb-message class="wide" [text]="devicesService.error()"/>
            </fieldset>
          }
          @case ('url') {
            <fieldset class="tb-form" [disabled]="sourceOpen()">
              <legend>Transmisión por URL</legend>
              <label class="wide">Dirección
                <input type="text" [ngModel]="url()" (ngModelChange)="setUrl($event)" placeholder="rtmp://, rtsp://, https://…m3u8, srt://">
              </label>
              <button type="button" (click)="probeUrl()" [disabled]="!url().trim() || busy()">Comprobar</button>
              @if (urlProbe(); as probe) {
                <p class="wide">{{ probe.width }}×{{ probe.height }} a {{ probe.fps }} fps · {{ probe.audioStream === null ? 'sin audio' : 'con audio' }}</p>
              }
              <tb-message class="wide" [text]="urlMessage()"/>
            </fieldset>
          }
          @case ('server') {
            <fieldset class="tb-form" [disabled]="sourceOpen()">
              <legend>Servidor de captura</legend>
              <label>Puerto
                <input type="number" min="1" max="65535" [ngModel]="serverPort()" (ngModelChange)="setServer({ serverPort: +$event })">
              </label>
              <label>Ruta
                <input type="text" [ngModel]="serverPath()" (ngModelChange)="setServer({ serverPath: $event })">
              </label>
              <label class="check wide"><input type="checkbox" [checked]="serverHasAudio()" (change)="setServer({ serverHasAudio: $any($event.target).checked })"> La transmisión trae audio</label>
              <label>Ancho <input type="number" min="2" step="2" [ngModel]="serverWidth()" (ngModelChange)="setServer({ serverWidth: +$event })"></label>
              <label>Alto <input type="number" min="2" step="2" [ngModel]="serverHeight()" (ngModelChange)="setServer({ serverHeight: +$event })"></label>
              <label>FPS <input type="number" min="1" max="120" step="0.01" [ngModel]="serverFps()" (ngModelChange)="setServer({ serverFps: +$event })"></label>
              <p class="wide">Transmite por RTMP a: <strong>{{ serverAddress() || '…' }}</strong></p>
              <p class="wide">Se recibe a {{ serverFormat().width }}×{{ serverFormat().height }} y {{ serverFormat().fps }} fps.</p>
            </fieldset>
          }
        }
        <fieldset class="tb-form" [disabled]="isLiveActive()">
          <legend>Codificación de vídeo</legend>
          <label>Modo
            <select [ngModel]="encodingMode()" (ngModelChange)="setEncodingMode($event)">
              <option value="automatic">Automático</option>
              <option value="manual">Manual</option>
            </select>
          </label>
          <label>Calidad
            <select [ngModel]="quality()" (ngModelChange)="setQuality($event)" [disabled]="encodingMode() === 'automatic'">
              @for (item of qualities; track item.id) { <option [value]="item.id">{{ item.label }}</option> }
            </select>
          </label>
          <label>Bitrate (Mbps)
            <input type="number" min="0.1" step="0.1" [ngModel]="bitrateMbps()" (ngModelChange)="setBitrate(+$event)" [disabled]="encodingMode() === 'automatic'">
          </label>
          <label>Códec
            <select [ngModel]="videoCodec()" (ngModelChange)="setVideoCodec($event)">
              <option value="h264">H.264 (más compatible)</option>
              <option value="h265">H.265/HEVC (archivo menor)</option>
            </select>
          </label>
          <label class="check wide"><input type="checkbox" [checked]="hardwareAcceleration()" (change)="setHardwareAcceleration($any($event.target).checked)"> Aceleración por hardware</label>
        </fieldset>
        <fieldset class="tb-form">
          <legend>Línea de tiempo</legend>
          <label class="check wide"><input type="checkbox" [checked]="followLive()" (change)="setFollowLive($any($event.target).checked)"> Seguir borde en vivo (zoom al grabar)</label>
        </fieldset>
        <fieldset>
          <legend>Estado</legend>
          <ul>
            <li>Fuente: {{ sourceLabel() }}</li>
            <li>Grabación: {{ recordingLabel() }}</li>
            <li>Tiempo grabado: {{ elapsedLabel() }}</li>
          </ul>
        </fieldset>
        </div>
        <footer><button type="button" tbButton="primary" (click)="closeSettings()">Listo</button></footer>
      </dialog>
    </section>
  `,
  styles: `
    section { padding: 4px 8px 10px; }
    .preview { display: grid; place-items: center; width: min(100%, 36rem); aspect-ratio: 16 / 9; border: 1px solid var(--edge, #cbd4d7); border-radius: 8px; overflow: hidden; background: var(--canvas-bg, #101a1a); color: var(--muted, #c8d3d3); }
    .preview img { width: 100%; height: 100%; object-fit: contain; }
    .preview p { display: grid; justify-items: center; gap: 8px; max-width: 16rem; margin: 0; padding: 8px; text-align: center; --icon: 26px; --spinner: 22px; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; margin-top: 8px; }
    .actions button { gap: 5px; padding-inline: 8px; }
    .actions button[tbButton=icon] { padding: 0; }
    .actions .last { margin-left: auto; }
    .status { margin: 6px 0; overflow-wrap: anywhere; }
    dialog { width: min(38rem, calc(100vw - 32px)); }
    fieldset { margin: 0 0 10px; }
    ul { margin: 0; padding-left: 1.1rem; }
    .row { display: flex; flex-wrap: wrap; gap: 6px; }
  `,
})
export class CapturePanelComponent implements AfterViewInit, OnDestroy {
  /** Secuencia del proyecto y carpeta donde cae lo que se grabe (la secuencia nace al empezar). */
  readonly workspaceId = input<string | null>(null);
  readonly parentId = input<string | null>(null);
  protected readonly Math = Math;
  protected readonly live = inject(LiveCaptureService);
  protected readonly devicesService = inject(CaptureDevicesService);
  private readonly storage = inject(LocalStorageService);
  private readonly dialogs = inject(FileDialogService);
  private readonly databases = inject(DatabaseService);
  private readonly popups = inject(BlockingPopupService);
  private readonly coding = inject(CodingService);
  private readonly settings = viewChild<ElementRef<HTMLDialogElement>>('settings');
  private readonly kindSelect = viewChild<ElementRef<HTMLSelectElement>>('kind');
  protected readonly qualities = QualityLabels;
  protected readonly profiles = signal<readonly CaptureProfile[]>(this.storage.capture.profiles ?? []);
  protected readonly selectedProfileId = signal('');
  protected readonly profileName = signal('');

  /** Tipo de fuente y su configuración (todo se recuerda entre sesiones). */
  protected readonly sourceKind = signal<CaptureSourceKind>('device');
  protected readonly dsVideoDevices = computed(() => this.devicesService.devices().filter((device) => device.kind === 'video'));
  protected readonly dsAudioDevices = computed(() => this.devicesService.audioDevices());
  protected readonly dsDevice = signal('');
  protected readonly dsFormats = signal<readonly CaptureDeviceSetting[]>([]);
  protected readonly dsFormat = signal('');
  protected readonly dsAudio = signal('');
  protected readonly url = signal('');
  protected readonly urlProbe = signal<LiveUrlProbe | null>(null);
  protected readonly urlMessage = signal('');
  protected readonly serverPort = signal(1935);
  protected readonly serverPath = signal('live/app');
  protected readonly serverHasAudio = signal(true);
  protected readonly serverWidth = signal<number>(ServerFormat.width);
  protected readonly serverHeight = signal<number>(ServerFormat.height);
  protected readonly serverFps = signal<number>(ServerFormat.fps);
  protected readonly serverFormat = computed(() => ({ width: this.serverWidth(), height: this.serverHeight(), fps: this.serverFps() }));
  protected readonly serverAddress = signal('');
  /** Codificación: en Automático la calidad es Alta y el bitrate se estima (como Metrica). */
  protected readonly encodingMode = signal<CaptureEncodingMode>('automatic');
  protected readonly quality = signal<CaptureQuality>('high');
  protected readonly videoCodec = signal<CaptureVideoCodec>('h264');
  protected readonly hardwareAcceleration = signal(true);
  protected readonly bitrateMbps = signal(4.5);
  /** Aviso cuando la cámara guardada no está conectada al abrir la app. */
  protected readonly savedDeviceMissing = signal('');
  /** «Seguir borde en vivo», guardado en los ajustes de la app. */
  protected readonly followLive = signal(this.storage.app.followLiveTime);
  protected readonly tabMenus = computed<Partial<Record<'all', readonly TabMenuItem[]>>>(() => ({
    all: [
      { id: 'live-settings', label: 'Ajustes de captura…' },
      { id: 'follow-live', label: 'Seguir Borde en Vivo (zoom al grabar)', checked: this.followLive() },
    ],
  }));
  protected readonly busy = signal(false);
  protected readonly message = signal('');
  protected readonly elapsed = signal(0);
  protected readonly elapsedLabel = computed(() => formatSequenceTime(this.elapsed(), 1));
  protected readonly isLiveActive = computed(() => this.live.state() === 'recording' || this.live.state() === 'paused');
  protected readonly sourceOpen = computed(() => this.live.sourceState() === 'opening' || this.live.sourceState() === 'waiting' || this.live.sourceState() === 'ready');
  protected readonly sourceLabel = computed(() => ({
    closed: 'cerrada', opening: 'abriendo…', ready: this.sourceKind() === 'none' ? 'sin vídeo, lista para codificar' : 'con señal', error: 'con error',
    waiting: this.sourceKind() === 'server' ? 'esperando a que alguien transmita…' : 'conectando…',
  })[this.live.sourceState()]);
  /** Lo mismo, dicho entero donde iría la imagen. */
  protected readonly sourceTitle = computed(() => ({
    closed: 'La fuente está cerrada. Ábrela para ver la imagen, o graba y se abre sola.', opening: 'Abriendo la fuente…',
    ready: this.sourceKind() === 'none' ? 'Sin vídeo: lista para codificar' : 'Con señal', error: 'La fuente falló. Reconéctala o revisa los ajustes.',
    waiting: this.sourceKind() === 'server' ? 'Esperando a que alguien transmita…' : 'Conectando…',
  })[this.live.sourceState()]);
  protected readonly recordingLabel = computed(() => ({ recording: 'grabando', paused: 'en pausa', saving: 'guardando' } as Record<string, string>)[this.live.state()] ?? 'parada');
  /** Zoom al grabar (como Metrica): al empezar, la vista muestra el tramo grabado y sigue el borde mientras «Seguir borde» esté activo. */
  protected readonly zoomWhileRecording = computed(() => (this.followLive() && this.isLiveActive() ? ZoomWindowMs : 0));
  protected readonly captureItems = computed<readonly TimelineItem[]>(() => this.elapsed() > 0 ? [{
    id: 'capture-recording', kind: 'event', label: this.live.state() === 'recording' ? 'Grabando' : 'Grabación terminada',
    start: 0, end: this.elapsed(), color: '#b42318', locked: true,
  }] : []);
  private tick: ReturnType<typeof setInterval> | null = null;
  /** Carga de la selección guardada (o de la primera cámara): abrir la fuente la espera. */
  private restoring: Promise<void> = Promise.resolve();

  ngAfterViewInit(): void {
    this.restoring = this.restoreSelection().catch(() => undefined);
    // Al empezar una captura nace y se abre la secuencia. Eso reconstruye este panel dentro
    // de la disposición principal; el contador debe retomar el estado del servicio, no volver a 0.
    this.elapsed.set(this.live.elapsed());
    if (this.isLiveActive()) this.startElapsedTick();
  }

  ngOnDestroy(): void {
    this.stopTick();
    // Una grabación en curso sigue en Rust aunque se cierre el panel; sin grabar, se suelta la cámara,
    // salvo que esté abierta la secuencia preparada (el panel se reconstruye al abrirla).
    if (!this.isLiveActive() && !this.live.preparedTimelineId()) void this.live.closeSource();
  }

  protected tabMenuAction(id: string): void {
    if (id === 'live-settings') this.openSettings();
    if (id === 'follow-live') this.setFollowLive(!this.followLive());
  }

  protected openSettings(): void {
    const dialog = this.settings()?.nativeElement;
    if (!dialog || dialog.open) return;
    void this.devicesService.refresh();
    void this.refreshServerAddress();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    this.kindSelect()?.nativeElement.focus();
  }

  protected closeSettings(): void {
    this.settings()?.nativeElement.close();
  }

  protected setKind(kind: CaptureSourceKind): void {
    this.sourceKind.set(kind);
    this.persist();
    if (kind === 'server') void this.refreshServerAddress();
  }

  /** Al elegir una cámara, carga sus formatos y deja el mejor (o el guardado si existe). */
  protected async selectDsDevice(name: string, preferredFormat = ''): Promise<void> {
    this.dsDevice.set(name);
    const formats = name ? await this.devicesService.settings(name) : [];
    this.dsFormats.set(formats);
    this.dsFormat.set(formats.find((format) => format.label === preferredFormat)?.label ?? formats[0]?.label ?? '');
    // En Automático el bitrate sigue al formato desde que se elige (como la referencia, que lo muestra ya en los ajustes).
    if (this.encodingMode() === 'automatic') this.syncBitrateToQuality();
    this.persist();
  }

  protected setFormat(label: string): void {
    this.dsFormat.set(label);
    if (this.encodingMode() === 'automatic') this.syncBitrateToQuality();
    this.persist();
  }

  protected setAudio(name: string): void {
    this.dsAudio.set(name);
    this.persist();
  }

  protected setUrl(url: string): void {
    this.url.set(url);
    this.urlProbe.set(null);
    this.urlMessage.set('');
    this.persist();
  }

  /** Comprueba la dirección: tamaño, cuadros y si trae audio. Devuelve si se pudo leer. */
  protected async probeUrl(): Promise<boolean> {
    this.busy.set(true);
    this.urlMessage.set('');
    try {
      this.urlProbe.set(await this.live.probeUrl(this.url().trim()));
      return true;
    } catch (error) {
      this.urlProbe.set(null);
      this.urlMessage.set(String(error));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected setServer(change: { serverPort?: number; serverPath?: string; serverHasAudio?: boolean; serverWidth?: number; serverHeight?: number; serverFps?: number }): void {
    if (change.serverPort !== undefined) this.serverPort.set(Math.min(65535, Math.max(1, Math.round(change.serverPort) || 1935)));
    if (change.serverPath !== undefined) this.serverPath.set(change.serverPath);
    if (change.serverHasAudio !== undefined) this.serverHasAudio.set(change.serverHasAudio);
    if (change.serverWidth !== undefined) this.serverWidth.set(this.evenDimension(change.serverWidth, ServerFormat.width));
    if (change.serverHeight !== undefined) this.serverHeight.set(this.evenDimension(change.serverHeight, ServerFormat.height));
    if (change.serverFps !== undefined) this.serverFps.set(Math.min(120, Math.max(1, Number(change.serverFps) || ServerFormat.fps)));
    this.persist();
    void this.refreshServerAddress();
  }

  protected setEncodingMode(mode: CaptureEncodingMode): void {
    this.encodingMode.set(mode);
    if (mode === 'automatic') {
      this.quality.set('high');
      this.syncBitrateToQuality();
    }
    this.persist();
  }

  protected setQuality(quality: CaptureQuality): void {
    this.quality.set(quality);
    this.syncBitrateToQuality();
    this.persist();
  }

  protected setBitrate(mbps: number): void {
    if (!(mbps > 0)) return;
    this.bitrateMbps.set(mbps);
    this.persist();
  }

  protected setVideoCodec(codec: CaptureVideoCodec): void {
    this.videoCodec.set(codec);
    this.persist();
  }

  protected setHardwareAcceleration(enabled: boolean): void {
    this.hardwareAcceleration.set(enabled);
    this.persist();
  }

  protected setFollowLive(on: boolean): void {
    this.followLive.set(on);
    this.storage.app.setFollowLiveTime(on);
  }

  protected async loadProfile(id: string): Promise<void> {
    this.selectedProfileId.set(id);
    const profile = this.profiles().find((item) => item.id === id);
    if (!profile) {
      this.profileName.set('');
      return;
    }
    this.profileName.set(profile.name);
    await this.applySelection(profile.selection);
    this.persist();
  }

  protected saveProfile(): void {
    const id = this.selectedProfileId() || `capture-profile-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const profile: CaptureProfile = { id, name: this.profileName().trim(), selection: this.currentSelection() };
    this.storage.capture.saveProfile(profile);
    this.profiles.set(this.storage.capture.profiles);
    this.selectedProfileId.set(id);
    this.message.set(`Perfil «${profile.name}» guardado`);
  }

  protected removeProfile(): void {
    const id = this.selectedProfileId();
    if (!id) return;
    this.storage.capture.removeProfile(id);
    this.profiles.set(this.storage.capture.profiles);
    this.selectedProfileId.set('');
    this.profileName.set('');
    this.message.set('Perfil eliminado');
  }

  /** Abre la fuente elegida: queda con vista previa y lista para grabar al instante. Devuelve si se abrió. */
  protected async openSource(): Promise<boolean> {
    this.message.set('');
    await this.restoring;
    if (this.sourceKind() === 'url' && !this.urlProbe() && !(await this.probeUrl())) {
      this.message.set(this.urlMessage() || 'No se pudo comprobar la dirección');
      return false;
    }
    const source = this.buildSource();
    if (!source) {
      this.message.set(this.sourceKind() === 'device' ? 'Elige una cámara y un formato en los ajustes de captura' : 'Completa la fuente en los ajustes de captura');
      return false;
    }
    this.busy.set(true);
    try {
      await this.live.openSource(source);
      // En Manual se respeta el bitrate que escribió el usuario.
      if (this.encodingMode() === 'automatic') this.syncBitrateToQuality();
      // Como la referencia: sin secuencia abierta, nace la de captura («01») y se ve toda la vista de Live.
      const workspaceId = this.workspaceId();
      if (workspaceId && !this.coding.timeline()) this.live.prepare(workspaceId, this.parentId());
      return true;
    } catch (error) {
      this.message.set(String(error));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected async closeSource(): Promise<void> {
    await this.live.closeSource();
  }

  protected async reconnectSource(): Promise<void> {
    this.busy.set(true);
    this.message.set('');
    try {
      await this.live.reconnectSource();
    } catch (error) {
      this.message.set(String(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected async startRecording(): Promise<void> {
    const workspaceId = this.workspaceId();
    if (!workspaceId) { this.message.set('Abre un proyecto para grabar'); return; }
    if (!this.sourceOpen() && !(await this.openSource())) return;
    // Sin vídeo no hay archivo que guardar.
    const path = this.sourceKind() === 'none' ? '' : await this.dialogs.showSaveDialog('Guardar grabación', [{ name: 'Video MP4', extensions: ['mp4'] }], await this.suggestedRecordingPath(workspaceId));
    if (path === null) return;
    if (!path && this.sourceKind() !== 'none') return;
    this.busy.set(true);
    this.message.set('');
    try {
      await this.live.start({
        workspaceId, parentId: this.parentId(), outputPath: path, bitrate: this.bitrate(),
        videoCodec: this.videoCodec(), hardwareAcceleration: this.hardwareAcceleration(),
      });
      this.elapsed.set(1);
      this.startElapsedTick();
    }
    catch (error) { this.message.set(String(error)); }
    finally { this.busy.set(false); }
  }

  /** Pausa o reanuda la grabación (la secuencia deja de crecer en pausa, como en Metrica). */
  protected togglePause(): void {
    if (this.live.state() === 'paused') void this.live.resume();
    else if (this.live.state() === 'recording') void this.live.pause();
  }

  /** Crear nueva captura: con la sesión terminada, deja la vista lista y abre los ajustes de fuente para la siguiente. */
  protected newCapture(): void {
    if (this.isLiveActive() || this.live.state() === 'saving') return;
    this.elapsed.set(0);
    this.message.set('');
    this.openSettings();
  }

  protected async stopRecording(): Promise<void> {
    // Como la referencia: detener se confirma (un clic de más no corta la captura).
    const answer = await this.popups.showActionPopup(ActionPopupType.StopCapture);
    if (answer.actionType !== 'ok' || !this.isLiveActive()) return;
    this.busy.set(true);
    try {
      const timelineId = await this.live.stop();
      this.elapsed.set(Math.max(1, this.live.elapsed()));
      this.stopTick();
      if (timelineId) this.message.set('Grabación incorporada al organizador');
    } catch (error) { this.message.set(String(error)); }
    finally { this.busy.set(false); }
  }

  /** Bitrate con el que se graba (bits por segundo). */
  protected bitrate(): number {
    const size = this.sourceSize();
    if (this.encodingMode() === 'manual' || !size) return Math.round(this.bitrateMbps() * 1_000_000);
    return estimateVideoBitrate(size.width, size.height, size.fps, 'high');
  }

  /** Tamaño y cuadros de la fuente elegida; `null` si aún no se conocen. */
  private sourceSize(): { width: number; height: number; fps: number } | null {
    switch (this.sourceKind()) {
      case 'device': {
        const format = this.dsFormats().find((item) => item.label === this.dsFormat());
        return format ? { width: format.width, height: format.height, fps: format.maxFramerate } : null;
      }
      case 'url': {
        const probe = this.urlProbe();
        return probe ? { width: probe.width, height: probe.height, fps: probe.fps } : null;
      }
      case 'none':
        return { ...NoVideoFormat };
      default:
        return this.serverFormat();
    }
  }

  /** La fuente elegida, lista para `LiveCaptureService.openSource`; `null` si falta algo. */
  private buildSource(): LiveSource | null {
    const size = this.sourceSize();
    if (!size) return null;
    switch (this.sourceKind()) {
      case 'device': {
        const format = this.dsFormats().find((item) => item.label === this.dsFormat());
        if (!this.dsDevice() || !format) return null;
        return { input: { kind: 'device', videoName: this.dsDevice(), inputCodec: format.codec, audioName: this.dsAudio() || null }, ...size };
      }
      case 'url': {
        const probe = this.urlProbe();
        if (!this.url().trim() || !probe) return null;
        return { input: { kind: 'url', url: this.url().trim(), videoStream: probe.videoStream, audioStream: probe.audioStream }, ...size };
      }
      case 'none':
        return { input: { kind: 'none' }, ...size };
      default:
        if (!this.serverPath().trim()) return null;
        return { input: { kind: 'server', port: this.serverPort(), path: this.serverPath().trim(), hasAudio: this.serverHasAudio() }, ...size };
    }
  }

  /** En Automático, o al cambiar de calidad en Manual, el bitrate es el estimado para esa calidad (como Metrica). */
  /**
   * Ruta que se propone al grabar, como la referencia: la carpeta `capturas` del proyecto (se
   * crea si falta) con un nombre libre («grabacion.mp4», «grabacion (1).mp4»…).
   */
  private async suggestedRecordingPath(workspaceId: string): Promise<string> {
    const folder = this.databases.get(workspaceId)?.folderPath;
    if (!folder) return `${RecordingBaseName}.mp4`;
    const dir = `${trimEndChars(folder, '\\/')}/${CapturesFolder}`;
    try {
      await invoke('ensure_dir', { path: dir });
    } catch {
      return `${RecordingBaseName}.mp4`;
    }
    for (let i = 0; i < 1000; i++) {
      const path = `${dir}/${RecordingBaseName}${i ? ` (${i})` : ''}.mp4`;
      const exists = await invoke<boolean>('path_exists', { path }).catch(() => false);
      if (!exists) return path;
    }
    return `${dir}/${RecordingBaseName}.mp4`;
  }

  private syncBitrateToQuality(): void {
    const size = this.sourceSize();
    if (!size) return;
    this.bitrateMbps.set(Math.round(estimateVideoBitrate(size.width, size.height, size.fps, this.quality()) / 100_000) / 10);
  }

  private async refreshServerAddress(): Promise<void> {
    try { this.serverAddress.set(await this.live.serverAddress(this.serverPort(), this.serverPath())); }
    catch { this.serverAddress.set(''); }
  }

  /** Vuelve a cargar la última fuente y sus ajustes; avisa si la cámara guardada ya no está conectada. */
  private async restoreSelection(): Promise<void> {
    const saved = this.storage.capture.selection;
    this.applySelectionState(saved);
    if (!saved.videoName) {
      // Primera vez, como la referencia: ya vienen elegidos la primera cámara y el primer micrófono.
      if (saved.sourceKind !== 'device') return;
      await this.devicesService.refresh();
      const camera = this.dsVideoDevices()[0]?.name;
      if (!camera) return;
      if (!this.dsAudio()) this.dsAudio.set(this.dsAudioDevices()[0]?.name ?? '');
      await this.selectDsDevice(camera);
      return;
    }
    await this.applySavedDevice(saved);
  }

  private async applySelection(saved: CaptureSelection): Promise<void> {
    this.applySelectionState(saved);
    await this.applySavedDevice(saved);
  }

  private applySelectionState(saved: CaptureSelection): void {
    this.sourceKind.set(saved.sourceKind);
    this.dsDevice.set('');
    this.dsFormats.set([]);
    this.dsFormat.set('');
    this.dsAudio.set(saved.audioName);
    this.url.set(saved.url);
    this.serverPort.set(saved.serverPort);
    this.serverPath.set(saved.serverPath);
    this.serverHasAudio.set(saved.serverHasAudio);
    this.serverWidth.set(this.evenDimension(saved.serverWidth, ServerFormat.width));
    this.serverHeight.set(this.evenDimension(saved.serverHeight, ServerFormat.height));
    this.serverFps.set(Math.min(120, Math.max(1, Number(saved.serverFps) || ServerFormat.fps)));
    this.encodingMode.set(saved.encodingMode);
    this.quality.set(saved.quality);
    this.videoCodec.set(saved.videoCodec);
    this.hardwareAcceleration.set(saved.hardwareAcceleration);
    this.bitrateMbps.set(saved.bitrateMbps);
  }

  private async applySavedDevice(saved: CaptureSelection): Promise<void> {
    if (saved.sourceKind !== 'device' || !saved.videoName) return;
    await this.devicesService.refresh();
    if (!this.dsVideoDevices().some((device) => device.name === saved.videoName)) {
      if (saved.sourceKind === 'device') this.savedDeviceMissing.set(`La cámara «${saved.videoName}» no está conectada. Conéctala o elige otra en los ajustes de captura.`);
      return;
    }
    this.savedDeviceMissing.set('');
    await this.selectDsDevice(saved.videoName, saved.formatLabel);
  }

  private persist(): void {
    this.storage.capture.setSelection(this.currentSelection());
  }

  private currentSelection(): CaptureSelection {
    return {
      sourceKind: this.sourceKind(), videoName: this.dsDevice(), formatLabel: this.dsFormat(), audioName: this.dsAudio(),
      url: this.url(), serverPort: this.serverPort(), serverPath: this.serverPath(), serverHasAudio: this.serverHasAudio(),
      serverWidth: this.serverWidth(), serverHeight: this.serverHeight(), serverFps: this.serverFps(),
      encodingMode: this.encodingMode(), quality: this.quality(), videoCodec: this.videoCodec(),
      hardwareAcceleration: this.hardwareAcceleration(), bitrateMbps: this.bitrateMbps(),
    };
  }

  private evenDimension(value: number, fallback: number): number {
    const finite = Number.isFinite(value) ? Math.round(value) : fallback;
    return Math.max(2, finite - Math.abs(finite % 2));
  }

  private stopTick(): void {
    if (this.tick) clearInterval(this.tick);
    this.tick = null;
  }

  /** Mantiene el contador local unido a la sesión, incluso si Angular reconstruyó el panel. */
  private startElapsedTick(): void {
    this.stopTick();
    this.tick = setInterval(() => {
      if (this.isLiveActive()) this.elapsed.set(Math.max(1, this.live.elapsed()));
      else {
        // La captura terminó sola (sin señal, fuente desconectada): se muestra lo que quedó.
        this.elapsed.set(Math.max(this.elapsed(), this.live.elapsed()));
        this.stopTick();
      }
    }, 100);
  }
}
