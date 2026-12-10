//! Local-storage de la app (preferencias por usuario, no por workspace).
//!
//! Inspirado en el `LocalStorageService` de Metrica: un documento JSON por
//! store (`app`, `workspaces`, ... o `app|<userId>` si es por usuario). Los
//! stores (defaults, setters, merge) viven en TS
//! (`core/services/local-storage/`); aca solo se persiste cada documento y se
//! hace backup/restore de toda la base.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;

pub const STORAGE_DB_NAME: &str = "storage";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StoredDocument {
    #[serde(rename = "_id")]
    pub id: String,
    pub data: Value,
}

/// Formato del archivo de backup: `{ dbName, docs }`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageBackup {
    pub db_name: String,
    pub docs: Vec<StoredDocument>,
}

pub struct LocalStore {
    conn: Connection,
}

impl LocalStore {
    pub fn open_file(path: &Path) -> rusqlite::Result<Self> {
        Self::init(Connection::open(path)?)
    }

    pub fn open_in_memory() -> rusqlite::Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> rusqlite::Result<Self> {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS local_storage (
                id TEXT PRIMARY KEY,
                data TEXT NOT NULL
            );",
        )?;
        Ok(Self { conn })
    }

    pub fn get(&self, id: &str) -> rusqlite::Result<Option<Value>> {
        let data: Option<String> = self
            .conn
            .query_row(
                "SELECT data FROM local_storage WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        Ok(data.map(|d| serde_json::from_str(&d).unwrap_or(Value::Null)))
    }

    pub fn put(&self, id: &str, data: &Value) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO local_storage (id, data) VALUES (?1, ?2)
             ON CONFLICT(id) DO UPDATE SET data = excluded.data",
            params![id, data.to_string()],
        )?;
        Ok(())
    }

    pub fn remove(&self, id: &str) -> rusqlite::Result<()> {
        self.conn
            .execute("DELETE FROM local_storage WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn all(&self) -> rusqlite::Result<Vec<StoredDocument>> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, data FROM local_storage ORDER BY rowid")?;
        let rows = stmt.query_map([], |r| {
            let data: String = r.get(1)?;
            Ok(StoredDocument {
                id: r.get(0)?,
                data: serde_json::from_str(&data).unwrap_or(Value::Null),
            })
        })?;
        rows.collect()
    }

    /// Devuelve el backup y, si hay ruta, lo escribe como JSON.
    pub fn backup(&self, backup_path: Option<&Path>) -> Result<StorageBackup, String> {
        let backup = StorageBackup {
            db_name: STORAGE_DB_NAME.into(),
            docs: self.all().map_err(|e| e.to_string())?,
        };
        if let Some(path) = backup_path {
            let data = serde_json::to_string(&backup).map_err(|e| e.to_string())?;
            std::fs::write(path, data).map_err(|e| e.to_string())?;
        }
        Ok(backup)
    }

    /// Valida el archivo y el nombre, borra todo y carga los documentos del backup.
    pub fn restore(&mut self, backup_path: &Path) -> Result<(), String> {
        if !backup_path.exists() {
            return Err(format!(
                "El archivo de respaldo no existe: {}",
                backup_path.display()
            ));
        }
        let data = std::fs::read_to_string(backup_path).map_err(|e| e.to_string())?;
        let parsed: StorageBackup = serde_json::from_str(&data).map_err(|e| e.to_string())?;
        if parsed.db_name != STORAGE_DB_NAME {
            return Err(format!(
                "El respaldo no corresponde a '{STORAGE_DB_NAME}': contiene '{}'",
                parsed.db_name
            ));
        }
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM local_storage", [])
            .map_err(|e| e.to_string())?;
        for doc in &parsed.docs {
            tx.execute(
                "INSERT INTO local_storage (id, data) VALUES (?1, ?2)",
                params![doc.id, doc.data.to_string()],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_file(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tobby-ls-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir.join(name)
    }

    #[test]
    fn put_get_y_remove() {
        let store = LocalStore::open_in_memory().unwrap();
        assert_eq!(store.get("app").unwrap(), None);
        store.put("app", &json!({"languageLocale": "es"})).unwrap();
        store.put("app", &json!({"languageLocale": "en"})).unwrap();
        assert_eq!(
            store.get("app").unwrap(),
            Some(json!({"languageLocale": "en"}))
        );
        store.remove("app").unwrap();
        assert_eq!(store.get("app").unwrap(), None);
    }

    #[test]
    fn backup_y_restore_ida_y_vuelta() {
        let path = temp_file("backup.json");
        let store = LocalStore::open_in_memory().unwrap();
        store.put("app|u1", &json!({"x": 1})).unwrap();
        store.put("auth", &json!({})).unwrap();
        let backup = store.backup(Some(&path)).unwrap();
        assert_eq!(backup.db_name, "storage");
        assert_eq!(backup.docs.len(), 2);

        let mut other = LocalStore::open_in_memory().unwrap();
        other.put("basura", &json!(1)).unwrap();
        other.restore(&path).unwrap();
        assert_eq!(other.all().unwrap(), store.all().unwrap());
        assert_eq!(other.get("basura").unwrap(), None);
    }

    #[test]
    fn restore_valida_archivo_y_nombre() {
        let mut store = LocalStore::open_in_memory().unwrap();
        assert!(store
            .restore(&temp_file("no-existe.json"))
            .unwrap_err()
            .starts_with("El archivo de respaldo no existe"));

        let path = temp_file("otra.json");
        std::fs::write(&path, r#"{"dbName":"otra","docs":[]}"#).unwrap();
        assert_eq!(
            store.restore(&path).unwrap_err(),
            "El respaldo no corresponde a 'storage': contiene 'otra'"
        );
    }
}
