use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum FieldType {
    Football,
    CustomGrid,
}

/// Dimensiones de cancha en metros: [largo, ancho].
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FieldSize {
    pub default: [f64; 2],
    pub min: [f64; 2],
    pub max: [f64; 2],
}

impl FieldType {
    pub const fn size(self) -> FieldSize {
        match self {
            FieldType::Football => FieldSize {
                default: [105.0, 68.0],
                min: [90.0, 45.0],
                max: [120.0, 90.0],
            },
            FieldType::CustomGrid => FieldSize {
                default: [10.0, 10.0],
                min: [1.0, 1.0],
                max: [150.0, 150.0],
            },
        }
    }
}
