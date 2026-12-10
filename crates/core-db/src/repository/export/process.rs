use crate::Db;
use rusqlite::{params, Connection, OptionalExtension, Row};
use shared_types::models::export::process::{ExportProcess, ExportProcessKind};
use shared_types::models::export::status::{ExportElementType, ExportStatus};

pub(crate) fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS export_processes (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            element_type TEXT NOT NULL,
            status TEXT NOT NULL,
            progress REAL NOT NULL,
            name TEXT NOT NULL,
            length_ms REAL NOT NULL,
            has_watermark INTEGER NOT NULL,
            settings TEXT NOT NULL,
            timeline_ids TEXT NOT NULL,
            output_path TEXT
        )",
        (),
    )?;
    Ok(())
}

fn row_to_process(row: &Row) -> rusqlite::Result<ExportProcess> {
    let kind_json: String = row.get("kind")?;
    let element_type_json: String = row.get("element_type")?;
    let status_json: String = row.get("status")?;
    let settings_json: String = row.get("settings")?;
    let timeline_ids_json: String = row.get("timeline_ids")?;
    Ok(ExportProcess {
        id: row.get("id")?,
        kind: serde_json::from_str(&kind_json).unwrap_or(ExportProcessKind::Video),
        element_type: serde_json::from_str(&element_type_json)
            .unwrap_or(ExportElementType::VideoProcess),
        status: serde_json::from_str(&status_json).unwrap_or(ExportStatus::Unknown),
        progress: row.get("progress")?,
        name: row.get("name")?,
        length_ms: row.get("length_ms")?,
        has_watermark: row.get("has_watermark")?,
        settings: serde_json::from_str(&settings_json).unwrap_or(serde_json::Value::Null),
        timeline_ids: serde_json::from_str(&timeline_ids_json).unwrap_or_default(),
        output_path: row.get("output_path")?,
    })
}

impl Db {
    pub fn insert_export_process(&self, p: &ExportProcess) -> rusqlite::Result<()> {
        self.conn().execute(
            "INSERT INTO export_processes (id, kind, element_type, status, progress, name, length_ms, has_watermark, settings, timeline_ids, output_path)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
            params![
                p.id, serde_json::to_string(&p.kind).unwrap(), serde_json::to_string(&p.element_type).unwrap(),
                serde_json::to_string(&p.status).unwrap(), p.progress, p.name, p.length_ms, p.has_watermark,
                serde_json::to_string(&p.settings).unwrap(), serde_json::to_string(&p.timeline_ids).unwrap(), p.output_path,
            ],
        )?;
        Ok(())
    }

    pub fn get_export_process(&self, id: &str) -> rusqlite::Result<Option<ExportProcess>> {
        self.conn()
            .query_row(
                "SELECT * FROM export_processes WHERE id = ?1",
                params![id],
                row_to_process,
            )
            .optional()
    }

    /// Lo que normalmente cambia mientras un export esta corriendo: estado, avance, y a donde quedo el archivo.
    pub fn update_export_process_progress(
        &self,
        id: &str,
        status: ExportStatus,
        progress: f64,
        output_path: Option<&str>,
    ) -> rusqlite::Result<()> {
        self.conn().execute(
            "UPDATE export_processes SET status=?2, progress=?3, output_path=?4 WHERE id=?1",
            params![
                id,
                serde_json::to_string(&status).unwrap(),
                progress,
                output_path
            ],
        )?;
        Ok(())
    }

    pub fn delete_export_process(&self, id: &str) -> rusqlite::Result<()> {
        self.conn()
            .execute("DELETE FROM export_processes WHERE id = ?1", params![id])?;
        Ok(())
    }
}
