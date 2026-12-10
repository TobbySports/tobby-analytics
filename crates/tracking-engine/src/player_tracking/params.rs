//! Parametros del seguimiento. Los tiempos van en segundos (no dependen de los
//! fps). Valores elegidos con el prototipo de Python sobre clips de camara
//! tactica y de TV (`Pruebas detectores Tobby/seguimiento/rastreador.py`).

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TrackingParams {
    /// Detecciones seguras: entran en la primera pasada y pueden crear tracks.
    pub high_confidence: f64,
    /// Detecciones dudosas (entre esta y la segura): solo continuan tracks.
    pub low_confidence: f64,
    /// Confianza minima para que nazca un track.
    pub new_track_confidence: f64,
    /// Afinidad minima (movimiento x apariencia) en la primera pasada.
    pub high_affinity: f64,
    /// IoU minimo en la pasada de detecciones dudosas.
    pub low_iou: f64,
    /// IoU minimo para continuar un track tentativo.
    pub tentative_iou: f64,
    /// Peso de la apariencia frente al movimiento (0-1).
    pub appearance_weight: f64,
    /// Parecido de color minimo para emparejar.
    pub minimum_similarity: f64,
    /// Tiempo seguido que necesita un track para confirmarse.
    pub confirm_seconds: f64,
    /// Tiempo sin ver a un jugador antes de cerrar su track.
    pub lost_seconds: f64,
    /// Diferencia de color entre cuadros que marca un corte de plano.
    pub scene_cut_threshold: f64,
    /// Ruido del filtro de Kalman, relativo al alto de la caja.
    pub kalman_position_weight: f64,
    pub kalman_velocity_weight: f64,
    /// IoU con otra caja a partir del cual no se actualiza la firma (oclusion).
    pub occlusion_iou: f64,
    /// Memoria de la firma de color (mezcla exponencial).
    pub appearance_memory: f32,
    /// Hueco maximo para unir fragmentos del mismo jugador.
    pub link_seconds: f64,
    /// Parecido de color minimo para unir fragmentos.
    pub link_similarity: f64,
    /// Velocidad maxima en altos de jugador por segundo (unos 8 m/s).
    pub max_speed_heights: f64,
    /// Tolerancia fija de la distancia, en altos de jugador.
    pub link_margin_heights: f64,
    /// Velocidad (altos de jugador por segundo, ya descontado el ruido de las cajas) a
    /// partir de la cual un paso del mismo track es imposible y el track se corta ahí: lo
    /// mas probable es que el numero haya pasado a otra persona. 7 ≈ 12,6 m/s para 1,8 m.
    pub max_jump_heights: f64,
    /// Fuera los tracks con menos tiempo visto que esto.
    pub minimum_track_seconds: f64,
    /// Huecos de hasta este tiempo se rellenan.
    pub interpolate_seconds: f64,
    /// Ventana del suavizado.
    pub smooth_seconds: f64,
    /// Distancia de color (relativa a la separacion entre equipos) para «otro».
    pub other_distance: f64,
    /// Piso de esa distancia (Hellinger).
    pub other_distance_minimum: f64,
    /// Jugadores minimos en una toma para agrupar sus equipos aparte.
    pub min_players_per_shot: usize,
    /// Un jugador lejos de los equipos solo es «otro» si ademas la diferencia
    /// entre su parecido a uno y a otro equipo es menor que esto...
    pub other_margin: f64,
    /// ...o si esta mas lejos que esto del equipo mas parecido (porteros, tribuna).
    pub other_distance_maximum: f64,
    /// Fraccion de cuadros marcados como arbitro para que el track lo sea.
    pub referee_vote: f64,
    /// Margen de afinidad bajo el cual una union se marca para revisar.
    pub review_margin: f64,
}

impl Default for TrackingParams {
    fn default() -> Self {
        Self {
            high_confidence: 0.5,
            low_confidence: 0.2,
            new_track_confidence: 0.6,
            high_affinity: 0.3,
            low_iou: 0.3,
            tentative_iou: 0.3,
            appearance_weight: 0.5,
            minimum_similarity: 0.35,
            confirm_seconds: 0.12,
            lost_seconds: 1.0,
            scene_cut_threshold: 30.0,
            kalman_position_weight: 1.0 / 20.0,
            kalman_velocity_weight: 1.0 / 160.0,
            occlusion_iou: 0.05,
            appearance_memory: 0.9,
            link_seconds: 10.0,
            link_similarity: 0.55,
            max_speed_heights: 4.5,
            link_margin_heights: 1.5,
            max_jump_heights: 7.0,
            minimum_track_seconds: 1.0,
            interpolate_seconds: 1.0,
            smooth_seconds: 0.44,
            other_distance: 0.55,
            other_distance_minimum: 0.35,
            min_players_per_shot: 6,
            other_margin: 0.2,
            other_distance_maximum: 0.6,
            referee_vote: 0.5,
            review_margin: 0.1,
        }
    }
}

impl TrackingParams {
    /// Segundos a cuadros (al menos 1).
    pub fn frames(&self, seconds: f64, fps: f64) -> usize {
        ((seconds * fps).round() as usize).max(1)
    }
}
