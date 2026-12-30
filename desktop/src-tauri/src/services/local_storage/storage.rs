// Persistencia del local-storage (preferencias de la app por usuario). Los
// stores (`app`, `workspaces`, `coding`, ...) con sus defaults y setters viven
// en TS (`core/services/local-storage/`); aca se guarda un documento JSON por store.
use crate::state::{err, AppState};
use core_db::local_storage::{StorageBackup, StorageNotice};
use serde_json::Value;
use std::path::PathBuf;
use tauri::State;

/// Datos guardados de un store, o nada si nunca se guardo.
#[tauri::command(async)]
pub fn local_storage_get(state: State<AppState>, id: String) -> Result<Option<Value>, String> {
    state.storage()?.get(&id).map_err(err)
}

/// Lo que paso con los ajustes al arrancar, una sola vez.
#[tauri::command(async)]
pub fn local_storage_notice(state: State<AppState>) -> Result<Option<StorageNotice>, String> {
    Ok(state.storage_notice.lock().map_err(err)?.take())
}

#[tauri::command(async)]
pub fn local_storage_put(state: State<AppState>, id: String, data: Value) -> Result<(), String> {
    state.storage()?.put(&id, &data).map_err(err)
}

#[tauri::command(async)]
pub fn local_storage_remove(state: State<AppState>, id: String) -> Result<(), String> {
    state.storage()?.remove(&id).map_err(err)
}

#[tauri::command(async)]
pub fn local_storage_backup(
    state: State<AppState>,
    backup_path: Option<String>,
) -> Result<StorageBackup, String> {
    state
        .storage()?
        .backup(backup_path.map(PathBuf::from).as_deref())
}

#[tauri::command(async)]
pub fn local_storage_restore(state: State<AppState>, backup_path: String) -> Result<(), String> {
    state.storage()?.restore(&PathBuf::from(backup_path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::test_support::{self, Manager};
    use serde_json::json;

    #[test]
    fn get_put_remove() {
        let app = test_support::app();
        assert_eq!(
            local_storage_get(app.state(), "app|u1".into()).unwrap(),
            None
        );
        local_storage_put(
            app.state(),
            "app|u1".into(),
            json!({"languageLocale": "es"}),
        )
        .unwrap();
        assert_eq!(
            local_storage_get(app.state(), "app|u1".into()).unwrap(),
            Some(json!({"languageLocale": "es"}))
        );
        local_storage_remove(app.state(), "app|u1".into()).unwrap();
        assert_eq!(
            local_storage_get(app.state(), "app|u1".into()).unwrap(),
            None
        );
    }

    #[test]
    fn backup_y_restore() {
        let app = test_support::app();
        local_storage_put(app.state(), "coding|u1".into(), json!({"x": 1})).unwrap();
        let path = test_support::temp_dir().join("storage.json");
        let backup =
            local_storage_backup(app.state(), Some(path.to_string_lossy().into())).unwrap();
        assert_eq!(backup.docs.len(), 1);

        local_storage_remove(app.state(), "coding|u1".into()).unwrap();
        local_storage_restore(app.state(), path.to_string_lossy().into()).unwrap();
        assert_eq!(
            local_storage_get(app.state(), "coding|u1".into()).unwrap(),
            Some(json!({"x": 1}))
        );
    }
}
