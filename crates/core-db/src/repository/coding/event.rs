use crate::Db;
use rusqlite::{params, Connection, OptionalExtension, Row};
use shared_types::models::database::coding_event::CodingEvent;

pub(crate) fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS coding_events (
            id TEXT PRIMARY KEY,
            code_id TEXT NOT NULL,
            timeline_id TEXT NOT NULL,
            start_time_ms REAL NOT NULL,
            event_time_ms REAL NOT NULL,
            end_time_ms REAL NOT NULL,
            color TEXT NOT NULL,
            notes TEXT NOT NULL
        )",
        (),
    )?;
    Ok(())
}

fn row_to_event(row: &Row) -> rusqlite::Result<CodingEvent> {
    Ok(CodingEvent {
        id: row.get("id")?,
        code_id: row.get("code_id")?,
        timeline_id: row.get("timeline_id")?,
        start_time_ms: row.get("start_time_ms")?,
        event_time_ms: row.get("event_time_ms")?,
        end_time_ms: row.get("end_time_ms")?,
        color: row.get("color")?,
        notes: row.get("notes")?,
    })
}

impl Db {
    pub fn insert_coding_event(&self, e: &CodingEvent) -> rusqlite::Result<()> {
        self.conn().execute(
            "INSERT INTO coding_events (id, code_id, timeline_id, start_time_ms, event_time_ms, end_time_ms, color, notes)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![e.id, e.code_id, e.timeline_id, e.start_time_ms, e.event_time_ms, e.end_time_ms, e.color, e.notes],
        )?;
        Ok(())
    }

    pub fn get_coding_event(&self, id: &str) -> rusqlite::Result<Option<CodingEvent>> {
        self.conn()
            .query_row(
                "SELECT * FROM coding_events WHERE id = ?1",
                params![id],
                row_to_event,
            )
            .optional()
    }

    pub fn list_coding_events_by_timeline(
        &self,
        timeline_id: &str,
    ) -> rusqlite::Result<Vec<CodingEvent>> {
        let mut stmt = self
            .conn()
            .prepare("SELECT * FROM coding_events WHERE timeline_id = ?1 ORDER BY start_time_ms")?;
        let rows = stmt.query_map(params![timeline_id], row_to_event)?;
        rows.collect()
    }

    pub fn update_coding_event(&self, e: &CodingEvent) -> rusqlite::Result<()> {
        self.conn().execute(
            "UPDATE coding_events SET start_time_ms=?2, event_time_ms=?3, end_time_ms=?4, color=?5, notes=?6 WHERE id=?1",
            params![e.id, e.start_time_ms, e.event_time_ms, e.end_time_ms, e.color, e.notes],
        )?;
        Ok(())
    }

    pub fn delete_coding_event(&self, id: &str) -> rusqlite::Result<()> {
        self.conn()
            .execute("DELETE FROM coding_events WHERE id = ?1", params![id])?;
        Ok(())
    }
}
