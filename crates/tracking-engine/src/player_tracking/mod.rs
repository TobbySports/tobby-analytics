//! Seguimiento de jugadores por deteccion, por tramos y offline.
//!
//! Entrada (`TrackingInput`): por cada cuadro del tramo (a fps constantes) las
//! detecciones del detector de Tobby con su firma de color, el movimiento de
//! camara respecto del cuadro anterior y la diferencia de color (cortes).
//! Salida (`TrackSet`): un track por jugador con su caja en cada cuadro, su rol
//! (equipo 1, equipo 2, arbitro u otro) y los cuadros a revisar.
//!
//! Etapas: [`online`] (Kalman + tres pasadas de asociacion) y [`offline`]
//! (union de fragmentos, limpieza y equipos). Sin calibracion: trabaja en
//! pixeles y compensa la camara con el movimiento por cuadro; las posiciones
//! en metros se agregan despues con la calibracion de cancha.

pub mod appearance;
pub mod assignment;
pub mod camera;
pub mod detector;
pub mod follow;
pub mod follow_run;
pub mod geometry;
pub mod kalman;
pub mod offline;
pub mod online;
pub mod params;
pub mod segment;
pub mod video;

use serde::{Deserialize, Serialize};

pub use appearance::{estimate_grass, torso_signature, GrassColor, RgbImage, Signature, SIGNATURE_LEN};
pub use geometry::{BoxPx, CameraMotion};
pub use offline::Role;
pub use params::TrackingParams;

use online::{FrameDetection, OnlineTracker};

/// Version del formato de `TrackSet`.
pub const TRACK_SET_VERSION: u32 = 1;

