import { Component, inject, signal } from '@angular/core';
import { CommunicationService } from '../../core/services/communication/communication.service';

@Component({
  selector: 'app-communication-panel',
  template: `
    <section aria-label="Compartir eventos en la red local">
      <p>Comparte los eventos de codificación de esta sesión con un dispositivo emparejado en una red local de confianza. El vídeo permanece en este equipo.</p>
      @if (communication.room(); as room) {
        <p>Dirección: <code>ws://{{ room.address }}:{{ room.port }}</code></p>
        <p>Código temporal: <strong>{{ room.code }}</strong></p>
        <button (click)="stop()" [disabled]="busy()">Dejar de compartir</button>
      } @else {
        <button (click)="start()" [disabled]="busy()">Iniciar sala local</button>
      }
      @if (error()) { <p role="alert">{{ error() }}</p> }
      @if (communication.error()) { <p role="alert">{{ communication.error() }}</p> }
    </section>
  `,
})
export class CommunicationPanelComponent {
  protected readonly communication = inject(CommunicationService);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected async start(): Promise<void> {
    this.busy.set(true);
    this.error.set('');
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
}
