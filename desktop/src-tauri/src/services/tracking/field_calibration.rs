//! Calibracion automatica de cancha por tramo, con progreso y cancelacion.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{SyncSender, sync_channel};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use shared_types::models::field_calibration::{
    CalibrationFrame, CalibrationFrameQuality, CalibrationFrameState, CalibrationSource,
    FootballLandmark,
};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tracking_engine::calibration::{
    CalibrationDevice, CalibrationPolicy, Correspondence, DecodedLandmark, FieldDetector,
    FootballFieldGeometry, Homography, ImageSize, Lens, LensFrame, LineSample, PitchOptics,
    PitchShift, PropagationInput, PropagationPolicy, RansacConfig, RefinementSource, SearchPace,
    ShotOptics, ShotTracker, TrackedFrame, TrackedPitch, TrackerState, VideoPointPixels,
    align_camera_projection_to_homography, calibrate_landmarks, calibrate_with_fallback,
    camera_from_homography, estimate_homography_ransac, find_line_samples, find_pitch,
    measure_alignment, propagate_frame, refine_with_lens, settle_frame, small_v2_manifest,
    smooth_projected_homographies, undistort_samples, w18_manifest,
};
use tracking_engine::pacing;
use tracking_engine::player_tracking::RgbImage;
use tracking_engine::player_tracking::camera::{CameraEstimator, FrameMotion, PointMatch};
use tracking_engine::player_tracking::geometry::CameraMotion;
use tracking_engine::player_tracking::video::{
    FrameGrid, FrameReader, describe_images, probe_rate, probe_size,
};

use super::automated_tracking::{find_file, runtime_ready};
use super::pitch_size::{self, PitchSizeSource};
use super::turns::Turns;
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
/// Con mas esquinas la cancha se mueve en promedio 0,014 px y se tarda el doble.
const MOTION_CORNERS: usize = 260;
/// Cuadros leidos por adelantado mientras se busca la cancha.
const FRAMES_AHEAD: usize = 2;
/// Tras un corte se espera un poco antes de usar los modelos: una cortinilla dura menos y los
/// cuadros saltados se completan hacia atras.
const CUT_PAUSE_FRAMES: usize = 3;
/// Hasta aqui (px de un video de 720p) una correccion a mano es la misma cancha mejor puesta;
/// mas lejos es otra cancha.
const SAME_PITCH_PX: f64 = 25.0;
/// Puntos de pintura que hacen de un cuadro una medida propia.
const MEASURED_POINTS: usize = 20;
const CACHE_VERSION: u32 = 7;
const FILE_VERSION: u32 = 4;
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
    /// Donde se guardan las medidas de la cancha de este video (`pitch_size`). Si todavia no se
    /// saben, antes de calibrar se recorre el partido para medirla.
    #[serde(default)]
    pub pitch_size_path: Option<String>,
    /// Medirla otra vez aunque ya se sepan.
    #[serde(default)]
    pub remeasure: bool,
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
    /// Largo y ancho que se pidieron, si el video mostro que la cancha mide otra cosa.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requested_size: Option<[f64; 2]>,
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
    /// Vale para los cuadros que no son de ningun plano de `shots`.
    #[serde(default)]
    pub lens_curvature: f64,
    /// Los planos seguidos por su pintura, sin superponerse.
    #[serde(default)]
    pub shots: Vec<CalibrationShot>,
    /// Cuadros por segundo del video, como fraccion. Cada medida es entonces de un cuadro exacto
    /// (ver `FrameGrid`); si falta, de lo que se viera en ese instante.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_rate: Option<[u32; 2]>,
    /// Que trae cada cuadro del video desde el primero medido (ver `describe_images`).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub images: String,
    /// Lo que habia en el ultimo cuadro corregido, hasta que la correccion llegue a sus vecinos.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    replaced: Option<ReplacedFrame>,
    pub frames: Vec<CalibrationFrame>,
}

/// La camara de un plano seguido por su pintura. No se mueve de sitio: solo gira y hace zoom.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalibrationShot {
    pub first_frame: u32,
    pub last_frame: u32,
    /// Posicion de la camara (m): a lo largo, a lo ancho y hacia abajo.
    pub center: [f64; 3],
    /// Curvatura de la lente: terminos en r² y r⁴ (ver `Lens`).
    pub curvature: [f64; 2],
    /// Centro optico respecto al del video, en medios anchos. Ya va dentro de las homografias.
    pub principal: [f64; 2],
    /// Cuanto bajan las lineas de meta y las bandas respecto al centro de la cancha (m).
    pub crown: [f64; 2],
}

impl CalibrationShot {
    fn new(frame_index: usize, optics: &ShotOptics) -> Self {
        Self {
            first_frame: frame_index as u32,
            last_frame: frame_index as u32,
            center: optics.center,
            curvature: [optics.k, optics.k2],
            principal: optics.principal,
            crown: optics.crown,
        }
    }

    fn optics(&self) -> ShotOptics {
        ShotOptics {
            center: self.center,
            k: self.curvature[0],
            k2: self.curvature[1],
            principal: self.principal,
            crown: self.crown,
        }
    }

