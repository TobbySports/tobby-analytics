//! Lectura de un tramo de video con FFmpeg: cuadros RGB a los fps de trabajo,
//! por una tuberia (sin archivos intermedios ni pasar por el webview).

use std::io::{BufRead, BufReader, Read};
use std::ops::RangeInclusive;
use std::path::Path;
use std::process::{Child, ChildStderr, ChildStdout, Command, Stdio};
use std::thread::JoinHandle;

pub struct FrameReader {
    child: Child,
    stdout: ChildStdout,
    pub width: usize,
    pub height: usize,
    buffer: Vec<u8>,
    changes: Option<Changes>,
}

/// Que cuadros de un video se miden: uno de cada `step`, desde `first`. Cada medida es de un cuadro
/// exacto. Leyendo a 12,5 por segundo un video de 30, las medidas quedaban entre dos cuadros y la
/// cancha iba hasta un cuadro atrasada al panear.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FrameGrid {
    /// Cuadros por segundo del video, como fraccion.
    rate: [u32; 2],
    first: u64,
    step: u32,
}

impl FrameGrid {
    /// La rejilla mas parecida a `wanted_fps`, desde el cuadro que se ve en `start_s`.
    pub fn new(rate: [u32; 2], start_s: f64, wanted_fps: f64) -> Self {
        let source = f64::from(rate[0]) / f64::from(rate[1]);
        Self {
            rate,
            first: frame_shown(start_s, source),
            step: (source / wanted_fps).round().max(1.0) as u32,
        }
    }

    pub fn source_fps(&self) -> f64 {
        f64::from(self.rate[0]) / f64::from(self.rate[1])
    }

    pub fn fps(&self) -> f64 {
        self.source_fps() / f64::from(self.step)
    }

    pub fn start_s(&self) -> f64 {
        self.first as f64 / self.source_fps()
    }

    pub fn step(&self) -> usize {
        self.step as usize
    }

    /// La misma rejilla, empezando en su medida `sample`.
    pub fn from_sample(mut self, sample: usize) -> Self {
        self.first += sample as u64 * u64::from(self.step);
        self
    }

    /// La medida mas cercana al cuadro que se ve en `seconds`, y si es de ese mismo cuadro.
    pub fn sample_at(&self, seconds: f64) -> Option<(usize, bool)> {
        let after = frame_shown(seconds, self.source_fps()).checked_sub(self.first)?;
        let step = u64::from(self.step);
        Some((((after + step / 2) / step) as usize, after.is_multiple_of(step)))
    }
}

/// Cuadro que el reproductor muestra en ese instante. Algunos archivos redondean la hora de cada
/// cuadro al milisegundo.
fn frame_shown(seconds: f64, fps: f64) -> u64 {
    (seconds.max(0.0) * fps + 0.05).floor() as u64
}

/// Lo que cambia cada cuadro del video respecto al anterior, segun FFmpeg.
struct Changes {
    log: JoinHandle<Vec<(f64, f32)>>,
    /// Segundos entre donde empieza a leer FFmpeg y el primer cuadro de la rejilla.
    lead: f64,
    fps: f64,
}

/// Muestreo a `fps`: en cada instante, el cuadro que el reproductor muestra en ese momento.
/// Con el redondeo por defecto FFmpeg entregaba uno posterior (30 ms en un video de 50
/// cuadros por segundo leido a 12,5): la cancha y los recuadros iban adelantados al panear.
/// Con `round=up` cada salida es el ultimo cuadro que ya empezo; `start_time=0` conserva la
/// primera salida.
fn sampling_filter(fps: f64) -> String {
    format!("fps=fps={fps}:start_time=0:round=up")
}

