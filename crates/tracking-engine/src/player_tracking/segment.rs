//! Procesa un tramo de video cuadro a cuadro y arma la entrada del
//! seguimiento: detecciones (detector adaptativo), firma de color de cada
//! una, movimiento de camara y diferencia de color (cortes de plano).
//! Mismo orden que el prototipo `detectar.py`.

use super::appearance::{estimate_grass, torso_signature, RgbImage};
use super::camera::CameraEstimator;
use super::detector::{AdaptiveDetector, DetectorError, YoloxDetector};
use super::params::TrackingParams;
use super::{InputDetection, InputFrame, TrackingInput};

/// Tiempo acumulado por etapa (ms).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct SegmentTiming {
    pub detector_ms: f64,
    pub camera_ms: f64,
    pub appearance_ms: f64,
}

pub struct SegmentProcessor {
    detector: AdaptiveDetector,
    camera: CameraEstimator,
    frames: Vec<InputFrame>,
    fps: f64,
    width: u32,
    height: u32,
    first_frame: u64,
    pub timing: SegmentTiming,
    /// Cajas del cuadro anterior: tapan a los jugadores al medir el movimiento de camara.
    previous_boxes: Vec<super::geometry::BoxPx>,
}

impl SegmentProcessor {
    /// `first_frame`: cuadro del video (a `fps`) donde empieza el tramo.
    pub fn new(detector: YoloxDetector, fps: f64, params: &TrackingParams, first_frame: u64) -> Self {
        Self {
            detector: AdaptiveDetector::new(detector, fps),
            camera: CameraEstimator::new(params.scene_cut_threshold),
            frames: Vec::new(),
            fps,
            width: 0,
            height: 0,
            first_frame,
            timing: SegmentTiming::default(),
            previous_boxes: Vec::new(),
        }
    }

    /// Agrega el siguiente cuadro (RGB empaquetado).
    pub fn push(&mut self, img: &RgbImage) -> Result<(), DetectorError> {
        self.width = img.width as u32;
        self.height = img.height as u32;
        // El detector (tarjeta grafica) y el movimiento de camara (CPU) corren a la vez. La camara
        // tapa a los jugadores con las cajas del cuadro anterior: en 80 ms casi no se mueven.
        if std::env::var("TOBBY_SECUENCIAL").is_ok_and(|v| v == "1") {
            // Modo anterior (para comparar): primero el detector y la camara con las cajas de este cuadro.
            let t = std::time::Instant::now();
            let dets = self.detector.detect(img)?;
            self.timing.detector_ms += t.elapsed().as_secs_f64() * 1000.0;
            let boxes: Vec<_> = dets.iter().map(|d| d.bbox).collect();
            let t = std::time::Instant::now();
            let motion = self.camera.step(img, &boxes);
            self.timing.camera_ms += t.elapsed().as_secs_f64() * 1000.0;
            return self.finish_frame(img, dets, motion);
        }
        let (detector, camera, previous) = (&mut self.detector, &mut self.camera, &self.previous_boxes);
        let (dets, motion, detector_ms, camera_ms) = std::thread::scope(|s| {
            let cam = s.spawn(|| {
                let t = std::time::Instant::now();
                let motion = camera.step(img, previous);
                (motion, t.elapsed().as_secs_f64() * 1000.0)
            });
            let t = std::time::Instant::now();
            let dets = detector.detect(img);
            let detector_ms = t.elapsed().as_secs_f64() * 1000.0;
            let (motion, camera_ms) = cam.join().expect("el calculo de camara fallo");
            (dets, motion, detector_ms, camera_ms)
        });
        let dets = dets?;
        self.timing.detector_ms += detector_ms;
        self.timing.camera_ms += camera_ms;
        self.previous_boxes = dets.iter().map(|d| d.bbox).collect();
        self.finish_frame(img, dets, motion)
    }

    /// Firmas de color de las detecciones y entrada del cuadro.
    fn finish_frame(&mut self, img: &RgbImage, dets: Vec<super::detector::Detection>, motion: super::camera::FrameMotion) -> Result<(), DetectorError> {
        let t = std::time::Instant::now();
        let grass = estimate_grass(img);
        let detections = dets
            .iter()
            .map(|d| InputDetection {
                bbox: d.bbox,
                confidence: d.confidence,
                referee: if d.referee { 1.0 } else { 0.0 },
                signature: torso_signature(img, &d.bbox, grass.as_ref()).to_vec(),
            })
            .collect();
        self.timing.appearance_ms += t.elapsed().as_secs_f64() * 1000.0;
        self.frames.push(InputFrame { detections, camera: motion.camera, scene_change: motion.scene_change });
        Ok(())
    }

    pub fn frames_processed(&self) -> usize {
        self.frames.len()
    }

    /// Pasadas del modelo en total.
    pub fn passes(&self) -> usize {
        self.detector.passes
    }

    /// Cuadros en los que se uso el mosaico.
    pub fn mosaic_frames(&self) -> usize {
        self.detector.mosaic_frames
    }

    pub fn finish(self) -> TrackingInput {
        TrackingInput { fps: self.fps, width: self.width, height: self.height, first_frame: self.first_frame, frames: self.frames }
    }
}
