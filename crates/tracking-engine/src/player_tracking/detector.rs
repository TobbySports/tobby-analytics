//! Detector de jugadores (YOLOX-Nano de Tobby, 2 clases: jugador y arbitro)
//! con ONNX Runtime. Mismo procesado que el prototipo medido
//! (`Pruebas detectores Tobby/herramientas/deteccion.py`):
//!
//! - entrada 416x416 BGR sin normalizar, la imagen ajustada sin deformar arriba
//!   a la izquierda y el resto relleno con gris 114;
//! - mosaico 3x2 con 40 % de solape, descartando las cajas que tocan un borde
//!   interior del recorte (el recorte vecino ve al jugador entero);
//! - modo automatico: una pasada por cuadro y, una vez por segundo, se compara
//!   con el mosaico; si la pasada simple encontro menos del 92 % de las
//!   detecciones seguras del mosaico, se usa el mosaico durante ese segundo.

use std::path::Path;

use ort::execution_providers::{CPUExecutionProvider, DirectMLExecutionProvider, ExecutionProviderDispatch};
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::Tensor;

use super::appearance::RgbImage;
use super::geometry::BoxPx;

const INPUT: usize = 416;
const PAD: f32 = 114.0;
const STRIDES: [usize; 3] = [8, 16, 32];
const MOSAIC_OVERLAP: f64 = 0.40;
const EDGE_MARGIN: f64 = 3.0;
const NMS_IOU: f64 = 0.45;

/// Umbral de la supresión de duplicados; `TOBBY_NMS_IOU` lo cambia solo para comparar.
fn nms_iou() -> f64 {
    std::env::var("TOBBY_NMS_IOU").ok().and_then(|v| v.parse().ok()).filter(|v: &f64| *v > 0.0 && *v < 1.0).unwrap_or(NMS_IOU)
}

/// Una deteccion en pixeles del cuadro.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Detection {
    pub bbox: BoxPx,
    pub confidence: f64,
    pub referee: bool,
}

/// Donde corre el modelo.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Device {
    Cpu,
    /// Tarjeta grafica por DirectML (indice del adaptador).
    DirectMl(i32),
}

#[derive(Debug)]
pub struct DetectorError(pub String);

impl std::fmt::Display for DetectorError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for DetectorError {}

impl From<ort::Error> for DetectorError {
    fn from(e: ort::Error) -> Self {
        DetectorError(e.to_string())
    }
}

/// Carga ONNX Runtime desde una ruta concreta (onnxruntime.dll). Hay que
/// llamarla una vez antes de crear detectores si la DLL no esta al lado del
/// ejecutable ni en `ORT_DYLIB_PATH`.
pub fn init_runtime(dylib: &Path) -> Result<(), DetectorError> {
    ort::init_from(dylib.to_string_lossy().to_string()).with_name("tobby").commit().map_err(DetectorError::from)?;
    Ok(())
}

pub struct YoloxDetector {
    session: Session,
    input_name: String,
    threshold: f32,
    grid: Vec<(f32, f32, f32)>,
    pub device: Device,
}

impl YoloxDetector {
    pub fn new(model: &Path, device: Device, threshold: f32) -> Result<Self, DetectorError> {
        let providers: Vec<ExecutionProviderDispatch> = match device {
            Device::Cpu => vec![CPUExecutionProvider::default().build()],
            Device::DirectMl(id) => vec![DirectMLExecutionProvider::default().with_device_id(id).build().error_on_failure()],
        };
        let mut builder = Session::builder()?.with_optimization_level(GraphOptimizationLevel::Level3)?;
        if matches!(device, Device::DirectMl(_)) {
            // DirectML no admite patrones de memoria ni ejecucion en paralelo.
            // Con la tarjeta grafica la CPU solo prepara: pocos hilos, para no competir con el flujo optico.
            builder = builder.with_memory_pattern(false)?.with_parallel_execution(false)?.with_intra_threads(std::env::var("TOBBY_ORT_HILOS").ok().and_then(|v| v.parse().ok()).unwrap_or(1))?;
        }
        let session = builder.with_execution_providers(providers)?.commit_from_file(model)?;
        let input_name = session.inputs.first().map(|i| i.name.clone()).ok_or_else(|| DetectorError("el modelo no tiene entradas".into()))?;
        let mut grid = Vec::new();
        for stride in STRIDES {
            let n = INPUT / stride;
            for y in 0..n {
                for x in 0..n {
                    grid.push((x as f32, y as f32, stride as f32));
                }
            }
        }
        Ok(Self { session, input_name, threshold, grid, device })
    }

