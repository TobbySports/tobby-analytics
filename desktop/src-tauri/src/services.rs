// Espejo de `core/services/` de Metrica Nexus con la parte que en
// tobby-analytics vive en Rust: persistencia (SQLite), archivos y procesos
// pesados. La logica de UI/estado vive en `frontend/src/app/core/services/`
// (TS), que llama a estos comandos.
pub mod capture_devices;
pub mod coding;
pub mod communication;
pub mod container;
pub mod database;
pub mod export;
pub mod ffmpeg;
pub mod file_system;
pub mod fonts;
pub mod frame_socket;
pub mod frame_source;
pub mod live_recorder;
pub mod local_storage;
pub mod media;
pub mod media_process;
pub mod network_paths;
pub mod recording;
#[allow(dead_code)]
pub mod tracking;
pub mod video_conversion;
