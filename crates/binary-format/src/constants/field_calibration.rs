/// Cabecera magica de los archivos de calibracion de cancha.
pub const FOUR_CC: [u8; 4] = *b"CAL_";
/// Version del formato. Empieza en 1: es nuestro formato, no el de Metrica.
pub const VERSION: u32 = 1;
