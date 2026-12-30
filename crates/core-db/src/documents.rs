//! Almacen de documentos de un workspace.
//!
//! Metrica Nexus guarda cada workspace en `<carpeta>/databases/`, con una
//! PouchDB por tipo de documento (`containers`, `timelines`, ...). Los
//! documentos son JSON libres: cada `*Database` del frontend los mantiene en
//! memoria y solo persiste con put/bulkDocs/remove. Aca se reemplaza PouchDB
//! por un unico SQLite (`documents.sqlite3`) con una tabla de documentos JSON
//! por tipo. La logica (merge con el documento por defecto, indices,
//! validacion) sigue en TS (`core/services/database/base-database.ts`).
//!
//! Tambien vive aca lo que Metrica hace sobre los archivos de la base:
//! reparar (`repairWorkspace`) y restaurar un backup de reparacion
//! (`restoreWorkspaceBackup`), de `core/utils/workspace.utils.ts`.

use rusqlite::{params, types::ValueRef, Connection, OptionalExtension};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

/// Metrica: `models/database/database-type.model.ts`. El orden importa: la
/// reparacion recorre los tipos en este orden (containers antes que
/// timelines, para poder validar los `parentId`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum DatabaseType {
    Container,
    Timeline,
    Annotation,
    CodingCode,
    CodingEvent,
    CodingTag,
    CodingTagGroup,
    CodingImport,
    CodingStatic,
    CodingLink,
}

impl DatabaseType {
    pub const ALL: [DatabaseType; 10] = [
        DatabaseType::Container,
        DatabaseType::Timeline,
        DatabaseType::Annotation,
        DatabaseType::CodingCode,
        DatabaseType::CodingEvent,
        DatabaseType::CodingTag,
        DatabaseType::CodingTagGroup,
        DatabaseType::CodingImport,
        DatabaseType::CodingStatic,
        DatabaseType::CodingLink,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            DatabaseType::Container => "container",
            DatabaseType::Timeline => "timeline",
            DatabaseType::Annotation => "annotation",
            DatabaseType::CodingCode => "coding-code",
            DatabaseType::CodingEvent => "coding-event",
            DatabaseType::CodingTag => "coding-tag",
            DatabaseType::CodingTagGroup => "coding-tag-group",
            DatabaseType::CodingImport => "coding-import",
            DatabaseType::CodingStatic => "coding-static",
            DatabaseType::CodingLink => "coding-link",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|t| t.as_str() == value)
    }

    /// Metrica: `getDatabaseName(type)` -> `${type}s`.
    pub fn database_name(self) -> String {
        format!("{}s", self.as_str())
    }
}

pub const DATABASES_FOLDER: &str = "databases";
pub const DOCUMENTS_FILE: &str = "documents.sqlite3";

pub type Result<T> = std::result::Result<T, DocumentsError>;

#[derive(Debug)]
pub enum DocumentsError {
    Sqlite(rusqlite::Error),
    Io(std::io::Error),
    Json(serde_json::Error),
    MissingId,
}

impl std::fmt::Display for DocumentsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DocumentsError::Sqlite(e) => write!(f, "sqlite: {e}"),
            DocumentsError::Io(e) => write!(f, "io: {e}"),
            DocumentsError::Json(e) => write!(f, "json: {e}"),
            DocumentsError::MissingId => write!(f, "el documento no tiene '_id'"),
        }
    }
}

impl std::error::Error for DocumentsError {}

impl From<rusqlite::Error> for DocumentsError {
    fn from(e: rusqlite::Error) -> Self {
        DocumentsError::Sqlite(e)
    }
}
impl From<std::io::Error> for DocumentsError {
    fn from(e: std::io::Error) -> Self {
        DocumentsError::Io(e)
    }
}
impl From<serde_json::Error> for DocumentsError {
    fn from(e: serde_json::Error) -> Self {
        DocumentsError::Json(e)
    }
}

pub struct DocumentStore {
    conn: Connection,
}

