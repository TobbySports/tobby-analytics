use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Tipo de un elemento de media dentro del organizador (no confundir con los
/// enums de models/media.rs, que son de configuracion de codec/encoding).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum MediaType {
    Video,
    Slide,
    TacticalBoard,
}
