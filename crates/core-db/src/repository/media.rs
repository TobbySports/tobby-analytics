use crate::Db;
use rusqlite::{params, Connection, OptionalExtension, Row};
use shared_types::models::database::media::Media;
use shared_types::models::database::media_type::MediaType;

pub(crate) fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS media (
            id TEXT PRIMARY KEY,
            timeline_id TEXT NOT NULL,
            workspace_id TEXT NOT NULL,
            name TEXT NOT NULL,
            media_type TEXT NOT NULL,
            file_path TEXT NOT NULL,
            length_ms REAL NOT NULL,
            frames INTEGER NOT NULL,
            fps REAL NOT NULL,
            width INTEGER NOT NULL,
            height INTEGER NOT NULL,
            rotation INTEGER NOT NULL,
            date_update_ms REAL NOT NULL
        )",
        (),
    )?;
    Ok(())
}

fn row_to_media(row: &Row) -> rusqlite::Result<Media> {
    let type_json: String = row.get("media_type")?;
    Ok(Media {
        id: row.get("id")?,
        timeline_id: row.get("timeline_id")?,
        workspace_id: row.get("workspace_id")?,
        name: row.get("name")?,
        media_type: serde_json::from_str(&type_json).unwrap_or(MediaType::Video),
        file_path: row.get("file_path")?,
        length_ms: row.get("length_ms")?,
        frames: row.get("frames")?,
        fps: row.get("fps")?,
        width: row.get("width")?,
        height: row.get("height")?,
        rotation: row.get("rotation")?,
        date_update_ms: row.get("date_update_ms")?,
    })
}

impl Db {
    pub fn insert_media(&self, m: &Media) -> rusqlite::Result<()> {
        self.conn().execute(
            "INSERT INTO media (id, timeline_id, workspace_id, name, media_type, file_path, length_ms, frames, fps, width, height, rotation, date_update_ms)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
            params![
                m.id, m.timeline_id, m.workspace_id, m.name, serde_json::to_string(&m.media_type).unwrap(),
                m.file_path, m.length_ms, m.frames, m.fps, m.width, m.height, m.rotation, m.date_update_ms,
            ],
        )?;
        Ok(())
    }

    pub fn get_media(&self, id: &str) -> rusqlite::Result<Option<Media>> {
        self.conn()
            .query_row(
                "SELECT * FROM media WHERE id = ?1",
                params![id],
                row_to_media,
            )
            .optional()
    }

    pub fn get_media_by_timeline(&self, timeline_id: &str) -> rusqlite::Result<Option<Media>> {
        self.conn()
            .query_row(
                "SELECT * FROM media WHERE timeline_id = ?1",
                params![timeline_id],
                row_to_media,
            )
            .optional()
    }

    pub fn update_media(&self, m: &Media) -> rusqlite::Result<()> {
        self.conn().execute(
            "UPDATE media SET name=?2, file_path=?3, length_ms=?4, frames=?5, fps=?6, width=?7, height=?8, rotation=?9, date_update_ms=?10 WHERE id=?1",
            params![m.id, m.name, m.file_path, m.length_ms, m.frames, m.fps, m.width, m.height, m.rotation, m.date_update_ms],
        )?;
        Ok(())
    }

    pub fn delete_media(&self, id: &str) -> rusqlite::Result<()> {
        self.conn()
            .execute("DELETE FROM media WHERE id = ?1", params![id])?;
        Ok(())
    }
}
