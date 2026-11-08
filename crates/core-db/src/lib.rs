use rusqlite::Connection;
use shared_types::TrackingEvent;

pub struct Db {
    conn: Connection,
}

impl Db {
    pub fn open(path: &str) -> rusqlite::Result<Self> {
        let conn = Connection::open(path)?;
        conn.execute(
            "CREATE TABLE IF NOT EXISTS events (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                value REAL,
                timestamp_ms INTEGER NOT NULL,
                metadata TEXT NOT NULL
            )",
            (),
        )?;
        Ok(Self { conn })
    }

    pub fn insert_event(&self, event: &TrackingEvent) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO events (id, name, value, timestamp_ms, metadata) VALUES (?1, ?2, ?3, ?4, ?5)",
            (
                &event.id,
                &event.name,
                &event.value,
                &event.timestamp_ms,
                &event.metadata.to_string(),
            ),
        )?;
        Ok(())
    }
}
