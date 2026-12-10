use serde_json::Value;
use shared_types::models::database::coding_code::Code;
use uuid::Uuid;

pub fn create_code(
    workspace_id: &str,
    timeline_id: &str,
    name: &str,
    order: i32,
    style: Value,
) -> Code {
    Code {
        id: format!("coding-code|{}", Uuid::new_v4()),
        workspace_id: workspace_id.to_string(),
        timeline_ids: vec![timeline_id.to_string()],
        name: name.to_string(),
        order,
        event_color: "rgba(255, 255, 255, 0.5)".to_string(),
        has_pre_time: true,
        pre_time_ms: 10_000.0,
        has_post_time: true,
        post_time_ms: 0.0,
        style,
    }
}
