import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { Subject } from 'rxjs';
import { NotificationType } from '../../components/notifications-center/notification-center.model';
import { NotificationsCenterService } from '../notifications-center.service';

/** Un celular de la sala (conectado o esperando que vuelva, como la referencia durante 60 s). */
export interface RoomDevice {
  deviceId: string;
  name: string;
  connected: boolean;
}

export interface LocalRoomInfo {
  roomId?: string;
  /** Nombre con el que se anuncia (el del equipo). */
  name?: string;
  port: number;
  httpPort?: number;
  code: string;
  address: string;
  addresses?: string[];
  /** Celulares conectados ahora. */
  clients?: number;
  devices?: RoomDevice[];
}

export interface SharedCodingEvent {
  type: 'coding-event';
  timelineId: string;
  codeId: string;
  codeName: string;
  startTime: number;
  endTime: number;
}

/** Un clip que se ofrece al celular (`size` lo completa la sala con el tamaño del archivo). */
export interface SharedClip {
  fileId: string;
  fileName: string;
  name: string;
  sequenceName: string;
  notes: string;
  tags: string[];
  /** Tramo de la secuencia (ms) y duración del clip. */
  startTime: number;
  endTime: number;
  durationMs: number;
}

/** Aviso de la sala (evento `local-room` de Rust). */
export type RoomEvent =
  | { kind: 'device'; state: 'connected' | 'reconnected' | 'disconnected' | 'lost'; deviceId: string; name: string }
  | { kind: 'message'; deviceId: string; message: { type: string; [key: string]: unknown } };

/** Mensajes que la app puede mandar a los celulares (Rust rechaza el resto). */
export type RoomOutgoingType = 'start-data-streaming' | 'update-data' | 'stop-data-streaming' | 'update-timeline';

/** Cada cuánto se vuelve a leer la sala, por si se perdió algún aviso. */
const RefreshMs = 5000;
const EventName = 'local-room';

/**
 * Sala local para el celular, como «Nexus Mobile» de la referencia (solo red local). Se anuncia
 * sola, empareja con código la primera vez, espera 60 s a un celular que se corta, comparte
 * clips, la codificación en vivo (ver `CodingStreamService`) y el video. El protocolo está en
 * `desktop/src-tauri/src/services/communication.rs`.
 */
@Injectable({ providedIn: 'root' })
export class CommunicationService implements OnDestroy {
  private readonly _room = signal<LocalRoomInfo | null>(null);
  private readonly _error = signal<string | null>(null);
  private readonly _devices = signal<RoomDevice[]>([]);
  private readonly _liveSharing = signal(false);
  readonly room = this._room.asReadonly();
  readonly error = this._error.asReadonly();
  readonly devices = this._devices.asReadonly();
  /** Celulares conectados ahora (como el estado «conectado» de la referencia). */
  readonly clients = computed(() => this._devices().filter((device) => device.connected).length);
  /** El usuario decide explícitamente si Live (vista previa y video) puede salir a los celulares. */
  readonly liveSharing = this._liveSharing.asReadonly();
  /** Celulares que entran (`connected` también cuando vuelven) y mensajes que mandan. */
  readonly events$ = new Subject<RoomEvent>();
  private _poll: ReturnType<typeof setInterval> | null = null;
  private _listening: Promise<UnlistenFn> | null = null;
  private readonly _notifications = inject(NotificationsCenterService);

  async start(): Promise<LocalRoomInfo> {
    await this._listen();
    const info = await invoke<LocalRoomInfo>('local_room_start');
    this._room.set(info);
    this._devices.set(info.devices ?? []);
    this._error.set(null);
    this._stopPolling();
    this._poll = setInterval(() => void this.refresh(), RefreshMs);
    return info;
  }

  async stop(): Promise<void> {
    this._stopPolling();
    if (this._liveSharing()) await this.publishLiveStop();
    await invoke('local_room_stop');
    this._room.set(null);
    this._devices.set([]);
    this._liveSharing.set(false);
  }

  /**
   * Vuelve a leer la sala. Un error pasajero de la llamada no cierra la sala (sigue abierta en
   * Rust); solo se da por cerrada si Rust dice que no hay ninguna.
   */
  async refresh(): Promise<void> {
    let info: LocalRoomInfo | null;
    try {
      info = await invoke<LocalRoomInfo | null>('local_room_info');
    } catch {
      return;
    }
    if (!info) {
      this._stopPolling();
      this._room.set(null);
      this._devices.set([]);
      this._liveSharing.set(false);
      return;
    }
    this._room.set(info);
    this._devices.set(info.devices ?? []);
  }

