use crate::Db;
use rusqlite::{params, Connection, OptionalExtension, Row};
use shared_types::models::database::timeline::{Timeline, TimelineType};

pub(crate) fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS timelines (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            timeline_type TEXT NOT NULL,
            parent_id TEXT,
            media_id TEXT NOT NULL,
            name TEXT NOT NULL,
            color TEXT NOT NULL,
            notes TEXT NOT NULL,
            order_index INTEGER NOT NULL,
            tags TEXT NOT NULL,
            date_creation_ms REAL NOT NULL,
            date_update_ms REAL NOT NULL,
            is_visible INTEGER NOT NULL,
            is_locked INTEGER NOT NULL,
            length_ms REAL NOT NULL,
            start_ms REAL NOT NULL,
            end_ms REAL NOT NULL,
            start_offset_ms REAL NOT NULL,
            end_offset_ms REAL NOT NULL,
            fps REAL NOT NULL,
            width INTEGER NOT NULL,
            height INTEGER NOT NULL
        )",
        (),
    )?;
    Ok(())
}

fn row_to_timeline(row: &Row) -> rusqlite::Result<Timeline> {
    let tags_json: String = row.get("tags")?;
    let type_json: String = row.get("timeline_type")?;
    Ok(Timeline {
        id: row.get("id")?,
        workspace_id: row.get("workspace_id")?,
        timeline_type: serde_json::from_str(&type_json).unwrap_or(TimelineType::Video),
        parent_id: row.get("parent_id")?,
        media_id: row.get("media_id")?,
        name: row.get("name")?,
        color: row.get("color")?,
        notes: row.get("notes")?,
        order: row.get("order_index")?,
        tags: serde_json::from_str(&tags_json).unwrap_or_default(),
        date_creation_ms: row.get("date_creation_ms")?,
        date_update_ms: row.get("date_update_ms")?,
        visible: row.get("is_visible")?,
        lock: row.get("is_locked")?,
        length_ms: row.get("length_ms")?,
        start_ms: row.get("start_ms")?,
        end_ms: row.get("end_ms")?,
        start_offset_ms: row.get("start_offset_ms")?,
        end_offset_ms: row.get("end_offset_ms")?,
        fps: row.get("fps")?,
        width: row.get("width")?,
        height: row.get("height")?,
    })
}

impl Db {
    pub fn insert_timeline(&self, t: &Timeline) -> rusqlite::Result<()> {
        self.conn().execute(
            "INSERT INTO timelines (id, workspace_id, timeline_type, parent_id, media_id, name, color, notes, order_index, tags, date_creation_ms, date_update_ms, is_visible, is_locked, length_ms, start_ms, end_ms, start_offset_ms, end_offset_ms, fps, width, height)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22)",
            params![
                t.id, t.workspace_id, serde_json::to_string(&t.timeline_type).unwrap(), t.parent_id,
                t.media_id, t.name, t.color, t.notes, t.order, serde_json::to_string(&t.tags).unwrap(),
                t.date_creation_ms, t.date_update_ms, t.visible, t.lock,
                t.length_ms, t.start_ms, t.end_ms, t.start_offset_ms, t.end_offset_ms,
                t.fps, t.width, t.height,
            ],
        )?;
        Ok(())
    }

    pub fn get_timeline(&self, id: &str) -> rusqlite::Result<Option<Timeline>> {
        self.conn()
            .query_row(
                "SELECT * FROM timelines WHERE id = ?1",
                params![id],
                row_to_timeline,
            )
            .optional()
    }

    pub fn list_timelines_by_workspace(
        &self,
        workspace_id: &str,
    ) -> rusqlite::Result<Vec<Timeline>> {
        let mut stmt = self
            .conn()
            .prepare("SELECT * FROM timelines WHERE workspace_id = ?1 ORDER BY order_index")?;
        let rows = stmt.query_map(params![workspace_id], row_to_timeline)?;
        rows.collect()
    }

    pub fn update_timeline(&self, t: &Timeline) -> rusqlite::Result<()> {
        self.conn().execute(
            "UPDATE timelines SET parent_id=?2, name=?3, color=?4, notes=?5, order_index=?6, tags=?7, date_update_ms=?8, is_visible=?9, is_locked=?10, start_ms=?11, end_ms=?12, start_offset_ms=?13, end_offset_ms=?14 WHERE id=?1",
            params![
                t.id, t.parent_id, t.name, t.color, t.notes, t.order, serde_json::to_string(&t.tags).unwrap(),
                t.date_update_ms, t.visible, t.lock, t.start_ms, t.end_ms, t.start_offset_ms, t.end_offset_ms,
            ],
        )?;
        Ok(())
    }

    pub fn delete_timeline(&self, id: &str) -> rusqlite::Result<()> {
        self.conn()
            .execute("DELETE FROM timelines WHERE id = ?1", params![id])?;
        Ok(())
    }
}
