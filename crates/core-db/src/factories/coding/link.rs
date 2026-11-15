use serde_json::Value;
use shared_types::models::database::coding_link::{CodingLink, CodingLinkType};
use uuid::Uuid;

pub fn create_link(
    workspace_id: &str,
    timeline_id: &str,
    source_id: &str,
    destination_id: &str,
    style: Value,
) -> CodingLink {
    CodingLink {
        id: format!("coding-link|{}", Uuid::new_v4()),
        workspace_id: workspace_id.to_string(),
        timeline_ids: vec![timeline_id.to_string()],
        source_id: source_id.to_string(),
        destination_id: destination_id.to_string(),
        link_type: CodingLinkType::Absolute,
        style,
    }
}
