use crate::Db;
use rusqlite::{params, Connection, OptionalExtension, Row};
use shared_types::models::database::coding_tag::{CodingTagInsertionMode, Tag};

pub(crate) fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS coding_tags (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            timeline_ids TEXT NOT NULL,
            name TEXT NOT NULL,
            insertion_mode TEXT NOT NULL,
            style TEXT NOT NULL
        )",
        (),
    )?;
    Ok(())
}

fn row_to_tag(row: &Row) -> rusqlite::Result<Tag> {
    let timeline_ids_json: String = row.get("timeline_ids")?;
    let mode_json: String = row.get("insertion_mode")?;
    let style_json: String = row.get("style")?;
    Ok(Tag {
        id: row.get("id")?,
        workspace_id: row.get("workspace_id")?,
        timeline_ids: serde_json::from_str(&timeline_ids_json).unwrap_or_default(),
        name: row.get("name")?,
        insertion_mode: serde_json::from_str(&mode_json).unwrap_or(CodingTagInsertionMode::Always),
        style: serde_json::from_str(&style_json).unwrap_or(serde_json::Value::Null),
    })
}

impl Db {
    pub fn insert_tag(&self, t: &Tag) -> rusqlite::Result<()> {
        self.conn().execute(
            "INSERT INTO coding_tags (id, workspace_id, timeline_ids, name, insertion_mode, style) VALUES (?1,?2,?3,?4,?5,?6)",
            params![
                t.id, t.workspace_id, serde_json::to_string(&t.timeline_ids).unwrap(), t.name,
                serde_json::to_string(&t.insertion_mode).unwrap(), serde_json::to_string(&t.style).unwrap(),
            ],
        )?;
        Ok(())
    }

    pub fn get_tag(&self, id: &str) -> rusqlite::Result<Option<Tag>> {
        self.conn()
            .query_row(
                "SELECT * FROM coding_tags WHERE id = ?1",
                params![id],
                row_to_tag,
            )
            .optional()
    }

    pub fn list_tags_by_workspace(&self, workspace_id: &str) -> rusqlite::Result<Vec<Tag>> {
        let mut stmt = self
            .conn()
            .prepare("SELECT * FROM coding_tags WHERE workspace_id = ?1")?;
        let rows = stmt.query_map(params![workspace_id], row_to_tag)?;
        rows.collect()
    }

    pub fn update_tag(&self, t: &Tag) -> rusqlite::Result<()> {
        self.conn().execute(
            "UPDATE coding_tags SET timeline_ids=?2, name=?3, insertion_mode=?4, style=?5 WHERE id=?1",
            params![
                t.id, serde_json::to_string(&t.timeline_ids).unwrap(), t.name,
                serde_json::to_string(&t.insertion_mode).unwrap(), serde_json::to_string(&t.style).unwrap(),
            ],
        )?;
        Ok(())
    }

    pub fn delete_tag(&self, id: &str) -> rusqlite::Result<()> {
        self.conn()
            .execute("DELETE FROM coding_tags WHERE id = ?1", params![id])?;
        Ok(())
    }
}
