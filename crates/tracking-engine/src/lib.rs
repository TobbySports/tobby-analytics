//! Motor de vision por computadora de Tobby.
//!
//! La calibracion mantiene separados los espacios de video, entrada del modelo
//! y cancha en metros. Las etapas de inferencia y OpenCV se conectaran a este
//! contrato, evitando que cada consumidor aplique su propia normalizacion.

pub mod calibration;
pub mod constants;
pub mod pacing;
pub mod player_tracking;
