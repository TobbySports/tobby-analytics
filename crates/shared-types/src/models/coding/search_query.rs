use serde::{Deserialize, Serialize};
use ts_rs::TS;

// La UI arma la busqueda con estos tipos y se la manda a Rust via invoke()
// para que la ejecute contra la base de datos.

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TextMatchMode {
    Exact,
    Contains,
}

/// Cuantos resultados del grupo tienen que cumplirse.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum SetOperator {
    #[serde(rename = "ALL")]
    All,
    #[serde(rename = "ONE")]
    One,
    #[serde(rename = "NONE")]
    None,
}

/// Como se combinan dos grupos de busqueda entre si.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum InterSetOperator {
    #[serde(rename = "AND")]
    And,
    #[serde(rename = "OR")]
    Or,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum SearchTermType {
    Code,
    Tag,
    TagGroup,
    Note,
    TimeFrom,
    TimeUntil,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum TimeOperator {
    TimeFrom,
    TimeUntil,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum SearchExpressionKind {
    Set,
    Group,
}
