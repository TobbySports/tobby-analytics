use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Eventos que Rust le manda a Angular mientras exporta un contenedor
/// (un grupo de clips/eventos exportados juntos).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum ExportContainerProcessEventType {
    Progress,
    Error,
    Canceled,
    OutputFileReady,
}

/// Eventos que Rust le manda a Angular mientras exporta un video.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum ExportVideoProcessEventType {
    Progress,
    Error,
    Canceled,
    OutputPathReady,
    OutputFileReady,
}
