import { AfterViewInit, Component, computed, effect, ElementRef, inject, OnDestroy, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CaptureService } from '../../core/services/capture/capture.service';
import { RecordingService } from '../../core/services/recording/recording.service';
import { FileDialogService } from '../../core/services/file-dialog.service';
import { TimelineComponent, type TimelineItem } from '../../core/components/timeline/timeline.component';

/** Vista previa de una cámara local. La grabación se añadirá como paso separado. */
@Component({
  selector: 'app-capture-panel',
  imports: [FormsModule, TimelineComponent],
  template: `
    <section aria-label="Captura de cámara">
      <p>Vista previa de cámara local</p>
      <label>Cámara
        <select [(ngModel)]="selected" [disabled]="!capture.supported || !!capture.stream()">
          <option value="">Predeterminada</option>
          @for (source of capture.sources(); track source.id) {
            <option [value]="source.id">{{ source.name }}</option>
          }
        </select>
      </label>
      <button (click)="refresh()" [disabled]="!capture.supported || busy()">Buscar cámaras</button>
      @if (capture.stream()) {
        <button (click)="stopCamera()">Detener cámara</button>
        @if (recording.state() === 'recording') {
          <button (click)="stopRecording()">Terminar grabación</button>
        } @else {
          <button (click)="startRecording()" [disabled]="!recording.supported || busy() || recording.state() === 'saving'">Grabar cámara</button>
        }
      } @else {
        <button (click)="start()" [disabled]="!capture.supported || busy()">Abrir cámara</button>
      }
      <video #preview autoplay muted playsinline aria-label="Vista previa de la cámara"></video>
      @if (recording.state() === 'recording' || elapsed() > 0) {
        <app-timeline [items]="captureItems()" [start]="0" [end]="Math.max(10_000, elapsed())" [time]="elapsed()"
          eventLabel="Grabación" [showTrackTabs]="false" />
      }
      @if (capture.error()) { <p role="alert">{{ capture.error() }}</p> }
      @if (recording.error()) { <p role="alert">{{ recording.error() }}</p> }
      @if (message()) { <p role="status">{{ message() }}</p> }
    </section>
  `,
  styles: `video { display: block; width: min(100%, 36rem); aspect-ratio: 16 / 9; background: #101a1a; object-fit: contain; margin-top: .5rem; }`,
})
export class CapturePanelComponent implements AfterViewInit, OnDestroy {
  readonly recorded = output<string>();
  protected readonly Math = Math;
  protected readonly capture = inject(CaptureService);
  protected readonly recording = inject(RecordingService);
  private readonly dialogs = inject(FileDialogService);
  private readonly preview = viewChild<ElementRef<HTMLVideoElement>>('preview');
  protected readonly busy = signal(false);
  protected readonly message = signal('');
  protected readonly elapsed = signal(0);
  protected readonly captureItems = computed<readonly TimelineItem[]>(() => this.elapsed() > 0 ? [{
    id: 'capture-recording', kind: 'event', label: this.recording.state() === 'recording' ? 'Grabando cámara' : 'Grabación terminada',
    start: 0, end: this.elapsed(), color: '#b42318', locked: true,
  }] : []);
  private startedAt = 0;
  private tick: ReturnType<typeof setInterval> | null = null;
  protected selected = '';

  constructor() {
    effect(() => {
      const video = this.preview()?.nativeElement;
      if (video) video.srcObject = this.capture.stream();
    });
  }

  ngAfterViewInit(): void { void this.capture.refresh(); }

  ngOnDestroy(): void {
    this.stopTick();
    void this.recording.cancel();
    this.capture.stop();
  }

  protected async refresh(): Promise<void> { await this.capture.refresh(); }

  protected async start(): Promise<void> {
    this.busy.set(true);
    try { await this.capture.start(this.selected || undefined); }
    catch { /* El servicio muestra el error. */ }
    finally { this.busy.set(false); }
  }

  protected async stopCamera(): Promise<void> {
    if (this.recording.state() === 'recording') await this.stopRecording();
    this.capture.stop();
  }

  protected async startRecording(): Promise<void> {
    const stream = this.capture.stream();
    if (!stream) return;
    // MP4 si se graba en H.264; WebM si el equipo solo ofrece VP8.
    const format = this.recording.format;
    if (!format) return;
    const path = await this.dialogs.showSaveDialog('Guardar grabación', [{ name: format.label, extensions: [format.extension] }], `grabacion.${format.extension}`);
    if (!path) return;
    this.busy.set(true);
    this.message.set('');
    try {
      await this.recording.start(stream, path);
      this.startedAt = performance.now();
      this.elapsed.set(1);
      this.tick = setInterval(() => {
        if (this.recording.state() === 'recording') this.elapsed.set(Math.max(1, Math.round(performance.now() - this.startedAt)));
        else this.stopTick();
      }, 100);
    }
    catch (error) { this.message.set(String(error)); }
    finally { this.busy.set(false); }
  }

  protected async stopRecording(): Promise<void> {
    this.busy.set(true);
    try {
      const path = await this.recording.stop();
      if (this.startedAt) this.elapsed.set(Math.max(1, Math.round(performance.now() - this.startedAt)));
      this.stopTick();
      if (path) { this.message.set(`Grabación guardada en ${path}`); this.recorded.emit(path); }
    } catch (error) { this.message.set(String(error)); }
    finally { this.busy.set(false); }
  }

  private stopTick(): void {
    if (this.tick) clearInterval(this.tick);
    this.tick = null;
  }
}
