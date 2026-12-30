// Archivos del workspace (inspirado en `core/utils/workspace.utils.ts` de
// Metrica): leer/escribir el archivo de workspace, ver si una carpeta sirve,
// reparar la base y restaurar el backup que deja la reparacion.
use crate::state::err;
use core_db::documents::RepairReport;
use core_db::workspace::{self, WorkspaceFolderAvailability};
use serde_json::Value;
use std::path::PathBuf;
use tauri::ipc::Channel;

#[tauri::command(async)]
pub fn read_workspace_file(path: String) -> Result<Value, String> {
    workspace::read_workspace_file(&PathBuf::from(path))
}

#[tauri::command(async)]
pub fn write_workspace_file(path: String, workspace: Value) -> Result<(), String> {
    workspace::write_workspace_file(&PathBuf::from(path), &workspace)
}

/// Metrica: `DatabaseService.getId`.
#[tauri::command(async)]
pub fn get_workspace_id(path: String) -> Option<String> {
    workspace::workspace_id(&PathBuf::from(path))
}

#[tauri::command(async)]
pub fn get_workspace_folder_availability(path: String) -> WorkspaceFolderAvailability {
    workspace::folder_availability(&PathBuf::from(path))
}

/// Metrica: `WorkspaceUtils.repairWorkspace(folderPath, onProgress, onComplete)`.
/// El progreso (0..1) llega por el canal; el comando termina al completar.
// Fuera del hilo de la ventana: puede tardar.
#[tauri::command(async)]
pub fn repair_workspace(
    folder_path: String,
    on_progress: Channel<f64>,
) -> Result<Option<RepairReport>, String> {
    core_db::documents::repair_workspace(&PathBuf::from(folder_path), &mut |p| {
        let _ = on_progress.send(p);
    })
    .map_err(err)
}

/// Metrica: `WorkspaceUtils.restoreWorkspaceBackup(folderPath, backupSuffix, ...)`.
#[tauri::command(async)]
pub fn restore_workspace_repair_backup(
    folder_path: String,
    backup_suffix: String,
    on_progress: Channel<f64>,
) -> Result<bool, String> {
    core_db::documents::restore_repair_backup(
        &PathBuf::from(folder_path),
        &backup_suffix,
        &mut |p| {
            let _ = on_progress.send(p);
        },
    )
    .map_err(err)
}

/// Metrica: `Fs.rmdir(workspace.folderPath)` en `removeWorkspace` (no recursivo:
/// solo borra la carpeta si quedo vacia).
#[tauri::command(async)]
pub fn remove_workspace_folder(folder_path: String) -> Result<(), String> {
    std::fs::remove_dir(PathBuf::from(folder_path)).map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::test_support;
    use core_db::documents::{DatabaseType, DocumentStore};
    use serde_json::json;
    use std::sync::{Arc, Mutex};
    use tauri::ipc::InvokeResponseBody;

    fn progress_channel() -> (Channel<f64>, Arc<Mutex<Vec<f64>>>) {
        let values = Arc::new(Mutex::new(Vec::new()));
        let sink = values.clone();
        let channel = Channel::new(move |body| {
            if let InvokeResponseBody::Json(text) = body {
                sink.lock().unwrap().push(text.parse().unwrap());
            }
            Ok(())
        });
        (channel, values)
    }

    #[test]
    fn archivo_de_workspace_y_su_id() {
        let dir = test_support::temp_dir();
        let path = dir.join("p.tobbyworkspace").to_string_lossy().into_owned();
        write_workspace_file(path.clone(), json!({"id": "ws9", "version": "1"})).unwrap();
        assert_eq!(read_workspace_file(path.clone()).unwrap()["version"], "1");
        assert_eq!(get_workspace_id(path).as_deref(), Some("ws9"));
        assert_eq!(
            get_workspace_folder_availability(dir.to_string_lossy().into()),
            WorkspaceFolderAvailability::ContainsWorkspace
        );
    }

    #[test]
    fn reparar_informa_progreso_y_restaurar_vuelve_atras() {
        let folder = test_support::temp_dir();
        {
            let mut store = DocumentStore::open_workspace(&folder).unwrap();
            store
                .put_many(
                    DatabaseType::Container,
                    &[json!({"_id": "c", "parentId": "x"})],
                )
                .unwrap();
        }
        let (channel, values) = progress_channel();
        let suffix = repair_workspace(folder.to_string_lossy().into(), channel).unwrap();
        assert_eq!(suffix.map(|report| report.backup_suffix).as_deref(), Some(""));
        assert_eq!(values.lock().unwrap().last().copied(), Some(1.0));

        let (channel, _) = progress_channel();
        assert!(restore_workspace_repair_backup(
            folder.to_string_lossy().into(),
            "".into(),
            channel
        )
        .unwrap());
        let store = DocumentStore::open_workspace(&folder).unwrap();
        // Restaurar trae el documento tal como estaba (sin reparar el padre).
        assert_eq!(
            store.get(DatabaseType::Container, "c").unwrap().unwrap()["parentId"],
            "x"
        );
    }

    #[test]
    fn remove_workspace_folder_solo_si_esta_vacia() {
        let folder = test_support::temp_dir();
        std::fs::write(folder.join("algo"), "").unwrap();
        assert!(remove_workspace_folder(folder.to_string_lossy().into()).is_err());
        std::fs::remove_file(folder.join("algo")).unwrap();
        remove_workspace_folder(folder.to_string_lossy().into()).unwrap();
        assert!(!folder.exists());
    }
}
