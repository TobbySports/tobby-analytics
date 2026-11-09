# Tobby Analytics

App de escritorio para tracking y analisis de video deportivo (estilo Metrica Nexus), con motor de deteccion/seguimiento de jugadores por vision por computadora.

## Stack

- **Desktop**: [Tauri 2](https://tauri.app/) (Rust + WebView nativo, sin Chromium embebido)
- **Frontend**: Angular + TypeScript (Angular CLI 22, build con esbuild, tests con Vitest)
- **Capa de datos**: SQLite embebido (`rusqlite`) por defecto, modo local-first sin servidor
- **Backend opcional**: axum + WebSocket, para correr en una PC de la red local y compartir datos entre varios clientes (ver `backend/`)
- **Tracking engine**: crate separado (`crates/tracking-engine`) pensado para integrar ONNX Runtime + OpenCV + FFmpeg

## Estructura

```
tobby-analytics/
├── Cargo.toml              # workspace de Rust
├── crates/
│   ├── shared-types/       # structs serde compartidos entre backend y desktop
│   ├── core-db/            # acceso a datos (SQLite embebido)
│   └── tracking-engine/    # motor de vision por computadora (placeholder)
├── backend/                 # servidor axum opcional (modo LAN multi-usuario)
├── desktop/
│   └── src-tauri/          # shell de Tauri, usa shared-types y core-db directo
└── frontend/                # UI Angular + TypeScript
```

## Modo de uso

### 1. Local-first (default, sin servidor, costo $0)

Cada instalacion de la app guarda sus datos en SQLite local via `core-db`, llamado directo desde Tauri con `invoke()`. No requiere red ni Docker.

### 2. Servidor LAN (multi-usuario, costo $0 si se auto-hospeda)

El backend (`backend/`) puede correr en cualquier PC de la red local (o un Raspberry Pi dedicado) para que varios clientes vean/editen los mismos datos en tiempo real via WebSocket. Ver `docker-compose.yml` (pendiente de agregar si se usa Postgres/TimescaleDB en vez de SQLite para este modo).

## Desarrollo

```bash
# Instalar dependencias del frontend
cd frontend && npm install

# Correr la app de escritorio en modo dev (levanta Angular dev server + Tauri)
cd desktop/src-tauri && cargo tauri dev

# Correr los tests del frontend (Vitest)
cd frontend && npm test -- --watch=false

# Correr el backend opcional (modo servidor LAN)
cd backend && cargo run
```

## Requisitos

- Rust 1.90+
- Node.js 24+
- [Tauri prerequisites](https://tauri.app/start/prerequisites/) (Build Tools de C++ en Windows, WebView2 ya viene en Windows 11)