    /// Una pasada sobre la region (x0, y0, w, h) del cuadro. Cajas en pixeles de la region.
    fn infer_region(&mut self, img: &RgbImage, x0: usize, y0: usize, w: usize, h: usize) -> Result<Vec<Detection>, DetectorError> {
        let (tensor, r) = letterbox_bgr(img, x0, y0, w, h);
        let r = f64::from(r);
        Ok(self
            .run_tensor(tensor)?
            .into_iter()
            .map(|d| Detection { bbox: BoxPx { x1: d.bbox.x1 / r, y1: d.bbox.y1 / r, x2: d.bbox.x2 / r, y2: d.bbox.y2 / r }, ..d })
            .collect())
    }

    /// Una pasada del modelo. Cajas en píxeles de la entrada (416×416).
    fn run_tensor(&mut self, tensor: Vec<f32>) -> Result<Vec<Detection>, DetectorError> {
        let input = Tensor::from_array(([1usize, 3, INPUT, INPUT], tensor.into_boxed_slice()))?;
        let outputs = self.session.run(ort::inputs![self.input_name.as_str() => input])?;
        let (shape, data) = outputs[0].try_extract_tensor::<f32>()?;
        let rows = shape[1] as usize;
        let cols = shape[2] as usize;
        if rows != self.grid.len() || cols < 6 {
            return Err(DetectorError(format!("salida del modelo inesperada: {shape:?}")));
        }
        let mut out = Vec::new();
        for k in 0..rows {
            let o = &data[k * cols..(k + 1) * cols];
            let (best_class, best) = o[5..].iter().enumerate().fold((0usize, f32::MIN), |acc, (i, &v)| if v > acc.1 { (i, v) } else { acc });
            let score = o[4] * best;
            if score <= self.threshold || best_class > 1 {
                continue;
            }
            let (gx, gy, s) = self.grid[k];
            let cx = (o[0] + gx) * s;
            let cy = (o[1] + gy) * s;
            let bw = o[2].exp() * s;
            let bh = o[3].exp() * s;
            out.push(Detection {
                bbox: BoxPx {
                    x1: f64::from(cx - bw / 2.0),
                    y1: f64::from(cy - bh / 2.0),
                    x2: f64::from(cx + bw / 2.0),
                    y2: f64::from(cy + bh / 2.0),
                },
                confidence: f64::from(score),
                referee: best_class == 1,
            });
        }
        Ok(out)
    }

    /// Una pasada sobre la región (x0, y0, w, h), ampliada al tamaño del modelo (para buscar a
    /// un jugador cerca de donde estaba). Cajas en píxeles del cuadro.
    pub fn detect_region(&mut self, img: &RgbImage, x0: usize, y0: usize, w: usize, h: usize) -> Result<Vec<Detection>, DetectorError> {
        let dets = self.infer_region(img, x0, y0, w, h)?;
        let moved = dets
            .into_iter()
            .map(|d| Detection { bbox: BoxPx { x1: d.bbox.x1 + x0 as f64, y1: d.bbox.y1 + y0 as f64, x2: d.bbox.x2 + x0 as f64, y2: d.bbox.y2 + y0 as f64 }, ..d })
            .collect();
        Ok(nms(moved, nms_iou()))
    }

