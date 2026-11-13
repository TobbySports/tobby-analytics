use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Que tipo de dato es cada registro que guarda core-db.
/// OJO: no cambiar el orden ni los valores de uno que ya exista, porque
/// quedarian datos viejos guardados con un valor que ya no significa lo mismo.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum DatabaseType {
    Container,
    Timeline,
    Annotation,
    CodingCode,
    CodingEvent,
    CodingTag,
    CodingTagGroup,
    CodingImport,
    CodingStatic,
    CodingLink,
}

impl DatabaseType {
    /// Nombre de la tabla/coleccion en plural, para usar en consultas.
    pub fn table_name(self) -> &'static str {
        match self {
            DatabaseType::Container => "containers",
            DatabaseType::Timeline => "timelines",
            DatabaseType::Annotation => "annotations",
            DatabaseType::CodingCode => "coding_codes",
            DatabaseType::CodingEvent => "coding_events",
            DatabaseType::CodingTag => "coding_tags",
            DatabaseType::CodingTagGroup => "coding_tag_groups",
            DatabaseType::CodingImport => "coding_imports",
            DatabaseType::CodingStatic => "coding_statics",
            DatabaseType::CodingLink => "coding_links",
        }
    }
}
