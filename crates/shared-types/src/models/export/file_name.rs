use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Partes que el usuario puede combinar para armar el nombre de un archivo exportado.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum ExportFileNamePartType {
    Name,
    ContainerName,
    Notes,
    Tags,
    StartTime,
    Order,
    FreeText,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum ExportFileNameSeparatorType {
    None,
    Hyphen,
    Underscore,
    Dot,
}