    /// Varias regiones con una pasada por cada cuatro: cada región ocupa un cuadrante (208 px) de
    /// la entrada del modelo (el modelo solo acepta una imagen por pasada). Con una sola región,
    /// como `detect_region`. Cajas en píxeles del cuadro, una lista por región.
    pub fn detect_regions(&mut self, img: &RgbImage, regions: &[(usize, usize, usize, usize)]) -> Result<Vec<Vec<Detection>>, DetectorError> {
        let mut out = Vec::with_capacity(regions.len());
        for group in regions.chunks(4) {
            if let [(x0, y0, w, h)] = *group {
                out.push(self.detect_region(img, x0, y0, w, h)?);
                continue;
            }
            let cell = INPUT / 2;
            let mut tensor = vec![PAD; 3 * INPUT * INPUT];
            let scales: Vec<f32> = group
                .iter()
                .enumerate()
                .map(|(k, &(x0, y0, w, h))| paint(&mut tensor, img, (x0, y0, w, h), ((k % 2) * cell, (k / 2) * cell), cell))
                .collect();
            let mut lists: Vec<Vec<Detection>> = vec![Vec::new(); group.len()];
            for d in self.run_tensor(tensor)? {
                let b = d.bbox;
                let (cx, cy) = ((b.x1 + b.x2) / 2.0, (b.y1 + b.y2) / 2.0);
                let k = (cx / cell as f64).floor().clamp(0.0, 1.0) as usize + 2 * (cy / cell as f64).floor().clamp(0.0, 1.0) as usize;
                if k >= group.len() {
                    continue;
                }
                let (ox, oy) = (((k % 2) * cell) as f64, ((k / 2) * cell) as f64);
                // Cortada por el borde del cuadrante: no es una persona entera de esa región.
                let cut = BoxPx { x1: b.x1.max(ox), y1: b.y1.max(oy), x2: b.x2.min(ox + cell as f64), y2: b.y2.min(oy + cell as f64) };
                if cut.area() < 0.8 * b.area() {
                    continue;
                }
                let (x0, y0, _, _) = group[k];
                let r = f64::from(scales[k]);
                let map = |v: f64, o: f64, base: usize| (v - o) / r + base as f64;
                lists[k].push(Detection { bbox: BoxPx { x1: map(b.x1, ox, x0), y1: map(b.y1, oy, y0), x2: map(b.x2, ox, x0), y2: map(b.y2, oy, y0) }, ..d });
            }
            out.extend(lists.into_iter().map(|l| nms(l, nms_iou())));
        }
        Ok(out)
    }

    /// Cuadro entero en una pasada.
    pub fn detect_single(&mut self, img: &RgbImage) -> Result<Vec<Detection>, DetectorError> {
        let dets = self.infer_region(img, 0, 0, img.width, img.height)?;
        Ok(nms(dets, nms_iou()))
    }

    /// Mosaico 3x2 con solape (la referencia mas completa y la mas cara: 6 pasadas).
    pub fn detect_mosaic(&mut self, img: &RgbImage) -> Result<Vec<Detection>, DetectorError> {
        self.detect_level(img, MosaicLevel::Grid3x2)
    }

    /// Detecta con el nivel de mosaico indicado.
    pub fn detect_level(&mut self, img: &RgbImage, level: MosaicLevel) -> Result<Vec<Detection>, DetectorError> {
        let (w, h) = (img.width, img.height);
        let mut all = Vec::new();
        // En la franja de arriba, el cuadro entero y los recortes ven a los mismos jugadores con cajas
        // algo distintas (no se solapan lo bastante para la NMS): se queda la del recorte.
        let mut full_pass: Vec<Detection> = Vec::new();
        for (x0, y0, tw, th) in level.tiles(w, h) {
            if level == MosaicLevel::TopRow && x0 == 0 && y0 == 0 && tw == w && th == h {
                full_pass = self.infer_region(img, 0, 0, w, h)?;
                continue;
            }
            for d in self.infer_region(img, x0, y0, tw, th)? {
                let b = d.bbox;
                let m = EDGE_MARGIN;
                // Una caja que toca un borde interior del recorte esta cortada: otro recorte la ve entera.
                let touches = (b.x1 <= m && x0 > 0)
                    || (b.y1 <= m && y0 > 0)
                    || (b.x2 >= tw as f64 - m && x0 + tw < w)
                    || (b.y2 >= th as f64 - m && y0 + th < h);
                if touches {
                    continue;
                }
                all.push(Detection { bbox: BoxPx { x1: b.x1 + x0 as f64, y1: b.y1 + y0 as f64, x2: b.x2 + x0 as f64, y2: b.y2 + y0 as f64 }, ..d });
            }
        }
        let tiles = all.len();
        for d in full_pass {
            let duplicated = all[..tiles].iter().any(|t| {
                let inter = intersection(&t.bbox, &d.bbox);
                inter / t.bbox.area().min(d.bbox.area()).max(1e-9) > 0.6
            });
            if !duplicated {
                all.push(d);
            }
        }
        Ok(nms(all, nms_iou()))
    }
}

