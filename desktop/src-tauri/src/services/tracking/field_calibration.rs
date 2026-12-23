//! Calibracion automatica de cancha por tramo, con progreso y cancelacion.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use shared_types::models::field_calibration::{
    CalibrationFrame, CalibrationFrameState, CalibrationSource, FootballLandmark,
};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tracking_engine::calibration::{
    CalibrationDevice, CalibrationPolicy, Correspondence, DecodedLandmark, FieldDetector,
    FootballFieldGeometry, Homography, ImageSize, Lens, LensFrame, LineSample, PropagationInput,
    PropagationPolicy, RansacConfig, RefinementSource, VideoPointPixels,
    align_camera_projection_to_homography, calibrate_landmarks, calibrate_with_fallback,
    camera_from_homography, estimate_homography_ransac, find_line_samples, homography_without_lens,
    measure_alignment, propagate_frame, refine_with_lens, small_v2_manifest,
    smooth_projected_homographies, undistort_samples, w18_manifest,
};
use tracking_engine::player_tracking::RgbImage;
use tracking_engine::player_tracking::camera::{CameraEstimator, FrameMotion};
use tracking_engine::player_tracking::geometry::CameraMotion;
use tracking_engine::player_tracking::video::{FrameReader, probe_size};

use super::automated_tracking::{find_file, runtime_ready};
use crate::services::ffmpeg;

