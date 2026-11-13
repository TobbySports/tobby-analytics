use chrono::Utc;
use shared_types::models::database::media::Media;
use shared_types::models::database::media_type::MediaType;
use uuid::Uuid;

/// Metadata minima de un video/imagen ya leida del archivo (ancho, alto,
/// fps, etc.). Quien llama a esta factory es responsable de haberla sacado
/// del archivo real -- no es trabajo de la factory leer el disco.
pub struct VideoMetadata {
    pub length_ms: f64,
    pub frames: i32,
    pub fps: f64,
    pub width: i32,
    pub height: i32,
    pub rotation: i32,
}

pub fn create_media(
    timeline_id: &str,
    workspace_id: &str,
    name: &str,
    media_type: MediaType,
    file_path: &str,
    metadata: VideoMetadata,
) -> Media {
    Media {
        id: format!("media|{}", Uuid::new_v4()),
        timeline_id: timeline_id.to_string(),
        workspace_id: workspace_id.to_string(),
        name: name.to_string(),
        media_type,
        file_path: file_path.to_string(),
        length_ms: metadata.length_ms,
        frames: metadata.frames,
        fps: metadata.fps,
        width: metadata.width,
        height: metadata.height,
        rotation: metadata.rotation,
        date_update_ms: Utc::now().timestamp_millis() as f64,
    }
}
