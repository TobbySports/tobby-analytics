// Nota de nombre: "static" es palabra reservada en Rust, por eso el archivo
// y las funciones se llaman "static_element" en vez de "static" (mismo
// criterio que ya se uso en core-db/src/factories/coding/static_element.rs).
use crate::Db;
use rusqlite::{params, Connection, OptionalExtension, Row};
use shared_types::models::database::coding_static::CodingStatic;

pub(crate) fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS coding_statics (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            timeline_ids TEXT NOT NULL,
            name TEXT NOT NULL,
            style TEXT NOT NULL
        )",
        (),
    )?;
    Ok(())
}

fn row_to_static(row: &Row) -> rusqlite::Result<CodingStatic> {
    let timeline_ids_json: String = row.get("timeline_ids")?;
    let style_json: String = row.get("style")?;
    Ok(CodingStatic {
        id: row.get("id")?,
        workspace_id: row.get("workspace_id")?,
        timeline_ids: serde_json::from_str(&timeline_ids_json).unwrap_or_default(),
        name: row.get("name")?,
        style: serde_json::from_str(&style_json).unwrap_or(serde_json::Value::Null),
    })
}

impl Db {
    pub fn insert_static_element(&self, s: &CodingStatic) -> rusqlite::Result<()> {
        self.conn().execute(
            "INSERT INTO coding_statics (id, workspace_id, timeline_ids, name, style) VALUES (?1,?2,?3,?4,?5)",
            params![s.id, s.workspace_id, serde_json::to_string(&s.timeline_ids).unwrap(), s.name, serde_json::to_string(&s.style).unwrap()],
        )?;
        Ok(())
    }

    pub fn get_static_element(&self, id: &str) -> rusqlite::Result<Option<CodingStatic>> {
        self.conn()
            .query_row(
                "SELECT * FROM coding_statics WHERE id = ?1",
                params![id],
                row_to_static,
            )
            .optional()
    }

    pub fn list_static_elements_by_workspace(
        &self,
        workspace_id: &str,
    ) -> rusqlite::Result<Vec<CodingStatic>> {
        let mut stmt = self
            .conn()
            .prepare("SELECT * FROM coding_statics WHERE workspace_id = ?1")?;
        let rows = stmt.query_map(params![workspace_id], row_to_static)?;
        rows.collect()
    }

    pub fn update_static_element(&self, s: &CodingStatic) -> rusqlite::Result<()> {
        self.conn().execute(
            "UPDATE coding_statics SET timeline_ids=?2, name=?3, style=?4 WHERE id=?1",
            params![
                s.id,
                serde_json::to_string(&s.timeline_ids).unwrap(),
                s.name,
                serde_json::to_string(&s.style).unwrap()
            ],
        )?;
        Ok(())
    }

    pub fn delete_static_element(&self, id: &str) -> rusqlite::Result<()> {
        self.conn()
            .execute("DELETE FROM coding_statics WHERE id = ?1", params![id])?;
        Ok(())
    }
}
