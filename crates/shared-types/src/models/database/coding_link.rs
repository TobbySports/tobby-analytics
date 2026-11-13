use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

/// Como se conecta el valor de un code/tag con otro (ej. abrir un tag al
/// tocar un code).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum CodingLinkType {
    Absolute,
    Relative,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CodingLink {
    pub id: String,
    pub workspace_id: String,
    pub timeline_ids: Vec<String>,
    pub source_id: String,
    pub destination_id: String,
    pub link_type: CodingLinkType,
    pub style: Value,
}
