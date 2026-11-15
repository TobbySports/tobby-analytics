use shared_types::Point;

pub const INVALID_VALUE: f64 = -100.0;
pub const UNSET_VALUE: f64 = -200.0;
pub const TIME_TO_COLLECT_ON_PLAY_MS: u64 = 200;
pub const INVALID_POINT: Point = Point {
    x: INVALID_VALUE,
    y: INVALID_VALUE,
};
pub const DEFAULT_OFFSET: u32 = 10_000;
pub const IS_LITTLE_ENDIAN: bool = true;

/// Tipos primitivos del formato binario. A diferencia de la version JS, no
/// guardamos el nombre del metodo de lectura/escritura como string: el lector
/// hace `match` sobre la variante y el compilador elige la funcion correcta.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BinaryType {
    Bool,
    Int32,
    Int64,
    Float16,
    Float32,
    String8,
    ArrayInt32,
    Object,
}

impl BinaryType {
    pub const fn id(self) -> &'static str {
        match self {
            BinaryType::Bool => "bool",
            BinaryType::Int32 => "int32",
            BinaryType::Int64 => "int64",
            BinaryType::Float16 => "float16",
            BinaryType::Float32 => "float32",
            BinaryType::String8 => "string8",
            BinaryType::ArrayInt32 => "array_int32",
            BinaryType::Object => "object",
        }
    }

    /// Tamano en bytes de un elemento de este tipo.
    pub const fn size(self) -> usize {
        match self {
            BinaryType::Bool => 1,
            BinaryType::Int32 => 4,
            BinaryType::Int64 => 8,
            BinaryType::Float16 => 2,
            BinaryType::Float32 => 4,
            BinaryType::String8 => 1,
            BinaryType::ArrayInt32 => 4,
            BinaryType::Object => 1,
        }
    }
}
