use serde::{Deserialize, Serialize};
use ts_rs::TS;

// Factores de conversion que usa tracking-engine al calcular distancia/velocidad
// recorrida por un jugador a partir de sus posiciones trackeadas.
// Duplicado (solo las etiquetas para mostrar, no los factores) en
// frontend/src/app/core/models/units.model.ts.
pub const METERS_TO_YARDS_FACTOR: f64 = 1.09361;
pub const MS_TO_KMH_FACTOR: f64 = 3.6;
pub const KMH_TO_MPH_FACTOR: f64 = 0.621371;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum DistanceUnit {
    Meters,
    Yards,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum SpeedUnit {
    #[serde(rename = "km/h")]
    Kmh,
    Mph,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum DimensionAxis {
    Width,
    Length,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum Team {
    Home,
    Away,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum DecimalPrecisionDisplay {
    None,
    Tenths,
    Hundredths,
    Thousands,
}
