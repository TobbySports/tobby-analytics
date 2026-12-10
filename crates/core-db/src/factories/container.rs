use chrono::Utc;
use shared_types::models::database::container::Container;
use uuid::Uuid;

pub fn create_container(
    workspace_id: &str,
    parent_id: Option<&str>,
    name: &str,
    order: i32,
) -> Container {
    let now = Utc::now().timestamp_millis() as f64;
    Container {
        id: format!("container|{}", Uuid::new_v4()),
        workspace_id: workspace_id.to_string(),
        parent_id: parent_id.map(|s| s.to_string()),
        name: name.to_string(),
        color: "#ffffff".to_string(),
        notes: String::new(),
        order,
        tags: Vec::new(),
        date_creation_ms: now,
        date_update_ms: now,
        visible: true,
        lock: false,
        expanded: true,
    }
}
