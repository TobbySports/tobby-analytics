use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

/// Un "code" del panel de codificacion: al tocarlo crea un CodingEvent.
/// `style` guarda la apariencia del elemento en el panel (color, fuente,
/// tamano...) -- Rust nunca la interpreta, solo la pasa entre Angular y disco.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Code {
    pub id: String,
    pub workspace_id: String,
    pub timeline_ids: Vec<String>,
    pub name: String,
    pub order: i32,
    pub event_color: String,
    pub has_pre_time: bool,
    pub pre_time_ms: f64,
    pub has_post_time: bool,
    pub post_time_ms: f64,
    pub style: Value,
}
