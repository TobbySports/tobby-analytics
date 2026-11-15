/// Cabecera comun a todos nuestros archivos binarios (tracking, calibracion).
/// En la version JS de Metrica esto era un arreglo generico de {nombre, cantidad,
/// tipo} que un lector leia dinamicamente. En Rust no hace falta: un struct
/// tipado alcanza, y el compilador revisa que los campos esten bien usados.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BinaryHeader {
    /// Firma de 4 bytes del formato (ver constants::field_calibration::FOUR_CC
    /// y constants::tracking_data::FOUR_CC).
    pub four_cc: [u8; 4],
    pub version: u32,
    pub n_frames: i32,
    pub from_frame: i32,
}
