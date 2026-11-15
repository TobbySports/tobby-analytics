use serde_json::Value;
use shared_types::models::database::coding_tag::{CodingTagInsertionMode, Tag};
use uuid::Uuid;

pub fn create_tag(workspace_id: &str, timeline_id: &str, name: &str, style: Value) -> Tag {
    Tag {
        id: format!("coding-tag|{}", Uuid::new_v4()),
        workspace_id: workspace_id.to_string(),
        timeline_ids: vec![timeline_id.to_string()],
        name: name.to_string(),
        insertion_mode: CodingTagInsertionMode::AfterCode,
        style,
    }
}
