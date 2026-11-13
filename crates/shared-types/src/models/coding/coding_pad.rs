use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Tipo de un elemento del panel de codificacion. Se guarda con cada elemento,
/// por eso vive en Rust. La lista de opciones para el desplegable es de la
/// interfaz y vive en frontend/src/app/core/models/coding/coding-pad.model.ts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum CodingPadElementType {
    Code,
    Tag,
    Static,
}
