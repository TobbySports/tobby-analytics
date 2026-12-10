use crate::Db;
use rusqlite::{params, Connection, OptionalExtension, Row};
use shared_types::models::database::coding_code::Code;

pub(crate) fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS coding_codes (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            timeline_ids TEXT NOT NULL,
            name TEXT NOT NULL,
            order_index INTEGER NOT NULL,
            event_color TEXT NOT NULL,
            has_pre_time INTEGER NOT NULL,
            pre_time_ms REAL NOT NULL,
            has_post_time INTEGER NOT NULL,
            post_time_ms REAL NOT NULL,
            style TEXT NOT NULL
        )",
        (),
    )?;
    Ok(())
}

fn row_to_code(row: &Row) -> rusqlite::Result<Code> {
    let timeline_ids_json: String = row.get("timeline_ids")?;
    let style_json: String = row.get("style")?;
    Ok(Code {
        id: row.get("id")?,
        workspace_id: row.get("workspace_id")?,
        timeline_ids: serde_json::from_str(&timeline_ids_json).unwrap_or_default(),
        name: row.get("name")?,
        order: row.get("order_index")?,
        event_color: row.get("event_color")?,
        has_pre_time: row.get("has_pre_time")?,
        pre_time_ms: row.get("pre_time_ms")?,
        has_post_time: row.get("has_post_time")?,
        post_time_ms: row.get("post_time_ms")?,
        style: serde_json::from_str(&style_json).unwrap_or(serde_json::Value::Null),
    })
}

impl Db {
    pub fn insert_code(&self, c: &Code) -> rusqlite::Result<()> {
        self.conn().execute(
            "INSERT INTO coding_codes (id, workspace_id, timeline_ids, name, order_index, event_color, has_pre_time, pre_time_ms, has_post_time, post_time_ms, style)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
            params![
                c.id, c.workspace_id, serde_json::to_string(&c.timeline_ids).unwrap(), c.name, c.order,
                c.event_color, c.has_pre_time, c.pre_time_ms, c.has_post_time, c.post_time_ms,
                serde_json::to_string(&c.style).unwrap(),
            ],
        )?;
        Ok(())
    }

    pub fn get_code(&self, id: &str) -> rusqlite::Result<Option<Code>> {
        self.conn()
            .query_row(
                "SELECT * FROM coding_codes WHERE id = ?1",
                params![id],
                row_to_code,
            )
            .optional()
    }

    pub fn list_codes_by_workspace(&self, workspace_id: &str) -> rusqlite::Result<Vec<Code>> {
        let mut stmt = self
            .conn()
            .prepare("SELECT * FROM coding_codes WHERE workspace_id = ?1 ORDER BY order_index")?;
        let rows = stmt.query_map(params![workspace_id], row_to_code)?;
        rows.collect()
    }

    pub fn update_code(&self, c: &Code) -> rusqlite::Result<()> {
        self.conn().execute(
            "UPDATE coding_codes SET timeline_ids=?2, name=?3, order_index=?4, event_color=?5, has_pre_time=?6, pre_time_ms=?7, has_post_time=?8, post_time_ms=?9, style=?10 WHERE id=?1",
            params![
                c.id, serde_json::to_string(&c.timeline_ids).unwrap(), c.name, c.order, c.event_color,
                c.has_pre_time, c.pre_time_ms, c.has_post_time, c.post_time_ms, serde_json::to_string(&c.style).unwrap(),
            ],
        )?;
        Ok(())
    }

    pub fn delete_code(&self, id: &str) -> rusqlite::Result<()> {
        self.conn()
            .execute("DELETE FROM coding_codes WHERE id = ?1", params![id])?;
        Ok(())
    }
}
