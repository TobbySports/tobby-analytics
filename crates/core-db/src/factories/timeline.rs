use chrono::Utc;
use shared_types::models::database::media::Media;
use shared_types::models::database::timeline::{Timeline, TimelineType};
use uuid::Uuid;

pub fn create_timeline(
    workspace_id: &str,
    parent_id: Option<&str>,
    name: &str,
    timeline_type: TimelineType,
    media: &Media,
    order: i32,
) -> Timeline {
    let now = Utc::now().timestamp_millis() as f64;
    // El video completo se puede recortar despues; al crearlo, el recorte
    // visible ocupa todo el largo del media.
    let end_ms = ((media.frames.max(1) - 1) as f64 / media.fps) * 1000.0;
    Timeline {
        id: format!("timeline|{}", Uuid::new_v4()),
        workspace_id: workspace_id.to_string(),
        timeline_type,
        parent_id: parent_id.map(|s| s.to_string()),
        media_id: media.id.clone(),
        name: name.to_string(),
        color: "#ffffff".to_string(),
        notes: String::new(),
        order,
        tags: Vec::new(),
        date_creation_ms: now,
        date_update_ms: now,
        visible: true,
        lock: false,
        length_ms: media.length_ms,
        start_ms: 0.0,
        end_ms,
        start_offset_ms: 0.0,
        end_offset_ms: 0.0,
        fps: media.fps,
        width: media.width,
        height: media.height,
    }
}