/// Niveles de mosaico, de mas barato a mas completo.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MosaicLevel {
    /// Cuadro entero en una pasada.
    Single,
    /// Dos mitades con solape (2 pasadas).
    Grid2x1,
    /// El cuadro entero mas 3 recortes de la franja de arriba, donde estan los jugadores lejanos (4 pasadas).
    TopRow,
    /// Mosaico 3x2 (6 pasadas).
    Grid3x2,
}

impl MosaicLevel {
    pub const ALL: [MosaicLevel; 4] = [MosaicLevel::Single, MosaicLevel::Grid2x1, MosaicLevel::TopRow, MosaicLevel::Grid3x2];

    pub fn passes(self) -> usize {
        match self {
            MosaicLevel::Single => 1,
            MosaicLevel::Grid2x1 => 2,
            MosaicLevel::TopRow => 4,
            MosaicLevel::Grid3x2 => 6,
        }
    }

    /// Recortes (x0, y0, ancho, alto) en pixeles del cuadro.
    pub fn tiles(self, w: usize, h: usize) -> Vec<(usize, usize, usize, usize)> {
        let grid = |cols: usize, rows: usize| -> Vec<(usize, usize, usize, usize)> {
            let tw = if cols > 1 { ((w as f64 / cols as f64 * (1.0 + MOSAIC_OVERLAP)) as usize).min(w) } else { w };
            let th = if rows > 1 { ((h as f64 / rows as f64 * (1.0 + MOSAIC_OVERLAP)) as usize).min(h) } else { h };
            let mut out = Vec::new();
            for j in 0..rows {
                for i in 0..cols {
                    let x0 = if cols > 1 { (w - tw).min(i * (w - tw) / (cols - 1)) } else { 0 };
                    let y0 = if rows > 1 { (h - th).min(j * (h - th) / (rows - 1)) } else { 0 };
                    out.push((x0, y0, tw, th));
                }
            }
            out
        };
        match self {
            MosaicLevel::Single => vec![(0, 0, w, h)],
            MosaicLevel::Grid2x1 => grid(2, 1),
            MosaicLevel::TopRow => {
                let tw = ((w as f64 / 3.0 * (1.0 + MOSAIC_OVERLAP)) as usize).min(w);
                let th = ((h as f64 * 0.55) as usize).min(h);
                let mut out = vec![(0, 0, w, h)];
                for i in 0..3 {
                    out.push(((w - tw).min(i * (w - tw) / 2), 0, tw, th));
                }
                out
            }
            MosaicLevel::Grid3x2 => grid(3, 2),
        }
    }
}

/// Recorta la region, la ajusta a 416 sin deformar (interpolacion bilineal como
/// `cv2.resize`) arriba a la izquierda, rellena con 114 y devuelve el tensor
/// CHW en orden BGR junto con la escala usada.
fn letterbox_bgr(img: &RgbImage, x0: usize, y0: usize, w: usize, h: usize) -> (Vec<f32>, f32) {
    let mut t = vec![PAD; 3 * INPUT * INPUT];
    let r = paint(&mut t, img, (x0, y0, w, h), (0, 0), INPUT);
    (t, r)
}

