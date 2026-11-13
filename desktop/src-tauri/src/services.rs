// Espejo de `core/services/` de Metrica Nexus con la parte que en
// tobby-analytics vive en Rust: persistencia (SQLite), archivos y procesos
// pesados. La logica de UI/estado vive en `frontend/src/app/core/services/`
// (TS), que llama a estos comandos.
pub mod database;
pub mod file_system;
pub mod fonts;
pub mod local_storage;
pub mod export;
pub mod frame_socket;
pub mod ffmpeg;
pub mod media;
pub mod media_process;
pub mod video_conversion;
pub mod recording;
pub mod communication;
#[allow(dead_code)]
pub mod tracking;
pub mod coding;
