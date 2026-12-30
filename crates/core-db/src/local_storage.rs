//! Local-storage de la app (preferencias por usuario, no por workspace).
//!
//! Inspirado en el `LocalStorageService` de Metrica: un documento JSON por
//! store (`app`, `workspaces`, ... o `app|<userId>` si es por usuario). Los
//! stores (defaults, setters, merge) viven en TS
//! (`core/services/local-storage/`); aca solo se persiste cada documento y se
//! hace backup/restore de toda la base.

use rusqlite::{params, Connection, ErrorCode, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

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

/// Lo que paso al abrir unos ajustes que no se pudieron usar como estaban.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "kind")]
pub enum StorageNotice {
    /// Estaban danados: se guardaron aparte y se rescato lo legible.
    Rebuilt { kept: usize, damaged_copy: String },
    /// No se pudo abrir ni crear el archivo: valen solo mientras la app siga abierta.
    Temporary { reason: String },
}

fn is_damaged(error: &rusqlite::Error) -> bool {
    matches!(
        error.sqlite_error_code(),
        Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase)
    )
}

impl LocalStore {
    pub fn open_file(path: &Path) -> rusqlite::Result<Self> {
        Self::init(Connection::open(path)?)
    }

    /// Abre los ajustes pase lo que pase: danados impedian abrir la app, y sin ningun aviso.
    pub fn open_or_recover(path: &Path) -> rusqlite::Result<(Self, Option<StorageNotice>)> {
        let error = match Self::open_file(path).and_then(Self::checked) {
            Ok(store) => return Ok((store, None)),
            Err(error) => error,
        };
        let rebuilt = if is_damaged(&error) {
            Self::rebuild(path)
        } else {
            Err(error.to_string())
        };
        match rebuilt {
            Ok((store, notice)) => Ok((store, Some(notice))),
            Err(reason) => Ok((
                Self::open_in_memory()?,
                Some(StorageNotice::Temporary { reason }),
            )),
        }
    }