/// Pinta la región (x0, y0, w, h) del cuadro, ampliada sin deformar a `size`×`size` como máximo,
/// en la posición (ox, oy) del tensor de entrada (BGR, planos de 416×416). Devuelve la escala.
fn paint(t: &mut [f32], img: &RgbImage, (x0, y0, w, h): (usize, usize, usize, usize), (ox, oy): (usize, usize), size: usize) -> f32 {
    let r = (size as f32 / h as f32).min(size as f32 / w as f32);
    let nw = ((w as f32 * r) as usize).clamp(1, size);
    let nh = ((h as f32 * r) as usize).clamp(1, size);
    let plane = INPUT * INPUT;
    let sx = w as f32 / nw as f32;
    let sy = h as f32 / nh as f32;
    for y in 0..nh {
        let fy = ((y as f32 + 0.5) * sy - 0.5).max(0.0);
        let y_a = (fy as usize).min(h - 1);
        let y_b = (y_a + 1).min(h - 1);
        let wy = fy - y_a as f32;
        for x in 0..nw {
            let fx = ((x as f32 + 0.5) * sx - 0.5).max(0.0);
            let x_a = (fx as usize).min(w - 1);
            let x_b = (x_a + 1).min(w - 1);
            let wx = fx - x_a as f32;
            let px = |xx: usize, yy: usize, c: usize| -> f32 { f32::from(img.data[((y0 + yy) * img.width + x0 + xx) * 3 + c]) };
            for c in 0..3 {
                let v = (1.0 - wy) * ((1.0 - wx) * px(x_a, y_a, c) + wx * px(x_b, y_a, c)) + wy * ((1.0 - wx) * px(x_a, y_b, c) + wx * px(x_b, y_b, c));
                // RGB -> BGR: el canal c de la imagen va al plano 2 - c del tensor.
                t[(2 - c) * plane + (oy + y) * INPUT + ox + x] = v.round();
            }
        }
    }
    r
}

fn intersection(a: &BoxPx, b: &BoxPx) -> f64 {
    let w = (a.x2.min(b.x2) - a.x1.max(b.x1)).max(0.0);
    let h = (a.y2.min(b.y2) - a.y1.max(b.y1)).max(0.0);
    w * h
}

/// Supresion de no maximos sin distinguir clase (como `cv2.dnn.NMSBoxes`).
pub fn nms(mut dets: Vec<Detection>, iou_max: f64) -> Vec<Detection> {
    dets.sort_by(|a, b| b.confidence.total_cmp(&a.confidence));
    let mut keep: Vec<Detection> = Vec::with_capacity(dets.len());
    for d in dets {
        if keep.iter().all(|k| k.bbox.iou(&d.bbox) <= iou_max) {
            keep.push(d);
        }
    }
    keep
}

/// Elige el mosaico mas barato que alcanza: cada `check_seconds` compara con
/// el 3x2 y se queda con el primer nivel (1 pasada, 2x1, franja de arriba) que
/// encuentra al menos el 92 % de sus detecciones seguras.
pub struct AdaptiveDetector {
    pub detector: YoloxDetector,
    every: usize,
    minimum: f64,
    frame: usize,
    level: MosaicLevel,
    /// Cuadros en los que se uso algo mas que una pasada.
    pub mosaic_frames: usize,
    /// Pasadas del modelo en total.
    pub passes: usize,
    always_full: bool,
}

impl AdaptiveDetector {
    pub fn new(detector: YoloxDetector, fps: f64) -> Self {
        // TOBBY_MOSAICO=siempre: mosaico 3x2 en todos los cuadros (el modo anterior; para comparar).
        let always = std::env::var("TOBBY_MOSAICO").is_ok_and(|v| v == "siempre");
        Self {
            detector,
            every: ((2.0 * fps).round() as usize).max(1),
            minimum: 0.92,
            frame: 0,
            level: MosaicLevel::Single,
            mosaic_frames: 0,
            passes: 0,
            always_full: always,
        }
    }

    pub fn level(&self) -> MosaicLevel {
        self.level
    }

