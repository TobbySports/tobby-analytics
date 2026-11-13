use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Una carpeta del organizador: agrupa timelines u otros containers.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Container {
    pub id: String,
    pub workspace_id: String,
    pub parent_id: Option<String>,
    pub name: String,
    pub color: String,
    pub notes: String,
    pub order: i32,
    pub tags: Vec<String>,
    pub date_creation_ms: f64,
    pub date_update_ms: f64,
    pub visible: bool,
    pub lock: bool,
    pub expanded: bool,
}
