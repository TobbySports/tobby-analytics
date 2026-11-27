use crate::Db;
use rusqlite::{params, Connection, OptionalExtension, Row};
use shared_types::models::database::coding_tag_group::CodingTagGroup;

pub(crate) fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS coding_tag_groups (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            timeline_ids TEXT NOT NULL,
            name TEXT NOT NULL,
            order_index INTEGER NOT NULL
        )",
        (),
    )?;
    Ok(())
}

fn row_to_tag_group(row: &Row) -> rusqlite::Result<CodingTagGroup> {
    let timeline_ids_json: String = row.get("timeline_ids")?;
    Ok(CodingTagGroup {
        id: row.get("id")?,
        workspace_id: row.get("workspace_id")?,
        timeline_ids: serde_json::from_str(&timeline_ids_json).unwrap_or_default(),
        name: row.get("name")?,
        order: row.get("order_index")?,
    })
}

impl Db {
    pub fn insert_tag_group(&self, g: &CodingTagGroup) -> rusqlite::Result<()> {
        self.conn().execute(
            "INSERT INTO coding_tag_groups (id, workspace_id, timeline_ids, name, order_index) VALUES (?1,?2,?3,?4,?5)",
            params![g.id, g.workspace_id, serde_json::to_string(&g.timeline_ids).unwrap(), g.name, g.order],
        )?;
        Ok(())
    }

    pub fn get_tag_group(&self, id: &str) -> rusqlite::Result<Option<CodingTagGroup>> {
        self.conn()
            .query_row(
                "SELECT * FROM coding_tag_groups WHERE id = ?1",
                params![id],
                row_to_tag_group,
            )
            .optional()
    }

    pub fn list_tag_groups_by_workspace(
        &self,
        workspace_id: &str,
    ) -> rusqlite::Result<Vec<CodingTagGroup>> {
        let mut stmt = self.conn().prepare(
            "SELECT * FROM coding_tag_groups WHERE workspace_id = ?1 ORDER BY order_index",
        )?;
        let rows = stmt.query_map(params![workspace_id], row_to_tag_group)?;
        rows.collect()
    }

    pub fn update_tag_group(&self, g: &CodingTagGroup) -> rusqlite::Result<()> {
        self.conn().execute(
            "UPDATE coding_tag_groups SET timeline_ids=?2, name=?3, order_index=?4 WHERE id=?1",
            params![
                g.id,
                serde_json::to_string(&g.timeline_ids).unwrap(),
                g.name,
                g.order
            ],
        )?;
        Ok(())
    }

    pub fn delete_tag_group(&self, id: &str) -> rusqlite::Result<()> {
        self.conn()
            .execute("DELETE FROM coding_tag_groups WHERE id = ?1", params![id])?;
        Ok(())
    }
}