    pub fn detect(&mut self, img: &RgbImage) -> Result<Vec<Detection>, DetectorError> {
        let t = self.frame;
        self.frame += 1;
        if self.always_full {
            self.passes += MosaicLevel::Grid3x2.passes();
            self.mosaic_frames += 1;
            return self.detector.detect_level(img, MosaicLevel::Grid3x2);
        }
        if t % self.every == 0 {
            let reference = self.detector.detect_level(img, MosaicLevel::Grid3x2)?;
            self.passes += MosaicLevel::Grid3x2.passes();
            self.mosaic_frames += 1;
            let confident: Vec<&Detection> = reference.iter().filter(|d| d.confidence >= 0.5).collect();
            if confident.is_empty() {
                return Ok(reference);
            }
            self.level = MosaicLevel::Grid3x2;
            for level in [MosaicLevel::Single, MosaicLevel::Grid2x1, MosaicLevel::TopRow] {
                let dets = self.detector.detect_level(img, level)?;
                self.passes += level.passes();
                let candidates: Vec<&Detection> = dets.iter().filter(|d| d.confidence >= 0.3).collect();
                let found = confident.iter().filter(|m| candidates.iter().any(|s| s.bbox.iou(&m.bbox) > 0.5)).count();
                if found as f64 / confident.len() as f64 >= self.minimum {
                    self.level = level;
                    // Se devuelven las cajas del nivel elegido, no las del 3x2: si cada 2 s llegaran
                    // las de otro mosaico (otro tamano, otros dudosos), el seguimiento se corta.
                    return Ok(dets);
                }
            }
            return Ok(reference);
        }
        if self.level != MosaicLevel::Single {
            self.mosaic_frames += 1;
        }
        self.passes += self.level.passes();
        self.detector.detect_level(img, self.level)
    }
}

/// Compara las detecciones de la tarjeta grafica con las de la CPU sobre la
/// misma imagen de control: misma cantidad (±1) y cada caja segura de la CPU
/// encontrada por la GPU (IoU > 0,9). En pruebas anteriores hubo aceleradores
/// que devolvian cero cajas o cajas distintas sin dar error.
pub fn same_detections(cpu: &[Detection], gpu: &[Detection]) -> bool {
    let confident: Vec<&Detection> = cpu.iter().filter(|d| d.confidence >= 0.5).collect();
    if (cpu.len() as i64 - gpu.len() as i64).abs() > 1.max(cpu.len() as i64 / 20) {
        return false;
    }
    confident.iter().all(|c| gpu.iter().any(|g| g.bbox.iou(&c.bbox) > 0.9))
}

/// Como quedo elegido el dispositivo.
#[derive(Debug, Clone, PartialEq)]
pub struct DeviceChoice {
    pub device: Device,
    /// Por que no se usa la tarjeta grafica (si no se usa).
    pub gpu_rejected: Option<String>,
}

/// Crea el detector en la tarjeta grafica si da lo mismo que la CPU sobre la
/// imagen de control (un cuadro del propio video); si falla o difiere, en CPU.
pub fn validated_detector(model: &Path, threshold: f32, control: &RgbImage) -> Result<(YoloxDetector, DeviceChoice), DetectorError> {
    let mut cpu = YoloxDetector::new(model, Device::Cpu, threshold)?;
    let reference = cpu.detect_single(control)?;
    let rejected = match YoloxDetector::new(model, Device::DirectMl(0), threshold) {
        Err(e) => Some(format!("no se pudo iniciar DirectML: {e}")),
        Ok(mut gpu) => match gpu.detect_single(control) {
            Err(e) => Some(format!("DirectML fallo al detectar: {e}")),
            Ok(dets) if same_detections(&reference, &dets) => {
                return Ok((gpu, DeviceChoice { device: Device::DirectMl(0), gpu_rejected: None }));
            }
            Ok(dets) => Some(format!("DirectML dio {} cajas y la CPU {}: se usa la CPU", dets.len(), reference.len())),
        },
    };
    Ok((cpu, DeviceChoice { device: Device::Cpu, gpu_rejected: rejected }))
}

/// Elección de dispositivo ya validada en esta sesión de la app, por modelo.
fn remembered_choices() -> &'static std::sync::Mutex<std::collections::HashMap<std::path::PathBuf, DeviceChoice>> {
    static CHOICES: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<std::path::PathBuf, DeviceChoice>>> = std::sync::OnceLock::new();
    CHOICES.get_or_init(Default::default)
}