  /** Olvida los celulares de confianza: tendrán que volver a escribir el código. */
  async forgetDevices(): Promise<void> {
    await invoke('local_room_forget_devices');
  }

  publish(event: SharedCodingEvent): void {
    if (!this._room()) return;
    void invoke('local_room_publish', { event }).catch((error) => this._error.set(`No se pudo compartir el evento: ${String(error)}`));
  }

  /** Manda un mensaje a los celulares: a uno (`to`), a todos menos uno (`except`) o a todos. */
  async send(message: { type: RoomOutgoingType; [key: string]: unknown }, options: { to?: string; except?: string } = {}): Promise<void> {
    if (!this._room()) return;
    await invoke('local_room_send', { message, to: options.to ?? null, except: options.except ?? null });
  }

  /** Activa o desactiva Live; al activarlo con una fuente abierta la anuncia inmediatamente. */
  async setLiveSharing(enabled: boolean, source: unknown = null, sourceId: string | null = null): Promise<void> {
    if (enabled && !this._room()) throw new Error('Abre la sala local para el celular primero');
    this._liveSharing.set(enabled);
    if (enabled && source) await this.publishLiveStart(source, sourceId);
    else if (!enabled && this._room()) await this.publishLiveStop();
  }

  /** Anuncia la fuente; con `sourceId`, Rust toma la vista previa del grabador sin pasar por aquí. */
  async publishLiveStart(source: unknown, sourceId: string | null = null): Promise<void> {
    if (!this._room() || !this._liveSharing()) return;
    await invoke('local_room_live_start', { source, sourceId });
  }

  async publishLiveStop(): Promise<void> {
    if (!this._room()) return;
    await invoke('local_room_live_stop').catch((error) => this._error.set(`No se pudo cerrar Live compartido: ${String(error)}`));
  }

  /** ¿La próxima captura tiene que salir también como video HLS? */
  shouldStreamVideo(): boolean {
    return !!this._room() && this._liveSharing();
  }

  /** Ofrece el video HLS de la captura en curso (como la «URL de Transmisión» de la referencia). */
  async startVideo(timelineId: string, sourceId: string): Promise<void> {
    if (!this._room()) return;
    await invoke('local_room_video_start', { timelineId, sourceId }).catch((error) => this._error.set(`No se pudo compartir el video: ${String(error)}`));
  }

  async stopVideo(timelineId: string): Promise<void> {
    if (!this._room()) return;
    await invoke('local_room_video_stop', { timelineId }).catch(() => undefined);
  }

  /** Ofrece esos archivos y avisa a los celulares qué clips hay. */
  async share(clips: readonly SharedClip[], files: readonly { id: string; path: string }[]): Promise<void> {
    if (!this._room()) throw new Error('Abre la sala local para el celular primero');
    await invoke('local_room_share', { clips, files });
  }

  ngOnDestroy(): void {
    this._stopPolling();
    void this._listening?.then((unlisten) => unlisten());
    this.events$.complete();
  }

  private _listen(): Promise<UnlistenFn> {
    this._listening ??= listen<RoomEvent>(EventName, ({ payload }) => this._onEvent(payload));
    return this._listening;
  }

  private _onEvent(event: RoomEvent): void {
    if (!this._room()) return;
    if (event.kind === 'device') {
      const others = this._devices().filter((device) => device.deviceId !== event.deviceId);
      const next = event.state === 'lost' ? others : [...others, { deviceId: event.deviceId, name: event.name, connected: event.state === 'connected' || event.state === 'reconnected' }];
      this._devices.set(next.sort((a, b) => a.name.localeCompare(b.name) || a.deviceId.localeCompare(b.deviceId)));
      // Como la referencia: «usuario conectado» al entrar y «desconectado» solo cuando pasaron
      // los 60 s sin volver; un corte breve no avisa nada.
      if (event.state === 'connected') this._notifications.notify('userConnected', NotificationType.Info, { value: event.name });
      if (event.state === 'lost') this._notifications.notify('userDisconnected', NotificationType.Info, { value: event.name });
    }
    this.events$.next(event);
  }

  private _stopPolling(): void {
    if (this._poll) clearInterval(this._poll);
    this._poll = null;
  }
}
