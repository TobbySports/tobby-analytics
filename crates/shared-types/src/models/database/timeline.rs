use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum TimelineType {
    Video,
    Slide,
    Coding,
    TacticalBoard,
}

/// Una linea de tiempo dentro de un container: el video/slide/tablero
/// tactico que se analiza, con su duracion y recorte visible.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Timeline {
    pub id: String,
    pub workspace_id: String,
    pub timeline_type: TimelineType,
    pub parent_id: Option<String>,
    pub media_id: String,
    pub name: String,
    pub color: String,
    pub notes: String,
    pub order: i32,
    pub tags: Vec<String>,
    pub date_creation_ms: f64,
    pub date_update_ms: f64,
    pub visible: bool,
    pub lock: bool,
    /// Duracion total del media (no cambia al recortar).
    pub length_ms: f64,
    /// Rango completo disponible.
    pub start_ms: f64,
    pub end_ms: f64,
    /// Cuanto se recorto el timeline desde los bordes del media.
    pub start_offset_ms: f64,
    pub end_offset_ms: f64,
    pub fps: f64,
    pub width: i32,
    pub height: i32,
}
