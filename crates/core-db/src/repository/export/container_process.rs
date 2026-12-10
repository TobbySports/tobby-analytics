use crate::Db;
use rusqlite::{params, Connection, OptionalExtension, Row};
use shared_types::models::export::process::ExportContainerProcess;
use shared_types::models::export::status::ExportStatus;

pub(crate) fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS export_container_processes (
            id TEXT PRIMARY KEY,
            status TEXT NOT NULL,
            progress REAL NOT NULL,
            name TEXT NOT NULL,
            settings TEXT NOT NULL,
            container_ids TEXT NOT NULL
        )",
        (),
    )?;
    Ok(())
}

fn row_to_container_process(row: &Row) -> rusqlite::Result<ExportContainerProcess> {
    let status_json: String = row.get("status")?;
    let settings_json: String = row.get("settings")?;
    let ids_json: String = row.get("container_ids")?;
    Ok(ExportContainerProcess {
        id: row.get("id")?,
        status: serde_json::from_str(&status_json).unwrap_or(ExportStatus::Unknown),
        progress: row.get("progress")?,
        name: row.get("name")?,
        settings: serde_json::from_str(&settings_json).unwrap_or(serde_json::Value::Null),
        container_ids: serde_json::from_str(&ids_json).unwrap_or_default(),
    })
}

impl Db {
    pub fn insert_export_container_process(
        &self,
        p: &ExportContainerProcess,
    ) -> rusqlite::Result<()> {
        self.conn().execute(
            "INSERT INTO export_container_processes (id, status, progress, name, settings, container_ids) VALUES (?1,?2,?3,?4,?5,?6)",
            params![
                p.id, serde_json::to_string(&p.status).unwrap(), p.progress, p.name,
                serde_json::to_string(&p.settings).unwrap(), serde_json::to_string(&p.container_ids).unwrap(),
            ],
        )?;
        Ok(())
    }

    pub fn get_export_container_process(
        &self,
        id: &str,
    ) -> rusqlite::Result<Option<ExportContainerProcess>> {
        self.conn()
            .query_row(
                "SELECT * FROM export_container_processes WHERE id = ?1",
                params![id],
                row_to_container_process,
            )
            .optional()
    }

    pub fn update_export_container_process_progress(
        &self,
        id: &str,
        status: ExportStatus,
        progress: f64,
    ) -> rusqlite::Result<()> {
        self.conn().execute(
            "UPDATE export_container_processes SET status=?2, progress=?3 WHERE id=?1",
            params![id, serde_json::to_string(&status).unwrap(), progress],
        )?;
        Ok(())
    }

    pub fn delete_export_container_process(&self, id: &str) -> rusqlite::Result<()> {
        self.conn().execute(
            "DELETE FROM export_container_processes WHERE id = ?1",
            params![id],
        )?;
        Ok(())
    }
}
