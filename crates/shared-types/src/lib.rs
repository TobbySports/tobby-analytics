use serde::{Deserialize, Serialize};

pub mod constants;
pub mod models;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

/// A single tracking/coding event captured from a video session.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackingEvent {
    pub id: String,
    pub name: String,
    pub value: Option<f64>,
    pub timestamp_ms: i64,
    pub metadata: serde_json::Value,
}
