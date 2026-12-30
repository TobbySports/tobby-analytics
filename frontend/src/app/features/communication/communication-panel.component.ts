import { MessageComponent } from '../../shared/ui/message.component';
import { Component, inject, signal } from '@angular/core';
import { CommunicationService } from '../../core/services/communication/communication.service';
import { LiveCaptureService } from '../../core/services/capture/live-capture.service';

@Component({
  selector: 'app-communication-panel',
  imports: [MessageComponent],
  template: `
    <section aria-label="Compartir con el celular en la red local">
      <p>Comparte con celulares de esta red local: clips, la codificación en vivo de los códigos marcados «Compartir código con el celular» y el video de la captura. Nada sale de la red local.</p>
      @if (communication.room(); as room) {
        <p>La sala se anuncia sola como <strong>{{ room.name || 'Tobby' }}</strong>. La primera vez, el celular pide este código:</p>
        <p class="code">Código: <strong>{{ room.code }}</strong></p>
        <p class="address">Dirección manual: <code>ws://{{ room.address }}:{{ room.port }}</code></p>
        @if (communication.devices().length) {
          <ul aria-label="Celulares">
            @for (device of communication.devices(); track device.deviceId) {
              <li>{{ device.name }} · {{ device.connected ? 'conectado' : 'esperando que vuelva…' }}</li>
            }
          </ul>
        } @else {
          <p>Ningún celular emparejado todavía.</p>
        }
        <label><input type="checkbox" [checked]="communication.liveSharing()" (change)="setLiveSharing($any($event.target).checked)"> Compartir Live (vista previa y video)</label>
        @if (communication.liveSharing()) { <p>La vista previa y, mientras se graba, el video con sonido salen solo hacia los celulares emparejados.</p> }
        <div class="actions">
          <button (click)="stop()" [disabled]="busy()">Dejar de compartir</button>
          <button (click)="forget()" [disabled]="busy()" title="Los celulares tendrán que volver a escribir el código">Olvidar celulares</button>
        </div>
      } @else {
        <button (click)="start()" [disabled]="busy()">Iniciar sala local</button>
      }
      <tb-message kind="info" [text]="notice()"/>
      <tb-message [text]="error()" [closable]="true" (closed)="error.set('')"/>
      <tb-message [text]="communication.error()"/>
    </section>
  `,
  styles: `
    .code strong { font-size: 1.2rem; letter-spacing: .08em; }
    .address { opacity: .75; font-size: .85rem; }
    .actions { display: flex; gap: .5rem; flex-wrap: wrap; }
    ul { margin: 0; padding-left: 1.2rem; }
  `,
})
export class CommunicationPanelComponent {
  protected readonly communication = inject(CommunicationService);
  private readonly live = inject(LiveCaptureService);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');

  protected async start(): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try { await this.communication.start(); }
    catch (error) { this.error.set(String(error)); }
    finally { this.busy.set(false); }
  }

  protected async stop(): Promise<void> {
    this.busy.set(true);
    try { await this.communication.stop(); }
    catch (error) { this.error.set(String(error)); }
    finally { this.busy.set(false); }
  }

  protected async forget(): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      await this.communication.forgetDevices();
      this.notice.set('Listo: la próxima vez cada celular tendrá que escribir el código.');
    } catch (error) { this.error.set(String(error)); }
    finally { this.busy.set(false); }
  }

  protected async setLiveSharing(enabled: boolean): Promise<void> {
    this.error.set('');
    try {
      await this.communication.setLiveSharing(enabled, this.live.source(), this.live.sharedSourceId());
      // Apagarlo retira también el video; al volver a encenderlo durante la captura, se ofrece de nuevo.
      if (enabled) await this.live.resumeVideoSharing();
    }
    catch (error) { this.error.set(String(error)); }
  }
}
