use serde_json::Value;
use shared_types::models::export::process::ExportContainerProcess;
use shared_types::models::export::status::ExportStatus;
use uuid::Uuid;

pub fn create_export_container_process(
    name: &str,
    settings: Value,
    container_ids: Vec<String>,
) -> ExportContainerProcess {
    ExportContainerProcess {
        id: format!("export-container-process|{}", Uuid::new_v4()),
        status: ExportStatus::Pending,
        progress: 0.0,
        name: name.to_string(),
        settings,
        container_ids,
    }
}
