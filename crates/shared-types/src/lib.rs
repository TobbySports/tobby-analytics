use serde::{Deserialize, Serialize};

/// A single tracking/coding event captured from a video session.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackingEvent {
    pub id: String,
    pub name: String,
    pub value: Option<f64>,
    pub timestamp_ms: i64,
    pub metadata: serde_json::Value,
}