    fn contains(&self, frame_index: usize) -> bool {
        (self.first_frame as usize..=self.last_frame as usize).contains(&frame_index)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReplacedFrame {
    frame_index: u32,
    homography: [f64; 9],
}

impl FieldCalibrationFile {
    fn video(&self) -> Result<ImageSize, String> {
        ImageSize::new(self.video_width, self.video_height).map_err(|error| error.to_string())
    }

    fn geometry(&self) -> Result<FootballFieldGeometry, String> {
        FootballFieldGeometry::new(self.field_length_m, self.field_width_m)
            .map_err(|error| error.to_string())
    }

    fn requested_size(&self) -> [f64; 2] {
        self.requested_size.unwrap_or([self.field_length_m, self.field_width_m])
    }

    /// El plano seguido por su pintura al que pertenece un cuadro.
    fn shot_at(&self, frame_index: usize) -> Option<&CalibrationShot> {
        self.shots.iter().find(|shot| shot.contains(frame_index))
    }

    /// Lente y cesped con los que se lee la homografia de un cuadro.
    fn optics_at(&self, frame_index: usize) -> Result<PitchOptics, String> {
        let video = self.video()?;
        Ok(match self.shot_at(frame_index) {
            Some(shot) => PitchOptics::of_shot(&shot.optics(), &self.geometry()?, video),
            None => PitchOptics {
                lens: Lens::new(self.lens_curvature, video),
                surface: None,
            },
        })
    }

    /// Recuerda lo que hay en un cuadro que se va a corregir (ver `spread_correction`).
    fn remember(&mut self, frame_index: u32) {
        let current = self.frames.iter().find(|frame| frame.frame_index == frame_index);
        self.replaced = current
            .and_then(|frame| frame.field_to_video_homography)
            .map(|homography| ReplacedFrame {
                frame_index,
                homography,
            });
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

/// En que instantes del video se mide la cancha.
#[derive(Debug, Clone, Copy)]
struct Sampling {
    start_ms: f64,
    fps: f64,
    /// `None` si el video no reparte sus cuadros por igual.
    grid: Option<FrameGrid>,
}

impl Sampling {
    fn new(source_rate: Option<[u32; 2]>, start_ms: f64, wanted_fps: f64) -> Self {
        let grid = source_rate.map(|rate| FrameGrid::new(rate, start_ms / 1_000.0, wanted_fps));
        // Con seis decimales el numero que se guarda es el mismo que se lee.
        let short = |value: f64| (value * 1.0e6).round() / 1.0e6;
        Self {
            start_ms: grid.map_or(start_ms, |grid| short(grid.start_s() * 1_000.0)),
            fps: grid.map_or(wanted_fps, |grid| short(grid.fps())),
            grid,
        }
    }

    fn of_file(file: &FieldCalibrationFile) -> Self {
        Self::new(file.source_rate, file.start_ms, file.fps)
    }

    fn time_ms(&self, sample: usize) -> f64 {
        self.start_ms + sample as f64 * 1_000.0 / self.fps
    }

    /// Cuantas medidas caben hasta `end_ms`.
    fn count(&self, end_ms: f64) -> usize {
        ((end_ms - self.start_ms) * self.fps / 1_000.0 - 1.0e-6).ceil().max(1.0) as usize
    }

    /// La medida mas cercana a un instante del video, y si es de la imagen que se ve ahi.
    fn sample_at(&self, video_ms: f64) -> Option<(usize, bool)> {
        if let Some(grid) = self.grid {
            return grid.sample_at(video_ms / 1_000.0);
        }
        let sample = ((video_ms - self.start_ms) * self.fps / 1_000.0).round();
        (sample >= 0.0).then(|| {
            let sample = sample as usize;
            (sample, (self.time_ms(sample) - video_ms).abs() <= 1.0)
        })
    }

    /// Lee `count` medidas desde `first`.
    fn open(
        &self,
        video: &Path,
        first: usize,
        count: usize,
        (width, height): (usize, usize),
    ) -> Result<FrameReader, String> {
        let ffmpeg = ffmpeg::background_command("ffmpeg");
        match self.grid {
            Some(grid) => {
                let grid = grid.from_sample(first);
                FrameReader::spawn_grid(ffmpeg, video, &grid, count, width, height)
            }
            None => {
                let (start_s, length_s) = (self.time_ms(first) / 1_000.0, count as f64 / self.fps);
                FrameReader::spawn(ffmpeg, video, start_s, length_s, self.fps, width, height)
            }
        }
        .map_err(|error| error.to_string())
    }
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
    tracker: TrackerState,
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
    tracker: Vec<TrackerState>,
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

fn open_proposal() -> Result<(FieldDetector, Vec<String>), String> {
    open_detector(&model_path("TOBBY_FIELD_SMALL_MODEL", SMALL_MODEL_FILE)?, small_v2_manifest())
}

/// La peticion con lo que mide la cancha de este video, y si el clip puede afinarlo: lo que puso el
/// usuario se respeta. Si todavia no se sabe, recorre antes el partido para medirla y lo guarda.
/// `None`: el usuario lo detuvo. El modelo que se abre queda en `opened` para la calibracion.
fn with_pitch_size<R: Runtime>(
    app: &AppHandle<R>,
    request: &FieldCalibrationRequest,
    cancel: &AtomicBool,
    size: (usize, usize),
    opened: &mut Option<(FieldDetector, Vec<String>)>,
) -> Result<Option<(FieldCalibrationRequest, bool)>, String> {
    let mut request = request.clone();
    let Some(path) = request.pitch_size_path.clone().map(PathBuf::from) else {
        return Ok(Some((request, false)));
    };
    let mut known = pitch_size::read(&path).filter(|_| !request.remeasure);
    if known.is_none() {
        let usual = FootballFieldGeometry::new(request.field_length_m, request.field_width_m)
            .map_err(|error| error.to_string())?;
        let (detector, _) = opened.insert(open_proposal()?);
        let video = Path::new(&request.video_path);
        let mut paced = Instant::now();
        let survey = pitch_size::survey(video, size, &usual, detector, |look, looks| {
            pacing::give_way(paced.elapsed());
            paced = Instant::now();
            let message = format!("midiendo la cancha: {look} de {looks}");
            emit(app, &request, FieldCalibrationStatus::Running, 0.0, Some(message));
            !cancel.load(Ordering::Relaxed)
        });
        if cancel.load(Ordering::Relaxed) {
            return Ok(None);
        }
        // Sin el recorrido se puede calibrar igual, con las medidas de siempre.
        match survey.and_then(|file| pitch_size::write(&path, &file).map(|()| file)) {
            Ok(file) => known = Some(file),
            Err(error) => log::warn!("no se pudo medir la cancha: {error}"),
        }
    }
    let Some(file) = known else {
        return Ok(Some((request, false)));
    };
    request.field_length_m = file.length_m;
    request.field_width_m = file.width_m;
    Ok(Some((request, file.source == PitchSizeSource::Survey)))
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

/// Que hacer alrededor de un cuadro corregido dentro de un plano seguido por su pintura.
enum Correction {
    /// Los vecinos ya se acercaron a la correccion: primer y ultimo cuadro cambiados.
    Spread(usize, usize),
    /// No habia cancha en ese cuadro: se completan los huecos de al lado.
    Fill,
    /// Es otra cancha: la que se seguia alrededor no sirve.
    Replace,
}

/// Una correccion a mano dentro de un plano seguido por su pintura. Los cuadros de alrededor ya
/// son precisos: se acercan a ella poco a poco durante un segundo, para que no salte.
fn spread_correction(
    file: &mut FieldCalibrationFile,
    shot: CalibrationShot,
    frame_index: usize,
) -> Result<Correction, String> {
    let (video, geometry) = (file.video()?, file.geometry()?);
    let optics = file.optics_at(frame_index)?;
    let replaced = file
        .replaced
        .take()
        .filter(|replaced| replaced.frame_index as usize == frame_index);
    let corrected = file
        .frames
        .iter()
        .find(|frame| frame.frame_index as usize == frame_index)
        .and_then(|frame| frame.field_to_video_homography);
    let (Some(replaced), Some(corrected)) = (replaced, corrected) else {
        return Ok(Correction::Fill);
    };
    let seen = optics.visible_marks(&corrected, &geometry, video);
    let near = SAME_PITCH_PX * f64::from(video.height) / 720.0;
    let shift = optics
        .gap_px(&replaced.homography, &seen)
        .filter(|gap| *gap <= near)
        .and_then(|_| PitchShift::between(&replaced.homography, &corrected, video));
    let Some(shift) = shift else {
        return Ok(Correction::Replace);
    };
    // Otra correccion cercana manda en su lado.
    let mut reach = [(file.fps.round() as usize).max(2); 2];
    for frame in file.frames.iter().filter(|frame| is_fixed_anchor(frame)) {
        let other = frame.frame_index as usize;
        if other != frame_index && shot.contains(other) {
            let side = &mut reach[usize::from(other > frame_index)];
            *side = (*side).min(other.abs_diff(frame_index));
        }
    }
    let (mut low, mut high) = (frame_index, frame_index);
    for frame in &mut file.frames {
        let index = frame.frame_index as usize;
        let distance = index.abs_diff(frame_index);
        let near = 1.0 - distance as f64 / reach[usize::from(index > frame_index)] as f64;
        let Some(homography) = frame.field_to_video_homography else {
            continue;
        };
        if near <= 0.0 || index == frame_index || !shot.contains(index) || is_fixed_anchor(frame) {
            continue;
        }
        let moved = shift.apply(&homography, near * near * (3.0 - 2.0 * near));
        frame.field_to_video_homography = Some(moved);
        frame.camera = frame
            .camera
            .map(|camera| align_camera_projection_to_homography(camera, moved));
        (low, high) = (low.min(index), high.max(index));
    }
    Ok(Correction::Spread(low, high))
}

/// Las comparaciones con el video de un tramo rehecho ya no valen y sin decodificarlo no se pueden
/// repetir: mejor sin dato que uno viejo.
fn forget_alignment(file: &mut FieldCalibrationFile, from_ms: u32, to_ms: u32) {
    file.alignment
        .retain(|check| !(from_ms..=to_ms).contains(&check.timestamp_ms));
}

/// Rehace la calibracion solo entre las anclas confirmadas vecinas de `frame_index`
/// (dentro de su escena), con las mismas etapas que la calibracion completa:
/// propagacion hacia adelante, relleno hacia atras, reparto de la correccion entre
/// anclas, suavizado y camara. Devuelve el tramo rehecho (primer y ultimo cuadro).
/// En un plano seguido por su pintura casi siempre alcanza con `spread_correction`.
fn repropagate_around(
    file: &mut FieldCalibrationFile,
    sidecar: &MotionSidecar,
    frame_index: usize,
) -> Result<(usize, usize), String> {
    let total = sidecar.motions.len();
    if frame_index >= total {
        return Err("el cuadro esta fuera de los movimientos guardados".into());
    }
    let shot = file.shot_at(frame_index).copied();
    let correction = match shot {
        Some(shot) => Some(spread_correction(file, shot, frame_index)?),
        None => None,
    };
    if let Some(Correction::Spread(low, high)) = correction {
        forget_alignment(file, sidecar.timestamps[low], sidecar.timestamps[high]);
        return Ok((low, high));
    }
    let geometry = file.geometry()?;
    let video_size = file.video()?;
    let policy = PropagationPolicy::default();
    let all_motions: Vec<FrameMotion> = sidecar
        .motions
        .iter()
        .copied()
        .map(FrameMotion::from)
        .collect();
    let scene = sidecar.scene_ids[frame_index];
    let is_anchor = |frame: &CalibrationFrame| match correction {
        None => frame.state == CalibrationFrameState::Confirmed,
        Some(Correction::Replace) => is_fixed_anchor(frame),
        Some(_) => frame.field_to_video_homography.is_some(),
    };
    // Las homografias de otro plano se leen con otra lente: ahi no se entra.
    let reachable = |index: usize| match &shot {
        Some(shot) => {
            shot.contains(index) && index.abs_diff(frame_index) <= sidecar.maximum_chain
        }
        None => file.shot_at(index).is_none(),
    };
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
    while low > 0 && sidecar.scene_ids[low - 1] == scene && reachable(low - 1) {
        low -= 1;
        if anchors.contains_key(&low) {
            break;
        }
    }
    let mut high = frame_index;
    while high + 1 < total && sidecar.scene_ids[high + 1] == scene && reachable(high + 1) {
        high += 1;
        if anchors.contains_key(&high) {
            break;
        }
    }
    // Solo las anclas quedan; lo demas del tramo se vuelve a calcular.
    let mut slots: Vec<Option<CalibrationFrame>> = (low..=high)
        .map(|index| {
            let mut frame = anchors.get(&index)?.clone();
            frame.state = CalibrationFrameState::Confirmed;
            Some(frame)
        })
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
    // Las anclas quedan tal como estaban.
    let anchored = |frame: &CalibrationFrame| anchors.contains_key(&(frame.frame_index as usize));
    rebuilt.retain(|frame| !anchored(frame));
    file.frames.retain(|frame| {
        !(low..=high).contains(&(frame.frame_index as usize)) || anchored(frame)
    });
    file.frames.extend(rebuilt);
    file.frames.sort_by_key(|frame| frame.frame_index);
    forget_alignment(file, timestamps[0], timestamps[timestamps.len() - 1]);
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
    file.replaced = None;
    persist(path, &file)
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
    sampling: &Sampling,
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
        start_ms: sampling.start_ms,
        end_ms: request.end_ms,
        fps: sampling.fps,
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
        tracker: Vec::new(),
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
            && chunk.timestamps.len() == chunk.scene_ids.len()
            && chunk.scene_ids.len() == chunk.tracker.len();
        if !complete {
            break;
        }
        let size = chunk.tracker.size();
        if let Some(was) = cache.tracker.last().map(TrackerState::size).filter(|&was| was != size) {
            resize_frames(cache.frame_slots.iter_mut().map(Option::as_mut), was, size);
        }
        cache.frame_slots.extend(chunk.frame_slots);
        cache.motions.extend(chunk.motions);
        cache.timestamps.extend(chunk.timestamps);
        cache.scene_ids.extend(chunk.scene_ids);
        cache.tracker.push(chunk.tracker);
    }
    Some(cache)
}

/// Agrega a la cache parcial los cuadros desde `*written` (o la empieza de cero con
/// su encabezado si `*written == 0`). Antes se reescribia entera en cada punto de
/// control: en un partido completo eran ~1350 reescrituras de un JSON creciente.
/// Los cuadros que todavia esperan a que aparezca la cancha quedan para el siguiente.
#[allow(clippy::too_many_arguments)]
fn persist_cache(
    path: &Path,
    key: &CalibrationCacheKey,
    frame_slots: &[Option<CalibrationFrame>],
    motions: &[FrameMotion],
    timestamps: &[u32],
    scene_ids: &[u32],
    tracker: &ShotTracker,
    written: &mut usize,
) -> Result<(), String> {
    use std::io::Write;
    let ready = tracker.settled().min(frame_slots.len());
    let start = (*written).min(ready);
    if start == ready && start > 0 {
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
        frame_slots: frame_slots[start..ready].to_vec(),
        motions: motions[start..ready]
            .iter()
            .copied()
            .map(CachedMotion::from)
            .collect(),
        timestamps: timestamps[start..ready].to_vec(),
        scene_ids: scene_ids[start..ready].to_vec(),
        tracker: tracker.save(start),
    };
    serde_json::to_writer(&mut out, &chunk).map_err(|error| error.to_string())?;
    out.write_all(b"\n").map_err(line_error)?;
    out.flush().map_err(line_error)?;
    *written = ready;
    Ok(())
}

fn completed_file_matches(file: &FieldCalibrationFile, key: &CalibrationCacheKey) -> bool {
    file.version == FILE_VERSION
        && same_pitch_and_video(file, key)
        && file.start_ms == key.start_ms
        && file.end_ms == key.end_ms
        && file.fps == key.fps
        && file.proposal_model == key.proposal_model
        && file.refinement_model == key.refinement_model
}

fn same_pitch_and_video(file: &FieldCalibrationFile, key: &CalibrationCacheKey) -> bool {
    same_video(file, key) && file.requested_size() == [key.field_length_m, key.field_width_m]
}

/// La cancha pedida o, si con ella este clip ya mostro que mide otra cosa, esa.
fn starting_pitch(
    existing: Option<&FieldCalibrationFile>,
    key: &CalibrationCacheKey,
) -> Result<FootballFieldGeometry, String> {
    match existing.filter(|file| same_pitch_and_video(file, key)) {
        Some(file) => file.geometry(),
        None => FootballFieldGeometry::new(key.field_length_m, key.field_width_m)
            .map_err(|error| error.to_string()),
    }
}

fn same_video(file: &FieldCalibrationFile, key: &CalibrationCacheKey) -> bool {
    file.video_path == key.video_path
        && file.video_bytes == key.video_bytes
        && file.video_modified_ms == key.video_modified_ms
        && file.video_width == key.video_width
        && file.video_height == key.video_height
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
    // Directo al disco, sin armar antes una copia entera en memoria (un partido completo son
    // decenas de MB de JSON). El anterior sigue ahi hasta que el nuevo esta escrito.
    core_db::workspace::replace_file(path, |out| {
        serde_json::to_writer(out, file).map_err(std::io::Error::from)
    })
    .map_err(|error| error.to_string())
}

/// La calibracion de un video que empieza `shift_ms` mas tarde y dura `length_ms`: la misma cancha,
/// con las horas y los numeros de cuadro del archivo nuevo. `None` si ahi no queda nada medido.
fn trimmed(mut file: FieldCalibrationFile, shift_ms: f64, length_ms: f64) -> Option<FieldCalibrationFile> {
    let sampling = Sampling::of_file(&file);
    let first = ((shift_ms - sampling.start_ms) * sampling.fps / 1_000.0 - 1.0e-6).ceil().max(0.0) as usize;
    let start_ms = sampling.time_ms(first) - shift_ms;
    let end_ms = (file.end_ms - shift_ms).min(length_ms);
    if end_ms <= start_ms {
        return None;
    }
    let count = ((end_ms - start_ms) * sampling.fps / 1_000.0 - 1.0e-6).ceil().max(1.0) as usize;
    let first = first as u32;
    let last = first + count as u32 - 1;
    file.frames.retain(|frame| (first..=last).contains(&frame.frame_index));
    if file.frames.is_empty() {
        return None;
    }
    for frame in &mut file.frames {
        frame.timestamp_ms = (f64::from(frame.timestamp_ms) - shift_ms).round().max(0.0) as u32;
        frame.frame_index -= first;
    }
    file.shots.retain(|shot| shot.last_frame >= first && shot.first_frame <= last);
    for shot in &mut file.shots {
        shot.first_frame = shot.first_frame.max(first) - first;
        shot.last_frame = shot.last_frame.min(last) - first;
    }
    file.alignment.retain(|check| f64::from(check.timestamp_ms) >= shift_ms && f64::from(check.timestamp_ms) - shift_ms <= end_ms);
    for check in &mut file.alignment {
        check.timestamp_ms = (f64::from(check.timestamp_ms) - shift_ms).round() as u32;
    }
    (file.start_ms, file.end_ms, file.fps) = (start_ms, end_ms, sampling.fps);
    // El recorte recodifica el video: de cada medida queda su hora, no su cuadro exacto.
    file.source_rate = None;
    file.images = String::new();
    file.replaced = None;
    refresh_counts(&mut file);
    Some(file)
}

/// Al recortar el video de una secuencia, su cancha pasa al archivo nuevo. `false` si no habia.
#[tauri::command(async)]
pub fn field_calibration_trim(from: String, to: String, video_path: String, shift_ms: f64, length_ms: f64) -> Result<bool, String> {
    let Some(file) = read_existing(Path::new(&from))?.and_then(|file| trimmed(file, shift_ms, length_ms)) else {
        return Ok(false);
    };
    let metadata = std::fs::metadata(&video_path).map_err(|error| error.to_string())?;
    let file = FieldCalibrationFile { video_bytes: metadata.len(), video_modified_ms: modified_millis(&metadata), video_path, ..file };
    persist(Path::new(&to), &file).map(|()| true)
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

/// Un cuadro corregido por la persona, o una mejora que pidio, listo para otra calibracion.
struct FixedAnchor {
    /// Con la homografia de una camara sin lente, como empieza toda calibracion.
    frame: CalibrationFrame,
    /// Donde quedaron las marcas de la cancha en el video.
    seen: Vec<Correspondence>,
}

impl FixedAnchor {
    /// La misma imagen en una cancha de otras medidas: cada punto que se puso sigue siendo su
    /// marca.
    fn resize(&mut self, was: [f64; 2], geometry: &FootballFieldGeometry, video: ImageSize) {
        let seen = observed_marks(&self.frame, geometry);
        if let Some(homography) = PitchOptics::plain(video).fit(&seen) {
            self.frame.field_to_video_homography = Some(homography);
            self.seen = seen;
            return;
        }
        let now = size_of(geometry);
        resize_frames([Some(&mut self.frame)], was, now);
        for point in &mut self.seen {
            point.field_m.x *= now[0] / was[0];
            point.field_m.y *= now[1] / was[1];
        }
    }
}

fn size_of(geometry: &FootballFieldGeometry) -> [f64; 2] {
    let field = geometry.dimensions();
    [field.length_m, field.width_m]
}

/// Las homografias de una cancha en otra de otras medidas: las esquinas y el centro caen en el
/// mismo lugar del video.
fn resize_frames<'a>(
    frames: impl IntoIterator<Item = Option<&'a mut CalibrationFrame>>,
    was: [f64; 2],
    now: [f64; 2],
) {
    for frame in frames.into_iter().flatten() {
        for row in frame.field_to_video_homography.iter_mut().flat_map(|h| h.chunks_exact_mut(3)) {
            row[0] *= was[0] / now[0];
            row[1] *= was[1] / now[1];
        }
    }
}

/// El video mostro que la cancha mide otra cosa: lo que ya estaba puesto pasa a esas medidas.
fn resize_pitch(
    geometry: &mut FootballFieldGeometry,
    now: &FootballFieldGeometry,
    frame_slots: &mut [Option<CalibrationFrame>],
    anchors: &mut HashMap<u32, FixedAnchor>,
    video: ImageSize,
) {
    let was = size_of(geometry);
    resize_frames(frame_slots.iter_mut().map(Option::as_mut), was, size_of(now));
    for anchor in anchors.values_mut() {
        anchor.resize(was, now, video);
    }
    *geometry = now.clone();
}

/// Las del archivo anterior, en el cuadro de esta calibracion donde se ve la misma imagen: el
/// archivo es uno por video, y el tramo o los instantes medidos pueden ser otros. `pitch` es la
/// cancha de esta calibracion, que puede no medir lo mismo.
fn fixed_anchors_for(
    existing: Option<FieldCalibrationFile>,
    key: &CalibrationCacheKey,
    sampling: &Sampling,
    pitch: &FootballFieldGeometry,
) -> HashMap<u32, FixedAnchor> {
    let Some(file) = existing.filter(|file| same_video(file, key)) else {
        return HashMap::new();
    };
    let count = sampling.count(key.end_ms);
    let (Ok(geometry), Ok(video)) = (file.geometry(), file.video()) else {
        return HashMap::new();
    };
    let plain = PitchOptics::plain(video);
    let was = size_of(&geometry);
    file.frames
        .iter()
        .filter(|frame| is_fixed_anchor(frame))
        .filter_map(|frame| {
            let homography = frame.field_to_video_homography?;
            let optics = file.optics_at(frame.frame_index as usize).ok()?;
            let seen = optics.visible_marks(&homography, &geometry, video);
            let (sample, same_image) = sampling.sample_at(f64::from(frame.timestamp_ms))?;
            if sample >= count {
                return None;
            }
            let mut frame = frame.clone();
            frame.frame_index = sample as u32;
            if !same_image {
                // La camara pudo moverse un poco hasta esta otra imagen: orienta la busqueda, pero
                // no reemplaza lo que se mida.
                frame.source = CalibrationSource::Improved;
            }
            if optics != plain {
                frame.field_to_video_homography = plain.fit(&seen).or(Some(homography));
            }
            let mut anchor = FixedAnchor { frame, seen };
            if was != size_of(pitch) {
                anchor.resize(was, pitch, video);
            }
            Some((sample as u32, anchor))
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

/// Los puntos de un cuadro, en la cancha y en el video.
fn observed_marks(frame: &CalibrationFrame, geometry: &FootballFieldGeometry) -> Vec<Correspondence> {
    let marks = frame.observations.iter().map(|point| {
        let [x, y] = point.position_px;
        Correspondence {
            field_m: geometry.point(point.landmark),
            video_px: VideoPointPixels { x, y },
            confidence: point.confidence,
        }
    });
    marks.collect()
}

/// La cancha que sale de unos puntos vistos en el video, con la lente y el cesped del cuadro.
fn frame_from_points(
    mut points: Vec<DecodedLandmark>,
    [frame_index, timestamp_ms, scene_id]: [u32; 3],
    optics: &PitchOptics,
    geometry: &FootballFieldGeometry,
    video: ImageSize,
    ransac: RansacConfig,
    policy: CalibrationPolicy,
) -> Result<CalibrationFrame, String> {
    undistort_landmarks(&mut points, optics.lens);
    let attempt = calibrate_landmarks(
        &points,
        geometry,
        video,
        frame_index,
        timestamp_ms,
        scene_id,
        ransac,
        policy,
    )
    .map_err(|error| error.to_string())?;
    let mut frame = attempt.frame;
    distort_observations(&mut frame, optics.lens);
    if optics.surface.is_some()
        && let Some(mut homography) = frame.field_to_video_homography
    {
        let seen = observed_marks(&frame, geometry);
        // Lo de arriba supuso un cesped plano, y los extremos de la cancha bajan varios pixeles:
        // al principio se aceptan puntos mas lejanos.
        for reach in [4.0, 2.0, 1.0] {
            let mut used = seen.clone();
            used.retain(|point| {
                optics
                    .gap_px(&homography, std::slice::from_ref(point))
                    .is_some_and(|gap| gap <= reach * ransac.reprojection_threshold_px)
            });
            homography = optics.fit(&used).unwrap_or(homography);
        }
        frame.field_to_video_homography = Some(homography);
        finish_cameras(std::slice::from_mut(&mut frame), geometry, video);
    }
    Ok(frame)
}

/// Lo que corrigio la persona manda tambien dentro de un plano seguido por su pintura. Las mejoras
/// automaticas no: ahi la cancha ya se midio mejor.
fn apply_manual_anchors(
    file: &mut FieldCalibrationFile,
    anchors: &HashMap<u32, FixedAnchor>,
    sidecar: &MotionSidecar,
) -> Result<(), String> {
    let (video, geometry) = (file.video()?, file.geometry()?);
    let mut manual: Vec<&FixedAnchor> = anchors
        .values()
        .filter(|anchor| anchor.frame.source == CalibrationSource::Manual)
        .filter(|anchor| file.shot_at(anchor.frame.frame_index as usize).is_some())
        .collect();
    manual.sort_by_key(|anchor| anchor.frame.frame_index);
    for anchor in manual {
        let mut frame = anchor.frame.clone();
        let index = frame.frame_index as usize;
        let fitted = file.optics_at(index)?.fit(&anchor.seen);
        frame.field_to_video_homography = fitted.or(frame.field_to_video_homography);
        (frame.timestamp_ms, frame.scene_id) = (sidecar.timestamps[index], sidecar.scene_ids[index]);
        finish_cameras(std::slice::from_mut(&mut frame), &geometry, video);
        file.remember(frame.frame_index);
        upsert_by_priority(file, frame);
        repropagate_around(file, sidecar, index)?;
    }
    file.replaced = None;
    Ok(())
}

/// Un cuadro del video con lo que se movio el fondo desde el anterior.
struct FilmFrame {
    pixels: Vec<u8>,
    motion: FrameMotion,
    matches: Vec<PointMatch>,
}

/// Lee el video y mide el movimiento del fondo, en un hilo aparte: es la mitad del trabajo y no
/// depende de donde este la cancha. Termina con el video, y entonces devuelve cuanto cambio cada
/// uno de sus cuadros, o cuando nadie espera mas.
fn film(
    mut reader: FrameReader,
    resumed_frames: usize,
    sender: SyncSender<Result<FilmFrame, String>>,
) -> Vec<f32> {
    pacing::work_in_background();
    let (width, height) = (reader.width, reader.height);
    let mut camera = CameraEstimator::with_work_height(15.0, MOTION_WORK_HEIGHT)
        .with_corners(MOTION_CORNERS)
        .with_fast_pans();
    let mut index = 0;
    loop {
        let frame = match reader.next_frame() {
            Ok(Some(data)) => {
                // Lo reutilizado no se vuelve a medir: solo hace falta su ultimo cuadro para seguir.
                let motion = if index + 1 < resumed_frames {
                    FrameMotion {
                        camera: CameraMotion::IDENTITY,
                        scene_change: 0.0,
                        reliable: false,
                    }
                } else {
                    let image = RgbImage {
                        data,
                        width,
                        height,
                    };
                    camera.step(&image, &[])
                };
                Ok(FilmFrame {
                    pixels: data.to_vec(),
                    motion,
                    matches: camera.matches().to_vec(),
                })
            }
            Ok(None) => return reader.changes(),
            Err(error) => Err(error.to_string()),
        };
        let failed = frame.is_err();
        if sender.send(frame).is_err() || failed {
            return Vec::new();
        }
        index += 1;
    }
}

/// Los cuadros seguidos por su pintura, como se guardan. El mejor medido de cada `window` queda
/// como ancla.
fn tracked_frames(
    pitch: &TrackedPitch,
    timestamps: &[u32],
    scene_ids: &[u32],
    window: usize,
) -> Vec<CalibrationFrame> {
    let mut anchors: HashMap<(usize, usize), (usize, usize)> = HashMap::new();
    let known = || pitch.frames.iter().enumerate().filter_map(|(i, f)| Some((i, f.as_ref()?)));
    for (index, frame) in known().filter(|(_, frame)| frame.points >= MEASURED_POINTS) {
        let best = anchors.entry((frame.shot, index / window)).or_default();
        if frame.points > best.0 {
            *best = (frame.points, index);
        }
    }
    known()
        .map(|(index, frame)| {
            let anchor = anchors
                .get(&(frame.shot, index / window))
                .is_some_and(|&(_, best)| best == index);
            let (state, source) = if anchor {
                (CalibrationFrameState::Confirmed, CalibrationSource::Automatic)
            } else {
                (CalibrationFrameState::Propagated, CalibrationSource::Propagated)
            };
            CalibrationFrame {
                frame_index: index as u32,
                timestamp_ms: timestamps[index],
                scene_id: scene_ids[index],
                state,
                source,
                observations: Vec::new(),
                field_to_video_homography: Some(frame.homography),
                camera: Some(frame.camera),
                quality: anchor.then(|| tracked_quality(frame)),
            }
        })
        .collect()
}

fn tracked_quality(frame: &TrackedFrame) -> CalibrationFrameQuality {
    let ratio = frame.points as f64 / frame.expected.max(1) as f64;
    CalibrationFrameQuality {
        candidate_count: frame.expected as u32,
        inlier_count: frame.points as u32,
        inlier_ratio: ratio.min(1.0),
        median_reprojection_px: frame.median_px,
        p95_reprojection_px: frame.p95_px,
        spatial_coverage: 1.0,
        condition_number: 1.0,
        orientation_valid: true,
        physically_valid: true,
    }
}

/// La camara de cada tramo seguido. Un cuadro del metodo anterior corta el tramo: su homografia
/// se lee con otra lente.
fn calibration_shots(pitch: &TrackedPitch, others: &[CalibrationFrame]) -> Vec<CalibrationShot> {
    let others: HashSet<usize> = others.iter().map(|frame| frame.frame_index as usize).collect();
    let mut shots: Vec<CalibrationShot> = Vec::new();
    let mut current = None;
    for (index, frame) in pitch.frames.iter().enumerate() {
        let Some(frame) = frame else {
            if others.contains(&index) {
                current = None;
            }
            continue;
        };
        if current == Some(frame.shot) {
            shots.last_mut().expect("tramo abierto").last_frame = index as u32;
        } else {
            shots.push(CalibrationShot::new(index, &pitch.shots[frame.shot]));
            current = Some(frame.shot);
        }
    }
    shots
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
    let wanted_fps = request
        .fps
        .filter(|fps| fps.is_finite() && *fps > 0.0 && *fps <= 60.0)
        .unwrap_or(DEFAULT_FPS);
    let (width, height) =
        probe_size(ffmpeg::command("ffprobe"), &video).map_err(|error| error.to_string())?;
    let source_rate = probe_rate(ffmpeg::command("ffprobe"), &video);
    let sampling = Sampling::new(source_rate, request.start_ms, wanted_fps);
    let fps = sampling.fps;
    let expected_frames = sampling.count(request.end_ms);
    let mut opened = None;
    let sized = with_pitch_size(app, request, cancel, (width, height), &mut opened)?;
    let Some((request, refines_size)) = &sized else {
        return Ok(Outcome::Canceled);
    };
    let key = calibration_key(
        request,
        &video,
        &sampling,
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
    let (mut proposal, proposal_failures) = match opened {
        Some(opened) => opened,
        None => open_proposal()?,
    };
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
    let reader = sampling.open(&video, 0, expected_frames, (width, height))?;
    // Con las medidas del recorrido previo se parte siempre de ellas: cada vez las afina el clip.
    let starting = existing.as_ref().filter(|_| !refines_size);
    let mut geometry = starting_pitch(starting, &key)?;
    let video_size =
        ImageSize::new(width as u32, height as u32).map_err(|error| error.to_string())?;
    // Las anclas corregidas por el usuario y las mejoras W18 son decisiones
    // explícitas. Una nueva propagación las conserva; las detecciones
    // automáticas normales sí se vuelven a calcular.
    let mut fixed_anchors = fixed_anchors_for(existing, &key, &sampling, &geometry);
    let detection_interval = ((request
        .detection_interval_ms
        .filter(|value| value.is_finite() && *value > 0.0)
        .unwrap_or(DEFAULT_DETECTION_INTERVAL_MS)
        / 1_000.0)
        * fps)
        .round()
        .max(1.0) as usize;
    // Sigue cada plano por la pintura de la cancha. Donde no puede, queda el metodo anterior:
    // los puntos de la red, arrastrados por el movimiento de la camara.
    let new_tracker =
        || ShotTracker::new(&geometry, video_size, expected_frames).refine_size(*refines_size);
    let mut tracker = new_tracker();
    let saved_cache = available_cache
        .filter(|cache| cache.tracker.iter().all(|state| tracker.restore(state)));
    if saved_cache.is_none() {
        tracker = new_tracker();
    }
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
    if tracker.geometry() != &geometry {
        // Lo guardado a medias ya venia con otras medidas.
        resize_pitch(&mut geometry, tracker.geometry(), &mut [], &mut fixed_anchors, video_size);
    }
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
    let mut pace = SearchPace::default();
    // Cuadros que ya estan en la cache parcial (al reanudar, los reutilizados).
    let mut cache_written = resumed_frames;

    let tail_anchor_frames = (TAIL_ANCHOR_MS / 1_000.0 * fps).ceil() as usize;
    let alignment_interval = ((ALIGNMENT_INTERVAL_MS / 1_000.0 * fps).round() as usize).max(1);
    let mut line_samples: Vec<(usize, Vec<LineSample>)> = Vec::new();
    let mut painted_samples = Vec::new();
    let same_pitch_px = SAME_PITCH_PX * height as f64 / 720.0;
    let mut drift_streak = 0usize;
    let mut retry_drift = 0usize;
    // Copia del cuadro anterior: al llegar un corte, es el ultimo de su plano.
    let mut last_image: Vec<u8> = Vec::new();

    let mut index = 0_usize;
    let (sender, receiver) = sync_channel(FRAMES_AHEAD);
    let filming = std::thread::Builder::new()
        .name("calibracion-video".into())
        .spawn(move || film(reader, resumed_frames, sender))
        .map_err(|error| error.to_string())?;
    // Al salir antes de tiempo se cierra el canal y el otro hilo termina solo.
    let mut paced = Instant::now();
    for frame in receiver {
        pacing::give_way(paced.elapsed());
        paced = Instant::now();
        let FilmFrame {
            pixels,
            motion,
            matches,
        } = frame?;
        if cancel.load(Ordering::Relaxed) {
            persist_cache(
                &cache_path(output_path),
                &key,
                &frame_slots,
                &motions,
                &timestamps,
                &scene_ids,
                &tracker,
                &mut cache_written,
            )?;
            return Ok(Outcome::Canceled);
        }
        let image = RgbImage {
            data: &pixels,
            width,
            height,
        };
        if index < resumed_frames {
            if !tracker.has_pitch(index)
                && let Some(frame) = frame_slots[index].as_ref()
                && let Some(h) = frame.field_to_video_homography
                && matches!(
                    frame.state,
                    CalibrationFrameState::Confirmed | CalibrationFrameState::Propagated
                )
            {
                let samples = find_line_samples(&image, h, &geometry);
                if index.is_multiple_of(alignment_interval) {
                    line_samples.push((index, samples.clone()));
                }
                if frame.state == CalibrationFrameState::Propagated {
                    painted_samples.push((index, samples));
                }
            }
            // Decodificar sigue siendo necesario para llegar al punto exacto,
            // pero se omiten inferencia y flujo optico ya almacenados.
            if index + 1 == resumed_frames {
                last_image = pixels;
            }
            index += 1;
            continue;
        }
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
            pace.restart((index + CUT_PAUSE_FRAMES).min(expected_frames.saturating_sub(1)));
        }
        let timestamp_ms = sampling.time_ms(index).round() as u32;
        timestamps.push(timestamp_ms);
        scene_ids.push(scene_id);
        tracker.step(&image, &matches, is_cut);
        let fixed = fixed_anchors.get(&(index as u32));
        if let Some(anchor) = fixed
            && let Some(homography) = anchor.frame.field_to_video_homography
        {
            // Lo que corrigio la persona manda: si lo que se venia siguiendo es otra cancha, se
            // empieza de nuevo desde ahi.
            let gap = tracker
                .optics()
                .zip(tracker.homography())
                .and_then(|(optics, current)| optics.gap_px(&current, &anchor.seen));
            let other_pitch = gap.is_some_and(|gap| gap > same_pitch_px);
            if other_pitch && anchor.frame.source == CalibrationSource::Manual {
                tracker.restart();
            }
            if tracker.needs_anchor() {
                tracker.anchor(homography);
            }
        }
        let mut followed = !tracker.needs_anchor();
        if followed {
            // El resultado sale al cerrar el plano (`ShotTracker::finish`).
            previous = None;
        }
        let fixed = fixed
            .filter(|_| !followed)
            .map(|anchor| anchor.frame.clone());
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
        let measured = propagated
            .as_ref()
            .filter(|_| fixed.is_none())
            .and_then(|f| f.field_to_video_homography)
            .map(|h| find_line_samples(&image, h, &geometry));
        let alignment = measured.as_ref().and_then(|s| {
            measure_alignment(
                s,
                propagated.as_ref()?.field_to_video_homography?,
                &geometry,
            )
        });
        drift_streak = if alignment
            .as_ref()
            .is_some_and(|a| a.lines >= 3 && (a.mean_m > 0.45 || a.worst_line_m > 0.9))
        {
            drift_streak + 1
        } else {
            0
        };
        let drift = drift_streak >= 2 && index >= retry_drift;
        if drift {
            retry_drift = index + (fps * 0.5).ceil() as usize;
        }
        let scheduled = !followed
            && fixed.is_none()
            && (previous.is_some() || pace.is_due(index))
            && (previous.is_none()
                || is_cut
                || !motion.reliable
                || propagated.is_none()
                || chain_expired);
        let search = (scheduled || drift).then(|| {
            find_pitch(
                &mut tracker,
                &mut proposal,
                &mut refinement,
                &image,
                index as u32,
                timestamp_ms,
                scene_id,
                pace.worth(index, fps),
            )
        });
        followed |= search.as_ref().is_some_and(|search| search.locked);
        if tracker.geometry() != &geometry {
            resize_pitch(
                &mut geometry,
                tracker.geometry(),
                &mut frame_slots,
                &mut fixed_anchors,
                video_size,
            );
            line_samples.clear();
            painted_samples.clear();
        }
        let detected = search
            .as_ref()
            .filter(|_| !followed)
            .and_then(|search| search.calibration.as_ref().ok())
            .map(|cascade| cascade.selected.clone())
            .map(|mut candidate| {
                // La red puede confundir las marcas. Si la pintura la desmiente queda como
                // propuesta para corregir a mano, no como cancha.
                if candidate.frame.state == CalibrationFrameState::Confirmed
                    && let Some(homography) = candidate.frame.field_to_video_homography
                    && tracker.denies(homography)
                {
                    candidate.frame.state = CalibrationFrameState::Candidate;
                }
                candidate
            })
            .filter(|candidate| {
                if scheduled {
                    return true;
                }
                // Una redetección extra debe mejorar las mismas marcas visibles.
                let Some(h) = candidate.frame.field_to_video_homography else {
                    return false;
                };
                let new = measured
                    .as_ref()
                    .and_then(|s| measure_alignment(s, h, &geometry));
                alignment.as_ref().zip(new).is_some_and(|(a, b)| {
                    b.lines >= a.lines
                        && b.mean_m < a.mean_m * 0.9
                        && b.worst_line_m <= a.worst_line_m
                })
            });

        let selected = match (fixed, detected) {
            _ if followed => None,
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
            let sparse = index.is_multiple_of(alignment_interval);
            if selected.state == CalibrationFrameState::Propagated
                && let Some(samples) = measured
            {
                if sparse {
                    line_samples.push((index, samples.clone()));
                }
                painted_samples.push((index, samples));
            } else if previous.is_some()
                && sparse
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
        if previous.is_some() || followed {
            pace.restart(index + 1);
        } else if let Some(search) = &search {
            pace.missed(index, fps, search);
        }
        last_image = pixels;
        index += 1;
        if index.is_multiple_of(CACHE_CHECKPOINT_FRAMES) {
            persist_cache(
                &cache_path(output_path),
                &key,
                &frame_slots,
                &motions,
                &timestamps,
                &scene_ids,
                &tracker,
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
                    "{device} · {resumed_frames} cuadros reutilizados · cancha en {} de {index} cuadros",
                    (0..index)
                        .filter(|&i| tracker.has_pitch(i) || frame_slots[i].is_some())
                        .count()
                )),
            );
        }
    }
    let changes = filming
        .join()
        .map_err(|_| "se interrumpio la lectura del video")?;
    let images = sampling.grid.map_or(String::new(), |grid| {
        let is_cut = |sample: &usize| scene_ids[*sample] != scene_ids[*sample - 1];
        let between = |sample: usize| (sample - 1) * grid.step() + 1..=sample * grid.step();
        describe_images(&changes, (1..index).filter(is_cut).map(between))
    });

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

    // Lo seguido por la pintura reemplaza al metodo anterior, y sus cadenas no lo cruzan: para
    // el, cada hueco entre planos seguidos es una escena.
    let pitch = tracker.finish();
    if pitch.size != size_of(&geometry) {
        let now = FootballFieldGeometry::new(pitch.size[0], pitch.size[1])
            .map_err(|error| error.to_string())?;
        resize_pitch(&mut geometry, &now, &mut frame_slots, &mut fixed_anchors, video_size);
        line_samples.clear();
        painted_samples.clear();
    }
    let (pitch_size, requested) =
        (size_of(&geometry), [request.field_length_m, request.field_width_m]);
    let mut stretches = Vec::with_capacity(index);
    for current in 0..index {
        let tracked = |i: usize| pitch.frames[i].is_some();
        if tracked(current) {
            frame_slots[current] = None;
        }
        let same = current > 0
            && scene_ids[current - 1] == scene_ids[current]
            && tracked(current - 1) == tracked(current);
        let last = stretches.last().copied().unwrap_or(0);
        stretches.push(if same { last } else { last + 1 });
    }
    // Segunda pasada hacia atras: completa los cuadros anteriores a una ancla
    // sin cruzar cortes ni transiciones que Lucas-Kanade marco como dudosas.
    fill_backward(
        &mut frame_slots,
        &motions,
        &timestamps,
        &stretches,
        propagation_policy,
        maximum_propagation_chain,
    );
    reconcile_anchor_transitions(
        &mut frame_slots,
        &motions,
        &timestamps,
        &stretches,
        &geometry,
        video_size,
        propagation_policy,
    );

    let mut frames: Vec<_> = frame_slots.into_iter().flatten().collect();
    smooth_projected_homographies(&mut frames, &geometry, video_size, 2);
    for frame in &mut frames {
        frame.scene_id = scene_ids[frame.frame_index as usize];
    }
    let lens_curvature = correct_lens(&mut frames, &line_samples, &geometry, video_size);
    if lens_curvature == 0.0 {
        tracking_engine::calibration::refine_painted_lines(
            &mut frames,
            &painted_samples,
            &geometry,
            video_size,
        );
    }
    drop(painted_samples);
    finish_cameras(&mut frames, &geometry, video_size);
    let mut alignment = alignment_checks(
        &frames,
        &line_samples,
        &geometry,
        Lens::new(lens_curvature, video_size),
    );
    for (at, frame) in pitch.frames.iter().enumerate().step_by(alignment_interval) {
        if let Some(found) = frame.as_ref().and_then(|frame| frame.alignment) {
            alignment.push(AlignmentCheck {
                timestamp_ms: timestamps[at],
                mean_m: found.mean_m,
                worst_line_m: found.worst_line_m,
            });
        }
    }
    alignment.sort_by_key(|check| check.timestamp_ms);
    let shots = calibration_shots(&pitch, &frames);
    frames.extend(tracked_frames(&pitch, &timestamps, &scene_ids, detection_interval));
    frames.sort_by_key(|frame| frame.frame_index);
    drop(pitch);
    // Movimientos de camara por cuadro: con ellos una correccion manual se propaga
    // solo entre sus anclas vecinas, sin volver a decodificar ni inferir.
    let sidecar = MotionSidecar {
        version: MOTION_VERSION,
        video_bytes: key.video_bytes,
        video_modified_ms: key.video_modified_ms,
        maximum_chain: maximum_propagation_chain,
        motions: motions.into_iter().map(CachedMotion::from).collect(),
        timestamps,
        scene_ids,
    };
    if let Err(error) = persist_motions(output_path, &sidecar) {
        log::warn!("calibracion de campo: no se guardaron los movimientos: {error}");
    }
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
    let mut file = FieldCalibrationFile {
        version: FILE_VERSION,
        video_path: request.video_path.clone(),
        start_ms: sampling.start_ms,
        end_ms: request.end_ms,
        fps,
        video_width: width as u32,
        video_height: height as u32,
        video_bytes: key.video_bytes,
        video_modified_ms: key.video_modified_ms,
        field_length_m: pitch_size[0],
        field_width_m: pitch_size[1],
        requested_size: (pitch_size != requested).then_some(requested),
        proposal_model: proposal_manifest.model_version,
        refinement_model: refinement_manifest.model_version,
        device: device.clone(),
        resumed_frames,
        seconds: started.elapsed().as_secs_f64(),
        confirmed_anchors: 0,
        candidate_frames: 0,
        propagated_frames: 0,
        gaps,
        alignment,
        lens_curvature,
        shots,
        source_rate,
        images,
        replaced: None,
        frames,
    };
    // Lo corregido a mano mientras se calibraba ya esta en el archivo: tambien se conserva.
    let corrected = fixed_anchors_for(read_existing(output_path)?, &key, &sampling, &geometry);
    fixed_anchors.extend(corrected.into_iter().filter(|(_, anchor)| anchor.frame.source == CalibrationSource::Manual));
    apply_manual_anchors(&mut file, &fixed_anchors, &sidecar)?;
    refresh_counts(&mut file);
    persist(output_path, &file)?;
    let _ = std::fs::remove_file(cache_path(output_path));
    // Unos centimetros son el ajuste de siempre, no otra cancha.
    let another = file.requested_size.filter(|size| (0..2).any(|i| (size[i] - pitch_size[i]).abs() > 1.0));
    let measured = another.map_or_else(String::new, |_| {
        format!("; la cancha mide {:.1} x {:.1} m", file.field_length_m, file.field_width_m)
    });
    Ok(Outcome::Finished(format!(
        "{} anclas, {} propagados, {} huecos en {:.1} s con {} ({} reutilizados){measured}",
        file.confirmed_anchors,
        file.propagated_frames,
        file.gaps,
        file.seconds,
        file.device,
        file.resumed_frames
    )))
}

/// Solo una calibracion a la vez.
static TURNS: Turns = Turns::new();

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
            pacing::work_in_background();
            let turn = TURNS.wait(&cancel, || {
                let waiting = "en espera: se está calibrando la cancha de otra secuencia";
                emit(&app, &request, FieldCalibrationStatus::Running, 0.0, Some(waiting.into()));
            });
            // Un panico no debe dejar la calibracion «en curso» para siempre.
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                if turn.is_some() { run(&app, &request, &cancel) } else { Ok(Outcome::Canceled) }
            }))
            .unwrap_or_else(|_| Err("fallo inesperado al calibrar la cancha".into()));
            drop(turn);
            match result {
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

#[tauri::command(async)]
pub fn field_calibration_save_manual(
    request: ManualCalibrationRequest,
) -> Result<CalibrationFrame, String> {
    let path = Path::new(&request.output_path);
    let mut file = read_existing(path)?.ok_or("primero debe existir una calibracion del clip")?;
    if request.points.len() < 4 {
        return Err("se necesitan al menos cuatro puntos no alineados".into());
    }
    let (video, geometry) = (file.video()?, file.geometry()?);
    let points = request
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
    let frame = frame_from_points(
        points,
        [request.frame_index, request.timestamp_ms, request.scene_id],
        &file.optics_at(request.frame_index as usize)?,
        &geometry,
        video,
        RansacConfig::for_video(video),
        CalibrationPolicy::default(),
    )?;
    if frame.state == CalibrationFrameState::Rejected {
        return Err("los puntos no forman una geometria de cancha confiable".into());
    }
    file.remember(frame.frame_index);
    upsert_by_priority(&mut file, frame.clone());
    refresh_counts(&mut file);
    persist(path, &file)?;
    let _ = std::fs::remove_file(cache_path(path));
    Ok(frame)
}

#[tauri::command(async)]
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
    let index = request.frame_index as usize;
    let mut reader = Sampling::of_file(&file).open(&video_path, index, 1, (width, height))?;
    let data = reader
        .next_frame()
        .map_err(|error| error.to_string())?
        .ok_or("ffmpeg no entrego el cuadro solicitado")?;
    let image = RgbImage {
        data,
        width,
        height,
    };
    let points = detector.infer(&image).map_err(|error| error.to_string())?;
    let (video, geometry) = (file.video()?, file.geometry()?);
    let model_input = manifest.input_size().map_err(|error| error.to_string())?;
    let place = [request.frame_index, request.timestamp_ms, request.scene_id];
    let from_points = |points: Vec<DecodedLandmark>, optics: &PitchOptics| {
        frame_from_points(
            points,
            place,
            optics,
            &geometry,
            video,
            RansacConfig::for_model(video, model_input),
            CalibrationPolicy::for_model(video, model_input),
        )
    };
    let optics = file.optics_at(index)?;
    let current = file
        .frames
        .iter()
        .find(|frame| frame.frame_index == request.frame_index);
    let frame = if let Some(shot) = file.shot_at(index).copied() {
        // En un plano seguido por su pintura la camara ya se conoce: los puntos de la red solo
        // dicen hacia donde mira, y la cancha se apoya otra vez en las lineas del cuadro.
        let rough = from_points(points.clone(), &PitchOptics::plain(video))
            .ok()
            .and_then(|frame| frame.field_to_video_homography);
        match settle_frame(&image, &geometry, shot.optics(), &points, rough) {
            Some(homography) => {
                let mut frame = CalibrationFrame {
                    frame_index: request.frame_index,
                    timestamp_ms: request.timestamp_ms,
                    scene_id: request.scene_id,
                    state: CalibrationFrameState::Confirmed,
                    source: CalibrationSource::Improved,
                    observations: Vec::new(),
                    field_to_video_homography: Some(homography),
                    camera: current.and_then(|frame| frame.camera),
                    quality: current.and_then(|frame| frame.quality.clone()),
                };
                finish_cameras(std::slice::from_mut(&mut frame), &geometry, video);
                frame
            }
            None if current.is_some_and(|frame| frame.field_to_video_homography.is_some()) => {
                return Err("este cuadro ya sigue las lineas: no se encontro nada mejor".into());
            }
            None => from_points(points, &optics)?,
        }
    } else {
        from_points(points, &optics)?
    };
    if frame.state == CalibrationFrameState::Rejected {
        return Err("W18 no encontro una geometria confiable en este cuadro".into());
    }
    file.remember(frame.frame_index);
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
        calibration_shots, field_calibration_save_manual, fill_backward, is_fixed_anchor, persist,
        persist_cache, read_cache, read_existing, reconcile_anchor_transitions, run,
        tracked_frames, upsert_by_priority, validate_request,
    };
    use super::{CalibrationShot, ShotOptics, TrackedFrame, TrackedPitch, camera_from_homography};
    use super::{
        FILE_VERSION, FixedAnchor, HashMap, Sampling, fixed_anchors_for, starting_pitch,
    };
    use super::{observed_marks, resize_pitch};
    use super::{FieldCalibrationJobs, FieldCalibrationStatus, emit};
    use shared_types::models::field_calibration::{
        CalibrationFrame, CalibrationFrameState, CalibrationSource, FootballLandmark,
        LandmarkObservation,
    };
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;
    use tauri::Manager;
    use tracking_engine::calibration::PropagationPolicy;
    use tracking_engine::calibration::{
        FootballFieldGeometry, Homography, ImageSize, PitchOptics, ShotTracker, VideoPointPixels,
    };
    use tracking_engine::player_tracking::{CameraMotion, RgbImage};
    use tracking_engine::player_tracking::camera::FrameMotion;

    /// La clave con la que se vuelve a calibrar el mismo clip.
    fn key_of(file: &FieldCalibrationFile) -> CalibrationCacheKey {
        CalibrationCacheKey {
            video_path: file.video_path.clone(),
            video_bytes: file.video_bytes,
            video_modified_ms: file.video_modified_ms,
            start_ms: file.start_ms,
            end_ms: file.end_ms,
            fps: file.fps,
            video_width: file.video_width,
            video_height: file.video_height,
            field_length_m: file.field_length_m,
            field_width_m: file.field_width_m,
            proposal_model: file.proposal_model.clone(),
            refinement_model: file.refinement_model.clone(),
        }
    }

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
            pitch_size_path: None,
            remeasure: false,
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
        // Cada cuadro es un plano nuevo: solo el ultimo espera todavia a que aparezca la cancha.
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let size = ImageSize::new(64, 36).unwrap();
        let mut tracker = ShotTracker::new(&geometry, size, 8);
        let black = RgbImage {
            data: &[0; 64 * 36 * 3],
            width: 64,
            height: 36,
        };
        let mut written = 0;
        tracker.step(&black, &[], true);
        tracker.step(&black, &[], true);
        let frame = Some(anchor_like(0, CalibrationFrameState::Propagated));
        persist_cache(
            &path,
            &key,
            &[frame.clone(), None],
            &[motion; 2],
            &[0, 40],
            &[0, 1],
            &tracker,
            &mut written,
        )
        .unwrap();
        assert_eq!(read_cache(&path, &key).unwrap().motions.len(), 1);
        // El siguiente punto de control solo agrega los cuadros nuevos. Para entonces el video ya
        // mostro que la cancha mide otra cosa.
        let measured = FootballFieldGeometry::new(100.0, 71.0).unwrap();
        let mut tracker = ShotTracker::new(&measured, size, 8);
        for _ in 0..4 {
            tracker.step(&black, &[], true);
        }
        persist_cache(
            &path,
            &key,
            &[frame, None, None, None],
            &[motion; 4],
            &[0, 40, 80, 120],
            &[0, 1, 2, 3],
            &tracker,
            &mut written,
        )
        .unwrap();
        assert_eq!(written, 3);
        assert_eq!(std::fs::read_to_string(&path).unwrap().lines().count(), 3);
        let cache = read_cache(&path, &key).unwrap();
        assert_eq!(cache.timestamps, vec![0, 40, 80]);
        // El seguidor vuelve al mismo punto.
        let mut resumed = ShotTracker::new(&geometry, size, 8);
        assert!(cache.tracker.iter().all(|state| resumed.restore(state)));
        assert_eq!(resumed.len(), 3);
        // Todo queda con las ultimas medidas, tambien lo guardado antes.
        assert_eq!(resumed.geometry(), &measured);
        let resized = cache.frame_slots[0].as_ref().unwrap().field_to_video_homography.unwrap();
        assert_eq!(resized, [1.05, 0.0, 10.0, 0.0, 68.0 / 71.0, 20.0, 0.0, 0.0, 1.0]);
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
            timestamp_ms: 544_240,
            scene_id: 0,
            state: CalibrationFrameState::Confirmed,
            source: CalibrationSource::Manual,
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
            requested_size: None,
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
            shots: Vec::new(),
            source_rate: None,
            images: String::new(),
            replaced: None,
            frames: vec![anchor],
        };
        // Recortado desde el segundo 540: la misma medida, con la hora y el numero del archivo nuevo.
        let cut = super::trimmed(file.clone(), 540_000.0, 5_000.0).unwrap();
        assert_eq!((cut.start_ms, cut.end_ms), (0.0, 5_000.0));
        assert_eq!((cut.frames[0].frame_index, cut.frames[0].timestamp_ms), (53, 4_240));
        assert_eq!(cut.confirmed_anchors, 1);
        assert!(super::trimmed(file.clone(), 545_000.0, 1_000.0).is_none());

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
        let anchors = |file: &FieldCalibrationFile, key: &CalibrationCacheKey, rate| {
            let sampling = Sampling::new(rate, key.start_ms, key.fps);
            let pitch = starting_pitch(Some(file), key).unwrap();
            let anchors = fixed_anchors_for(Some(file.clone()), key, &sampling, &pitch);
            let found = anchors.values().map(|anchor| (anchor.frame.frame_index, anchor.frame.source));
            found.collect::<Vec<_>>()
        };
        let manual = |sample| vec![(sample, CalibrationSource::Manual)];
        // Mismo inicio, fps y video (aunque cambie el final o el modelo): se conserva.
        assert_eq!(anchors(&file, &key, None), manual(103));
        assert_eq!(anchors(&file, &key, Some([50, 1])), manual(103));
        // Otro tramo del mismo video: queda donde se ve la misma imagen, o fuera.
        let clip = |start_ms, end_ms| CalibrationCacheKey {
            start_ms,
            end_ms,
            ..key.clone()
        };
        assert_eq!(anchors(&file, &clip(540_000.0, 556_000.0), Some([50, 1])), manual(53));
        assert_eq!(anchors(&file, &clip(2_509_000.0, 2_519_000.0), Some([50, 1])), vec![]);
        assert_eq!(anchors(&file, &clip(536_000.0, 544_000.0), Some([50, 1])), vec![]);
        // Se mide cada dos cuadros de 30 por segundo: 247 es de los que no se miden, y la
        // correccion solo orienta en el siguiente.
        assert_eq!(
            anchors(&file, &key, Some([30, 1])),
            vec![(124, CalibrationSource::Improved)]
        );
        // El video mostro que la cancha mide otra cosa: sigue siendo la que se pidio.
        let measured = FieldCalibrationFile {
            field_length_m: 101.4,
            field_width_m: 71.4,
            requested_size: Some([105.0, 68.0]),
            ..file.clone()
        };
        assert_eq!(anchors(&measured, &key, None), manual(103));
        // Otro video en la misma ruta de salida.
        let other = CalibrationCacheKey {
            video_path: "otro.mp4".into(),
            ..key.clone()
        };
        assert_eq!(anchors(&file, &other, None), vec![]);
        // El usuario, o el recorrido previo, cambio las medidas de la cancha: lo corregido a mano
        // sigue en el mismo lugar del video.
        let smaller = CalibrationCacheKey {
            field_length_m: 100.0,
            ..key
        };
        assert_eq!(anchors(&file, &smaller, None), manual(103));
        let sampling = Sampling::new(None, smaller.start_ms, smaller.fps);
        let pitch = starting_pitch(Some(&file), &smaller).unwrap();
        let moved = fixed_anchors_for(Some(file), &smaller, &sampling, &pitch);
        let field_to_video = moved[&103].frame.field_to_video_homography.unwrap();
        let corner = pitch.point(FootballLandmark::BottomRightCorner);
        assert_eq!([corner.x, corner.y], [100.0, 68.0]);
        let corner = Homography { field_to_video }.project(corner).unwrap();
        assert!((corner.x - 105.0).hypot(corner.y - 68.0) < 1.0e-9);
    }

    #[test]
    fn mide_cuadros_exactos_y_los_mismos_al_releer_el_archivo() {
        for (rate, start_ms, samples) in [
            ([30_000, 1_001], 700_123.0, 16),
            ([25, 1], 700_123.0, 13),
            ([50, 1], 1_666_160.0, 13),
        ] {
            let sampling = Sampling::new(Some(rate), start_ms, 12.5);
            let source_ms = 1_000.0 * f64::from(rate[1]) / f64::from(rate[0]);
            assert!((0.0..source_ms).contains(&(start_ms - sampling.start_ms)));
            assert_eq!(sampling.count(start_ms + 1_000.0), samples);
            for sample in [0, 7, 90_000] {
                let source = sampling.time_ms(sample) / source_ms;
                assert!((source - source.round()).abs() < 0.02, "{rate:?} {source}");
                assert_eq!(sampling.sample_at(sampling.time_ms(sample)), Some((sample, true)));
            }
            let again = Sampling::new(Some(rate), sampling.start_ms, sampling.fps);
            assert_eq!(again.grid, sampling.grid);
            assert_eq!((again.start_ms, again.fps), (sampling.start_ms, sampling.fps));
        }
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
            requested_size: None,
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
            shots: Vec::new(),
            source_rate: None,
            images: String::new(),
            replaced: None,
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
        let lens = file.optics_at(5).unwrap().lens;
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

        // Al recalibrar, la correccion vuelve a la forma de una camara sin lente.
        let saved: FieldCalibrationFile =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        let (key, sampling) = (key_of(&saved), Sampling::of_file(&saved));
        let anchors = fixed_anchors_for(Some(saved), &key, &sampling, &geometry);
        let anchor = &anchors[&5];
        let plain = PitchOptics::plain(ImageSize::new(1_920, 1_080).unwrap());
        let matrix = anchor.frame.field_to_video_homography.unwrap();
        let gap = plain.gap_px(&matrix, &anchor.seen).unwrap();
        assert!(anchor.seen.len() > 60 && gap < 12.0, "{gap}");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn lo_corregido_a_mano_pasa_a_las_medidas_que_muestra_el_video() {
        let video = ImageSize::new(1_920, 1_080).unwrap();
        let [believed, real] = [[105.0, 68.0], [101.0, 71.0]]
            .map(|[length, width]| FootballFieldGeometry::new(length, width).unwrap());
        let truth = [14.0, 2.0, 100.0, 0.5, 9.0, 160.0, 0.0002, 0.003, 1.0];
        let seen = |landmark| {
            let homography = Homography { field_to_video: truth };
            homography.project(real.point(landmark)).unwrap()
        };
        let observations = [
            FootballLandmark::TopLeftCorner,
            FootballLandmark::TopRightCorner,
            FootballLandmark::BottomRightCorner,
            FootballLandmark::BottomLeftCorner,
            FootballLandmark::HalfwayTop,
            FootballLandmark::CenterCircleLeft,
        ]
        .map(|landmark| {
            let VideoPointPixels { x, y } = seen(landmark);
            LandmarkObservation {
                landmark,
                position_px: [x, y],
                confidence: 1.0,
                source: CalibrationSource::Manual,
            }
        });
        let mut frame = anchor_like(4, CalibrationFrameState::Confirmed);
        frame.observations = observations.to_vec();
        let marks = observed_marks(&frame, &believed);
        frame.field_to_video_homography = PitchOptics::plain(video).fit(&marks);
        let mut anchors = HashMap::from([(4, FixedAnchor { frame: frame.clone(), seen: marks })]);
        // Un cuadro del metodo anterior no trae puntos: se estira.
        let mut slots = [None, Some(anchor_like(1, CalibrationFrameState::Propagated))];
        let stretched = slots[1].as_ref().unwrap().field_to_video_homography;
        let mut geometry = believed.clone();
        resize_pitch(&mut geometry, &real, &mut slots, &mut anchors, video);
        assert_eq!(geometry, real);
        let place = |homography: Option<[f64; 9]>, geometry: &FootballFieldGeometry, landmark| {
            let homography = Homography { field_to_video: homography.unwrap() };
            homography.project(geometry.point(landmark)).unwrap()
        };
        let gap = |a: VideoPointPixels, b: VideoPointPixels| (a.x - b.x).hypot(a.y - b.y);
        for landmark in [FootballLandmark::HalfwayBottom, FootballLandmark::CenterCircleRight] {
            let found = place(anchors[&4].frame.field_to_video_homography, &real, landmark);
            assert!(gap(found, seen(landmark)) < 0.01);
        }
        let corner = FootballLandmark::BottomRightCorner;
        let before = place(stretched, &believed, corner);
        let after = place(slots[1].as_ref().unwrap().field_to_video_homography, &real, corner);
        assert!(gap(before, after) < 1.0e-6);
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
            requested_size: None,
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
            shots: Vec::new(),
            source_rate: None,
            images: String::new(),
            replaced: None,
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
            requested_size: None,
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
            shots: Vec::new(),
            source_rate: None,
            images: String::new(),
            replaced: None,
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

    /// Un cuadro de Recording 9 seguido por su pintura, con la camara de su plano.
    const TRACKED: [f64; 9] = [
        11.9025206904,
        -8.0120421382,
        299.5279593945,
        0.191513531,
        0.7566983195,
        183.867964132,
        -0.0017396397,
        -0.0079076706,
        1.0,
    ];

    fn tracked_shot(first_frame: u32, last_frame: u32) -> CalibrationShot {
        CalibrationShot {
            first_frame,
            last_frame,
            center: [51.003, 109.594, -20.31],
            curvature: [-0.0412, 0.0035],
            principal: [0.0153, -0.0383],
            crown: [0.0753, 0.1037],
        }
    }

    fn slide(homography: [f64; 9], x: f64) -> [f64; 9] {
        let mut moved = homography;
        for column in 0..3 {
            moved[column] += x * homography[6 + column];
        }
        moved
    }

    /// Un plano seguido de 40 cuadros a 12,5 por segundo, con la camara quieta.
    fn tracked_file() -> (FieldCalibrationFile, super::MotionSidecar) {
        let frame = |index: u32| CalibrationFrame {
            frame_index: index,
            timestamp_ms: index * 80,
            scene_id: 0,
            state: CalibrationFrameState::Propagated,
            source: CalibrationSource::Propagated,
            observations: Vec::new(),
            field_to_video_homography: Some(TRACKED),
            camera: None,
            quality: None,
        };
        let mut file: FieldCalibrationFile = serde_json::from_value(serde_json::json!({
            "version": FILE_VERSION, "videoPath": "v.mp4", "startMs": 0.0, "endMs": 3200.0,
            "fps": 12.5, "videoWidth": 1280, "videoHeight": 720, "fieldLengthM": 105.0,
            "fieldWidthM": 68.0, "proposalModel": "small", "refinementModel": "w18",
            "seconds": 0.0, "confirmedAnchors": 0, "candidateFrames": 0, "propagatedFrames": 40,
            "gaps": 0, "frames": []
        }))
        .unwrap();
        file.shots = vec![tracked_shot(0, 39)];
        file.frames = (0..40).map(frame).collect();
        let still = super::CachedMotion {
            matrix: CameraMotion::IDENTITY.m,
            scene_change: 0.0,
            reliable: true,
        };
        let sidecar = super::MotionSidecar {
            version: super::MOTION_VERSION,
            video_bytes: 0,
            video_modified_ms: 0,
            maximum_chain: 10,
            motions: vec![still; 40],
            timestamps: (0..40).map(|index| index * 80).collect(),
            scene_ids: vec![0; 40],
        };
        (file, sidecar)
    }

    /// Cuanto se movio cada cuadro hacia la derecha (px), respecto al plano original.
    fn slides(file: &FieldCalibrationFile) -> Vec<Option<f64>> {
        let center = |homography| {
            let homography = Homography {
                field_to_video: homography,
            };
            let point = tracking_engine::calibration::FieldPointMeters { x: 60.0, y: 40.0 };
            homography.project(point).unwrap().x
        };
        let mut out = vec![None; 40];
        for frame in &file.frames {
            out[frame.frame_index as usize] = frame
                .field_to_video_homography
                .map(|homography| center(homography) - center(TRACKED));
        }
        out
    }

    fn correct(file: &mut FieldCalibrationFile, index: u32, homography: [f64; 9]) {
        let frame = CalibrationFrame {
            state: CalibrationFrameState::Confirmed,
            source: CalibrationSource::Manual,
            field_to_video_homography: Some(homography),
            ..anchor_like(index, CalibrationFrameState::Confirmed)
        };
        file.remember(index);
        upsert_by_priority(file, frame);
    }

    /// Los puntos que marca la persona se ven a traves de la lente y sobre un cesped combado.
    #[test]
    fn una_correccion_en_un_plano_seguido_usa_su_camara() {
        let path = std::env::temp_dir().join(format!(
            "tobby-calibration-plano-{}.json",
            std::process::id()
        ));
        let (file, _) = tracked_file();
        let optics = file.optics_at(20).unwrap();
        assert!(optics.surface.is_some() && optics.lens.k2 != 0.0);
        let (video, geometry) = (file.video().unwrap(), file.geometry().unwrap());
        let points = [
            FootballLandmark::HalfwayTop,
            FootballLandmark::HalfwayBottom,
            FootballLandmark::CenterCircleTop,
            FootballLandmark::CenterCircleBottom,
            FootballLandmark::CenterCircleLeft,
            FootballLandmark::CenterCircleRight,
        ]
        .map(|landmark| {
            let seen = optics.seen(&TRACKED, geometry.point(landmark)).unwrap();
            ManualLandmarkInput {
                landmark,
                x: seen.x,
                y: seen.y,
            }
        });
        persist(&path, &file).unwrap();
        let saved = field_calibration_save_manual(ManualCalibrationRequest {
            output_path: path.to_string_lossy().into_owned(),
            frame_index: 20,
            timestamp_ms: 1_600,
            scene_id: 0,
            points: points.into(),
        })
        .unwrap();
        let marks = optics.visible_marks(&TRACKED, &geometry, video);
        let gap = |homography| optics.gap_px(&homography, &marks).unwrap();
        let homography = saved.field_to_video_homography.unwrap();
        assert!(gap(homography) < 0.01, "{}", gap(homography));
        // Queda anotado lo que habia, para acercar los vecinos.
        let stored = read_existing(&path).unwrap().unwrap();
        assert_eq!(stored.replaced.unwrap().frame_index, 20);
        assert_eq!(stored.shots, file.shots);

        // Al recalibrar, el ancla vuelve a la forma de una camara sin lente ni bombeo.
        let (key, sampling) = (key_of(&file), Sampling::of_file(&file));
        let anchors = fixed_anchors_for(Some(stored), &key, &sampling, &geometry);
        let (plain, anchor) = (PitchOptics::plain(video), &anchors[&20]);
        let homography = anchor.frame.field_to_video_homography.unwrap();
        let gap = plain.gap_px(&homography, &anchor.seen).unwrap();
        assert!(anchor.seen.len() > 60 && gap < 5.0, "{gap}");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn una_correccion_pequena_se_reparte_entre_los_vecinos() {
        let (mut file, sidecar) = tracked_file();
        correct(&mut file, 20, slide(TRACKED, 8.0));
        let range = super::repropagate_around(&mut file, &sidecar, 20).unwrap();
        assert_eq!(range, (8, 32));
        let slides = slides(&file);
        let at = |index: usize| slides[index].unwrap();
        assert!((at(20) - 8.0).abs() < 1.0e-6 && at(7).abs() < 1.0e-9 && at(33).abs() < 1.0e-9);
        assert!((at(14) - at(26)).abs() < 1.0e-6 && (2.0..6.0).contains(&at(14)));
        assert!((8..20).all(|index| at(index) < at(index + 1)));
        assert_eq!(file.frames.len(), 40);

        // Otra correccion cercana se respeta y frena el reparto de su lado.
        correct(&mut file, 24, slide(TRACKED, -4.0));
        assert_eq!(super::repropagate_around(&mut file, &sidecar, 24).unwrap(), (21, 36));
        let slides = self::slides(&file);
        assert!((slides[20].unwrap() - 8.0).abs() < 1.0e-6);
        assert!((slides[24].unwrap() + 4.0).abs() < 1.0e-6);
    }

    #[test]
    fn otra_cancha_rehace_solo_lo_cercano() {
        let (mut file, sidecar) = tracked_file();
        correct(&mut file, 20, slide(TRACKED, 300.0));
        assert_eq!(super::repropagate_around(&mut file, &sidecar, 20).unwrap(), (10, 30));
        let slides = slides(&file);
        assert!((10..=30).all(|index| (slides[index].unwrap() - 300.0).abs() < 1.0));
        assert!(slides[9].unwrap().abs() < 1.0e-9 && slides[31].unwrap().abs() < 1.0e-9);
    }

    #[test]
    fn una_correccion_en_un_hueco_lo_completa() {
        let (mut file, sidecar) = tracked_file();
        file.frames.retain(|frame| !(15..=25).contains(&frame.frame_index));
        correct(&mut file, 20, slide(TRACKED, 6.0));
        assert_eq!(super::repropagate_around(&mut file, &sidecar, 20).unwrap(), (14, 26));
        let slides = slides(&file);
        assert!((slides[20].unwrap() - 6.0).abs() < 1.0e-6);
        assert!(slides[14].unwrap().abs() < 1.0e-9 && slides[26].unwrap().abs() < 1.0e-9);
        assert!((15..=25).all(|index| (-0.5..6.5).contains(&slides[index].unwrap())));
    }

    #[test]
    fn cada_tramo_seguido_guarda_su_camara() {
        let optics = |k| ShotOptics {
            center: [52.0, 100.0, -20.0],
            k,
            k2: 0.0,
            principal: [0.0; 2],
            crown: [0.0; 2],
        };
        let camera = camera_from_homography(
            TRACKED,
            ImageSize::new(1_280, 720).unwrap(),
            FootballFieldGeometry::new(105.0, 68.0).unwrap().dimensions(),
            1.0,
        );
        let tracked = |shot, points| {
            Some(TrackedFrame {
                shot,
                homography: TRACKED,
                camera: camera.unwrap(),
                points,
                expected: 100,
                median_px: 0.2,
                p95_px: 0.6,
                alignment: None,
            })
        };
        let pitch = TrackedPitch {
            size: [105.0, 68.0],
            // Un hueco no cierra el tramo; un cuadro del metodo anterior (el 4) si.
            frames: vec![
                tracked(0, 60),
                tracked(0, 90),
                None,
                tracked(0, 80),
                None,
                tracked(0, 70),
                tracked(1, 12),
            ],
            shots: vec![optics(0.01), optics(0.02)],
        };
        let old = anchor_like(4, CalibrationFrameState::Confirmed);
        let shots = calibration_shots(&pitch, std::slice::from_ref(&old));
        let runs: Vec<_> = shots
            .iter()
            .map(|shot| (shot.first_frame, shot.last_frame, shot.curvature[0]))
            .collect();
        assert_eq!(runs, [(0, 3, 0.01), (5, 5, 0.01), (6, 6, 0.02)]);

        // De cada ventana queda como ancla el cuadro con mas pintura, si tiene bastante.
        let frames = tracked_frames(&pitch, &[0; 7], &[0; 7], 3);
        let anchors: Vec<_> = frames
            .iter()
            .filter(|frame| frame.state == CalibrationFrameState::Confirmed)
            .map(|frame| frame.frame_index)
            .collect();
        assert_eq!(anchors, [1, 3]);
        assert_eq!(frames.len(), 5);
        assert!(frames.iter().all(|frame| {
            frame.quality.is_some() == (frame.state == CalibrationFrameState::Confirmed)
        }));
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
        let output = std::env::var_os("TOBBY_TEST_FIELD_OUTPUT")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::env::temp_dir().join("tobby-calibracion-campo-prueba.json"));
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
            pitch_size_path: std::env::var("TOBBY_TEST_FIELD_MEDIDAS").ok(),
            remeasure: false,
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
        let counted = file.confirmed_anchors
            + file.candidate_frames
            + file.propagated_frames
            + file.gaps
            + rejected;
        // Empieza en la imagen que se ve al inicio del clip: puede hacer falta un cuadro mas para
        // llegar al final.
        let asked = duration / 1_000.0 * file.fps;
        assert!((counted as f64 - asked).abs() < 1.5, "{counted} cuadros para {asked}");
    }
}
