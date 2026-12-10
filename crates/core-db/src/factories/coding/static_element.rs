// Nota de nombre: "static" es palabra reservada en Rust, por eso el archivo
// y la funcion se llaman "static_element" en vez de "static".
use serde_json::Value;
use shared_types::models::database::coding_static::CodingStatic;
use uuid::Uuid;

pub fn create_static_element(
    workspace_id: &str,
    timeline_id: &str,
    name: &str,
    style: Value,
) -> CodingStatic {
    CodingStatic {
        id: format!("coding-static|{}", Uuid::new_v4()),
        workspace_id: workspace_id.to_string(),
        timeline_ids: vec![timeline_id.to_string()],
        name: name.to_string(),
        style,
    }
}
