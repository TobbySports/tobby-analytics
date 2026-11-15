use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Que paso con un dato cuando Rust le avisa a Angular (sincronizacion en vivo).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum DatabaseDataAction {
    Add,
    Update,
    Remove,
    Load,
    #[serde(rename = "initial-set")]
    Initialized,
}
