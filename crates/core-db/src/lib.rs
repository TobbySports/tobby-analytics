use rusqlite::Connection;
use shared_types::TrackingEvent;

pub mod documents;
pub mod factories;
pub mod local_storage;
pub mod repository;
pub mod workspace;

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

        repository::container::init_schema(&conn)?;
        repository::timeline::init_schema(&conn)?;
        repository::media::init_schema(&conn)?;
        repository::coding::code::init_schema(&conn)?;
        repository::coding::event::init_schema(&conn)?;
        repository::coding::tag::init_schema(&conn)?;
        repository::coding::tag_group::init_schema(&conn)?;
        repository::coding::link::init_schema(&conn)?;
        repository::coding::static_element::init_schema(&conn)?;
        repository::export::process::init_schema(&conn)?;
        repository::export::container_process::init_schema(&conn)?;
        repository::export::queue_item::init_schema(&conn)?;

        Ok(Self { conn })
    }

    /// Acceso a la conexion para los modulos de repository/ (uno por dominio,
    /// ver repository.rs). Privado al crate: nadie fuera de core-db debe tocar
    /// SQLite directo, todo pasa por las funciones insert_x/get_x/etc.
    pub(crate) fn conn(&self) -> &Connection {
        &self.conn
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
