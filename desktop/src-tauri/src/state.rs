// Estado compartido por todos los comandos de Tauri. Equivale a lo que en
// Metrica Nexus mantienen abierto `DatabaseService` (una base por workspace
// abierto) y `LocalStorageService` (la base `storage`).
use core_db::Db;
use core_db::documents::DocumentStore;
use core_db::local_storage::LocalStore;
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};

pub struct AppState {
    /// Base de la app (eventos de tracking de prueba).
    pub db: Mutex<Db>,
    /// Local-storage (preferencias por usuario).
    pub storage: Mutex<LocalStore>,
    /// Workspaces abiertos, por id de workspace.
    pub workspaces: Mutex<HashMap<String, DocumentStore>>,
}

impl AppState {
    pub fn new(db: Db, storage: LocalStore) -> Self {
        Self {
            db: Mutex::new(db),
            storage: Mutex::new(storage),
            workspaces: Mutex::new(HashMap::new()),
        }
    }

    pub fn db(&self) -> Result<MutexGuard<'_, Db>, String> {
        self.db.lock().map_err(err)
    }

    pub fn storage(&self) -> Result<MutexGuard<'_, LocalStore>, String> {
        self.storage.lock().map_err(err)
    }

    pub fn workspaces(&self) -> Result<MutexGuard<'_, HashMap<String, DocumentStore>>, String> {
        self.workspaces.lock().map_err(err)
    }
}

/// Los comandos de Tauri devuelven los errores al frontend como String.
pub fn err<E: ToString>(e: E) -> String {
    e.to_string()
}

#[cfg(test)]
pub mod test_support {
    use super::AppState;
    use core_db::Db;
    use core_db::local_storage::LocalStore;
    use std::path::PathBuf;
    use tauri::App;
    pub use tauri::Manager;
    use tauri::test::{MockRuntime, mock_app};

    /// Directorio temporal unico por test (sin sumar la dependencia tempfile).
    pub fn temp_dir() -> PathBuf {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "tobby-test-{unique}-{:?}",
            std::thread::current().id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// App de Tauri falsa con bases en memoria, para llamar los comandos
    /// directamente con `app.state::<AppState>()`.
    pub fn app() -> App<MockRuntime> {
        let app = mock_app();
        app.manage(AppState::new(
            Db::open(":memory:").unwrap(),
            LocalStore::open_in_memory().unwrap(),
        ));
        app
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn err_convierte_cualquier_error_a_string() {
        let io = std::io::Error::other("fallo de disco");
        assert_eq!(err(io), "fallo de disco");
    }
}
