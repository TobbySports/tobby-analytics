use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

/// Un elemento estatico del panel de codificacion (no genera eventos, es
/// solo texto/separador visual).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CodingStatic {
    pub id: String,
    pub workspace_id: String,
    pub timeline_ids: Vec<String>,
    pub name: String,
    pub style: Value,
}
