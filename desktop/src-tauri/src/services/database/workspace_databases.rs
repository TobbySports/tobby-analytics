// Metrica: la persistencia de `core/services/database/base-database.ts` y
// `workspace-databases.ts` (PouchDB). El cache en memoria, los indices y el
// merge con el documento por defecto siguen en TS; aca se abre/cierra la base
// de cada workspace y se leen/escriben los documentos JSON.
use crate::state::{err, AppState};
use core_db::documents::{DatabaseType, DocumentStore};
use serde_json::Value;
use std::path::PathBuf;
use tauri::State;

fn parse_type(db_type: &str) -> Result<DatabaseType, String> {
    DatabaseType::parse(db_type).ok_or_else(|| format!("tipo de base desconocido: '{db_type}'"))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentChange {
    db_type: String,
    id: String,
    document: Option<Value>,
}

#[tauri::command]
pub fn workspace_db_apply(
    state: State<AppState>,
    workspace_id: String,
    changes: Vec<DocumentChange>,
) -> Result<(), String> {
    let mut batch = Vec::with_capacity(changes.len());
    for change in changes {
        let kind = parse_type(&change.db_type)?;
        if let Some(doc) = &change.document {
            if doc.get("workspaceId").and_then(Value::as_str) != Some(workspace_id.as_str()) {
                return Err("El documento pertenece a otro workspace".into());
            }
        }
        batch.push((kind, change.id, change.document));
    }
    with_store(&state, &workspace_id, |store| {
        store.apply_changes(&batch).map_err(err)
    })
}

/// Ejecuta `f` sobre la base de un workspace abierto.
fn with_store<T>(
    state: &AppState,
    workspace_id: &str,
    f: impl FnOnce(&mut DocumentStore) -> Result<T, String>,
) -> Result<T, String> {
    let mut workspaces = state.workspaces()?;
    let store = workspaces
        .get_mut(workspace_id)
        .ok_or_else(|| format!("workspace '{workspace_id}' no esta abierto"))?;
    f(store)
}

/// Metrica: `WorkspaceDatabases.open`. Abrir un workspace ya abierto no hace nada.
// Fuera del hilo de la ventana: puede tardar (disco lento, archivos grandes).
#[tauri::command(async)]
pub fn open_workspace_databases(
    state: State<AppState>,
    workspace_id: String,
    folder_path: String,
) -> Result<(), String> {
    let mut workspaces = state.workspaces()?;
    if !workspaces.contains_key(&workspace_id) {
        let store = DocumentStore::open_workspace(&PathBuf::from(folder_path)).map_err(err)?;
        workspaces.insert(workspace_id, store);
    }
    Ok(())
}

/// Metrica: `WorkspaceDatabases.close`.
#[tauri::command]
pub fn close_workspace_databases(
    state: State<AppState>,
    workspace_id: String,
) -> Result<(), String> {
    state.workspaces()?.remove(&workspace_id);
    Ok(())
}

/// Carga inicial del cache (Metrica: `allDocs({ include_docs: true })` en `open`).
// Fuera del hilo de la ventana: puede tardar (disco lento, archivos grandes).
#[tauri::command(async)]
pub fn workspace_db_get_all(
    state: State<AppState>,
    workspace_id: String,
    db_type: String,
) -> Result<Vec<Value>, String> {
    let db_type = parse_type(&db_type)?;
    with_store(&state, &workspace_id, |store| {
        store.get_all(db_type).map_err(err)
    })
}

/// Metrica: `_db.put` / `_db.bulkDocs` desde `updateById` / `updateMany`.
#[tauri::command]
pub fn workspace_db_put(
    state: State<AppState>,
    workspace_id: String,
    db_type: String,
    documents: Vec<Value>,
) -> Result<(), String> {
    let db_type = parse_type(&db_type)?;
    with_store(&state, &workspace_id, |store| {
        store.put_many(db_type, &documents).map_err(err)
    })
}

/// Metrica: `removeById` / `removeMany` (documentos marcados `_deleted`).
#[tauri::command]
pub fn workspace_db_remove(
    state: State<AppState>,
    workspace_id: String,
    db_type: String,
    ids: Vec<String>,
) -> Result<(), String> {
    let db_type = parse_type(&db_type)?;
    with_store(&state, &workspace_id, |store| {
        store.remove_many(db_type, &ids).map_err(err)
    })
}

/// Metrica: `removeAll`.
#[tauri::command]
pub fn workspace_db_remove_all(
    state: State<AppState>,
    workspace_id: String,
    db_type: String,
) -> Result<(), String> {
    let db_type = parse_type(&db_type)?;
    with_store(&state, &workspace_id, |store| {
        store.remove_all(db_type).map_err(err)
    })
}

/// Metrica: `WorkspaceDatabases.purge`.
#[tauri::command]
pub fn workspace_db_purge(state: State<AppState>, workspace_id: String) -> Result<(), String> {
    with_store(&state, &workspace_id, |store| store.purge().map_err(err))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::test_support::{self, Manager};
    use serde_json::json;

    fn app_con_workspace() -> (tauri::App<tauri::test::MockRuntime>, PathBuf) {
        let app = test_support::app();
        let folder = test_support::temp_dir();
        open_workspace_databases(app.state(), "ws1".into(), folder.to_string_lossy().into())
            .unwrap();
        (app, folder)
    }

    #[test]
    fn put_get_all_remove_y_purge() {
        let (app, _) = app_con_workspace();
        workspace_db_put(
            app.state(),
            "ws1".into(),
            "container".into(),
            vec![json!({"_id": "c1"}), json!({"_id": "c2"})],
        )
        .unwrap();
        workspace_db_put(
            app.state(),
            "ws1".into(),
            "timeline".into(),
            vec![json!({"_id": "t1"})],
        )
        .unwrap();

        assert_eq!(
            workspace_db_get_all(app.state(), "ws1".into(), "container".into())
                .unwrap()
                .len(),
            2
        );
        workspace_db_remove(
            app.state(),
            "ws1".into(),
            "container".into(),
            vec!["c1".into()],
        )
        .unwrap();
        assert_eq!(
            workspace_db_get_all(app.state(), "ws1".into(), "container".into()).unwrap(),
            vec![json!({"_id": "c2"})]
        );
        workspace_db_remove_all(app.state(), "ws1".into(), "container".into()).unwrap();
        assert!(
            workspace_db_get_all(app.state(), "ws1".into(), "container".into())
                .unwrap()
                .is_empty()
        );
        workspace_db_purge(app.state(), "ws1".into()).unwrap();
        assert!(
            workspace_db_get_all(app.state(), "ws1".into(), "timeline".into())
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn los_datos_sobreviven_a_cerrar_y_abrir() {
        let (app, folder) = app_con_workspace();
        workspace_db_put(
            app.state(),
            "ws1".into(),
            "annotation".into(),
            vec![json!({"_id": "a"})],
        )
        .unwrap();
        close_workspace_databases(app.state(), "ws1".into()).unwrap();
        assert!(
            workspace_db_get_all(app.state(), "ws1".into(), "annotation".into())
                .unwrap_err()
                .contains("no esta abierto")
        );

        open_workspace_databases(app.state(), "ws1".into(), folder.to_string_lossy().into())
            .unwrap();
        assert_eq!(
            workspace_db_get_all(app.state(), "ws1".into(), "annotation".into()).unwrap(),
            vec![json!({"_id": "a"})]
        );
    }

    #[test]
    fn tipo_desconocido_falla() {
        let (app, _) = app_con_workspace();
        assert_eq!(
            workspace_db_get_all(app.state(), "ws1".into(), "otra".into()).unwrap_err(),
            "tipo de base desconocido: 'otra'"
        );
    }
}
