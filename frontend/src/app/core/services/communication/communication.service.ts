import { Injectable, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';

export interface LocalRoomInfo {
  port: number;
  code: string;
  address: string;
}

export interface SharedCodingEvent {
  type: 'coding-event';
  timelineId: string;
  codeId: string;
  codeName: string;
  startTime: number;
  endTime: number;
}

/** Difunde eventos de codificación en la sala local elegida por el usuario. */
@Injectable({ providedIn: 'root' })
export class CommunicationService {
  private readonly _room = signal<LocalRoomInfo | null>(null);
  private readonly _error = signal<string | null>(null);
  readonly room = this._room.asReadonly();
  readonly error = this._error.asReadonly();

  async start(): Promise<LocalRoomInfo> {
    const info = await invoke<LocalRoomInfo>('local_room_start');
    this._room.set(info);
    this._error.set(null);
    return info;
  }

  async stop(): Promise<void> {
    await invoke('local_room_stop');
    this._room.set(null);
  }

  publish(event: SharedCodingEvent): void {
    if (!this._room()) return;
    void invoke('local_room_publish', { event }).catch((error) => this._error.set(`No se pudo compartir el evento: ${String(error)}`));
  }
}