impl DocumentStore {
    /// Aplica juntos los cambios relacionados (por ejemplo un code y sus eventos).
    pub fn apply_changes(
        &mut self,
        changes: &[(DatabaseType, String, Option<Value>)],
    ) -> Result<()> {
        let tx = self.conn.transaction()?;
        {
            let mut put = tx.prepare("INSERT INTO documents(db_type,id,data) VALUES (?1,?2,?3) ON CONFLICT(db_type,id) DO UPDATE SET data=excluded.data")?;
            let mut delete = tx.prepare("DELETE FROM documents WHERE db_type=?1 AND id=?2")?;
            for (kind, id, document) in changes {
                if let Some(doc) = document {
                    if doc.get("_id").and_then(Value::as_str) != Some(id.as_str()) {
                        return Err(DocumentsError::MissingId);
                    }
                    put.execute(params![kind.as_str(), id, clean_document(doc).to_string()])?;
                } else {
                    delete.execute(params![kind.as_str(), id])?;
                }
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// Abre (o crea) `<workspace_folder>/databases/documents.sqlite3`.
    pub fn open_workspace(workspace_folder: &Path) -> Result<Self> {
        let dir = workspace_folder.join(DATABASES_FOLDER);
        std::fs::create_dir_all(&dir)?;
        Self::open_file(&dir.join(DOCUMENTS_FILE))
    }

    pub fn open_file(path: &Path) -> Result<Self> {
        Self::init(Connection::open(path)?)
    }

    pub fn open_in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Self> {
        // WAL + synchronous=NORMAL: cada guardado deja de esperar dos escrituras
        // confirmadas en disco (rollback journal + FULL). Si el disco no admite WAL
        // (unidad de red), SQLite sigue con el modo anterior sin error. Los cambios
        // recientes viven en `-wal` hasta el checkpoint (automatico, y al cerrar):
        // quien copie o renombre la base debe llevar tambien `-wal`/`-shm`
        // (ver `rename_with_sidecars`).
        let _: String = conn.query_row("PRAGMA journal_mode=WAL", [], |row| row.get(0))?;
        conn.execute_batch("PRAGMA synchronous=NORMAL; PRAGMA temp_store=MEMORY;")?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS documents (
                db_type TEXT NOT NULL,
                id TEXT NOT NULL,
                data TEXT NOT NULL,
                PRIMARY KEY (db_type, id)
            );",
        )?;
        Ok(Self { conn })
    }

    /// Todos los documentos de un tipo, en orden de insercion (como el `Map`
    /// en memoria de Metrica: actualizar no cambia la posicion).
    pub fn get_all(&self, db_type: DatabaseType) -> Result<Vec<Value>> {
        let mut stmt = self
            .conn
            .prepare("SELECT data FROM documents WHERE db_type = ?1 ORDER BY rowid")?;
        let rows = stmt.query_map(params![db_type.as_str()], |row| row.get::<_, String>(0))?;
        let mut docs = Vec::new();
        for row in rows {
            docs.push(serde_json::from_str(&row?)?);
        }
        Ok(docs)
    }

    pub fn get(&self, db_type: DatabaseType, id: &str) -> Result<Option<Value>> {
        let data: Option<String> = self
            .conn
            .query_row(
                "SELECT data FROM documents WHERE db_type = ?1 AND id = ?2",
                params![db_type.as_str(), id],
                |row| row.get(0),
            )
            .optional()?;
        Ok(match data {
            Some(d) => Some(serde_json::from_str(&d)?),
            None => None,
        })
    }

    /// Metrica: `_db.put` / `_db.bulkDocs` (crear o reemplazar, en una transaccion).
    pub fn put_many(&mut self, db_type: DatabaseType, docs: &[Value]) -> Result<()> {
        let tx = self.conn.transaction()?;
        {
            let mut stmt = tx.prepare(
                "INSERT INTO documents (db_type, id, data) VALUES (?1, ?2, ?3)
                 ON CONFLICT(db_type, id) DO UPDATE SET data = excluded.data",
            )?;
            for doc in docs {
                let id = doc
                    .get("_id")
                    .and_then(Value::as_str)
                    .ok_or(DocumentsError::MissingId)?;
                stmt.execute(params![
                    db_type.as_str(),
                    id,
                    clean_document(doc).to_string()
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn remove_many(&mut self, db_type: DatabaseType, ids: &[String]) -> Result<()> {
        let tx = self.conn.transaction()?;
        {
            let mut stmt = tx.prepare("DELETE FROM documents WHERE db_type = ?1 AND id = ?2")?;
            for id in ids {
                stmt.execute(params![db_type.as_str(), id])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn remove_all(&mut self, db_type: DatabaseType) -> Result<()> {
        self.conn.execute(
            "DELETE FROM documents WHERE db_type = ?1",
            params![db_type.as_str()],
        )?;
        Ok(())
    }

    /// Metrica: `WorkspaceDatabases.purge` (removeAll en todas las bases).
    pub fn purge(&mut self) -> Result<()> {
        self.conn.execute("DELETE FROM documents", [])?;
        Ok(())
    }

    pub fn count(&self, db_type: DatabaseType) -> Result<usize> {
        let n: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM documents WHERE db_type = ?1",
            params![db_type.as_str()],
            |row| row.get(0),
        )?;
        Ok(n as usize)
    }

    /// Filas crudas de un tipo, sin parsear el JSON (para reparar bases con documentos corruptos,
    /// como `allDocs({})` sin `include_docs`). Una fila cuyo texto ya no se puede leer llega como
    /// `None`: un solo documento dañado no puede impedir rescatar los demás.
    fn raw_rows(&self, db_type: DatabaseType) -> Result<Vec<Option<(String, String)>>> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, data FROM documents WHERE db_type = ?1 ORDER BY rowid")?;
        let mut rows = stmt.query(params![db_type.as_str()])?;
        let text = |row: &rusqlite::Row, column: usize| -> Option<String> {
            match row.get_ref(column).ok()? {
                ValueRef::Text(bytes) | ValueRef::Blob(bytes) => {
                    std::str::from_utf8(bytes).ok().map(str::to_owned)
                }
                _ => None,
            }
        };
        let mut found = Vec::new();
        while let Some(row) = rows.next()? {
            found.push(text(row, 0).zip(text(row, 1)));
        }
        Ok(found)
    }
}

/// Metrica: `_cleanDocument` -- se descartan `_rev` y `_deleted`, que eran de PouchDB.
fn clean_document(doc: &Value) -> Value {
    let mut doc = doc.clone();
    if let Some(obj) = doc.as_object_mut() {
        obj.remove("_rev");
        obj.remove("_deleted");
    }
    doc
}

// -- Reparacion y restauracion (Metrica: core/utils/workspace.utils.ts) ------

/// Metrica: `_isValidTimeline` -- un timeline sin medias o sin `tags` se descarta.
/// En Metrica `timeline.medias.length` lanza si `medias` no existe y el
/// documento se saltea por el catch; aca da el mismo resultado.
fn is_valid_timeline(doc: &Value) -> bool {
    let has_medias = doc
        .get("medias")
        .and_then(Value::as_array)
        .is_some_and(|m| !m.is_empty());
    let tags_defined = doc.get("tags").is_some();
    has_medias && tags_defined
}

/// Metrica: `_isValidParent` -- sin padre es valido; si no, el padre tiene
/// que ser un container que sobrevivio a la reparacion.
fn is_valid_parent(parent_id: Option<&str>, containers: &HashSet<String>) -> bool {
    match parent_id {
        None | Some("") => true,
        Some(id) => containers.contains(id),
    }
}

/// Metrica: `_repairContainer` / `_repairTimeline`.
fn repair_parent(doc: &mut Value, containers: &HashSet<String>) {
    let parent = doc
        .get("parentId")
        .and_then(Value::as_str)
        .map(str::to_owned);
    if !is_valid_parent(parent.as_deref(), containers) {
        if let Some(obj) = doc.as_object_mut() {
            obj.insert("parentId".into(), Value::Null);
        }
    }
}

/// Renombra una base SQLite junto con `-wal` y `-shm` (modo WAL): los cambios que
/// todavía no pasaron por un checkpoint viven en `-wal` y se perderían si solo se
/// moviera el `.sqlite3`.
fn rename_with_sidecars(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::rename(from, to)?;
    for sidecar in ["-wal", "-shm"] {
        let mut source = from.as_os_str().to_owned();
        source.push(sidecar);
        let source = PathBuf::from(source);
        if source.exists() {
            let mut target = to.as_os_str().to_owned();
            target.push(sidecar);
            std::fs::rename(&source, PathBuf::from(target))?;
        }
    }
    Ok(())
}

/// Primer nombre libre `documents-backup[-N].sqlite3` (Metrica: `${dbName}-backup`, `-1`, `-2`...).
fn next_backup_path(dir: &Path) -> (PathBuf, String) {
    let mut suffix = String::new();
    let mut index = 1;
    loop {
        let path = dir.join(format!("documents-backup{suffix}.sqlite3"));
        if !path.exists() {
            return (path, suffix);
        }
        suffix = format!("-{index}");
        index += 1;
    }
}

/// Copia documentos validos de `source` a `target` (lo comun a reparar y restaurar). Devuelve
/// cuantos no se pudieron rescatar.
fn copy_valid_documents(
    source: &DocumentStore,
    target: &mut DocumentStore,
    repair_parents: bool,
    on_progress: &mut dyn FnMut(f64),
) -> Result<usize> {
    let total_types = DatabaseType::ALL.len() as f64;
    let mut docs_by_type: HashMap<DatabaseType, HashSet<String>> = HashMap::new();
    let mut discarded = 0;
    for (i_type, db_type) in DatabaseType::ALL.into_iter().enumerate() {
        let rows = source.raw_rows(db_type)?;
        let mut to_insert = Vec::new();
        let ids = docs_by_type.entry(db_type).or_default();
        let total_rows = rows.len().max(1) as f64;
        for (i_row, row) in rows.into_iter().enumerate() {
            // Un documento corrupto se saltea (Metrica: catch por documento). Tambien el que no
            // dice su id: escribirlo haria fallar el lote entero.
            let document = row.and_then(|(id, data)| {
                let doc = serde_json::from_str::<Value>(&data).ok()?;
                let usable = doc.get("_id").and_then(Value::as_str).is_some()
                    && (db_type != DatabaseType::Timeline || is_valid_timeline(&doc));
                usable.then_some((id, doc))
            });
            let Some((id, doc)) = document else {
                discarded += 1;
                continue;
            };
            ids.insert(id);
            to_insert.push(doc);
            on_progress((i_type as f64 + (i_row + 1) as f64 / total_rows) / total_types);
        }
        if repair_parents && matches!(db_type, DatabaseType::Container | DatabaseType::Timeline) {
            let containers = docs_by_type
                .get(&DatabaseType::Container)
                .cloned()
                .unwrap_or_default();
            for doc in &mut to_insert {
                repair_parent(doc, &containers);
            }
        }
        if !to_insert.is_empty() {
            target.put_many(db_type, &to_insert)?;
        }
        on_progress((i_type + 1) as f64 / total_types);
    }
    Ok(discarded)
}

/// Borra una base y sus archivos `-wal` y `-shm`, si estan.
fn remove_with_sidecars(path: &Path) {
    for suffix in ["", "-wal", "-shm"] {
        let mut file = path.as_os_str().to_owned();
        file.push(suffix);
        let _ = std::fs::remove_file(PathBuf::from(file));
    }
}

/// Arma en un archivo aparte la base con lo rescatable de `source`. La del proyecto no se toca:
/// si algo falla (disco lleno, base ilegible) sigue como estaba.
fn rebuild_aside(
    source: &Path,
    aside: &Path,
    repair_parents: bool,
    on_progress: &mut dyn FnMut(f64),
) -> Result<usize> {
    remove_with_sidecars(aside);
    let built = (|| {
        let source = DocumentStore::open_file(source)?;
        let mut target = DocumentStore::open_file(aside)?;
        copy_valid_documents(&source, &mut target, repair_parents, on_progress)
    })();
    if built.is_err() {
        remove_with_sidecars(aside);
    }
    built
}

/// Pone `aside` como base del proyecto y deja la que habia en `previous`. Si no puede, la que
/// habia vuelve a su sitio.
fn swap_database(db_path: &Path, aside: &Path, previous: &Path) -> Result<()> {
    let swapped = if db_path.exists() {
        rename_with_sidecars(db_path, previous)
    } else {
        Ok(())
    }
    .and_then(|()| rename_with_sidecars(aside, db_path));
    if let Err(error) = swapped {
        if previous.exists() {
            let _ = rename_with_sidecars(previous, db_path);
        }
        remove_with_sidecars(aside);
        return Err(error.into());
    }
    Ok(())
}

/// Lo que hizo una reparacion.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairReport {
    /// Sufijo de la copia de la base anterior (`documents-backup{sufijo}.sqlite3`).
    pub backup_suffix: String,
    /// Documentos que no se pudieron rescatar.
    pub discarded: usize,
}

/// Metrica: `repairWorkspace`. Arma aparte una base solo con documentos legibles y validos,
/// corrigiendo `parentId` invalidos, y al final la cambia por la del proyecto, que queda como
/// backup. `None` si no habia base.
pub fn repair_workspace(
    workspace_folder: &Path,
    on_progress: &mut dyn FnMut(f64),
) -> Result<Option<RepairReport>> {
    let dir = workspace_folder.join(DATABASES_FOLDER);
    let db_path = dir.join(DOCUMENTS_FILE);
    if !db_path.exists() {
        on_progress(1.0);
        return Ok(None);
    }
    let aside = dir.join("documents-reparando.sqlite3");
    let discarded = rebuild_aside(&db_path, &aside, true, on_progress)?;
    let (backup_path, backup_suffix) = next_backup_path(&dir);
    swap_database(&db_path, &aside, &backup_path)?;
    Ok(Some(RepairReport {
        backup_suffix,
        discarded,
    }))
}

/// Metrica: `restoreWorkspaceBackup(folder, backupSuffix)`. Cambia la base por lo que hay en
/// `documents-backup{suffix}.sqlite3`.
pub fn restore_repair_backup(
    workspace_folder: &Path,
    backup_suffix: &str,
    on_progress: &mut dyn FnMut(f64),
) -> Result<bool> {
    let dir = workspace_folder.join(DATABASES_FOLDER);
    let backup_path = dir.join(format!("documents-backup{backup_suffix}.sqlite3"));
    if !backup_path.exists() {
        return Ok(false);
    }
    let aside = dir.join("documents-restaurando.sqlite3");
    rebuild_aside(&backup_path, &aside, false, on_progress)?;
    let replaced = dir.join("documents-reemplazada.sqlite3");
    remove_with_sidecars(&replaced);
    swap_database(&dir.join(DOCUMENTS_FILE), &aside, &replaced)?;
    remove_with_sidecars(&replaced);
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_dir() -> PathBuf {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "tobby-docs-{unique}-{:?}",
            std::thread::current().id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn la_base_del_proyecto_usa_wal_y_la_reparacion_mueve_sus_archivos() {
        let folder = temp_dir();
        let store = DocumentStore::open_workspace(&folder).unwrap();
        let mode: String = store.conn.query_row("PRAGMA journal_mode", [], |row| row.get(0)).unwrap();
        assert_eq!(mode.to_lowercase(), "wal");
        drop(store);

        let dir = folder.join(DATABASES_FOLDER);
        let from = dir.join("a.sqlite3");
        let to = dir.join("b.sqlite3");
        std::fs::write(&from, b"x").unwrap();
        std::fs::write(dir.join("a.sqlite3-wal"), b"w").unwrap();
        rename_with_sidecars(&from, &to).unwrap();
        assert!(to.exists() && dir.join("b.sqlite3-wal").exists());
        assert!(!dir.join("a.sqlite3-wal").exists());
        std::fs::remove_dir_all(folder).ok();
    }

    #[test]
    fn database_type_ida_y_vuelta_y_nombres() {
        for t in DatabaseType::ALL {
            assert_eq!(DatabaseType::parse(t.as_str()), Some(t));
        }
        assert_eq!(
            DatabaseType::CodingTagGroup.database_name(),
            "coding-tag-groups"
        );
        assert_eq!(DatabaseType::parse("otra"), None);
    }

    /// SQLite avisa igual con el disco lleno que al llegar a su tope de paginas.
    #[test]
    fn con_el_disco_lleno_no_se_pierde_lo_guardado_y_se_puede_reintentar() {
        let folder = temp_dir();
        let mut db = DocumentStore::open_workspace(&folder).unwrap();
        let old = serde_json::json!({"_id": "a", "name": "antes"});
        db.put_many(DatabaseType::Annotation, std::slice::from_ref(&old)).unwrap();
        let pages: i64 = db.conn.query_row("PRAGMA page_count", [], |row| row.get(0)).unwrap();
        db.conn.query_row(&format!("PRAGMA max_page_count={}", pages + 2), [], |_| Ok(())).unwrap();
        let big = "x".repeat(200_000);
        let changes = [
            (DatabaseType::Annotation, "a".to_string(), Some(serde_json::json!({"_id": "a", "name": "despues"}))),
            (DatabaseType::Annotation, "b".to_string(), Some(serde_json::json!({"_id": "b", "name": big}))),
        ];
        let error = db.apply_changes(&changes).unwrap_err().to_string();
        // La interfaz reconoce este texto y lo reintenta (ver `recovery-writer.ts`).
        assert!(error.contains("full"), "{error}");
        assert_eq!(db.get(DatabaseType::Annotation, "a").unwrap(), Some(old));
        assert_eq!(db.count(DatabaseType::Annotation).unwrap(), 1);
        db.conn.query_row("PRAGMA max_page_count=1000000", [], |_| Ok(())).unwrap();
        db.apply_changes(&changes).unwrap();
        assert_eq!(db.count(DatabaseType::Annotation).unwrap(), 2);
    }

    #[test]
    fn un_proyecto_de_solo_lectura_avisa_al_escribir() {
        let folder = temp_dir();
        drop(DocumentStore::open_workspace(&folder).unwrap());
        let file = folder.join(DATABASES_FOLDER).join(DOCUMENTS_FILE);
        let protect = |on: bool| {
            let mut permissions = std::fs::metadata(&file).unwrap().permissions();
            permissions.set_readonly(on);
            std::fs::set_permissions(&file, permissions).unwrap();
        };
        protect(true);
        let result = DocumentStore::open_file(&file)
            .and_then(|mut db| db.put_many(DatabaseType::Annotation, &[serde_json::json!({"_id": "a"})]));
        protect(false);
        let error = result.unwrap_err().to_string();
        assert!(error.contains("readonly"), "{error}");
        let mut db = DocumentStore::open_file(&file).unwrap();
        db.put_many(DatabaseType::Annotation, &[serde_json::json!({"_id": "a"})]).unwrap();
    }

    #[test]
    fn lote_invalido_no_guarda_documentos_parciales() {
        let mut db = DocumentStore::open_in_memory().unwrap();
        let changes = [
            (
                DatabaseType::CodingCode,
                "c".into(),
                Some(json!({"_id":"c"})),
            ),
            (
                DatabaseType::CodingEvent,
                "e".into(),
                Some(json!({"_id":"otro"})),
            ),
        ];
        assert!(db.apply_changes(&changes).is_err());
        assert_eq!(db.count(DatabaseType::CodingCode).unwrap(), 0);
        assert_eq!(db.count(DatabaseType::CodingEvent).unwrap(), 0);
    }

    #[test]
    fn put_get_y_orden_de_insercion() {
        let mut store = DocumentStore::open_in_memory().unwrap();
        store
            .put_many(
                DatabaseType::Container,
                &[json!({"_id": "b", "n": 1}), json!({"_id": "a", "n": 2})],
            )
            .unwrap();
        // Actualizar "b" no lo mueve al final.
        store
            .put_many(DatabaseType::Container, &[json!({"_id": "b", "n": 3})])
            .unwrap();

        let all = store.get_all(DatabaseType::Container).unwrap();
        assert_eq!(
            all,
            vec![json!({"_id": "b", "n": 3}), json!({"_id": "a", "n": 2})]
        );
        assert_eq!(
            store.get(DatabaseType::Container, "a").unwrap(),
            Some(json!({"_id": "a", "n": 2}))
        );
        assert_eq!(store.get(DatabaseType::Timeline, "a").unwrap(), None);
    }

    #[test]
    fn put_descarta_rev_y_deleted_y_exige_id() {
        let mut store = DocumentStore::open_in_memory().unwrap();
        store
            .put_many(
                DatabaseType::Annotation,
                &[json!({"_id": "x", "_rev": "1-a", "_deleted": false, "k": 1})],
            )
            .unwrap();
        assert_eq!(
            store.get(DatabaseType::Annotation, "x").unwrap(),
            Some(json!({"_id": "x", "k": 1}))
        );
        assert!(matches!(
            store.put_many(DatabaseType::Annotation, &[json!({"k": 1})]),
            Err(DocumentsError::MissingId)
        ));
    }

    #[test]
    fn remove_many_remove_all_y_purge() {
        let mut store = DocumentStore::open_in_memory().unwrap();
        store
            .put_many(
                DatabaseType::CodingTag,
                &[
                    json!({"_id": "1"}),
                    json!({"_id": "2"}),
                    json!({"_id": "3"}),
                ],
            )
            .unwrap();
        store
            .put_many(DatabaseType::CodingCode, &[json!({"_id": "c"})])
            .unwrap();

        store
            .remove_many(DatabaseType::CodingTag, &["1".into(), "no-existe".into()])
            .unwrap();
        assert_eq!(store.count(DatabaseType::CodingTag).unwrap(), 2);
        store.remove_all(DatabaseType::CodingTag).unwrap();
        assert_eq!(store.count(DatabaseType::CodingTag).unwrap(), 0);
        assert_eq!(store.count(DatabaseType::CodingCode).unwrap(), 1);
        store.purge().unwrap();
        assert_eq!(store.count(DatabaseType::CodingCode).unwrap(), 0);
    }

    #[test]
    fn persiste_en_la_carpeta_del_workspace() {
        let folder = temp_dir();
        {
            let mut store = DocumentStore::open_workspace(&folder).unwrap();
            store
                .put_many(DatabaseType::Timeline, &[json!({"_id": "t"})])
                .unwrap();
        }
        assert!(folder.join("databases").join("documents.sqlite3").exists());
        let store = DocumentStore::open_workspace(&folder).unwrap();
        assert_eq!(store.count(DatabaseType::Timeline).unwrap(), 1);
    }

    #[test]
    fn repair_descarta_timelines_invalidos_y_corrige_padres() {
        let folder = temp_dir();
        {
            let mut store = DocumentStore::open_workspace(&folder).unwrap();
            store
                .put_many(
                    DatabaseType::Container,
                    &[
                        json!({"_id": "c1", "parentId": null}),
                        json!({"_id": "c2", "parentId": "fantasma"}),
                    ],
                )
                .unwrap();
            store
                .put_many(
                    DatabaseType::Timeline,
                    &[
                        json!({"_id": "ok", "parentId": "c1", "medias": [{}], "tags": []}),
                        json!({"_id": "huerfano", "parentId": "c9", "medias": [{}], "tags": []}),
                        json!({"_id": "sin-medias", "medias": [], "tags": []}),
                        json!({"_id": "sin-tags", "medias": [{}]}),
                    ],
                )
                .unwrap();
            // Documento corrupto escrito a mano.
            store
                .conn
                .execute(
                    "INSERT INTO documents VALUES ('annotation', 'roto', '{no json')",
                    [],
                )
                .unwrap();
            store
                .put_many(DatabaseType::Annotation, &[json!({"_id": "a1"})])
                .unwrap();
        }

        let mut progress = Vec::new();
        let suffix = repair_workspace(&folder, &mut |p| progress.push(p)).unwrap().map(|report| report.backup_suffix);
        assert_eq!(suffix.as_deref(), Some(""));
        assert_eq!(progress.last().copied(), Some(1.0));
        assert!(folder.join("databases/documents-backup.sqlite3").exists());

        let store = DocumentStore::open_workspace(&folder).unwrap();
        assert_eq!(
            store.get(DatabaseType::Container, "c2").unwrap().unwrap()["parentId"],
            Value::Null
        );
        let timelines: Vec<_> = store
            .get_all(DatabaseType::Timeline)
            .unwrap()
            .iter()
            .map(|t| t["_id"].clone())
            .collect();
        assert_eq!(timelines, vec![json!("ok"), json!("huerfano")]);
        assert_eq!(
            store
                .get(DatabaseType::Timeline, "huerfano")
                .unwrap()
                .unwrap()["parentId"],
            Value::Null
        );
        assert_eq!(
            store.get(DatabaseType::Timeline, "ok").unwrap().unwrap()["parentId"],
            json!("c1")
        );
        assert_eq!(store.count(DatabaseType::Annotation).unwrap(), 1);

        // Una segunda reparacion usa el siguiente nombre de backup. (En
        // Windows no se puede renombrar la base abierta: se cierra antes.)
        drop(store);
        let suffix = repair_workspace(&folder, &mut |_| {}).unwrap().map(|report| report.backup_suffix);
        assert_eq!(suffix.as_deref(), Some("-1"));
    }

    #[test]
    fn repair_sin_base_no_hace_nada() {
        let folder = temp_dir();
        assert_eq!(repair_workspace(&folder, &mut |_| {}).unwrap(), None);
    }

    #[test]
    fn restore_repair_backup_reemplaza_el_contenido() {
        let folder = temp_dir();
        {
            let mut store = DocumentStore::open_workspace(&folder).unwrap();
            store
                .put_many(DatabaseType::Container, &[json!({"_id": "original"})])
                .unwrap();
        }
        repair_workspace(&folder, &mut |_| {}).unwrap();
        {
            let mut store = DocumentStore::open_workspace(&folder).unwrap();
            store
                .put_many(DatabaseType::Container, &[json!({"_id": "nuevo"})])
                .unwrap();
        }

        assert!(restore_repair_backup(&folder, "", &mut |_| {}).unwrap());
        let store = DocumentStore::open_workspace(&folder).unwrap();
        let ids: Vec<_> = store
            .get_all(DatabaseType::Container)
            .unwrap()
            .iter()
            .map(|c| c["_id"].clone())
            .collect();
        assert_eq!(ids, vec![json!("original")]);
        assert!(!restore_repair_backup(&folder, "-7", &mut |_| {}).unwrap());
    }

    /// Un proyecto con 500 eventos y dos carpetas; el texto de una ya no es UTF-8.
    fn damaged_project() -> PathBuf {
        let folder = temp_dir();
        {
            let mut store = DocumentStore::open_workspace(&folder).unwrap();
            let events: Vec<Value> = (0..500).map(|i| json!({"_id": format!("coding-event|{i}")})).collect();
            store.put_many(DatabaseType::CodingEvent, &events).unwrap();
            store.put_many(DatabaseType::Container, &[json!({"_id": "a"}), json!({"_id": "b"})]).unwrap();
            store.conn.execute("UPDATE documents SET data = CAST(x'7bff22' AS TEXT) WHERE id = 'b'", []).unwrap();
        }
        folder
    }

    fn counts(folder: &Path) -> (usize, usize) {
        let store = DocumentStore::open_workspace(folder).unwrap();
        (store.count(DatabaseType::CodingEvent).unwrap(), store.count(DatabaseType::Container).unwrap())
    }

    #[test]
    fn un_documento_ilegible_no_vacia_el_proyecto_al_reparar_ni_al_restaurar() {
        let folder = damaged_project();
        let report = repair_workspace(&folder, &mut |_| {}).unwrap().unwrap();
        assert_eq!(report, RepairReport { backup_suffix: String::new(), discarded: 1 });
        assert_eq!(counts(&folder), (500, 1));
        assert!(restore_repair_backup(&folder, "", &mut |_| {}).unwrap());
        assert_eq!(counts(&folder), (500, 1));
        let left: Vec<String> = std::fs::read_dir(folder.join(DATABASES_FOLDER)).unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| name.contains("ando") || name.contains("reemplazada")).collect();
        assert!(left.is_empty(), "{left:?}");
    }

    #[test]
    fn si_la_reparacion_falla_el_proyecto_queda_como_estaba() {
        let folder = damaged_project();
        let dir = folder.join(DATABASES_FOLDER);
        // No se puede crear la base nueva: una carpeta ocupa su nombre.
        std::fs::create_dir(dir.join("documents-reparando.sqlite3")).unwrap();
        assert!(repair_workspace(&folder, &mut |_| {}).is_err());
        assert_eq!(counts(&folder), (500, 2));
        assert!(!dir.join("documents-backup.sqlite3").exists());
        std::fs::create_dir(dir.join("documents-restaurando.sqlite3")).unwrap();
        std::fs::copy(dir.join(DOCUMENTS_FILE), dir.join("documents-backup.sqlite3")).unwrap();
        assert!(restore_repair_backup(&folder, "", &mut |_| {}).is_err());
        assert_eq!(counts(&folder), (500, 2));
    }

    #[test]
    fn si_no_se_puede_cambiar_la_base_vuelve_la_anterior() {
        let folder = damaged_project();
        let dir = folder.join(DATABASES_FOLDER);
        // Falta la base nueva: la segunda parte del cambio falla.
        assert!(swap_database(&dir.join(DOCUMENTS_FILE), &dir.join("no-existe.sqlite3"), &dir.join("documents-backup.sqlite3")).is_err());
        assert_eq!(counts(&folder), (500, 2));
    }
}