    /// Un archivo cortado puede abrirse y fallar despues, al leer lo que le falta.
    fn checked(self) -> rusqlite::Result<Self> {
        let state: String = self
            .conn
            .query_row("PRAGMA quick_check(1)", [], |row| row.get(0))?;
        if state == "ok" {
            return Ok(self);
        }
        Err(rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CORRUPT),
            Some(state),
        ))
    }

    /// Aparta el archivo danado, sin borrarlo, y arma otro con lo que se pueda leer.
    fn rebuild(path: &Path) -> Result<(Self, StorageNotice), String> {
        let kept = readable_documents(path);
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_millis());
        let with_suffix = |suffix: &str| {
            let mut file = path.as_os_str().to_owned();
            file.push(suffix);
            PathBuf::from(file)
        };
        let damaged = with_suffix(&format!(".danado-{stamp}"));
        std::fs::rename(path, &damaged).map_err(|e| e.to_string())?;
        // El registro pendiente es del archivo danado: junto al nuevo lo volveria a danar.
        for sidecar in ["-wal", "-shm"] {
            let from = with_suffix(sidecar);
            if from.exists() {
                std::fs::rename(&from, with_suffix(&format!(".danado-{stamp}{sidecar}")))
                    .map_err(|e| e.to_string())?;
            }
        }
        let mut store = Self::open_file(path).map_err(|e| e.to_string())?;
        let tx = store.conn.transaction().map_err(|e| e.to_string())?;
        for (id, data) in &kept {
            tx.execute(
                "INSERT OR REPLACE INTO local_storage (id, data) VALUES (?1, ?2)",
                params![id, data],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        let notice = StorageNotice::Rebuilt {
            kept: kept.len(),
            damaged_copy: damaged.to_string_lossy().into_owned(),
        };
        Ok((store, notice))
    }

    pub fn open_in_memory() -> rusqlite::Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> rusqlite::Result<Self> {
        // Como la base del proyecto: aqui se anota cada cambio antes de escribirlo, y con el modo
        // de siempre cada nota esperaba varias veces al disco.
        let _: String = conn.query_row("PRAGMA journal_mode=WAL", [], |row| row.get(0))?;
        conn.execute_batch(
            "PRAGMA synchronous=NORMAL;
            CREATE TABLE IF NOT EXISTS local_storage (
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
            docs: self.all().map_err(|e| e.to_string())?.into_iter()
                .filter(|doc| !doc.id.starts_with("recovery-v1|")).collect(),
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
        // Recuperación de proyectos pertenece a esta instalación, no al respaldo de preferencias.
        tx.execute("DELETE FROM local_storage WHERE id NOT LIKE 'recovery-v1|%'", [])
            .map_err(|e| e.to_string())?;
        for doc in &parsed.docs {
            if doc.id.starts_with("recovery-v1|") { continue; }
            tx.execute(
                "INSERT INTO local_storage (id, data) VALUES (?1, ?2)",
                params![doc.id, doc.data.to_string()],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())
    }
}

/// Documentos completos de un archivo danado: se lee desde el principio y desde el final hasta
/// donde se pueda, porque una pagina rota corta la lectura.
fn readable_documents(path: &Path) -> Vec<(String, String)> {
    let mut found: Vec<(String, String)> = Vec::new();
    let Ok(conn) = Connection::open(path) else {
        return found;
    };
    // Si al archivo le faltan paginas, SQLite no lee ninguna; asi deja leer las que si estan.
    let _ = conn.execute_batch("PRAGMA writable_schema=ON");
    for order in ["ASC", "DESC"] {
        let sql = format!("SELECT id, data FROM local_storage ORDER BY rowid {order}");
        let Ok(mut statement) = conn.prepare(&sql) else {
            continue;
        };
        let Ok(mut rows) = statement.query([]) else {
            continue;
        };
        while let Ok(Some(row)) = rows.next() {
            let (Ok(id), Ok(data)) = (row.get::<_, String>(0), row.get::<_, String>(1)) else {
                continue;
            };
            let known = found.iter().any(|(other, _)| *other == id);
            if !known && serde_json::from_str::<Value>(&data).is_ok() {
                found.push((id, data));
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fresh(name: &str) -> PathBuf {
        let path = temp_file(name);
        for suffix in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{suffix}", path.display()));
        }
        path
    }

    #[test]
    fn unos_ajustes_cortados_no_impiden_abrir_y_se_rescata_lo_legible() {
        let path = fresh("cortados.sqlite3");
        {
            let store = LocalStore::open_file(&path).unwrap();
            store.put("app", &json!({"languageLocale": "es"})).unwrap();
            store
                .put("grande", &json!("x".repeat(400_000)))
                .unwrap();
        }
        let bytes = std::fs::read(&path).unwrap();
        std::fs::write(&path, &bytes[..5 * 4096]).unwrap();

        let (store, notice) = LocalStore::open_or_recover(&path).unwrap();
        assert_eq!(
            store.get("app").unwrap(),
            Some(json!({"languageLocale": "es"}))
        );
        assert_eq!(store.get("grande").unwrap(), None);
        let Some(StorageNotice::Rebuilt { kept, damaged_copy }) = notice else {
            panic!("no aviso: {notice:?}");
        };
        assert_eq!(kept, 1);
        assert_eq!(std::fs::read(damaged_copy).unwrap().len(), 5 * 4096);
        store.put("app", &json!({"languageLocale": "en"})).unwrap();
        drop(store);
        let (store, notice) = LocalStore::open_or_recover(&path).unwrap();
        assert_eq!(notice, None);
        assert_eq!(
            store.get("app").unwrap(),
            Some(json!({"languageLocale": "en"}))
        );
    }

    #[test]
    fn un_archivo_que_no_es_una_base_o_no_se_puede_abrir_tampoco_lo_impide() {
        let path = fresh("basura.sqlite3");
        std::fs::write(&path, "esto no es una base de datos".repeat(100)).unwrap();
        let (_, notice) = LocalStore::open_or_recover(&path).unwrap();
        assert!(matches!(
            notice,
            Some(StorageNotice::Rebuilt { kept: 0, .. })
        ));

        let folder = temp_file("es-una-carpeta");
        std::fs::create_dir_all(&folder).unwrap();
        let (store, notice) = LocalStore::open_or_recover(&folder).unwrap();
        assert!(matches!(notice, Some(StorageNotice::Temporary { .. })));
        store.put("app", &json!(1)).unwrap();
        assert_eq!(store.get("app").unwrap(), Some(json!(1)));
    }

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

    #[test]
    fn respaldo_de_preferencias_no_restaura_ni_borra_recuperacion_de_proyectos() {
        let path = temp_file("sin-recuperacion.json");
        let source = LocalStore::open_in_memory().unwrap();
        source.put("app", &json!({"language": "es"})).unwrap();
        source.put("recovery-v1|viejo", &json!([1])).unwrap();
        assert_eq!(source.backup(Some(&path)).unwrap().docs.len(), 1);
        let mut target = LocalStore::open_in_memory().unwrap();
        target.put("recovery-v1|actual", &json!([2])).unwrap();
        target.restore(&path).unwrap();
        assert_eq!(target.get("recovery-v1|actual").unwrap(), Some(json!([2])));
        assert_eq!(target.get("recovery-v1|viejo").unwrap(), None);
    }
}
