use crate::Db;
use rusqlite::{params, Connection, OptionalExtension, Row};
use shared_types::models::database::coding_link::{CodingLink, CodingLinkType};

pub(crate) fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS coding_links (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            timeline_ids TEXT NOT NULL,
            source_id TEXT NOT NULL,
            destination_id TEXT NOT NULL,
            link_type TEXT NOT NULL,
            style TEXT NOT NULL
        )",
        (),
    )?;
    Ok(())
}

fn row_to_link(row: &Row) -> rusqlite::Result<CodingLink> {
    let timeline_ids_json: String = row.get("timeline_ids")?;
    let type_json: String = row.get("link_type")?;
    let style_json: String = row.get("style")?;
    Ok(CodingLink {
        id: row.get("id")?,
        workspace_id: row.get("workspace_id")?,
        timeline_ids: serde_json::from_str(&timeline_ids_json).unwrap_or_default(),
        source_id: row.get("source_id")?,
        destination_id: row.get("destination_id")?,
        link_type: serde_json::from_str(&type_json).unwrap_or(CodingLinkType::Absolute),
        style: serde_json::from_str(&style_json).unwrap_or(serde_json::Value::Null),
    })
}

impl Db {
    pub fn insert_coding_link(&self, l: &CodingLink) -> rusqlite::Result<()> {
        self.conn().execute(
            "INSERT INTO coding_links (id, workspace_id, timeline_ids, source_id, destination_id, link_type, style)
             VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![
                l.id, l.workspace_id, serde_json::to_string(&l.timeline_ids).unwrap(), l.source_id, l.destination_id,
                serde_json::to_string(&l.link_type).unwrap(), serde_json::to_string(&l.style).unwrap(),
            ],
        )?;
        Ok(())
    }

    pub fn get_coding_link(&self, id: &str) -> rusqlite::Result<Option<CodingLink>> {
        self.conn()
            .query_row(
                "SELECT * FROM coding_links WHERE id = ?1",
                params![id],
                row_to_link,
            )
            .optional()
    }

    pub fn list_coding_links_by_workspace(
        &self,
        workspace_id: &str,
    ) -> rusqlite::Result<Vec<CodingLink>> {
        let mut stmt = self
            .conn()
            .prepare("SELECT * FROM coding_links WHERE workspace_id = ?1")?;
        let rows = stmt.query_map(params![workspace_id], row_to_link)?;
        rows.collect()
    }

    pub fn update_coding_link(&self, l: &CodingLink) -> rusqlite::Result<()> {
        self.conn().execute(
            "UPDATE coding_links SET timeline_ids=?2, source_id=?3, destination_id=?4, link_type=?5, style=?6 WHERE id=?1",
            params![
                l.id, serde_json::to_string(&l.timeline_ids).unwrap(), l.source_id, l.destination_id,
                serde_json::to_string(&l.link_type).unwrap(), serde_json::to_string(&l.style).unwrap(),
            ],
        )?;
        Ok(())
    }

    pub fn delete_coding_link(&self, id: &str) -> rusqlite::Result<()> {
        self.conn()
            .execute("DELETE FROM coding_links WHERE id = ?1", params![id])?;
        Ok(())
    }
}
