use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Cuando se inserta el tag dentro del nombre del evento codificado.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum CodingTagInsertionMode {
    Always,
    BeforeCode,
    AfterCode,
}

/// Un "tag" del panel de codificacion: se agrega dentro de un CodingEvent ya
/// creado, en vez de crear un evento nuevo como hace un Code.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Tag {
    pub id: String,
    pub workspace_id: String,
    pub timeline_ids: Vec<String>,
    pub name: String,
    pub insertion_mode: CodingTagInsertionMode,
    pub style: serde_json::Value,
}
