use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Posicion de un jugador trackeado. Se guarda con cada jugador.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum TrackingPositionType {
    Goalkeeper,
    Defender,
    Midfielder,
    Forward,
}