pub const EVENT: &str = "field-calibration";
const SMALL_MODEL_FILE: &str = "cancha-small-v2-384.onnx";
const W18_MODEL_FILE: &str = "cancha-w18-512.onnx";
const DEFAULT_FPS: f64 = 12.5;
// Cada cuanto se vuelve a calibrar con el modelo. Entre anclas el flujo optico
// deriva unos 0,4 m por segundo en un paneo real (PSG-Barcelona, 2026-11-29):
// con 10 s llegaba a 2,3 m de mediana; con 2 s queda dentro de la meta.
const DEFAULT_DETECTION_INTERVAL_MS: f64 = 2_000.0;
/// Un plano que termina (corte o fin del tramo) no tiene una ancla siguiente que corrija la
/// deriva. Si su ultimo cuadro quedo a mas de esto de la ultima ancla, tambien se mide.
const TAIL_ANCHOR_MS: f64 = 400.0;
/// Cada cuanto se compara la cancha con las lineas blancas del video.
const ALIGNMENT_INTERVAL_MS: f64 = 400.0;
const MOTION_WORK_HEIGHT: usize = 360;
const CACHE_VERSION: u32 = 4;
const FILE_VERSION: u32 = 2;
const CACHE_CHECKPOINT_FRAMES: usize = 50;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldCalibrationRequest {
    pub id: String,
    pub video_path: String,
    pub start_ms: f64,
    pub end_ms: f64,
    pub fps: Option<f64>,
    pub detection_interval_ms: Option<f64>,
    pub field_length_m: f64,
    pub field_width_m: f64,
    pub output_path: String,
    #[serde(default)]
    pub force: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum FieldCalibrationStatus {
    Running,
    Finished,
    Canceled,
    Error,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldCalibrationEvent {
    pub id: String,
    pub status: FieldCalibrationStatus,
    pub progress: f64,
    pub message: Option<String>,
    pub output_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldCalibrationFile {
    pub version: u32,
    pub video_path: String,
    pub start_ms: f64,
    pub end_ms: f64,
    pub fps: f64,
    pub video_width: u32,
    pub video_height: u32,
    #[serde(default)]
    pub video_bytes: u64,
    #[serde(default)]
    pub video_modified_ms: u128,
    pub field_length_m: f64,
    pub field_width_m: f64,
    pub proposal_model: String,
    pub refinement_model: String,
    #[serde(default)]
    pub device: String,
    #[serde(default)]
    pub resumed_frames: usize,
    pub seconds: f64,
    pub confirmed_anchors: usize,
    pub candidate_frames: usize,
    pub propagated_frames: usize,
    pub gaps: usize,
    /// Separacion entre la cancha calibrada y las lineas blancas que se ven.
    #[serde(default)]
    pub alignment: Vec<AlignmentCheck>,
    /// Curvatura de la lente (ver `Lens`). Si no es 0, las homografias llevan a la imagen
    /// de una camara perfecta y hay que curvar el resultado para ponerlo sobre el video.
    #[serde(default)]
    pub lens_curvature: f64,
    pub frames: Vec<CalibrationFrame>,
}

impl FieldCalibrationFile {
    fn lens(&self) -> Result<Lens, String> {
        let video =
            ImageSize::new(self.video_width, self.video_height).map_err(|error| error.to_string())?;
        Ok(Lens::new(self.lens_curvature, video))
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AlignmentCheck {
    pub timestamp_ms: u32,
    /// Separacion media de las lineas a la vista (m).
    pub mean_m: f64,
    /// La linea que peor encaja (m).
    pub worst_line_m: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct CalibrationCacheKey {
    video_path: String,
    video_bytes: u64,
    video_modified_ms: u128,
    start_ms: f64,
    end_ms: f64,
    fps: f64,
    video_width: u32,
    video_height: u32,
    field_length_m: f64,
    field_width_m: f64,
    proposal_model: String,
    refinement_model: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CachedMotion {
    matrix: [f64; 6],
    scene_change: f64,
    reliable: bool,
}

impl From<FrameMotion> for CachedMotion {
    fn from(value: FrameMotion) -> Self {
        Self {
            matrix: value.camera.m,
            scene_change: value.scene_change,
            reliable: value.reliable,
        }
    }
}

impl From<CachedMotion> for FrameMotion {
    fn from(value: CachedMotion) -> Self {
        Self {
            camera: CameraMotion { m: value.matrix },
            scene_change: value.scene_change,
            reliable: value.reliable,
        }
    }
}

/// Primera linea de la cache parcial (formato de lineas: ver `persist_cache`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CacheHeader {
    version: u32,
    key: CalibrationCacheKey,
}

/// Cuadros `start..` agregados en un punto de control.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CacheChunk {
    start: usize,
    frame_slots: Vec<Option<CalibrationFrame>>,
    motions: Vec<CachedMotion>,
    timestamps: Vec<u32>,
    scene_ids: Vec<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FieldCalibrationCache {
    version: u32,
    key: CalibrationCacheKey,
    frame_slots: Vec<Option<CalibrationFrame>>,
    motions: Vec<CachedMotion>,
    timestamps: Vec<u32>,
    scene_ids: Vec<u32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualLandmarkInput {
    pub landmark: FootballLandmark,
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualCalibrationRequest {
    pub output_path: String,
    pub frame_index: u32,
    pub timestamp_ms: u32,
    pub scene_id: u32,
    pub points: Vec<ManualLandmarkInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImproveCalibrationRequest {
    pub output_path: String,
    pub video_path: String,
    pub frame_index: u32,
    pub timestamp_ms: u32,
    pub scene_id: u32,
}

#[derive(Default)]
pub struct FieldCalibrationJobs {
    jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// Ultimo aviso de cada calibracion de esta sesion de la app. Permite que la
    /// ventana, si se recarga, retome el progreso y la cancelacion de un trabajo
    /// que sigue corriendo aqui.
    last: Mutex<HashMap<String, FieldCalibrationEvent>>,
}

fn validate_request(request: &FieldCalibrationRequest) -> Result<(), String> {
    if request.id.trim().is_empty() || request.output_path.trim().is_empty() {
        return Err("faltan el identificador o la ruta de salida".into());
    }
    if !request.start_ms.is_finite()
        || !request.end_ms.is_finite()
        || request.start_ms < 0.0
        || request.end_ms <= request.start_ms
    {
        return Err("el tramo de calibracion no es valido".into());
    }
    FootballFieldGeometry::new(request.field_length_m, request.field_width_m)
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn emit<R: Runtime>(
    app: &AppHandle<R>,
    request: &FieldCalibrationRequest,
    status: FieldCalibrationStatus,
    progress: f64,
    message: Option<String>,
) {
    let event = FieldCalibrationEvent {
        id: request.id.clone(),
        status,
        progress,
        message,
        output_path: request.output_path.clone(),
    };
    if let Some(jobs) = app.try_state::<Arc<FieldCalibrationJobs>>() {
        if let Ok(mut last) = jobs.last.lock() {
            last.insert(event.id.clone(), event.clone());
        }
    }
    let _ = app.emit(EVENT, event);
}

enum Outcome {
    Finished(String),
    Canceled,
}

fn model_path(env: &str, file: &str) -> Result<PathBuf, String> {
    find_file(env, file).ok_or_else(|| format!("no se encontro el modelo {file}"))
}

fn device_name(device: CalibrationDevice) -> String {
    match device {
        CalibrationDevice::Cpu => "CPU".into(),
        CalibrationDevice::DirectMl(index) => format!("DirectML GPU {index}"),
    }
}

fn open_detector(
    path: &Path,
    manifest: tracking_engine::calibration::CalibrationModelManifest,
) -> Result<(FieldDetector, Vec<String>), String> {
    let mut failures = Vec::new();
    for device in [
        CalibrationDevice::DirectMl(0),
        CalibrationDevice::DirectMl(1),
        CalibrationDevice::Cpu,
    ] {
        match FieldDetector::new(path, manifest.clone(), device) {
            Ok(detector) => return Ok((detector, failures)),
            Err(error) => failures.push(format!("{}: {error}", device_name(device))),
        }
    }
    Err(format!(
        "no se pudo abrir el modelo: {}",
        failures.join("; ")
    ))
}

/// Camara 3D de cada cuadro a partir de su homografia (alineada si ya tenia una).
fn finish_cameras(
    frames: &mut [CalibrationFrame],
    geometry: &FootballFieldGeometry,
    video_size: ImageSize,
) {
    for frame in frames {
        let Some(homography) = frame.field_to_video_homography else {
            frame.camera = None;
            continue;
        };
        frame.camera = frame
            .camera
            .map(|camera| align_camera_projection_to_homography(camera, homography))
            .or_else(|| {
                let confidence = frame
                    .quality
                    .as_ref()
                    .map_or(0.5, |quality| quality.inlier_ratio);
                camera_from_homography(homography, video_size, geometry.dimensions(), confidence)
            });
    }
}

const MOTION_VERSION: u32 = 1;

/// Movimiento de camara, tiempo y escena de cada cuadro de una calibracion terminada
/// (archivo `<salida>.motion.json`). Unos pocos MB en un partido completo.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MotionSidecar {
    version: u32,
    video_bytes: u64,
    video_modified_ms: u128,
    maximum_chain: usize,
    motions: Vec<CachedMotion>,
    timestamps: Vec<u32>,
    scene_ids: Vec<u32>,
}

fn motion_path(output: &Path) -> PathBuf {
    let mut name = output.as_os_str().to_owned();
    name.push(".motion.json");
    PathBuf::from(name)
}

fn persist_motions(output: &Path, sidecar: &MotionSidecar) -> Result<(), String> {
    let file = std::fs::File::create(motion_path(output)).map_err(|error| error.to_string())?;
    serde_json::to_writer(std::io::BufWriter::new(file), sidecar).map_err(|error| error.to_string())
}

/// Los movimientos guardados, si siguen correspondiendo al mismo archivo de video.
fn read_motions(output: &Path, video_path: &Path) -> Option<MotionSidecar> {
    let file = std::fs::File::open(motion_path(output)).ok()?;
    let sidecar: MotionSidecar = serde_json::from_reader(std::io::BufReader::new(file)).ok()?;
    let metadata = std::fs::metadata(video_path).ok()?;
    let lengths_match = sidecar.motions.len() == sidecar.timestamps.len()
        && sidecar.timestamps.len() == sidecar.scene_ids.len();
    (sidecar.version == MOTION_VERSION
        && lengths_match
        && sidecar.video_bytes == metadata.len()
        && sidecar.video_modified_ms == modified_millis(&metadata))
    .then_some(sidecar)
}

/// Rehace la calibracion solo entre las anclas confirmadas vecinas de `frame_index`
/// (dentro de su escena), con las mismas etapas que la calibracion completa:
/// propagacion hacia adelante, relleno hacia atras, reparto de la correccion entre
/// anclas, suavizado y camara. Devuelve el tramo rehecho (primer y ultimo cuadro).
fn repropagate_around(
    file: &mut FieldCalibrationFile,
    sidecar: &MotionSidecar,
    frame_index: usize,
) -> Result<(usize, usize), String> {
    let total = sidecar.motions.len();
    if frame_index >= total {
        return Err("el cuadro esta fuera de los movimientos guardados".into());
    }
    let geometry = FootballFieldGeometry::new(file.field_length_m, file.field_width_m)
        .map_err(|error| error.to_string())?;
    let video_size =
        ImageSize::new(file.video_width, file.video_height).map_err(|error| error.to_string())?;
    let policy = PropagationPolicy::default();
    let all_motions: Vec<FrameMotion> = sidecar
        .motions
        .iter()
        .copied()
        .map(FrameMotion::from)
        .collect();
    let scene = sidecar.scene_ids[frame_index];
    let is_anchor = |frame: &CalibrationFrame| frame.state == CalibrationFrameState::Confirmed;
    let anchors: HashMap<usize, CalibrationFrame> = file
        .frames
        .iter()
        .filter(|frame| is_anchor(frame))
        .map(|frame| (frame.frame_index as usize, frame.clone()))
        .collect();
    if !anchors.contains_key(&frame_index) {
        return Err("el cuadro corregido no es un ancla confirmada".into());
    }
    // Tramo: desde el ancla anterior hasta la siguiente (o el borde de la escena).
    let mut low = frame_index;
    while low > 0 && sidecar.scene_ids[low - 1] == scene {
        low -= 1;
        if anchors.contains_key(&low) {
            break;
        }
    }
    let mut high = frame_index;
    while high + 1 < total && sidecar.scene_ids[high + 1] == scene {
        high += 1;
        if anchors.contains_key(&high) {
            break;
        }
    }
    // Solo las anclas quedan; lo demas del tramo se vuelve a calcular.
    let mut slots: Vec<Option<CalibrationFrame>> = (low..=high)
        .map(|index| anchors.get(&index).cloned())
        .collect();
    let motions = &all_motions[low..=high];
    let timestamps = &sidecar.timestamps[low..=high];
    let scene_ids = &sidecar.scene_ids[low..=high];
    let mut previous: Option<CalibrationFrame> = None;
    let mut since_anchor = sidecar.maximum_chain;
    for offset in 0..slots.len() {
        if let Some(anchor) = slots[offset].as_ref() {
            previous = Some(anchor.clone());
            since_anchor = 0;
            continue;
        }
        let propagated = previous
            .as_ref()
            .filter(|_| since_anchor < sidecar.maximum_chain)
            .and_then(|source| {
                propagate_frame(
                    source,
                    PropagationInput {
                        previous_to_current: motions[offset].camera,
                        scene_change: motions[offset].scene_change,
                        motion_reliable: motions[offset].reliable,
                    },
                    (low + offset) as u32,
                    timestamps[offset],
                    scene_ids[offset],
                    policy,
                )
                .ok()
            });
        match propagated {
            Some(mut frame) => {
                frame.observations.clear();
                previous = Some(frame.clone());
                since_anchor += 1;
                slots[offset] = Some(frame);
            }
            None => {
                previous = None;
                since_anchor = sidecar.maximum_chain;
            }
        }
    }
    fill_backward(
        &mut slots,
        motions,
        timestamps,
        scene_ids,
        policy,
        sidecar.maximum_chain,
    );
    reconcile_anchor_transitions(
        &mut slots, motions, timestamps, scene_ids, &geometry, video_size, policy,
    );
    let mut rebuilt: Vec<CalibrationFrame> = slots
        .into_iter()
        .enumerate()
        .filter_map(|(offset, frame)| {
            frame.map(|mut frame| {
                // Las etapas trabajan con indices relativos al tramo.
                frame.frame_index = (low + offset) as u32;
                frame
            })
        })
        .collect();
    smooth_projected_homographies(&mut rebuilt, &geometry, video_size, 2);
    finish_cameras(&mut rebuilt, &geometry, video_size);
    file.frames
        .retain(|frame| !(low..=high).contains(&(frame.frame_index as usize)));
    file.frames.extend(rebuilt);
    file.frames.sort_by_key(|frame| frame.frame_index);
    // Sin decodificar el video no se puede volver a comparar: mejor sin dato que uno viejo.
    let (from, to) = (timestamps[0], timestamps[timestamps.len() - 1]);
    file.alignment
        .retain(|check| !(from..=to).contains(&check.timestamp_ms));
    refresh_counts(file);
    Ok((low, high))
}

/// Propaga una correccion manual o una mejora W18 solo entre sus anclas vecinas.
/// Si no hay movimientos guardados (calibraciones anteriores), falla con
/// `sin-movimientos` y el frontend recalibra el clip entero como antes.
#[tauri::command(async)]
pub fn field_calibration_repropagate(output_path: String, frame_index: u32) -> Result<(), String> {
    let path = Path::new(&output_path);
    let mut file = read_existing(path)?.ok_or("primero debe existir una calibracion del clip")?;
    let sidecar = read_motions(path, Path::new(&file.video_path)).ok_or("sin-movimientos")?;
    repropagate_around(&mut file, &sidecar, frame_index as usize)?;
    persist(path, &file)
}

/// Cuadros a esperar antes de volver a buscar la cancha tras `streak` fallos
/// seguidos: los 3 primeros, enseguida; despues cada 5; luego cada ~1 s. Los
/// cuadros saltados los completa la pasada hacia atras desde la siguiente ancla.
fn lost_retry_gap(streak: usize, fps: f64) -> usize {
    match streak {
        0..=2 => 1,
        3..=5 => 5,
        _ => (fps.round() as usize).max(5),
    }
}

/// W18 abierto bajo demanda (ver `RefinementSource`). Si no se puede abrir, la
/// calibración sigue solo con el modelo chico en vez de fallar entera.
struct LazyRefinement {
    path: PathBuf,
    manifest: tracking_engine::calibration::CalibrationModelManifest,
    detector: Option<FieldDetector>,
    failed: Option<String>,
}

impl LazyRefinement {
    fn new(
        path: PathBuf,
        manifest: tracking_engine::calibration::CalibrationModelManifest,
    ) -> Self {
        Self {
            path,
            manifest,
            detector: None,
            failed: None,
        }
    }

    fn device(&self) -> Option<CalibrationDevice> {
        self.detector.as_ref().map(|detector| detector.device)
    }
}

impl RefinementSource for LazyRefinement {
    fn refinement(&mut self) -> Result<&mut FieldDetector, String> {
        if self.detector.is_none() {
            if let Some(error) = &self.failed {
                return Err(error.clone());
            }
            match open_detector(&self.path, self.manifest.clone()) {
                Ok((detector, failures)) => {
                    if !failures.is_empty() {
                        log::warn!("calibracion de campo (W18): {}", failures.join(" | "));
                    }
                    self.detector = Some(detector);
                }
                Err(error) => {
                    log::warn!(
                        "calibracion de campo: sin W18, sigue solo el modelo chico: {error}"
                    );
                    self.failed = Some(error.clone());
                    return Err(error);
                }
            }
        }
        Ok(self.detector.as_mut().expect("abierto arriba"))
    }
}

fn cache_path(output: &Path) -> PathBuf {
    let name = output
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("calibracion");
    output.with_file_name(format!("{name}.cache.json"))
}

fn modified_millis(metadata: &std::fs::Metadata) -> u128 {
    metadata
        .modified()
        .ok()
        .and_then(|value| value.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |value| value.as_millis())
}

fn calibration_key(
    request: &FieldCalibrationRequest,
    video: &Path,
    fps: f64,
    width: usize,
    height: usize,
    proposal_model: &str,
    refinement_model: &str,
) -> Result<CalibrationCacheKey, String> {
    let metadata = std::fs::metadata(video).map_err(|error| error.to_string())?;
    Ok(CalibrationCacheKey {
        video_path: request.video_path.clone(),
        video_bytes: metadata.len(),
        video_modified_ms: modified_millis(&metadata),
        start_ms: request.start_ms,
        end_ms: request.end_ms,
        fps,
        video_width: width as u32,
        video_height: height as u32,
        field_length_m: request.field_length_m,
        field_width_m: request.field_width_m,
        proposal_model: proposal_model.into(),
        refinement_model: refinement_model.into(),
    })
}

fn read_cache(path: &Path, key: &CalibrationCacheKey) -> Option<FieldCalibrationCache> {
    use std::io::BufRead;
    let mut lines = std::io::BufReader::new(std::fs::File::open(path).ok()?).lines();
    let header: CacheHeader = serde_json::from_str(&lines.next()?.ok()?).ok()?;
    if header.version != CACHE_VERSION || header.key != *key {
        return None;
    }
    let mut cache = FieldCalibrationCache {
        version: header.version,
        key: header.key,
        frame_slots: Vec::new(),
        motions: Vec::new(),
        timestamps: Vec::new(),
        scene_ids: Vec::new(),
    };
    for line in lines {
        // Una linea cortada (corte de luz a mitad de un punto de control) o fuera de
        // orden termina la lectura: se reanuda desde el ultimo bloque completo.
        let Ok(line) = line else { break };
        let Ok(chunk) = serde_json::from_str::<CacheChunk>(&line) else {
            break;
        };
        let complete = chunk.start == cache.frame_slots.len()
            && chunk.frame_slots.len() == chunk.motions.len()
            && chunk.motions.len() == chunk.timestamps.len()
            && chunk.timestamps.len() == chunk.scene_ids.len();
        if !complete {
            break;
        }
        cache.frame_slots.extend(chunk.frame_slots);
        cache.motions.extend(chunk.motions);
        cache.timestamps.extend(chunk.timestamps);
        cache.scene_ids.extend(chunk.scene_ids);
    }
    Some(cache)
}

/// Agrega a la cache parcial los cuadros desde `*written` (o la empieza de cero con
/// su encabezado si `*written == 0`). Antes se reescribia entera en cada punto de
/// control: en un partido completo eran ~1350 reescrituras de un JSON creciente.
fn persist_cache(
    path: &Path,
    key: &CalibrationCacheKey,
    frame_slots: &[Option<CalibrationFrame>],
    motions: &[FrameMotion],
    timestamps: &[u32],
    scene_ids: &[u32],
    written: &mut usize,
) -> Result<(), String> {
    use std::io::Write;
    let start = (*written).min(frame_slots.len());
    if start == frame_slots.len() && start > 0 {
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let fresh = start == 0 || !path.exists();
    let start = if fresh { 0 } else { start };
    let file = std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(!fresh)
        .truncate(fresh)
        .open(path)
        .map_err(|error| error.to_string())?;
    let mut out = std::io::BufWriter::new(file);
    let line_error = |error: std::io::Error| error.to_string();
    if fresh {
        serde_json::to_writer(
            &mut out,
            &CacheHeader {
                version: CACHE_VERSION,
                key: key.clone(),
            },
        )
        .map_err(|error| error.to_string())?;
        out.write_all(b"\n").map_err(line_error)?;
    }
    let chunk = CacheChunk {
        start,
        frame_slots: frame_slots[start..].to_vec(),
        motions: motions[start..]
            .iter()
            .copied()
            .map(CachedMotion::from)
            .collect(),
        timestamps: timestamps[start..].to_vec(),
        scene_ids: scene_ids[start..].to_vec(),
    };
    serde_json::to_writer(&mut out, &chunk).map_err(|error| error.to_string())?;
    out.write_all(b"\n").map_err(line_error)?;
    out.flush().map_err(line_error)?;
    *written = frame_slots.len();
    Ok(())
}

fn completed_file_matches(file: &FieldCalibrationFile, key: &CalibrationCacheKey) -> bool {
    file.version == FILE_VERSION
        && same_frame_grid(file, key)
        && file.end_ms == key.end_ms
        && file.proposal_model == key.proposal_model
        && file.refinement_model == key.refinement_model
}

/// El archivo anterior numera los cuadros igual que este pedido: mismo video,
/// mismo inicio, mismos fps y misma cancha. Sólo entonces el cuadro `n` de uno
/// es el cuadro `n` del otro (el archivo es uno por video y el tramo cambia).
fn same_frame_grid(file: &FieldCalibrationFile, key: &CalibrationCacheKey) -> bool {
    file.video_path == key.video_path
        && file.video_bytes == key.video_bytes
        && file.video_modified_ms == key.video_modified_ms
        && file.video_width == key.video_width
        && file.video_height == key.video_height
        && file.start_ms == key.start_ms
        && file.fps == key.fps
        && file.field_length_m == key.field_length_m
        && file.field_width_m == key.field_width_m
}

fn read_existing(path: &Path) -> Result<Option<FieldCalibrationFile>, String> {
    if !path.is_file() {
        return Ok(None);
    }
    serde_json::from_slice(&std::fs::read(path).map_err(|error| error.to_string())?)
        .map(Some)
        .map_err(|error| format!("archivo de calibracion invalido: {error}"))
}

fn persist(path: &Path, file: &FieldCalibrationFile) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let temporary = path.with_extension(format!(
        "{}.tmp",
        path.extension()
            .and_then(|value| value.to_str())
            .unwrap_or("json")
    ));
    {
        // Directo al disco, sin armar antes una copia entera en memoria (un partido
        // completo son decenas de MB de JSON).
        use std::io::Write;
        let mut out = std::io::BufWriter::new(
            std::fs::File::create(&temporary).map_err(|error| error.to_string())?,
        );
        serde_json::to_writer(&mut out, file).map_err(|error| error.to_string())?;
        out.flush().map_err(|error| error.to_string())?;
    }
    if path.exists() {
        std::fs::remove_file(path).map_err(|error| error.to_string())?;
    }
    std::fs::rename(temporary, path).map_err(|error| error.to_string())
}

fn upsert_by_priority(file: &mut FieldCalibrationFile, frame: CalibrationFrame) -> bool {
    if let Some(index) = file
        .frames
        .iter()
        .position(|current| current.frame_index == frame.frame_index)
    {
        if !file.frames[index].may_be_replaced_by(frame.source) {
            return false;
        }
        file.frames[index] = frame;
    } else {
        file.frames.push(frame);
        file.frames
            .sort_by_key(|current| (current.frame_index, current.timestamp_ms));
    }
    true
}

fn refresh_counts(file: &mut FieldCalibrationFile) {
    file.confirmed_anchors = file
        .frames
        .iter()
        .filter(|current| current.state == CalibrationFrameState::Confirmed)
        .count();
    file.candidate_frames = file
        .frames
        .iter()
        .filter(|current| current.state == CalibrationFrameState::Candidate)
        .count();
    file.propagated_frames = file
        .frames
        .iter()
        .filter(|current| current.state == CalibrationFrameState::Propagated)
        .count();
}

fn fixed_anchors_for(
    existing: Option<FieldCalibrationFile>,
    key: &CalibrationCacheKey,
) -> HashMap<u32, CalibrationFrame> {
    let Some(file) = existing.filter(|file| same_frame_grid(file, key)) else {
        return HashMap::new();
    };
    // La calibracion nueva empieza sin conocer la lente: las anclas vuelven a esa forma.
    let restore = (file.lens_curvature != 0.0)
        .then(|| {
            let geometry = FootballFieldGeometry::new(file.field_length_m, file.field_width_m).ok()?;
            let video = ImageSize::new(file.video_width, file.video_height).ok()?;
            Some((file.lens().ok()?, geometry, video))
        })
        .flatten();
    file.frames
        .into_iter()
        .filter(is_fixed_anchor)
        .map(|mut frame| {
            if let (Some((lens, geometry, video)), Some(homography)) =
                (&restore, frame.field_to_video_homography)
            {
                frame.field_to_video_homography =
                    homography_without_lens(homography, *lens, geometry, *video)
                        .or(Some(homography));
            }
            (frame.frame_index, frame)
        })
        .collect()
}

fn is_fixed_anchor(frame: &CalibrationFrame) -> bool {
    frame.state == CalibrationFrameState::Confirmed
        && matches!(
            frame.source,
            CalibrationSource::Manual | CalibrationSource::Improved
        )
}

fn fill_backward(
    frame_slots: &mut [Option<CalibrationFrame>],
    motions: &[FrameMotion],
    timestamps: &[u32],
    scene_ids: &[u32],
    policy: PropagationPolicy,
    maximum_chain: usize,
) {
    let mut next: Option<CalibrationFrame> = None;
    let mut steps_from_anchor = 0_usize;
    for index in (0..frame_slots.len()).rev() {
        if frame_slots[index]
            .as_ref()
            .is_some_and(|frame| frame.state == CalibrationFrameState::Confirmed)
        {
            next = frame_slots[index].clone();
            steps_from_anchor = 0;
            continue;
        }
        if let Some(frame) = frame_slots[index].as_ref() {
            // Una estimacion propagada no reinicia el presupuesto. Solo una
            // ancla confirmada puede sostener otra cadena hacia atras.
            if frame.state == CalibrationFrameState::Propagated {
                // Sigue la cadena desde aqui: el cuadro anterior se propaga con
                // el movimiento adyacente, no desde uno que esta mas adelante.
                next = Some(frame.clone());
                steps_from_anchor = steps_from_anchor.saturating_add(1);
            } else {
                // Candidato o rechazado: no es una estimacion confiable de la
                // cancha, asi que corta la cadena (antes se saltaba y el cuadro
                // anterior se propagaba con un paso de movimiento de menos).
                next = None;
            }
            continue;
        }
        if steps_from_anchor >= maximum_chain {
            next = None;
            continue;
        }
        let Some(source) = next.as_ref() else {
            continue;
        };
        let Some(transition_index) = index.checked_add(1).filter(|next| *next < motions.len())
        else {
            continue;
        };
        if scene_ids[index] != scene_ids[transition_index] {
            next = None;
            continue;
        }
        let motion = motions[transition_index];
        let Some(inverse) = motion.camera.inverse() else {
            next = None;
            continue;
        };
        let Ok(mut propagated) = propagate_frame(
            source,
            PropagationInput {
                previous_to_current: inverse,
                scene_change: motion.scene_change,
                motion_reliable: motion.reliable,
            },
            index as u32,
            timestamps[index],
            scene_ids[index],
            policy,
        ) else {
            next = None;
            continue;
        };
        propagated.observations.clear();
        frame_slots[index] = Some(propagated.clone());
        next = Some(propagated);
        steps_from_anchor = steps_from_anchor.saturating_add(1);
    }
}

/// Distribuye la correccion entre dos anclas confirmadas. Cada cuadro se
/// obtiene combinando puntos de cancha proyectados por una cadena que parte de
/// la ancla izquierda y otra que parte de la derecha. Nunca se promedian los
/// coeficientes de la homografia ni se modifican las anclas.
fn reconcile_anchor_transitions(
    frame_slots: &mut [Option<CalibrationFrame>],
    motions: &[FrameMotion],
    timestamps: &[u32],
    scene_ids: &[u32],
    geometry: &FootballFieldGeometry,
    video: ImageSize,
    policy: PropagationPolicy,
) {
    let anchors: Vec<_> = frame_slots
        .iter()
        .enumerate()
        .filter_map(|(index, frame)| {
            frame
                .as_ref()
                .is_some_and(|frame| frame.state == CalibrationFrameState::Confirmed)
                .then_some(index)
        })
        .collect();
    let landmarks = [
        FootballLandmark::TopLeftCorner,
        FootballLandmark::TopRightCorner,
        FootballLandmark::BottomRightCorner,
        FootballLandmark::BottomLeftCorner,
        FootballLandmark::HalfwayTop,
        FootballLandmark::HalfwayBottom,
        FootballLandmark::CenterCircleLeft,
        FootballLandmark::CenterCircleRight,
    ];
    for pair in anchors.windows(2) {
        let (left, right) = (pair[0], pair[1]);
        if right <= left + 1 || scene_ids[left] != scene_ids[right] {
            continue;
        }
        let Some(mut source) = frame_slots[right].clone() else {
            continue;
        };
        let mut backward = vec![None; right - left + 1];
        backward[right - left] = Some(source.clone());
        for index in (left + 1..right).rev() {
            let motion = motions[index + 1];
            let Some(inverse) = motion.camera.inverse() else {
                break;
            };
            let Ok(mut propagated) = propagate_frame(
                &source,
                PropagationInput {
                    previous_to_current: inverse,
                    scene_change: motion.scene_change,
                    motion_reliable: motion.reliable,
                },
                index as u32,
                timestamps[index],
                scene_ids[index],
                policy,
            ) else {
                break;
            };
            propagated.observations.clear();
            backward[index - left] = Some(propagated.clone());
            source = propagated;
        }

        for index in left + 1..right {
            let Some(forward) = frame_slots[index].as_ref() else {
                continue;
            };
            let Some(from_right) = backward[index - left].as_ref() else {
                continue;
            };
            let (Some(forward_h), Some(backward_h)) = (
                forward.field_to_video_homography,
                from_right.field_to_video_homography,
            ) else {
                continue;
            };
            let alpha = (index - left) as f64 / (right - left) as f64;
            let correspondences: Vec<_> = landmarks
                .iter()
                .filter_map(|&landmark| {
                    let field_m = geometry.point(landmark);
                    let a = (Homography {
                        field_to_video: forward_h,
                    })
                    .project(field_m)
                    .ok()?;
                    let b = (Homography {
                        field_to_video: backward_h,
                    })
                    .project(field_m)
                    .ok()?;
                    Some(Correspondence {
                        field_m,
                        video_px: VideoPointPixels {
                            x: a.x * (1.0 - alpha) + b.x * alpha,
                            y: a.y * (1.0 - alpha) + b.y * alpha,
                        },
                        confidence: 1.0,
                    })
                })
                .collect();
            let config = RansacConfig {
                reprojection_threshold_px: RansacConfig::for_video(video)
                    .reprojection_threshold_px
                    .max(2.0),
                maximum_iterations: 200,
                minimum_inliers: 6,
                seed: 0x544f_4242_5954_524e,
            };
            if let Ok(estimate) = estimate_homography_ransac(&correspondences, video, config) {
                if let Some(frame) = frame_slots[index].as_mut() {
                    frame.field_to_video_homography = Some(estimate.homography.field_to_video);
                }
            }
        }
    }
}

/// Mide tambien el ultimo cuadro de un plano. Sin esto la cancha seguia hasta 2 s arrastrada
/// solo por el movimiento de la camara (1,2 m de error al final de un clip real); con una
/// ancla al final, `reconcile_anchor_transitions` reparte la correccion.
#[allow(clippy::too_many_arguments)]
fn anchor_scene_tail(
    frame_slots: &mut [Option<CalibrationFrame>],
    timestamps: &[u32],
    scene_ids: &[u32],
    image: &[u8],
    (width, height): (usize, usize),
    (proposal, refinement): (&mut FieldDetector, &mut LazyRefinement),
    geometry: &FootballFieldGeometry,
    minimum_frames: usize,
) {
    let Some(index) = scene_tail_to_anchor(frame_slots, minimum_frames) else {
        return;
    };
    // Al reanudar desde la cache todavia no hay imagen del cuadro anterior.
    if image.len() != width * height * 3 {
        return;
    }
    let detected = calibrate_with_fallback(
        proposal,
        refinement,
        &RgbImage {
            data: image,
            width,
            height,
        },
        geometry,
        index as u32,
        timestamps[index],
        scene_ids[index],
    );
    if let Ok(cascade) = detected
        && cascade.selected.frame.state == CalibrationFrameState::Confirmed
    {
        frame_slots[index] = Some(cascade.selected.frame);
    }
}

/// El ultimo cuadro, si se sostiene solo por propagacion desde hace `minimum_frames` o mas.
fn scene_tail_to_anchor(
    frame_slots: &[Option<CalibrationFrame>],
    minimum_frames: usize,
) -> Option<usize> {
    let since_anchor = frame_slots
        .iter()
        .rev()
        .take_while(|frame| {
            frame
                .as_ref()
                .is_some_and(|frame| frame.state == CalibrationFrameState::Propagated)
        })
        .count();
    (since_anchor >= minimum_frames.max(1)).then(|| frame_slots.len() - 1)
}

/// Compara la calibracion ya terminada con las lineas blancas encontradas en el video.
fn alignment_checks(
    frames: &[CalibrationFrame],
    line_samples: &[(usize, Vec<LineSample>)],
    geometry: &FootballFieldGeometry,
    lens: Lens,
) -> Vec<AlignmentCheck> {
    let by_index: HashMap<usize, &CalibrationFrame> = frames
        .iter()
        .map(|frame| (frame.frame_index as usize, frame))
        .collect();
    line_samples
        .iter()
        .filter_map(|(index, samples)| {
            let frame = by_index.get(index)?;
            let samples = undistort_samples(samples, lens);
            let alignment =
                measure_alignment(&samples, frame.field_to_video_homography?, geometry)?;
            Some(AlignmentCheck {
                timestamp_ms: frame.timestamp_ms,
                mean_m: alignment.mean_m,
                worst_line_m: alignment.worst_line_m,
            })
        })
        .collect()
}

/// Corrige la curvatura de la lente y ajusta la cancha a las lineas blancas, si con eso
/// mejora. Devuelve la curvatura aplicada (0 = todo sigue igual).
fn correct_lens(
    frames: &mut [CalibrationFrame],
    line_samples: &[(usize, Vec<LineSample>)],
    geometry: &FootballFieldGeometry,
    video: ImageSize,
) -> f64 {
    let (positions, inputs): (Vec<usize>, Vec<LensFrame>) = frames
        .iter()
        .enumerate()
        .filter_map(|(position, frame)| {
            Some((
                position,
                LensFrame {
                    index: frame.frame_index as usize,
                    scene_id: frame.scene_id,
                    homography: frame.field_to_video_homography?,
                    fixed: is_fixed_anchor(frame),
                },
            ))
        })
        .unzip();
    let Some(refinement) = refine_with_lens(&inputs, line_samples, geometry, video) else {
        return 0.0;
    };
    for (position, homography) in positions.into_iter().zip(refinement.homographies) {
        frames[position].field_to_video_homography = Some(homography);
    }
    refinement.lens.k
}

/// Los puntos del video como los veria una camara perfecta, que es donde estan las
/// homografias de un clip con la lente corregida.
fn undistort_landmarks(landmarks: &mut [DecodedLandmark], lens: Lens) {
    for landmark in landmarks {
        landmark.position_px = lens.undistort(landmark.position_px);
    }
}

/// Los puntos que se guardan y se ven sobre el video siguen en pixeles del video.
fn distort_observations(frame: &mut CalibrationFrame, lens: Lens) {
    for observation in &mut frame.observations {
        let [x, y] = observation.position_px;
        let seen = lens.distort(VideoPointPixels { x, y });
        observation.position_px = [seen.x, seen.y];
    }
}

fn run<R: Runtime>(
    app: &AppHandle<R>,
    request: &FieldCalibrationRequest,
    cancel: &AtomicBool,
) -> Result<Outcome, String> {
    validate_request(request)?;
    runtime_ready()?;
    let started = Instant::now();
    let video = PathBuf::from(&request.video_path);
    let proposal_manifest = small_v2_manifest();
    let refinement_manifest = w18_manifest();
    let fps = request
        .fps
        .filter(|fps| fps.is_finite() && *fps > 0.0 && *fps <= 60.0)
        .unwrap_or(DEFAULT_FPS);
    let duration_s = (request.end_ms - request.start_ms) / 1_000.0;
    let (width, height) =
        probe_size(ffmpeg::command("ffprobe"), &video).map_err(|error| error.to_string())?;
    let key = calibration_key(
        request,
        &video,
        fps,
        width,
        height,
        &proposal_manifest.model_version,
        &refinement_manifest.model_version,
    )?;
    let output_path = Path::new(&request.output_path);
    let existing = read_existing(output_path)?;
    let available_cache = (!request.force)
        .then(|| read_cache(&cache_path(output_path), &key))
        .flatten();
    if !request.force
        && available_cache.is_none()
        && existing
            .as_ref()
            .is_some_and(|file| completed_file_matches(file, &key))
    {
        let file = existing.as_ref().expect("checked above");
        return Ok(Outcome::Finished(format!(
            "calibracion reutilizada: {} cuadros, {}",
            file.frames.len(),
            if file.device.is_empty() {
                "dispositivo anterior"
            } else {
                &file.device
            }
        )));
    }
    if request.force {
        let _ = std::fs::remove_file(cache_path(output_path));
    }
    let (mut proposal, proposal_failures) = open_detector(
        &model_path("TOBBY_FIELD_SMALL_MODEL", SMALL_MODEL_FILE)?,
        proposal_manifest.clone(),
    )?;
    // W18 se abre recién la primera vez que el modelo chico no confirma un cuadro.
    let mut refinement = LazyRefinement::new(
        model_path("TOBBY_FIELD_W18_MODEL", W18_MODEL_FILE)?,
        refinement_manifest.clone(),
    );
    let device = device_name(proposal.device);
    let fallback_note = proposal_failures;
    if !fallback_note.is_empty() {
        log::warn!("calibracion de campo: {}", fallback_note.join(" | "));
    }
    emit(
        app,
        request,
        FieldCalibrationStatus::Running,
        0.0,
        Some(if fallback_note.is_empty() {
            format!("Usando {device}")
        } else {
            format!("Usando {device} (DirectML no estuvo disponible en todos los modelos)")
        }),
    );
    let mut reader = FrameReader::spawn(
        ffmpeg::command("ffmpeg"),
        &video,
        request.start_ms / 1_000.0,
        duration_s,
        fps,
        width,
        height,
    )
    .map_err(|error| error.to_string())?;
    let geometry = FootballFieldGeometry::new(request.field_length_m, request.field_width_m)
        .map_err(|error| error.to_string())?;
    // Las anclas corregidas por el usuario y las mejoras W18 son decisiones
    // explícitas. Una nueva propagación las conserva; las detecciones
    // automáticas normales sí se vuelven a calcular. Sólo valen si el archivo
    // anterior es del mismo tramo: si no, el cuadro `n` es otro momento del video.
    let mut fixed_anchors = fixed_anchors_for(existing, &key);
    let expected_frames = (duration_s * fps).round().max(1.0) as usize;
    let detection_interval = ((request
        .detection_interval_ms
        .filter(|value| value.is_finite() && *value > 0.0)
        .unwrap_or(DEFAULT_DETECTION_INTERVAL_MS)
        / 1_000.0)
        * fps)
        .round()
        .max(1.0) as usize;
    let mut camera = CameraEstimator::with_work_height(15.0, MOTION_WORK_HEIGHT);
    let saved_cache = available_cache;
    let resumed_frames = saved_cache
        .as_ref()
        .map_or(0, |cache| cache.frame_slots.len());
    let (mut frame_slots, mut motions, mut timestamps, mut scene_ids) =
        if let Some(cache) = saved_cache {
            (
                cache.frame_slots,
                cache.motions.into_iter().map(FrameMotion::from).collect(),
                cache.timestamps,
                cache.scene_ids,
            )
        } else {
            (
                Vec::with_capacity(expected_frames),
                Vec::with_capacity(expected_frames),
                Vec::with_capacity(expected_frames),
                Vec::with_capacity(expected_frames),
            )
        };
    let mut scene_id = scene_ids.last().copied().unwrap_or(0);
    let mut previous = frame_slots.last().cloned().flatten().filter(|frame| {
        matches!(
            frame.state,
            CalibrationFrameState::Confirmed | CalibrationFrameState::Propagated
        )
    });
    let propagation_policy = PropagationPolicy::default();
    // Una deteccion fallida no puede dejar que una transformacion aproximada
    // se acumule durante el resto del clip. Tras dos intervalos sin ancla se
    // abre un hueco y se redetecta cuadro a cuadro hasta recuperar la cancha.
    let maximum_propagation_chain = detection_interval.max(1);
    let mut frames_since_anchor = frame_slots
        .iter()
        .rev()
        .position(|frame| {
            frame
                .as_ref()
                .is_some_and(|frame| frame.state == CalibrationFrameState::Confirmed)
        })
        .unwrap_or(maximum_propagation_chain);

    // Planos sin cancha (repeticiones, tribuna, primeros planos): tras cada fallo
    // se espera un poco mas antes de volver a correr los dos modelos.
    let mut lost_streak = 0_usize;
    let mut next_lost_retry = 0_usize;
    // Cuadros que ya estan en la cache parcial (al reanudar, los reutilizados).
    let mut cache_written = resumed_frames;

    let tail_anchor_frames = (TAIL_ANCHOR_MS / 1_000.0 * fps).ceil() as usize;
    let alignment_interval = ((ALIGNMENT_INTERVAL_MS / 1_000.0 * fps).round() as usize).max(1);
    let mut line_samples: Vec<(usize, Vec<LineSample>)> = Vec::new();
    // Copia del cuadro anterior: al llegar un corte, es el ultimo de su plano.
    let mut last_image: Vec<u8> = Vec::new();

    let mut index = 0_usize;
    while let Some(frame_data) = reader.next_frame().map_err(|error| error.to_string())? {
        if cancel.load(Ordering::Relaxed) {
            persist_cache(
                &cache_path(output_path),
                &key,
                &frame_slots,
                &motions,
                &timestamps,
                &scene_ids,
                &mut cache_written,
            )?;
            return Ok(Outcome::Canceled);
        }
        let image = RgbImage {
            data: frame_data,
            width,
            height,
        };
        if index < resumed_frames {
            // Decodificar sigue siendo necesario para llegar al punto exacto,
            // pero se omiten inferencia y flujo optico ya almacenados. El
            // ultimo cuadro solo inicializa el estimador para continuar.
            if index + 1 == resumed_frames {
                let _ = camera.step(&image, &[]);
                last_image.extend_from_slice(frame_data);
            }
            index += 1;
            continue;
        }
        let motion = camera.step(&image, &[]);
        motions.push(motion);
        let is_cut = motion.scene_change >= propagation_policy.scene_cut_threshold;
        if is_cut {
            anchor_scene_tail(
                &mut frame_slots,
                &timestamps,
                &scene_ids,
                &last_image,
                (width, height),
                (&mut proposal, &mut refinement),
                &geometry,
                tail_anchor_frames,
            );
            scene_id = scene_id.saturating_add(1);
            previous = None;
            frames_since_anchor = maximum_propagation_chain;
            // Plano nuevo: se busca la cancha enseguida.
            lost_streak = 0;
            next_lost_retry = index;
        }
        let timestamp_ms = (request.start_ms + index as f64 * 1_000.0 / fps).round() as u32;
        timestamps.push(timestamp_ms);
        scene_ids.push(scene_id);
        let fixed = fixed_anchors.remove(&(index as u32));
        let propagated = previous
            .as_ref()
            .filter(|_| frames_since_anchor < maximum_propagation_chain)
            .and_then(|source| {
                propagate_frame(
                    source,
                    PropagationInput {
                        previous_to_current: motion.camera,
                        scene_change: motion.scene_change,
                        motion_reliable: motion.reliable,
                    },
                    index as u32,
                    timestamp_ms,
                    scene_id,
                    propagation_policy,
                )
                .ok()
            });
        let chain_expired = frames_since_anchor >= maximum_propagation_chain;
        let should_detect = fixed.is_none()
            && (previous.is_some() || index >= next_lost_retry)
            && (previous.is_none()
                || is_cut
                || !motion.reliable
                || propagated.is_none()
                || chain_expired);
        let detected = if should_detect {
            calibrate_with_fallback(
                &mut proposal,
                &mut refinement,
                &image,
                &geometry,
                index as u32,
                timestamp_ms,
                scene_id,
            )
            .ok()
            .map(|cascade| cascade.selected)
        } else {
            None
        };

        let selected = match (fixed, detected) {
            (Some(frame), _) => Some(frame),
            (_, Some(frame)) if frame.frame.state == CalibrationFrameState::Confirmed => {
                Some(frame.frame)
            }
            (_, Some(frame)) if propagated.is_none() => Some(frame.frame),
            _ => propagated,
        };
        if let Some(mut selected) = selected {
            if selected.state == CalibrationFrameState::Propagated {
                selected.observations.clear();
            }
            previous = matches!(
                selected.state,
                CalibrationFrameState::Confirmed | CalibrationFrameState::Propagated
            )
            .then_some(selected.clone());
            if selected.state == CalibrationFrameState::Confirmed {
                frames_since_anchor = 0;
            } else if selected.state == CalibrationFrameState::Propagated {
                frames_since_anchor = frames_since_anchor.saturating_add(1);
            } else {
                frames_since_anchor = maximum_propagation_chain;
            }
            if previous.is_some()
                && index.is_multiple_of(alignment_interval)
                && let Some(homography) = selected.field_to_video_homography
            {
                line_samples.push((index, find_line_samples(&image, homography, &geometry)));
            }
            frame_slots.push(Some(selected));
        } else {
            previous = None;
            frames_since_anchor = maximum_propagation_chain;
            frame_slots.push(None);
        }
        if previous.is_some() {
            lost_streak = 0;
        } else if should_detect {
            lost_streak += 1;
            next_lost_retry = index + lost_retry_gap(lost_streak, fps);
        }
        last_image.clear();
        last_image.extend_from_slice(frame_data);
        index += 1;
        if index.is_multiple_of(CACHE_CHECKPOINT_FRAMES) {
            persist_cache(
                &cache_path(output_path),
                &key,
                &frame_slots,
                &motions,
                &timestamps,
                &scene_ids,
                &mut cache_written,
            )?;
        }
        if index.is_multiple_of(5) {
            emit(
                app,
                request,
                FieldCalibrationStatus::Running,
                (index as f64 / expected_frames as f64).min(0.98),
                Some(format!(
                    "{} · {} cuadros reutilizados · {} anclas",
                    device,
                    resumed_frames,
                    frame_slots
                        .iter()
                        .filter(|frame| frame
                            .as_ref()
                            .is_some_and(|frame| frame.state == CalibrationFrameState::Confirmed))
                        .count()
                )),
            );
        }
    }

    anchor_scene_tail(
        &mut frame_slots,
        &timestamps,
        &scene_ids,
        &last_image,
        (width, height),
        (&mut proposal, &mut refinement),
        &geometry,
        tail_anchor_frames,
    );

    // Segunda pasada hacia atras: completa los cuadros anteriores a una ancla
    // sin cruzar cortes ni transiciones que Lucas-Kanade marco como dudosas.
    fill_backward(
        &mut frame_slots,
        &motions,
        &timestamps,
        &scene_ids,
        propagation_policy,
        maximum_propagation_chain,
    );

    let video_size =
        ImageSize::new(width as u32, height as u32).map_err(|error| error.to_string())?;
    reconcile_anchor_transitions(
        &mut frame_slots,
        &motions,
        &timestamps,
        &scene_ids,
        &geometry,
        video_size,
        propagation_policy,
    );

    let mut frames: Vec<_> = frame_slots.into_iter().flatten().collect();
    smooth_projected_homographies(&mut frames, &geometry, video_size, 2);
    let lens_curvature = correct_lens(&mut frames, &line_samples, &geometry, video_size);
    finish_cameras(&mut frames, &geometry, video_size);
    // Movimientos de camara por cuadro: con ellos una correccion manual se propaga
    // solo entre sus anclas vecinas, sin volver a decodificar ni inferir.
    if let Err(error) = persist_motions(
        output_path,
        &MotionSidecar {
            version: MOTION_VERSION,
            video_bytes: key.video_bytes,
            video_modified_ms: key.video_modified_ms,
            maximum_chain: maximum_propagation_chain,
            motions: motions.iter().copied().map(CachedMotion::from).collect(),
            timestamps: timestamps.clone(),
            scene_ids: scene_ids.clone(),
        },
    ) {
        log::warn!("calibracion de campo: no se guardaron los movimientos: {error}");
    }
    let confirmed_anchors = frames
        .iter()
        .filter(|frame| frame.state == CalibrationFrameState::Confirmed)
        .count();
    let candidate_frames = frames
        .iter()
        .filter(|frame| frame.state == CalibrationFrameState::Candidate)
        .count();
    let propagated_frames = frames
        .iter()
        .filter(|frame| frame.state == CalibrationFrameState::Propagated)
        .count();
    let gaps = index.saturating_sub(frames.len());

    // Dispositivo final: el de W18 solo cuenta si se llegó a abrir.
    let device = match refinement.device() {
        Some(w18) if w18 != proposal.device => format!(
            "small-v2: {}; W18: {}",
            device_name(proposal.device),
            device_name(w18)
        ),
        _ => device,
    };
    let file = FieldCalibrationFile {
        version: FILE_VERSION,
        video_path: request.video_path.clone(),
        start_ms: request.start_ms,
        end_ms: request.end_ms,
        fps,
        video_width: width as u32,
        video_height: height as u32,
        video_bytes: key.video_bytes,
        video_modified_ms: key.video_modified_ms,
        field_length_m: request.field_length_m,
        field_width_m: request.field_width_m,
        proposal_model: proposal_manifest.model_version,
        refinement_model: refinement_manifest.model_version,
        device: device.clone(),
        resumed_frames,
        seconds: started.elapsed().as_secs_f64(),
        confirmed_anchors,
        candidate_frames,
        propagated_frames,
        gaps,
        alignment: alignment_checks(
            &frames,
            &line_samples,
            &geometry,
            Lens::new(lens_curvature, video_size),
        ),
        lens_curvature,
        frames,
    };
    persist(output_path, &file)?;
    let _ = std::fs::remove_file(cache_path(output_path));
    Ok(Outcome::Finished(format!(
        "{} anclas, {} propagados, {} huecos en {:.1} s con {} ({} reutilizados)",
        file.confirmed_anchors,
        file.propagated_frames,
        file.gaps,
        file.seconds,
        file.device,
        file.resumed_frames
    )))
}

#[tauri::command]
pub fn field_calibration_start<R: Runtime>(
    app: AppHandle<R>,
    jobs: State<'_, Arc<FieldCalibrationJobs>>,
    request: FieldCalibrationRequest,
) -> Result<(), String> {
    validate_request(&request)?;
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut jobs = jobs.jobs.lock().map_err(|error| error.to_string())?;
        if jobs.contains_key(&request.id) {
            return Err("esa calibracion ya esta en curso".into());
        }
        jobs.insert(request.id.clone(), cancel.clone());
    }
    let jobs = jobs.inner().clone();
    std::thread::Builder::new()
        .name(format!("calibracion-{}", request.id))
        .spawn(move || {
            emit(&app, &request, FieldCalibrationStatus::Running, 0.0, None);
            match run(&app, &request, &cancel) {
                Ok(Outcome::Finished(message)) => emit(
                    &app,
                    &request,
                    FieldCalibrationStatus::Finished,
                    1.0,
                    Some(message),
                ),
                Ok(Outcome::Canceled) => {
                    emit(&app, &request, FieldCalibrationStatus::Canceled, 0.0, None)
                }
                Err(error) => emit(
                    &app,
                    &request,
                    FieldCalibrationStatus::Error,
                    0.0,
                    Some(error),
                ),
            }
            if let Ok(mut jobs) = jobs.jobs.lock() {
                jobs.remove(&request.id);
            }
        })
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Ultimo aviso de una calibracion de esta sesion de la app (para retomar tras recargar la ventana).
#[tauri::command]
pub fn field_calibration_status(
    jobs: State<'_, Arc<FieldCalibrationJobs>>,
    id: String,
) -> Result<Option<FieldCalibrationEvent>, String> {
    let last = jobs.last.lock().map_err(|error| error.to_string())?;
    Ok(last.get(&id).cloned())
}

#[tauri::command]
pub fn field_calibration_cancel(
    jobs: State<'_, Arc<FieldCalibrationJobs>>,
    id: String,
) -> Result<bool, String> {
    let jobs = jobs.jobs.lock().map_err(|error| error.to_string())?;
    Ok(jobs
        .get(&id)
        .map(|cancel| cancel.store(true, Ordering::Relaxed))
        .is_some())
}

#[tauri::command]
pub fn field_calibration_save_manual(
    request: ManualCalibrationRequest,
) -> Result<CalibrationFrame, String> {
    let path = Path::new(&request.output_path);
    let mut file = read_existing(path)?.ok_or("primero debe existir una calibracion del clip")?;
    if request.points.len() < 4 {
        return Err("se necesitan al menos cuatro puntos no alineados".into());
    }
    let video =
        ImageSize::new(file.video_width, file.video_height).map_err(|error| error.to_string())?;
    let geometry = FootballFieldGeometry::new(file.field_length_m, file.field_width_m)
        .map_err(|error| error.to_string())?;
    let lens = file.lens()?;
    let mut decoded: Vec<_> = request
        .points
        .iter()
        .map(|point| DecodedLandmark {
            landmark: point.landmark,
            position_px: VideoPointPixels {
                x: point.x,
                y: point.y,
            },
            confidence: 1.0,
            source: CalibrationSource::Manual,
        })
        .collect();
    undistort_landmarks(&mut decoded, lens);
    let attempt = calibrate_landmarks(
        &decoded,
        &geometry,
        video,
        request.frame_index,
        request.timestamp_ms,
        request.scene_id,
        RansacConfig::for_video(video),
        CalibrationPolicy::default(),
    )
    .map_err(|error| error.to_string())?;
    let mut frame = attempt.frame;
    distort_observations(&mut frame, lens);
    if frame.state == CalibrationFrameState::Rejected {
        return Err("los puntos no forman una geometria de cancha confiable".into());
    }
    upsert_by_priority(&mut file, frame.clone());
    refresh_counts(&mut file);
    persist(path, &file)?;
    let _ = std::fs::remove_file(cache_path(path));
    Ok(frame)
}

#[tauri::command]
pub fn field_calibration_improve_frame(
    request: ImproveCalibrationRequest,
) -> Result<CalibrationFrame, String> {
    let path = Path::new(&request.output_path);
    let mut file = read_existing(path)?.ok_or("primero debe existir una calibracion del clip")?;
    if file.frames.iter().any(|frame| {
        frame.frame_index == request.frame_index && frame.source == CalibrationSource::Manual
    }) {
        return Err("una mejora automatica no puede reemplazar una ancla manual".into());
    }
    runtime_ready()?;
    let manifest = w18_manifest();
    let (mut detector, _) = open_detector(
        &model_path("TOBBY_FIELD_W18_MODEL", W18_MODEL_FILE)?,
        manifest.clone(),
    )?;
    let video_path = PathBuf::from(&request.video_path);
    let width = file.video_width as usize;
    let height = file.video_height as usize;
    let mut reader = FrameReader::spawn(
        ffmpeg::command("ffmpeg"),
        &video_path,
        f64::from(request.timestamp_ms) / 1_000.0,
        0.2,
        1.0,
        width,
        height,
    )
    .map_err(|error| error.to_string())?;
    let data = reader
        .next_frame()
        .map_err(|error| error.to_string())?
        .ok_or("ffmpeg no entrego el cuadro solicitado")?;
    let image = RgbImage {
        data,
        width,
        height,
    };
    let mut decoded = detector.infer(&image).map_err(|error| error.to_string())?;
    let lens = file.lens()?;
    undistort_landmarks(&mut decoded, lens);
    let video =
        ImageSize::new(file.video_width, file.video_height).map_err(|error| error.to_string())?;
    let model_input = manifest.input_size().map_err(|error| error.to_string())?;
    let geometry = FootballFieldGeometry::new(file.field_length_m, file.field_width_m)
        .map_err(|error| error.to_string())?;
    let attempt = calibrate_landmarks(
        &decoded,
        &geometry,
        video,
        request.frame_index,
        request.timestamp_ms,
        request.scene_id,
        RansacConfig::for_model(video, model_input),
        CalibrationPolicy::for_model(video, model_input),
    )
    .map_err(|error| error.to_string())?;
    let mut frame = attempt.frame;
    distort_observations(&mut frame, lens);
    if frame.state == CalibrationFrameState::Rejected {
        return Err("W18 no encontro una geometria confiable en este cuadro".into());
    }
    if !upsert_by_priority(&mut file, frame.clone()) {
        return Err("el resultado existente tiene mayor prioridad".into());
    }
    refresh_counts(&mut file);
    persist(path, &file)?;
    let _ = std::fs::remove_file(cache_path(path));
    Ok(frame)
}

#[cfg(test)]
mod tests {
    use super::{
        CalibrationCacheKey, FieldCalibrationFile, FieldCalibrationRequest,
        ManualCalibrationRequest, ManualLandmarkInput, Outcome, cache_path,
        field_calibration_save_manual, fill_backward, is_fixed_anchor, lost_retry_gap, persist,
        persist_cache, read_cache, reconcile_anchor_transitions, run, upsert_by_priority,
        validate_request,
    };
    use super::{FILE_VERSION, fixed_anchors_for};
    use super::{FieldCalibrationJobs, FieldCalibrationStatus, emit};
    use shared_types::models::field_calibration::{
        CalibrationFrame, CalibrationFrameState, CalibrationSource, FootballLandmark,
    };
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;
    use tauri::Manager;
    use tracking_engine::calibration::{
        FootballFieldGeometry, Homography, ImageSize, VideoPointPixels, homography_without_lens,
    };
    use tracking_engine::calibration::PropagationPolicy;
    use tracking_engine::player_tracking::CameraMotion;
    use tracking_engine::player_tracking::camera::FrameMotion;

    fn request() -> FieldCalibrationRequest {
        FieldCalibrationRequest {
            id: "test".into(),
            video_path: "video.mp4".into(),
            start_ms: 0.0,
            end_ms: 1_000.0,
            fps: None,
            detection_interval_ms: None,
            field_length_m: 105.0,
            field_width_m: 68.0,
            output_path: "out.json".into(),
            force: false,
        }
    }

    #[test]
    fn remembers_the_last_event_so_a_reloaded_window_can_resume() {
        let app = tauri::test::mock_app();
        app.manage(Arc::new(FieldCalibrationJobs::default()));
        let handle = app.handle();
        emit(
            handle,
            &request(),
            FieldCalibrationStatus::Running,
            0.4,
            Some("10 anclas".into()),
        );
        let jobs = handle.state::<Arc<FieldCalibrationJobs>>();
        let last = jobs.last.lock().unwrap().get("test").cloned().unwrap();
        assert_eq!(last.status, FieldCalibrationStatus::Running);
        assert_eq!(last.progress, 0.4);
        emit(
            handle,
            &request(),
            FieldCalibrationStatus::Canceled,
            0.0,
            None,
        );
        let last = jobs.last.lock().unwrap().get("test").cloned().unwrap();
        assert_eq!(last.status, FieldCalibrationStatus::Canceled);
    }

    #[test]
    fn validates_time_range_and_field_dimensions() {
        assert!(validate_request(&request()).is_ok());
        let mut invalid = request();
        invalid.end_ms = 0.0;
        assert!(validate_request(&invalid).is_err());
        let mut invalid = request();
        invalid.field_length_m = 80.0;
        assert!(validate_request(&invalid).is_err());
    }

    #[test]
    fn manual_and_improved_anchors_survive_a_new_propagation() {
        let frame = |source, state| shared_types::models::field_calibration::CalibrationFrame {
            frame_index: 0,
            timestamp_ms: 0,
            scene_id: 0,
            state,
            source,
            observations: Vec::new(),
            field_to_video_homography: Some([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]),
            camera: None,
            quality: None,
        };
        assert!(is_fixed_anchor(&frame(
            CalibrationSource::Manual,
            CalibrationFrameState::Confirmed
        )));
        assert!(is_fixed_anchor(&frame(
            CalibrationSource::Improved,
            CalibrationFrameState::Confirmed
        )));
        assert!(!is_fixed_anchor(&frame(
            CalibrationSource::Automatic,
            CalibrationFrameState::Confirmed
        )));
        assert!(!is_fixed_anchor(&frame(
            CalibrationSource::Improved,
            CalibrationFrameState::Candidate
        )));
    }

    #[test]
    fn partial_cache_roundtrips_and_rejects_a_different_video() {
        use std::io::Write;
        let output = std::env::temp_dir().join(format!(
            "tobby-calibration-cache-{}.json",
            std::process::id()
        ));
        let path = cache_path(&output);
        let key = CalibrationCacheKey {
            video_path: "video.mp4".into(),
            video_bytes: 123,
            video_modified_ms: 456,
            start_ms: 0.0,
            end_ms: 1_000.0,
            fps: 12.5,
            video_width: 1_920,
            video_height: 1_080,
            field_length_m: 105.0,
            field_width_m: 68.0,
            proposal_model: "small".into(),
            refinement_model: "w18".into(),
        };
        let motion = FrameMotion {
            camera: CameraMotion::IDENTITY,
            scene_change: 0.0,
            reliable: true,
        };
        let mut written = 0;
        persist_cache(&path, &key, &[None], &[motion], &[0], &[0], &mut written).unwrap();
        assert_eq!(read_cache(&path, &key).unwrap().motions.len(), 1);
        // El siguiente punto de control solo agrega los cuadros nuevos.
        persist_cache(
            &path,
            &key,
            &[None, None, None],
            &[motion; 3],
            &[0, 40, 80],
            &[0, 0, 0],
            &mut written,
        )
        .unwrap();
        assert_eq!(written, 3);
        assert_eq!(std::fs::read_to_string(&path).unwrap().lines().count(), 3);
        let cache = read_cache(&path, &key).unwrap();
        assert_eq!(cache.timestamps, vec![0, 40, 80]);
        // Una linea cortada al final se ignora: se reanuda desde el bloque anterior.
        std::fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap()
            .write_all(b"{\"start\":3,\"frameSl")
            .unwrap();
        assert_eq!(read_cache(&path, &key).unwrap().timestamps.len(), 3);
        let mut changed = key.clone();
        changed.video_bytes += 1;
        assert!(read_cache(&path, &changed).is_none());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn fixed_anchors_only_survive_on_the_same_clip() {
        let anchor = shared_types::models::field_calibration::CalibrationFrame {
            frame_index: 103,
            timestamp_ms: 8_240,
            scene_id: 0,
            state: CalibrationFrameState::Confirmed,
            source: CalibrationSource::Improved,
            observations: Vec::new(),
            field_to_video_homography: Some([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]),
            camera: None,
            quality: None,
        };
        let file = FieldCalibrationFile {
            version: FILE_VERSION,
            video_path: "video.mp4".into(),
            start_ms: 536_000.0,
            end_ms: 546_000.0,
            fps: 12.5,
            video_width: 1_920,
            video_height: 1_080,
            video_bytes: 123,
            video_modified_ms: 456,
            field_length_m: 105.0,
            field_width_m: 68.0,
            proposal_model: "small".into(),
            refinement_model: "w18".into(),
            device: "CPU".into(),
            resumed_frames: 0,
            seconds: 0.0,
            confirmed_anchors: 1,
            candidate_frames: 0,
            propagated_frames: 0,
            gaps: 0,
            alignment: Vec::new(),
            lens_curvature: 0.0,
            frames: vec![anchor],
        };
        let key = CalibrationCacheKey {
            video_path: "video.mp4".into(),
            video_bytes: 123,
            video_modified_ms: 456,
            start_ms: 536_000.0,
            end_ms: 556_000.0,
            fps: 12.5,
            video_width: 1_920,
            video_height: 1_080,
            field_length_m: 105.0,
            field_width_m: 68.0,
            proposal_model: "otro".into(),
            refinement_model: "w18".into(),
        };
        // Mismo inicio, fps y video (aunque cambie el final o el modelo): se conserva.
        assert!(fixed_anchors_for(Some(file.clone()), &key).contains_key(&103));
        // Otro tramo del mismo video: el cuadro 103 es otro momento.
        let later = CalibrationCacheKey {
            start_ms: 2_509_000.0,
            ..key.clone()
        };
        assert!(fixed_anchors_for(Some(file.clone()), &later).is_empty());
        // Otro video en la misma ruta de salida.
        let other = CalibrationCacheKey {
            video_path: "otro.mp4".into(),
            ..key.clone()
        };
        assert!(fixed_anchors_for(Some(file.clone()), &other).is_empty());
        // Otra cancha: la homografía está en metros de la anterior.
        let smaller = CalibrationCacheKey {
            field_length_m: 100.0,
            ..key
        };
        assert!(fixed_anchors_for(Some(file), &smaller).is_empty());
    }

    #[test]
    fn saves_six_consistent_manual_points_as_a_confirmed_anchor() {
        let path = std::env::temp_dir().join(format!(
            "tobby-calibration-manual-{}.json",
            std::process::id()
        ));
        let file = FieldCalibrationFile {
            version: 1,
            video_path: "video.mp4".into(),
            start_ms: 0.0,
            end_ms: 1_000.0,
            fps: 25.0,
            video_width: 1_920,
            video_height: 1_080,
            video_bytes: 0,
            video_modified_ms: 0,
            field_length_m: 105.0,
            field_width_m: 68.0,
            proposal_model: "small".into(),
            refinement_model: "w18".into(),
            device: "CPU".into(),
            resumed_frames: 0,
            seconds: 0.0,
            confirmed_anchors: 0,
            candidate_frames: 0,
            propagated_frames: 0,
            gaps: 0,
            alignment: Vec::new(),
            lens_curvature: 0.0,
            frames: vec![],
        };
        persist(&path, &file).unwrap();
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let landmarks = [
            FootballLandmark::TopLeftCorner,
            FootballLandmark::TopRightCorner,
            FootballLandmark::BottomRightCorner,
            FootballLandmark::BottomLeftCorner,
            FootballLandmark::HalfwayTop,
            FootballLandmark::HalfwayBottom,
        ];
        let points = landmarks
            .into_iter()
            .map(|landmark| {
                let point = geometry.point(landmark);
                ManualLandmarkInput {
                    landmark,
                    x: 100.0 + point.x * 14.0,
                    y: 60.0 + point.y * 12.0,
                }
            })
            .collect();
        let saved = field_calibration_save_manual(ManualCalibrationRequest {
            output_path: path.to_string_lossy().into_owned(),
            frame_index: 5,
            timestamp_ms: 200,
            scene_id: 0,
            points,
        })
        .unwrap();
        assert_eq!(saved.state, CalibrationFrameState::Confirmed);
        assert_eq!(saved.source, CalibrationSource::Manual);
        let _ = std::fs::remove_file(path);
    }

    /// En un clip con la lente corregida los puntos se marcan sobre el video curvo, pero la
    /// homografia guardada es la de la camara perfecta; al recalibrar vuelve a su forma normal.
    #[test]
    fn una_correccion_manual_respeta_la_lente_del_clip() {
        let path = std::env::temp_dir().join(format!(
            "tobby-calibration-lente-{}.json",
            std::process::id()
        ));
        let file: FieldCalibrationFile = serde_json::from_value(serde_json::json!({
            "version": 2, "videoPath": "v.mp4", "startMs": 0.0, "endMs": 1000.0, "fps": 25.0,
            "videoWidth": 1920, "videoHeight": 1080, "fieldLengthM": 105.0, "fieldWidthM": 68.0,
            "proposalModel": "small", "refinementModel": "w18", "seconds": 0.0,
            "confirmedAnchors": 0, "candidateFrames": 0, "propagatedFrames": 0, "gaps": 0,
            "lensCurvature": -0.035, "frames": []
        }))
        .unwrap();
        persist(&path, &file).unwrap();
        let lens = file.lens().unwrap();
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let ideal = |landmark| {
            let point = geometry.point(landmark);
            VideoPointPixels {
                x: 100.0 + point.x * 14.0,
                y: 60.0 + point.y * 12.0,
            }
        };
        let points: Vec<_> = [
            FootballLandmark::TopLeftCorner,
            FootballLandmark::TopRightCorner,
            FootballLandmark::BottomRightCorner,
            FootballLandmark::BottomLeftCorner,
            FootballLandmark::HalfwayTop,
            FootballLandmark::HalfwayBottom,
        ]
        .into_iter()
        .map(|landmark| {
            let seen = lens.distort(ideal(landmark));
            ManualLandmarkInput {
                landmark,
                x: seen.x,
                y: seen.y,
            }
        })
        .collect();
        let marked: Vec<[f64; 2]> = points.iter().map(|point| [point.x, point.y]).collect();
        let saved = field_calibration_save_manual(ManualCalibrationRequest {
            output_path: path.to_string_lossy().into_owned(),
            frame_index: 5,
            timestamp_ms: 200,
            scene_id: 0,
            points,
        })
        .unwrap();
        let project = |matrix, landmark| {
            Homography {
                field_to_video: matrix,
            }
            .project(geometry.point(landmark))
            .unwrap()
        };
        let matrix = saved.field_to_video_homography.unwrap();
        let expected = ideal(FootballLandmark::CenterCircleLeft);
        let actual = project(matrix, FootballLandmark::CenterCircleLeft);
        assert!((expected.x - actual.x).hypot(expected.y - actual.y) < 0.01);
        // Los puntos guardados siguen donde se marcaron.
        for (observation, marked) in saved.observations.iter().zip(marked) {
            let [x, y] = observation.position_px;
            assert!((x - marked[0]).hypot(y - marked[1]) < 1.0e-6);
        }

        let video = ImageSize::new(1_920, 1_080).unwrap();
        let seen = homography_without_lens(matrix, lens, &geometry, video).unwrap();
        let expected = lens.distort(ideal(FootballLandmark::TopLeftCorner));
        let actual = project(seen, FootballLandmark::TopLeftCorner);
        let distance = (expected.x - actual.x).hypot(expected.y - actual.y);
        assert!(distance < 25.0, "{distance}");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn propagates_backwards_from_an_anchor_but_never_across_a_cut() {
        let anchor = shared_types::models::field_calibration::CalibrationFrame {
            frame_index: 2,
            timestamp_ms: 80,
            scene_id: 1,
            state: CalibrationFrameState::Confirmed,
            source: CalibrationSource::Manual,
            observations: vec![],
            field_to_video_homography: Some([1.0, 0.0, 10.0, 0.0, 1.0, 20.0, 0.0, 0.0, 1.0]),
            camera: None,
            quality: None,
        };
        let motion = FrameMotion {
            camera: CameraMotion::IDENTITY,
            scene_change: 0.0,
            reliable: true,
        };
        let mut slots = vec![None, None, Some(anchor.clone())];
        fill_backward(
            &mut slots,
            &[motion; 3],
            &[0, 40, 80],
            &[1, 1, 1],
            PropagationPolicy::default(),
            2,
        );
        assert_eq!(
            slots[0].as_ref().unwrap().state,
            CalibrationFrameState::Propagated
        );

        let mut cut_slots = vec![None, None, Some(anchor.clone())];
        fill_backward(
            &mut cut_slots,
            &[motion; 3],
            &[0, 40, 80],
            &[0, 0, 1],
            PropagationPolicy::default(),
            2,
        );
        assert!(cut_slots[0].is_none());

        let mut limited = vec![None, None, None, Some(anchor)];
        fill_backward(
            &mut limited,
            &[motion; 4],
            &[0, 40, 80, 120],
            &[1, 1, 1, 1],
            PropagationPolicy::default(),
            2,
        );
        assert!(limited[0].is_none(), "no debe propagarse sin limite");
        assert!(limited[1].is_some());
        assert!(cut_slots[1].is_none());

        // Un candidato entre el ancla y un hueco corta la cadena: antes se
        // saltaba y el hueco se propagaba desde el ancla con un solo paso.
        let mut candidate = anchor_like(1, CalibrationFrameState::Candidate);
        candidate.field_to_video_homography = None;
        let mut with_candidate = vec![
            None,
            Some(candidate),
            Some(anchor_like(2, CalibrationFrameState::Confirmed)),
        ];
        fill_backward(
            &mut with_candidate,
            &[motion; 3],
            &[0, 40, 80],
            &[1, 1, 1],
            PropagationPolicy::default(),
            4,
        );
        assert!(
            with_candidate[0].is_none(),
            "no se propaga a traves de un candidato"
        );
        assert_eq!(
            with_candidate[1].as_ref().unwrap().state,
            CalibrationFrameState::Candidate
        );
    }

    #[test]
    fn solo_mide_el_final_de_un_plano_que_viene_arrastrado() {
        let frame = |index: u32, state| CalibrationFrame {
            frame_index: index,
            timestamp_ms: index * 80,
            scene_id: 0,
            state,
            source: CalibrationSource::Automatic,
            observations: vec![],
            field_to_video_homography: None,
            camera: None,
            quality: None,
        };
        let anchor = frame(0, CalibrationFrameState::Confirmed);
        let moved = |index| Some(frame(index, CalibrationFrameState::Propagated));
        let slots = vec![Some(anchor.clone()), moved(1), moved(2), moved(3)];
        assert_eq!(super::scene_tail_to_anchor(&slots, 3), Some(3));
        // Recien medido, o sin cancha: no hay deriva que corregir.
        assert_eq!(super::scene_tail_to_anchor(&slots[..2], 3), None);
        assert_eq!(super::scene_tail_to_anchor(&[Some(anchor), None], 1), None);
        assert_eq!(super::scene_tail_to_anchor(&[], 1), None);
    }

    #[test]
    fn sin_cancha_reintenta_cada_vez_menos_seguido() {
        assert_eq!(lost_retry_gap(1, 12.5), 1);
        assert_eq!(lost_retry_gap(2, 12.5), 1);
        assert_eq!(lost_retry_gap(3, 12.5), 5);
        assert_eq!(lost_retry_gap(6, 12.5), 13);
        assert_eq!(lost_retry_gap(40, 25.0), 25);
        assert_eq!(lost_retry_gap(40, 2.0), 5);
    }

    fn anchor_like(
        frame_index: u32,
        state: CalibrationFrameState,
    ) -> shared_types::models::field_calibration::CalibrationFrame {
        shared_types::models::field_calibration::CalibrationFrame {
            frame_index,
            timestamp_ms: frame_index * 40,
            scene_id: 1,
            state,
            source: CalibrationSource::Manual,
            observations: vec![],
            field_to_video_homography: Some([1.0, 0.0, 10.0, 0.0, 1.0, 20.0, 0.0, 0.0, 1.0]),
            camera: None,
            quality: None,
        }
    }

    #[test]
    fn automatic_improvement_never_replaces_a_manual_anchor() {
        let mut file = FieldCalibrationFile {
            version: 1,
            video_path: "video.mp4".into(),
            start_ms: 0.0,
            end_ms: 1_000.0,
            fps: 25.0,
            video_width: 1_920,
            video_height: 1_080,
            video_bytes: 0,
            video_modified_ms: 0,
            field_length_m: 105.0,
            field_width_m: 68.0,
            proposal_model: "small".into(),
            refinement_model: "w18".into(),
            device: "CPU".into(),
            resumed_frames: 0,
            seconds: 0.0,
            confirmed_anchors: 1,
            candidate_frames: 0,
            propagated_frames: 0,
            gaps: 0,
            alignment: Vec::new(),
            lens_curvature: 0.0,
            frames: vec![shared_types::models::field_calibration::CalibrationFrame {
                frame_index: 2,
                timestamp_ms: 80,
                scene_id: 0,
                state: CalibrationFrameState::Confirmed,
                source: CalibrationSource::Manual,
                observations: vec![],
                field_to_video_homography: Some([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]),
                camera: None,
                quality: None,
            }],
        };
        let mut automatic = file.frames[0].clone();
        automatic.source = CalibrationSource::Improved;
        automatic.field_to_video_homography.as_mut().unwrap()[2] = 100.0;
        assert!(!upsert_by_priority(&mut file, automatic));
        assert_eq!(file.frames[0].source, CalibrationSource::Manual);
        assert_eq!(file.frames[0].field_to_video_homography.unwrap()[2], 0.0);
    }

    #[test]
    fn distributes_anchor_correction_across_the_transition() {
        let frame = |index: u32, tx: f64, state: CalibrationFrameState| {
            shared_types::models::field_calibration::CalibrationFrame {
                frame_index: index,
                timestamp_ms: index * 40,
                scene_id: 0,
                state,
                source: if state == CalibrationFrameState::Confirmed {
                    CalibrationSource::Automatic
                } else {
                    CalibrationSource::Propagated
                },
                observations: vec![],
                field_to_video_homography: Some([10.0, 0.0, tx, 0.0, 10.0, 20.0, 0.0, 0.0, 1.0]),
                camera: None,
                quality: None,
            }
        };
        let mut slots = vec![
            Some(frame(0, 0.0, CalibrationFrameState::Confirmed)),
            Some(frame(1, 30.0, CalibrationFrameState::Propagated)),
            Some(frame(2, 60.0, CalibrationFrameState::Propagated)),
            Some(frame(3, 0.0, CalibrationFrameState::Confirmed)),
        ];
        let motion = FrameMotion {
            camera: CameraMotion::IDENTITY,
            scene_change: 0.0,
            reliable: true,
        };
        reconcile_anchor_transitions(
            &mut slots,
            &[motion; 4],
            &[0, 40, 80, 120],
            &[0, 0, 0, 0],
            &FootballFieldGeometry::new(105.0, 68.0).unwrap(),
            tracking_engine::calibration::ImageSize::new(1920, 1080).unwrap(),
            PropagationPolicy::default(),
        );
        let tx1 = slots[1]
            .as_ref()
            .unwrap()
            .field_to_video_homography
            .unwrap()[2];
        let tx2 = slots[2]
            .as_ref()
            .unwrap()
            .field_to_video_homography
            .unwrap()[2];
        assert!(tx1 < 30.0 && tx2 < 60.0, "tx1={tx1}, tx2={tx2}");
        assert_eq!(
            slots[0]
                .as_ref()
                .unwrap()
                .field_to_video_homography
                .unwrap()[2],
            0.0
        );
        assert_eq!(
            slots[3]
                .as_ref()
                .unwrap()
                .field_to_video_homography
                .unwrap()[2],
            0.0
        );
    }

    #[test]
    fn repropaga_solo_entre_las_anclas_vecinas() {
        let frame = |index: u32, tx: f64, state: CalibrationFrameState, scene: u32| {
            shared_types::models::field_calibration::CalibrationFrame {
                frame_index: index,
                timestamp_ms: index * 40,
                scene_id: scene,
                state,
                source: if state == CalibrationFrameState::Confirmed {
                    CalibrationSource::Manual
                } else {
                    CalibrationSource::Propagated
                },
                observations: vec![],
                field_to_video_homography: Some([10.0, 0.0, tx, 0.0, 10.0, 20.0, 0.0, 0.0, 1.0]),
                camera: None,
                quality: None,
            }
        };
        // Escena 0: cuadros 0..=14 con anclas en 0, 6 y 12; escena 1: 15..=20.
        // Lo propagado viejo tiene tx = 99 para ver que se rehizo.
        let mut frames = Vec::new();
        for index in 0..=20_u32 {
            let scene = if index <= 14 { 0 } else { 1 };
            let state = if [0, 6, 12].contains(&index) {
                CalibrationFrameState::Confirmed
            } else {
                CalibrationFrameState::Propagated
            };
            let tx = if index == 6 {
                5.0
            } else if state == CalibrationFrameState::Confirmed {
                0.0
            } else {
                99.0
            };
            frames.push(frame(index, tx, state, scene));
        }
        let mut file = FieldCalibrationFile {
            version: 2,
            video_path: "video.mp4".into(),
            start_ms: 0.0,
            end_ms: 840.0,
            fps: 25.0,
            video_width: 1_920,
            video_height: 1_080,
            video_bytes: 0,
            video_modified_ms: 0,
            field_length_m: 105.0,
            field_width_m: 68.0,
            proposal_model: "small".into(),
            refinement_model: "w18".into(),
            device: "CPU".into(),
            resumed_frames: 0,
            seconds: 0.0,
            confirmed_anchors: 3,
            candidate_frames: 0,
            propagated_frames: 18,
            gaps: 0,
            alignment: Vec::new(),
            lens_curvature: 0.0,
            frames,
        };
        let motion = super::CachedMotion {
            matrix: CameraMotion::IDENTITY.m,
            scene_change: 0.0,
            reliable: true,
        };
        let sidecar = super::MotionSidecar {
            version: super::MOTION_VERSION,
            video_bytes: 0,
            video_modified_ms: 0,
            maximum_chain: 25,
            motions: vec![motion; 21],
            timestamps: (0..=20).map(|index| index * 40).collect(),
            scene_ids: (0..=20)
                .map(|index| if index <= 14 { 0 } else { 1 })
                .collect(),
        };
        let (low, high) = super::repropagate_around(&mut file, &sidecar, 6).unwrap();
        assert_eq!((low, high), (0, 12));
        let tx = |index: u32| {
            file.frames
                .iter()
                .find(|frame| frame.frame_index == index)
                .unwrap()
                .field_to_video_homography
                .unwrap()[2]
        };
        // Dentro del tramo: rehecho a partir de las anclas (ya no 99).
        for index in [1, 3, 5, 7, 9, 11] {
            assert!(tx(index) < 10.0, "cuadro {index}: tx = {}", tx(index));
        }
        // Las anclas no cambian; fuera del tramo y en otra escena, nada se toca.
        assert_eq!(tx(6), 5.0);
        assert_eq!(tx(13), 99.0);
        assert_eq!(tx(20), 99.0);
        assert_eq!(file.frames.len(), 21);
        assert!(
            file.frames
                .windows(2)
                .all(|pair| pair[0].frame_index < pair[1].frame_index)
        );
        // Sin el ancla corregida no hay tramo que rehacer.
        assert!(super::repropagate_around(&mut file, &sidecar, 3).is_err());
    }

    /// Prueba de punta a punta con un video local (no corre por defecto):
    /// TOBBY_TEST_FIELD_VIDEO=ruta TOBBY_TEST_FIELD_DESDE_MS=1914264.4 \
    /// cargo test -p app --release calibra_un_tramo_real -- --ignored --nocapture
    #[test]
    #[ignore]
    fn calibra_un_tramo_real() {
        let Some(video) = std::env::var_os("TOBBY_TEST_FIELD_VIDEO") else {
            return;
        };
        let start: f64 = std::env::var("TOBBY_TEST_FIELD_DESDE_MS")
            .ok()
            .and_then(|value| value.parse().ok())
            .unwrap_or(0.0);
        let duration: f64 = std::env::var("TOBBY_TEST_FIELD_DURACION_MS")
            .ok()
            .and_then(|value| value.parse().ok())
            .unwrap_or(20_000.0);
        let output = std::env::temp_dir().join("tobby-calibracion-campo-prueba.json");
        let app = tauri::test::mock_app();
        let mut request = FieldCalibrationRequest {
            id: "prueba-campo".into(),
            video_path: video.to_string_lossy().into_owned(),
            start_ms: start,
            end_ms: start + duration,
            fps: Some(12.5),
            detection_interval_ms: None,
            field_length_m: 105.0,
            field_width_m: 68.0,
            output_path: output.to_string_lossy().into_owned(),
            force: true,
        };
        if let Some(delay_ms) = std::env::var("TOBBY_TEST_FIELD_CANCEL_MS")
            .ok()
            .and_then(|value| value.parse::<u64>().ok())
        {
            let cancel = Arc::new(AtomicBool::new(false));
            let trigger = cancel.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(delay_ms));
                trigger.store(true, Ordering::Relaxed);
            });
            assert!(matches!(
                run(app.handle(), &request, cancel.as_ref()),
                Ok(Outcome::Canceled)
            ));
            request.force = false;
        }
        match run(app.handle(), &request, &AtomicBool::new(false)) {
            Ok(Outcome::Finished(message)) => eprintln!("{message} -> {}", output.display()),
            Ok(Outcome::Canceled) => panic!("no deberia cancelarse"),
            Err(error) => panic!("{error}"),
        }
        let file: FieldCalibrationFile =
            serde_json::from_slice(&std::fs::read(&output).unwrap()).unwrap();
        if std::env::var_os("TOBBY_TEST_FIELD_CANCEL_MS").is_some() {
            assert!(
                file.resumed_frames > 0,
                "la segunda pasada no reutilizo ningun cuadro"
            );
        }
        eprintln!(
            "anclas={} propagados={} huecos={} segundos={:.1}",
            file.confirmed_anchors, file.propagated_frames, file.gaps, file.seconds
        );
        assert!(file.confirmed_anchors > 0);
        let rejected = file
            .frames
            .iter()
            .filter(|frame| frame.state == CalibrationFrameState::Rejected)
            .count();
        assert_eq!(
            file.confirmed_anchors
                + file.candidate_frames
                + file.propagated_frames
                + file.gaps
                + rejected,
            (duration / 1_000.0 * file.fps).round() as usize
        );
    }
}
