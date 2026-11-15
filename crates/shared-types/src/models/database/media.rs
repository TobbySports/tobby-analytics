use super::media_type::MediaType;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Un video/slide/tactical board importado a un timeline.
/// Los archivos de tracking y calibracion (ver crates/binary-format) se
/// relacionan por id de media, no se embeben aca.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Media {
    pub id: String,
    pub timeline_id: String,
    pub workspace_id: String,
    pub name: String,
    pub media_type: MediaType,
    pub file_path: String,
    pub length_ms: f64,
    pub frames: i32,
    pub fps: f64,
    pub width: i32,
    pub height: i32,
    pub rotation: i32,
    pub date_update_ms: f64,
}
