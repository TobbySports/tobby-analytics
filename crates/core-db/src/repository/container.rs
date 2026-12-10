use crate::Db;
use rusqlite::{params, Connection, OptionalExtension, Row};
use shared_types::models::database::container::Container;

pub(crate) fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS containers (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            parent_id TEXT,
            name TEXT NOT NULL,
            color TEXT NOT NULL,
            notes TEXT NOT NULL,
            order_index INTEGER NOT NULL,
            tags TEXT NOT NULL,
            date_creation_ms REAL NOT NULL,
            date_update_ms REAL NOT NULL,
            is_visible INTEGER NOT NULL,
            is_locked INTEGER NOT NULL,
            is_expanded INTEGER NOT NULL
        )",
        (),
    )?;
    Ok(())
}

fn row_to_container(row: &Row) -> rusqlite::Result<Container> {
    let tags_json: String = row.get("tags")?;
    Ok(Container {
        id: row.get("id")?,
        workspace_id: row.get("workspace_id")?,
        parent_id: row.get("parent_id")?,
        name: row.get("name")?,
        color: row.get("color")?,
        notes: row.get("notes")?,
        order: row.get("order_index")?,
        tags: serde_json::from_str(&tags_json).unwrap_or_default(),
        date_creation_ms: row.get("date_creation_ms")?,
        date_update_ms: row.get("date_update_ms")?,
        visible: row.get("is_visible")?,
        lock: row.get("is_locked")?,
        expanded: row.get("is_expanded")?,
    })
}

impl Db {
    pub fn insert_container(&self, c: &Container) -> rusqlite::Result<()> {
        self.conn().execute(
            "INSERT INTO containers (id, workspace_id, parent_id, name, color, notes, order_index, tags, date_creation_ms, date_update_ms, is_visible, is_locked, is_expanded)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
            params![
                c.id, c.workspace_id, c.parent_id, c.name, c.color, c.notes, c.order,
                serde_json::to_string(&c.tags).unwrap(), c.date_creation_ms, c.date_update_ms,
                c.visible, c.lock, c.expanded,
            ],
        )?;
        Ok(())
    }

    pub fn get_container(&self, id: &str) -> rusqlite::Result<Option<Container>> {
        self.conn()
            .query_row(
                "SELECT * FROM containers WHERE id = ?1",
                params![id],
                row_to_container,
            )
            .optional()
    }

    pub fn list_containers_by_workspace(
        &self,
        workspace_id: &str,
    ) -> rusqlite::Result<Vec<Container>> {
        let mut stmt = self
            .conn()
            .prepare("SELECT * FROM containers WHERE workspace_id = ?1 ORDER BY order_index")?;
        let rows = stmt.query_map(params![workspace_id], row_to_container)?;
        rows.collect()
    }

    pub fn update_container(&self, c: &Container) -> rusqlite::Result<()> {
        self.conn().execute(
            "UPDATE containers SET parent_id=?2, name=?3, color=?4, notes=?5, order_index=?6, tags=?7, date_update_ms=?8, is_visible=?9, is_locked=?10, is_expanded=?11 WHERE id=?1",
            params![
                c.id, c.parent_id, c.name, c.color, c.notes, c.order,
                serde_json::to_string(&c.tags).unwrap(), c.date_update_ms, c.visible, c.lock, c.expanded,
            ],
        )?;
        Ok(())
    }

    pub fn delete_container(&self, id: &str) -> rusqlite::Result<()> {
        self.conn()
            .execute("DELETE FROM containers WHERE id = ?1", params![id])?;
        Ok(())
    }
}
