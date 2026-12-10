use shared_types::models::export::process::ExportQueueItem;
use shared_types::models::export::status::{ExportElementType, ExportStatus};

/// Agrega un container o timeline a la cola de un ExportContainerProcess,
/// marcandolo listo (ya tenia su contenido exportado de antes) o pendiente.
pub fn create_export_queue_item(
    source_id: &str,
    element_type: ExportElementType,
    parent_id: Option<&str>,
    order: i32,
    already_finished: bool,
) -> ExportQueueItem {
    ExportQueueItem {
        id: source_id.to_string(),
        element_type,
        parent_id: parent_id.map(|s| s.to_string()),
        order,
        progress: if already_finished { 1.0 } else { 0.0 },
        status: if already_finished {
            ExportStatus::Finished
        } else {
            ExportStatus::Pending
        },
        process_id: None,
    }
}