impl FrameReader {
    /// `ffmpeg`: comando de FFmpeg (sin argumentos). `width`/`height`: tamano
    /// del video (de ffprobe). Lee `duration_s` segundos desde `start_s` a `fps`.
    pub fn spawn(mut ffmpeg: Command, video: &Path, start_s: f64, duration_s: f64, fps: f64, width: usize, height: usize) -> std::io::Result<Self> {
        let mut child = ffmpeg
            .args(["-v", "error", "-nostdin", "-ss", &format!("{start_s:.3}"), "-i"])
            .arg(video)
            .args(["-t", &format!("{duration_s:.3}"), "-vf", &sampling_filter(fps), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let stdout = child.stdout.take().ok_or_else(|| std::io::Error::other("FFmpeg sin salida"))?;
        Ok(Self { child, stdout, width, height, buffer: vec![0; width * height * 3], changes: None })
    }

    /// Lee `frames` cuadros de la rejilla y, de paso, compara todos los del video con su anterior
    /// (ver `changes`).
    pub fn spawn_grid(mut ffmpeg: Command, video: &Path, grid: &FrameGrid, frames: usize, width: usize, height: usize) -> std::io::Result<Self> {
        let fps = grid.source_fps();
        let start = ((grid.first as f64 - 0.3) / fps).max(0.0);
        let lead = grid.start_s() - start;
        let length = (frames as f64 * f64::from(grid.step) + 1.0) / fps;
        let [count, seconds] = grid.rate.map(u64::from);
        // Cada cuadro buscado queda medio cuadro antes de su instante: el ultimo que ya empezo es
        // siempre el, aunque su hora venga redondeada.
        let filter = format!(
            "[0:v:0]split[all][some];\
             [all]scale=160:90:flags=area,format=gray,tblend=all_mode=difference,signalstats,\
             metadata=print:key={CHANGE_KEY}:file=pipe\\\\:2,nullsink;\
             [some]setpts=PTS-{:.9}/TB,fps=fps={count}/{}:start_time=0:round=up[out]",
            lead + 0.5 / fps,
            seconds * u64::from(grid.step),
        );
        let mut child = ffmpeg
            .args(["-v", "error", "-nostdin", "-ss", &format!("{start:.6}"), "-t", &format!("{length:.6}"), "-i"])
            .arg(video)
            .args(["-filter_complex", &filter, "-map", "[out]", "-frames:v", &frames.to_string(), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let missing = || std::io::Error::other("FFmpeg sin salida");
        let stdout = child.stdout.take().ok_or_else(missing)?;
        let stderr = child.stderr.take().ok_or_else(missing)?;
        let log = std::thread::Builder::new().name("cambios-de-cuadro".into()).spawn(move || read_changes(stderr))?;
        let changes = Some(Changes { log, lead, fps });
        Ok(Self { child, stdout, width, height, buffer: vec![0; width * height * 3], changes })
    }

    /// Al terminar de leer una rejilla: cuanto cambio cada cuadro del video desde el primero medido
    /// (niveles de gris; `NAN` si no se sabe). Vacio si no se leyo una rejilla.
    pub fn changes(mut self) -> Vec<f32> {
        let Some(Changes { log, lead, fps }) = self.changes.take() else {
            return Vec::new();
        };
        // Sin nadie leyendo, FFmpeg no se queda esperando si todavia le sobran cuadros.
        let _ = std::io::copy(&mut self.stdout, &mut std::io::sink());
        let changes = log.join().unwrap_or_default();
        let at = |seconds: f64| ((seconds - lead) * fps).round();
        let last = changes.iter().map(|(seconds, _)| at(*seconds)).fold(0.0, f64::max);
        let mut by_frame = vec![f32::NAN; last as usize + 1];
        for (seconds, change) in changes {
            if at(seconds) > 0.0 {
                by_frame[at(seconds) as usize] = change;
            }
        }
        by_frame
    }

    /// Como `spawn`, pero FFmpeg entrega los cuadros achicados a `width`×`height` (promedio de
    /// área: sin dientes de sierra). Para seguir jugadores a 540p como la referencia.
    pub fn spawn_scaled(mut ffmpeg: Command, video: &Path, start_s: f64, duration_s: f64, fps: f64, width: usize, height: usize) -> std::io::Result<Self> {
        let mut child = ffmpeg
            .args(["-v", "error", "-nostdin", "-ss", &format!("{start_s:.3}"), "-i"])
            .arg(video)
            .args(["-t", &format!("{duration_s:.3}"), "-vf", &format!("{},scale={width}:{height}:flags=area", sampling_filter(fps)), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let stdout = child.stdout.take().ok_or_else(|| std::io::Error::other("FFmpeg sin salida"))?;
        Ok(Self { child, stdout, width, height, buffer: vec![0; width * height * 3], changes: None })
    }

    /// El siguiente cuadro, o `None` al terminar el tramo. Si FFmpeg se corto a mitad es un error:
    /// tomado por el final, un analisis a medias parecia completo.
    pub fn next_frame(&mut self) -> std::io::Result<Option<&[u8]>> {
        let mut filled = 0;
        while filled < self.buffer.len() {
            let n = self.stdout.read(&mut self.buffer[filled..])?;
            if n == 0 {
                let status = self.child.wait()?;
                if filled > 0 || !status.success() {
                    return Err(std::io::Error::other(format!("la lectura del video se corto ({status})")));
                }
                return Ok(None);
            }
            filled += n;
        }
        Ok(Some(&self.buffer))
    }
}

const CHANGE_KEY: &str = "lavfi.signalstats.YAVG";

/// Hora y cambio medio (niveles de gris) de cada cuadro, de lo que FFmpeg escribe al compararlos.
fn read_changes(log: ChildStderr) -> Vec<(f64, f32)> {
    let mut changes = Vec::new();
    let mut seconds = None;
    for line in BufReader::new(log).lines() {
        let Ok(line) = line else { break };
        if let Some((_, time)) = line.split_once("pts_time:") {
            seconds = time.split_whitespace().next().and_then(|time| time.parse().ok());
        } else if let Some(change) = line.strip_prefix(CHANGE_KEY).and_then(|rest| rest.strip_prefix('=')) {
            changes.extend(seconds.take().zip(change.trim().parse().ok()));
        }
    }
    changes
}

/// Que trae cada cuadro del video: '0' una imagen nueva, '1' la misma del anterior, '2' la primera
/// de otro plano. Un video de 25 por segundo pasado a 30 o a 50 repite cuadros: ahi la imagen no
/// avanza, y lo que se dibuja encima tampoco debe avanzar. `cuts`: entre que cuadros esta cada
/// corte; es el que mas cambia. Vacio si todos son imagenes nuevas del mismo plano.
pub fn describe_images(changes: &[f32], cuts: impl Iterator<Item = RangeInclusive<usize>>) -> String {
    let mut images: Vec<u8> = repeated_frames(changes).iter().map(|&same| if same { b'1' } else { b'0' }).collect();
    for between in cuts {
        let known = between.filter(|&at| changes.get(at).is_some_and(|change| change.is_finite()));
        if let Some(cut) = known.max_by(|&a, &b| changes[a].total_cmp(&changes[b])) {
            images[cut] = b'2';
        }
    }
    if images.iter().all(|&image| image == b'0') {
        return String::new();
    }
    images.into_iter().map(char::from).collect()
}

/// Un cuadro que cambia mucho menos que los de antes y los de despues es la misma imagen. Con la
/// camara quieta todos cambian poco y da igual.
fn repeated_frames(changes: &[f32]) -> Vec<bool> {
    const AROUND: usize = 2;
    const MUCH_LESS: f32 = 0.35;
    const MOVING: f32 = 0.25;
    let most = |near: &[f32]| near.iter().copied().filter(|change| change.is_finite()).max_by(f32::total_cmp);
    (0..changes.len())
        .map(|at| {
            let before = most(&changes[at.saturating_sub(AROUND)..at]);
            let after = most(&changes[at + 1..(at + 1 + AROUND).min(changes.len())]);
            let usual = before.zip(after).map_or(0.0, |(before, after)| before.min(after));
            usual > MOVING && changes[at] < MUCH_LESS * usual
        })
        .collect()
}

impl Drop for FrameReader {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Tamaño de lectura con a lo sumo `max_height` de alto (par, sin deformar) y la escala
/// respecto del original. Videos más chicos no se tocan.
pub fn reduced_size(width: usize, height: usize, max_height: usize) -> (usize, usize, f64) {
    if max_height == 0 || height <= max_height {
        return (width, height, 1.0);
    }
    let s = max_height as f64 / height as f64;
    let w = ((width as f64 * s / 2.0).round() as usize * 2).max(2);
    (w, max_height, s)
}

/// Cuadros por segundo del video, como fraccion. `None` si no los reparte por igual.
pub fn probe_rate(mut ffprobe: Command, video: &Path) -> Option<[u32; 2]> {
    let out = ffprobe
        .args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate,avg_frame_rate", "-of", "csv=p=0"])
        .arg(video)
        .output()
        .ok()?;
    steady_rate(&String::from_utf8_lossy(&out.stdout))
}

fn steady_rate(text: &str) -> Option<[u32; 2]> {
    let mut rates = text.trim().split(',').map(|rate| {
        let (count, seconds) = rate.trim().split_once('/')?;
        let rate = [count.parse::<u32>().ok()?, seconds.parse::<u32>().ok()?];
        (!rate.contains(&0)).then_some(rate)
    });
    let (base, average) = (rates.next()??, rates.next()??);
    let fps = |rate: [u32; 2]| f64::from(rate[0]) / f64::from(rate[1]);
    let steady = (fps(average) / fps(base) - 1.0).abs() < 0.002;
    (steady && (5.0..=240.0).contains(&fps(base))).then_some(base)
}

/// Duracion del video en segundos segun ffprobe.
pub fn probe_seconds(mut ffprobe: Command, video: &Path) -> std::io::Result<f64> {
    let out = ffprobe
        .args(["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0"])
        .arg(video)
        .output()?;
    let text = String::from_utf8_lossy(&out.stdout);
    match text.trim().parse::<f64>() {
        Ok(seconds) if seconds > 0.0 => Ok(seconds),
        _ => Err(std::io::Error::other(format!("ffprobe no dio la duracion del video: {}", text.trim()))),
    }
}

/// Un cuadro suelto del video, con el tamano pedido. Con `rough` es el cuadro clave que sigue a
/// `seconds`: no hay que decodificar los de antes y tarda hasta seis veces menos.
pub fn still_frame(mut ffmpeg: Command, video: &Path, seconds: f64, [width, height]: [usize; 2], rough: bool) -> Option<Vec<u8>> {
    if rough {
        ffmpeg.args(["-threads", "1", "-skip_frame", "nokey"]);
    }
    let out = ffmpeg
        .args(["-v", "error", "-nostdin", "-ss", &format!("{seconds:.3}"), "-i"])
        .arg(video)
        .args(["-frames:v", "1", "-vf", &format!("scale={width}:{height}"), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
        .stdin(Stdio::null())
        .output()
        .ok()?;
    (out.stdout.len() == width * height * 3).then_some(out.stdout)
}

/// Ancho y alto con que se ve el primer flujo de video: los celulares graban de lado y anotan el
/// giro, y FFmpeg entrega los cuadros ya girados.
pub fn probe_size(mut ffprobe: Command, video: &Path) -> std::io::Result<(usize, usize)> {
    let out = ffprobe
        .args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation:stream_tags=rotate", "-of", "default=nw=1"])
        .arg(video)
        .output()?;
    let text = String::from_utf8_lossy(&out.stdout);
    display_size(&text).ok_or_else(|| std::io::Error::other(format!("ffprobe no dio el tamano del video: {}", text.trim())))
}

/// Lee `width=`, `height=` y el giro (`rotation=` o, en archivos viejos, `TAG:rotate=`).
pub fn display_size(text: &str) -> Option<(usize, usize)> {
    let value = |key: &str| text.lines().find_map(|line| line.trim().strip_prefix(key)).and_then(|v| v.trim().parse::<f64>().ok());
    let (width, height) = (value("width=")? as usize, value("height=")? as usize);
    let turn = value("rotation=").or_else(|| value("TAG:rotate=")).unwrap_or(0.0);
    let sideways = (turn.abs() % 180.0 - 90.0).abs() < 1.0;
    (width > 0 && height > 0).then_some(if sideways { (height, width) } else { (width, height) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_video_grabado_de_lado_mide_como_se_ve() {
        assert_eq!(display_size("width=1280\nheight=720\n"), Some((1280, 720)));
        assert_eq!(display_size("width=720\nheight=1280\nrotation=-90\n"), Some((1280, 720)));
        assert_eq!(display_size("width=720\nheight=1280\nTAG:rotate=270\n"), Some((1280, 720)));
        assert_eq!(display_size("width=1280\nheight=720\nrotation=180\n"), Some((1280, 720)));
        assert_eq!(display_size("N/A"), None);
    }

    #[test]
    fn cada_medida_cae_en_un_cuadro_del_video() {
        for (rate, fps, step) in [
            ([25, 1], 12.5, 2),
            ([30, 1], 15.0, 2),
            ([30_000, 1_001], 14.985, 2),
            ([50, 1], 12.5, 4),
            ([60, 1], 12.0, 5),
        ] {
            let grid = FrameGrid::new(rate, 900.0, 12.5);
            assert_eq!(grid.step, step);
            assert!((grid.fps() - fps).abs() < 1.0e-3, "{}", grid.fps());
            assert!(grid.start_s() <= 900.0 && grid.start_s() > 900.0 - 1.0 / grid.source_fps());
        }
        // Empieza en el cuadro que se ve ahi, aunque su hora venga redondeada al milisegundo.
        assert_eq!(FrameGrid::new([30, 1], 0.095, 12.5).first, 2);
        assert_eq!(FrameGrid::new([30, 1], 0.1, 12.5).first, 3);
        assert_eq!(FrameGrid::new([30_000, 1_001], 0.033, 12.5).first, 1);
    }

    #[test]
    fn encuentra_la_medida_de_un_instante() {
        let grid = FrameGrid::new([30, 1], 1.0, 12.5);
        assert_eq!(grid.sample_at(1.0), Some((0, true)));
        assert_eq!(grid.sample_at(1.0 + 4.0 / 30.0), Some((2, true)));
        assert_eq!(grid.sample_at(1.0 + 5.0 / 30.0), Some((3, false)));
        assert_eq!(grid.sample_at(0.5), None);
    }

    #[test]
    fn solo_usa_un_ritmo_fijo() {
        assert_eq!(steady_rate("30000/1001,45167750/1507097\n"), Some([30_000, 1_001]));
        assert_eq!(steady_rate("50/1,50/1\r\n"), Some([50, 1]));
        assert_eq!(steady_rate("60/1,27/1"), None);
        assert_eq!(steady_rate("0/0,0/0"), None);
        assert_eq!(steady_rate(""), None);
    }

    #[test]
    fn reconoce_los_cuadros_repetidos() {
        let same = |changes: &[f32]| describe_images(changes, std::iter::empty());
        // De 25 a 30 por segundo: uno de cada seis.
        let mut converted = vec![f32::NAN];
        converted.extend((1..30).map(|i| if i % 6 == 0 { 0.1 } else { 2.0 }));
        assert_eq!(same(&converted), "000000100000100000100000100000");
        // De 25 a 50: uno si, uno no, con un corte en el medio.
        let mut doubled: Vec<f32> = (0..24).map(|i| if i % 2 == 0 { 0.2 } else { 9.0 }).collect();
        doubled[0] = f32::NAN;
        doubled[11] = 80.0;
        assert_eq!(same(&doubled), "001010101010101010101010");
        // Una camara quieta o que arranca despacio no repite nada.
        assert_eq!(same(&[0.1, 0.0, 0.2, 0.1, 0.05, 0.1]), "");
        assert_eq!(same(&[1.0, 1.4, 2.0, 2.6, 3.0, 3.4, 3.6]), "");
        assert_eq!(same(&[]), "");
        // Un corte entre dos medidas cae en el cuadro que mas cambia.
        let cut = [f32::NAN, 2.0, 2.0, 60.0, 2.0, 2.0, 2.0];
        assert_eq!(describe_images(&cut, std::iter::once(1..=4)), "0002000");
        assert_eq!(describe_images(&cut, std::iter::once(9..=12)), "");
    }
}
