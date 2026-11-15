use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Agrupa varios tags del panel de codificacion (ej. "Faltas", "Pases").
/// Diseno minimo: todavia no sabemos que mas va a necesitar hasta construir
/// el panel de codificacion real.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CodingTagGroup {
    pub id: String,
    pub workspace_id: String,
    pub timeline_ids: Vec<String>,
    pub name: String,
    pub order: i32,
}
