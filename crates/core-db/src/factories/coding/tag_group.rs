use shared_types::models::database::coding_tag_group::CodingTagGroup;
use uuid::Uuid;

pub fn create_tag_group(
    workspace_id: &str,
    timeline_id: &str,
    name: &str,
    order: i32,
) -> CodingTagGroup {
    CodingTagGroup {
        id: format!("coding-tag-group|{}", Uuid::new_v4()),
        workspace_id: workspace_id.to_string(),
        timeline_ids: vec![timeline_id.to_string()],
        name: name.to_string(),
        order,
    }
}
