import { invoke } from '@tauri-apps/api/core';

// Evento de tracking de prueba (boton del componente raiz).
// Rust: `services/database/tracking_event.rs`.
export class TrackingEventDatabase {
  add(name: string, value: number | null): Promise<void> {
    return invoke('add_event', { name, value });
  }
}
