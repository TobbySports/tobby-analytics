use crate::Db;
use rusqlite::{params, Connection, OptionalExtension, Row};
use shared_types::models::export::process::ExportQueueItem;
use shared_types::models::export::status::{ExportElementType, ExportStatus};

pub(crate) fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS export_queue_items (
            id TEXT PRIMARY KEY,
            element_type TEXT NOT NULL,
            parent_id TEXT,
            order_index INTEGER NOT NULL,
            progress REAL NOT NULL,
            status TEXT NOT NULL,
            process_id TEXT
        )",
        (),
    )?;
    Ok(())
}

fn row_to_queue_item(row: &Row) -> rusqlite::Result<ExportQueueItem> {
    let element_type_json: String = row.get("element_type")?;
    let status_json: String = row.get("status")?;
    Ok(ExportQueueItem {
        id: row.get("id")?,
        element_type: serde_json::from_str(&element_type_json)
            .unwrap_or(ExportElementType::Timeline),
        parent_id: row.get("parent_id")?,
        order: row.get("order_index")?,
        progress: row.get("progress")?,
        status: serde_json::from_str(&status_json).unwrap_or(ExportStatus::Unknown),
        process_id: row.get("process_id")?,
    })
}

impl Db {
    pub fn insert_export_queue_item(&self, item: &ExportQueueItem) -> rusqlite::Result<()> {
        self.conn().execute(
            "INSERT INTO export_queue_items (id, element_type, parent_id, order_index, progress, status, process_id)
             VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![
                item.id, serde_json::to_string(&item.element_type).unwrap(), item.parent_id, item.order,
                item.progress, serde_json::to_string(&item.status).unwrap(), item.process_id,
            ],
        )?;
        Ok(())
    }

    pub fn get_export_queue_item(&self, id: &str) -> rusqlite::Result<Option<ExportQueueItem>> {
        self.conn()
            .query_row(
                "SELECT * FROM export_queue_items WHERE id = ?1",
                params![id],
                row_to_queue_item,
            )
            .optional()
    }

    pub fn list_export_queue_items_by_process(
        &self,
        process_id: &str,
    ) -> rusqlite::Result<Vec<ExportQueueItem>> {
        let mut stmt = self.conn().prepare(
            "SELECT * FROM export_queue_items WHERE process_id = ?1 ORDER BY order_index",
        )?;
        let rows = stmt.query_map(params![process_id], row_to_queue_item)?;
        rows.collect()
    }

    pub fn update_export_queue_item_progress(
        &self,
        id: &str,
        status: ExportStatus,
        progress: f64,
    ) -> rusqlite::Result<()> {
        self.conn().execute(
            "UPDATE export_queue_items SET status=?2, progress=?3 WHERE id=?1",
            params![id, serde_json::to_string(&status).unwrap(), progress],
        )?;
        Ok(())
    }

    pub fn delete_export_queue_item(&self, id: &str) -> rusqlite::Result<()> {
        self.conn()
            .execute("DELETE FROM export_queue_items WHERE id = ?1", params![id])?;
        Ok(())
    }
}
