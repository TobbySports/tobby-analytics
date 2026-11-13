use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Un evento codificado: un code aplicado en un rango de tiempo del video.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CodingEvent {
    pub id: String,
    pub code_id: String,
    pub timeline_id: String,
    pub start_time_ms: f64,
    pub event_time_ms: f64,
    pub end_time_ms: f64,
    pub color: String,
    pub notes: String,
}
