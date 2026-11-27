//! Archivo y carpeta de un workspace.
//!
//! Inspirado en Metrica: `core/utils/workspace.utils.ts` (leer/escribir el
//! archivo del workspace y ver si una carpeta sirve para uno nuevo).

use serde::Serialize;
use serde_json::Value;
use std::path::Path;

/// Extension del archivo de workspace.
pub use shared_types::constants::workspace::WORKSPACE_EXTENSION;

/// Metrica: `WorkspaceFolderAvailability`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum WorkspaceFolderAvailability {
    Available,
    ContainsWorkspace,
    NotAFolder,
    NotInspectable,
}

/// Metrica: `getWorkspaceFolderAvailability`.
pub fn folder_availability(path: &Path) -> WorkspaceFolderAvailability {
    if !path.exists() {
        return WorkspaceFolderAvailability::Available;
    }
    if !path.is_dir() {
        return WorkspaceFolderAvailability::NotAFolder;
    }
    match std::fs::read_dir(path) {
        Ok(entries) => {
            let suffix = format!(".{WORKSPACE_EXTENSION}");
            let has_workspace = entries
                .flatten()
                .any(|e| e.file_name().to_string_lossy().ends_with(&suffix));
            if has_workspace {
                WorkspaceFolderAvailability::ContainsWorkspace
            } else {
                WorkspaceFolderAvailability::Available
            }
        }
        Err(_) => WorkspaceFolderAvailability::NotInspectable,
    }
}

/// Metrica: `readWorkspaceFile`.
pub fn read_workspace_file(path: &Path) -> Result<Value, String> {
    let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

/// Metrica: `writeWorkspaceFile`.
pub fn write_workspace_file(path: &Path, workspace: &Value) -> Result<(), String> {
    std::fs::write(path, workspace.to_string()).map_err(|e| e.to_string())
}

/// Metrica: `DatabaseService.getId` -- el id del archivo, o `None` si no es un
/// workspace valido (sin `version`).
pub fn workspace_id(path: &Path) -> Option<String> {
    let file = read_workspace_file(path).ok()?;
    file.get("version").filter(|v| !v.is_null())?;
    file.get("id").and_then(Value::as_str).map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    use std::path::PathBuf;

    fn temp_dir() -> PathBuf {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "tobby-ws-{unique}-{:?}",
            std::thread::current().id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn escribir_y_leer_archivo() {
        let dir = temp_dir();
        let path = dir.join("partido.tobbyworkspace");
        write_workspace_file(
            &path,
            &json!({"id": "ws1", "name": "Partido", "version": "1"}),
        )
        .unwrap();
        assert_eq!(
            read_workspace_file(&path).unwrap(),
            json!({"id": "ws1", "name": "Partido", "version": "1"})
        );
        assert_eq!(workspace_id(&path).as_deref(), Some("ws1"));
    }

    #[test]
    fn workspace_id_exige_version() {
        let dir = temp_dir();
        let path = dir.join("x.tobbyworkspace");
        std::fs::write(&path, r#"{"id":"ws1"}"#).unwrap();
        assert_eq!(workspace_id(&path), None);
        assert_eq!(workspace_id(&dir.join("no-existe")), None);
    }

    #[test]
    fn disponibilidad_de_carpeta() {
        let dir = temp_dir();
        assert_eq!(
            folder_availability(&dir.join("nueva")),
            WorkspaceFolderAvailability::Available
        );
        assert_eq!(
            folder_availability(&dir),
            WorkspaceFolderAvailability::Available
        );
        std::fs::write(dir.join("a.txt"), "").unwrap();
        assert_eq!(
            folder_availability(&dir.join("a.txt")),
            WorkspaceFolderAvailability::NotAFolder
        );
        std::fs::write(dir.join("p.tobbyworkspace"), "{}").unwrap();
        assert_eq!(
            folder_availability(&dir),
            WorkspaceFolderAvailability::ContainsWorkspace
        );
    }
}