/// Hasta cuánto tiempo seguido se rellena un hueco sin nadie a quien seguir (línea recta en la cancha).
const BRIDGE_ALONE_SECONDS: f64 = 2.5;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InputDetection {
    pub bbox: BoxPx,
    pub confidence: f64,
    /// Probabilidad (0-1) de que sea arbitro segun el detector.
    pub referee: f64,
    /// Histograma de color del torso (`SIGNATURE_LEN` valores, suma 1 o todo 0).
    pub signature: Vec<f32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InputFrame {
    pub detections: Vec<InputDetection>,
    /// Movimiento de camara del cuadro anterior a este.
    #[serde(default)]
    pub camera: CameraMotion,
    /// Diferencia de color con el cuadro anterior (corte de plano si supera el umbral).
    #[serde(default)]
    pub scene_change: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackingInput {
    pub fps: f64,
    pub width: u32,
    pub height: u32,
    /// Cuadro del video donde empieza el tramo (a estos fps).
    #[serde(default)]
    pub first_frame: u64,
    pub frames: Vec<InputFrame>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TrackRole {
    Team0,
    Team1,
    Referee,
    Other,
}

impl From<Role> for TrackRole {
    fn from(r: Role) -> Self {
        match r {
            Role::Team0 => TrackRole::Team0,
            Role::Team1 => TrackRole::Team1,
            Role::Referee => TrackRole::Referee,
            Role::Other => TrackRole::Other,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackFrame {
    /// Cuadro dentro del tramo (0 = `first_frame`).
    pub frame: u32,
    pub bbox: BoxPx,
    /// Relleno entre dos observaciones (el jugador no se vio en este cuadro).
    pub interpolated: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerTrack {
    /// 1..N en orden de aparicion.
    pub id: u32,
    pub role: TrackRole,
    pub frames: Vec<TrackFrame>,
    /// Cuadros donde empieza una union dudosa: conviene que el usuario la confirme.
    pub review: Vec<u32>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackingStats {
    pub frames: usize,
    pub confident_detections: usize,
    pub fragments: usize,
    pub links: usize,
    pub doubtful_links: usize,
    pub tracks: usize,
    pub scene_cuts: usize,
    /// Fraccion de detecciones seguras que terminaron dentro de un track.
    pub confident_in_tracks: f64,
    pub team0: usize,
    pub team1: usize,
    pub referees: usize,
    pub others: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackSet {
    pub version: u32,
    pub fps: f64,
    pub width: u32,
    pub height: u32,
    pub first_frame: u64,
    pub params: TrackingParams,
    pub tracks: Vec<PlayerTrack>,
    pub stats: TrackingStats,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TrackingError {
    InvalidFps,
    InvalidSignatureLength { frame: usize, length: usize },
}

impl std::fmt::Display for TrackingError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TrackingError::InvalidFps => write!(f, "los fps del tramo deben ser mayores que 0"),
            TrackingError::InvalidSignatureLength { frame, length } => {
                write!(f, "firma de color con {length} valores en el cuadro {frame} (se esperaban {SIGNATURE_LEN})")
            }
        }
    }
}

impl std::error::Error for TrackingError {}

/// Sigue a todos los jugadores del tramo.
pub fn track_players(input: &TrackingInput, params: &TrackingParams) -> Result<TrackSet, TrackingError> {
    if !(input.fps > 0.0) {
        return Err(TrackingError::InvalidFps);
    }
    let fps = input.fps;
    let mut tracker = OnlineTracker::new(params.clone(), fps);
    let mut confident = 0usize;
    for (t, frame) in input.frames.iter().enumerate() {
        let mut dets = Vec::with_capacity(frame.detections.len());
        for d in &frame.detections {
            let signature: Signature = d
                .signature
                .as_slice()
                .try_into()
                .map_err(|_| TrackingError::InvalidSignatureLength { frame: t, length: d.signature.len() })?;
            if d.confidence >= params.high_confidence {
                confident += 1;
            }
            dets.push(FrameDetection { bbox: d.bbox, confidence: d.confidence, referee: d.referee, signature });
        }
        tracker.step(t, &dets, &frame.camera, frame.scene_change);
    }
    let fragments = tracker.finish();
    let n_fragments = fragments.len();
    let cameras: Vec<CameraMotion> = input.frames.iter().map(|f| f.camera).collect();
    let changes: Vec<f64> = input.frames.iter().map(|f| f.scene_change).collect();
    let (linked, links) = offline::link_fragments(fragments, &cameras, &changes, fps, params);
    let cumulative = geometry::accumulate(&cameras);

    let mut kept = Vec::new();
    for track in &linked {
        if let Some(clean) = offline::clean_track(track, &cumulative, fps, params) {
            kept.push((track, clean));
        }
    }
    // Huecos de jugadores tapados por un compañero (sigue a quien lo tapa) o solos (hasta
    // `BRIDGE_ALONE_SECONDS` en linea recta en la cancha).
    let mut cleans: Vec<Vec<offline::CleanFrame>> = kept.iter_mut().map(|(_, c)| std::mem::take(c)).collect();
    if std::env::var("TOBBY_SIN_PUENTE").is_err() {
        offline::bridge_occlusions(&mut cleans, params.frames(params.link_seconds, fps), params.frames(BRIDGE_ALONE_SECONDS, fps), &cumulative);
    }
    for ((_, c), filled) in kept.iter_mut().zip(cleans) {
        *c = filled;
    }
    // Orden de aparicion para numerar 1..N.
    kept.sort_by_key(|(t, _)| (t.first_frame(), t.id));
    let refs: Vec<&online::Tracklet> = kept.iter().map(|(t, _)| *t).collect();
    let cuts: Vec<usize> = (0..changes.len()).filter(|&t| changes[t] >= params.scene_cut_threshold).collect();
    let roles = offline::assign_roles(&refs, params, &cuts);

    let mut stats = TrackingStats {
        frames: input.frames.len(),
        confident_detections: confident,
        fragments: n_fragments,
        links: links.len(),
        doubtful_links: links.iter().filter(|l| l.doubtful).count(),
        tracks: kept.len(),
        scene_cuts: changes.iter().filter(|&&c| c >= params.scene_cut_threshold).count(),
        ..Default::default()
    };
    let mut covered = 0usize;
    let mut tracks = Vec::with_capacity(kept.len());
    for (k, ((track, clean), role)) in kept.iter().zip(roles.iter()).enumerate() {
        covered += track.observations.values().filter(|o| o.confidence >= params.high_confidence).count();
        match role {
            Role::Team0 => stats.team0 += 1,
            Role::Team1 => stats.team1 += 1,
            Role::Referee => stats.referees += 1,
            Role::Other => stats.others += 1,
        }
        tracks.push(PlayerTrack {
            id: k as u32 + 1,
            role: (*role).into(),
            frames: clean.iter().map(|c| TrackFrame { frame: c.frame as u32, bbox: c.bbox, interpolated: c.interpolated }).collect(),
            // Uniones dudosas y saltos imposibles (posible cambio de persona): a revisar.
            review: {
                let mut review: Vec<u32> = track.review.iter().chain(offline::suspicious_jumps(track.observations.iter().map(|(&t, o)| (t, o.bbox)), &cumulative).iter()).map(|&f| f as u32).collect();
                review.sort_unstable();
                review.dedup();
                review
            },
        });
    }
    stats.confident_in_tracks = covered as f64 / confident.max(1) as f64;
    Ok(TrackSet {
        version: TRACK_SET_VERSION,
        fps,
        width: input.width,
        height: input.height,
        first_frame: input.first_frame,
        params: params.clone(),
        tracks,
        stats,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn firma(bin: usize) -> Vec<f32> {
        let mut s = vec![0.0; SIGNATURE_LEN];
        s[bin] = 1.0;
        s
    }

    /// Dos jugadores que se cruzan (rojo hacia la derecha, azul hacia la
    /// izquierda) con la camara paneando; el rojo desaparece 10 cuadros.
    fn escena() -> TrackingInput {
        let mut frames = Vec::new();
        for t in 0..75usize {
            let pan = 2.0 * t as f64; // la camara se mueve 2 px por cuadro hacia la derecha
            let mut detections = Vec::new();
            let rojo_x = 100.0 + 4.0 * t as f64 - pan;
            let azul_x = 500.0 - 4.0 * t as f64 - pan;
            if !(30..40).contains(&t) {
                detections.push(InputDetection { bbox: BoxPx { x1: rojo_x, y1: 200.0, x2: rojo_x + 20.0, y2: 260.0 }, confidence: 0.9, referee: 0.0, signature: firma(1) });
            }
            detections.push(InputDetection { bbox: BoxPx { x1: azul_x, y1: 205.0, x2: azul_x + 20.0, y2: 265.0 }, confidence: 0.9, referee: 0.0, signature: firma(34) });
            frames.push(InputFrame { detections, camera: CameraMotion { m: [1.0, 0.0, -2.0, 0.0, 1.0, 0.0] }, scene_change: 0.0 });
        }
        TrackingInput { fps: 25.0, width: 1280, height: 720, first_frame: 0, frames }
    }

    #[test]
    fn sigue_a_dos_jugadores_que_se_cruzan_y_rellena_el_hueco() {
        let set = track_players(&escena(), &TrackingParams::default()).unwrap();
        assert_eq!(set.tracks.len(), 2, "tracks: {:?}", set.stats);
        for track in &set.tracks {
            assert_eq!(track.frames.len(), 75, "el track {} no cubre todo el tramo", track.id);
        }
        // El rojo no se vio en 30..40: quedan interpolados.
        let rojo = set.tracks.iter().find(|t| t.frames[0].bbox.x1 < 200.0).unwrap();
        assert!(rojo.frames[35].interpolated);
        // Y la caja interpolada sigue el movimiento real (4 px/cuadro menos 2 del paneo).
        let esperado = 100.0 + 2.0 * 35.0;
        assert!((rojo.frames[35].bbox.x1 - esperado).abs() < 3.0, "x1 {}", rojo.frames[35].bbox.x1);
        // Colores distintos: un equipo cada uno.
        assert_ne!(set.tracks[0].role, set.tracks[1].role);
    }

    #[test]
    fn un_corte_de_plano_parte_los_tracks() {
        let mut input = escena();
        input.frames[50].scene_change = 100.0;
        let set = track_players(&input, &TrackingParams::default()).unwrap();
        assert_eq!(set.stats.scene_cuts, 1);
        assert!(set.tracks.len() >= 3);
        assert!(set.tracks.iter().all(|t| t.frames.iter().all(|f| f.frame < 50) || t.frames.iter().all(|f| f.frame >= 50)));
    }

    #[test]
    fn rechaza_firmas_mal_dimensionadas() {
        let mut input = escena();
        input.frames[3].detections[0].signature = vec![1.0; 3];
        assert!(matches!(track_players(&input, &TrackingParams::default()), Err(TrackingError::InvalidSignatureLength { frame: 3, .. })));
    }
}
