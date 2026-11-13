use super::status::{ExportElementType, ExportStatus};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

/// Un trabajo de exportacion a video o para compartir. En Metrica estos dos
/// casos eran dos factories identicas con un solo campo distinto (el type);
/// aca es un solo struct, y `kind` dice cual de los dos es.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum ExportProcessKind {
    Video,
    Share,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ExportProcess {
    pub id: String,
    pub kind: ExportProcessKind,
    pub element_type: ExportElementType,
    pub status: ExportStatus,
    pub progress: f64,
    pub name: String,
    pub length_ms: f64,
    pub has_watermark: bool,
    /// Configuracion de codec/calidad/ubicacion de salida -- forma todavia
    /// no definida, se tipa cuando se construya el exportador real.
    pub settings: Value,
    pub timeline_ids: Vec<String>,
    pub output_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ExportContainerProcess {
    pub id: String,
    pub status: ExportStatus,
    pub progress: f64,
    pub name: String,
    pub settings: Value,
    pub container_ids: Vec<String>,
}

/// Una fila dentro de la cola de exportacion: representa un container o un
/// timeline ya procesado/pendiente dentro de un ExportContainerProcess.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ExportQueueItem {
    pub id: String,
    pub element_type: ExportElementType,
    pub parent_id: Option<String>,
    pub order: i32,
    pub progress: f64,
    pub status: ExportStatus,
    pub process_id: Option<String>,
}