/// Como `validated_detector`, pero la comparación GPU contra CPU se hace una sola vez
/// por modelo en cada sesión de la app: las siguientes veces se abre directamente el
/// dispositivo elegido (antes cada clic y cada seguimiento abría el modelo dos veces
/// y detectaba en CPU). Si el dispositivo recordado ya no abre, se vuelve a validar.
pub fn remembered_detector(model: &Path, threshold: f32, control: &RgbImage) -> Result<(YoloxDetector, DeviceChoice), DetectorError> {
    let known = remembered_choices().lock().ok().and_then(|map| map.get(model).cloned());
    if let Some(choice) = known {
        match YoloxDetector::new(model, choice.device, threshold) {
            Ok(detector) => return Ok((detector, choice)),
            Err(_) => {
                if let Ok(mut map) = remembered_choices().lock() {
                    map.remove(model);
                }
            }
        }
    }
    let (detector, choice) = validated_detector(model, threshold, control)?;
    if let Ok(mut map) = remembered_choices().lock() {
        map.insert(model.to_path_buf(), choice.clone());
    }
    Ok((detector, choice))
}

/// Detector que queda abierto entre usos cortos (cada clic para elegir un jugador):
/// así no se abre ni compila el modelo en cada clic. Se guarda uno solo.
pub fn with_shared_detector<T>(
    model: &Path,
    threshold: f32,
    control: &RgbImage,
    use_detector: impl FnOnce(&mut YoloxDetector) -> Result<T, DetectorError>,
) -> Result<T, DetectorError> {
    type Idle = Option<(std::path::PathBuf, u32, YoloxDetector)>;
    static IDLE: std::sync::Mutex<Idle> = std::sync::Mutex::new(None);
    let key = (model.to_path_buf(), threshold.to_bits());
    let reused = IDLE.lock().ok().and_then(|mut idle| match idle.take() {
        Some((path, bits, detector)) if (path.clone(), bits) == key => Some(detector),
        _ => None,
    });
    let mut detector = match reused {
        Some(detector) => detector,
        None => remembered_detector(model, threshold, control)?.0,
    };
    let result = use_detector(&mut detector);
    if let Ok(mut idle) = IDLE.lock() {
        *idle = Some((key.0, key.1, detector));
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn det(x: f64, conf: f64) -> Detection {
        Detection { bbox: BoxPx { x1: x, y1: 0.0, x2: x + 10.0, y2: 30.0 }, confidence: conf, referee: false }
    }

    #[test]
    fn nms_se_queda_con_la_mas_segura() {
        let r = nms(vec![det(0.0, 0.6), det(1.0, 0.9), det(50.0, 0.4)], 0.45);
        assert_eq!(r.len(), 2);
        assert!((r[0].confidence - 0.9).abs() < 1e-9);
    }

    #[test]
    fn letterbox_rellena_y_cambia_a_bgr() {
        // Imagen 8x4 roja: arriba queda roja (B=0, G=0, R=255) y abajo el relleno 114.
        let data: Vec<u8> = (0..8 * 4).flat_map(|_| [255u8, 0, 0]).collect();
        let img = RgbImage { data: &data, width: 8, height: 4 };
        let (t, r) = letterbox_bgr(&img, 0, 0, 8, 4);
        assert!((r - 52.0).abs() < 1e-6);
        let plane = INPUT * INPUT;
        assert_eq!(t[0], 0.0); // B
        assert_eq!(t[2 * plane], 255.0); // R
        assert_eq!(t[2 * plane + 300 * INPUT], PAD); // debajo de la imagen (208 filas)
    }

    #[test]
    fn la_gpu_debe_dar_lo_mismo_que_la_cpu() {
        let cpu = vec![det(0.0, 0.9), det(100.0, 0.8)];
        assert!(same_detections(&cpu, &cpu));
        assert!(!same_detections(&cpu, &[]));
        assert!(!same_detections(&cpu, &[det(0.0, 0.9), det(140.0, 0.8)]));
    }
}
