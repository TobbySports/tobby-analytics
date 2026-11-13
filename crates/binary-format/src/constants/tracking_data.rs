/// Cabecera magica de los archivos de tracking.
pub const FOUR_CC: [u8; 4] = *b"TRK_";
/// Version del formato. Empieza en 1: es nuestro formato, no el de Metrica.
pub const VERSION: u32 = 1;
