use serde_json::Value;
use shared_types::models::export::process::{ExportProcess, ExportProcessKind};
use shared_types::models::export::status::{ExportElementType, ExportStatus};
use uuid::Uuid;

pub fn create_export_process(
    kind: ExportProcessKind,
    name: &str,
    settings: Value,
    timeline_ids: Vec<String>,
    length_ms: f64,
    has_watermark: bool,
) -> ExportProcess {
    let element_type = match kind {
        ExportProcessKind::Video => ExportElementType::VideoProcess,
        ExportProcessKind::Share => ExportElementType::ShareProcess,
    };
    ExportProcess {
        id: format!("export-process|{}", Uuid::new_v4()),
        kind,
        element_type,
        status: ExportStatus::Pending,
        progress: 0.0,
        name: name.to_string(),
        length_ms,
        has_watermark,
        settings,
        timeline_ids,
        output_path: None,
    }
}
