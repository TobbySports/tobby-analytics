//! Lectura de un tramo de video con FFmpeg: cuadros RGB a los fps de trabajo,
//! por una tuberia (sin archivos intermedios ni pasar por el webview).

use std::io::Read;
use std::path::Path;
use std::process::{Child, ChildStdout, Command, Stdio};

pub struct FrameReader {
    child: Child,
    stdout: ChildStdout,
    pub width: usize,
    pub height: usize,
    buffer: Vec<u8>,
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
        Ok(Self { child, stdout, width, height, buffer: vec![0; width * height * 3] })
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
        Ok(Self { child, stdout, width, height, buffer: vec![0; width * height * 3] })
    }

    /// El siguiente cuadro, o `None` al terminar el tramo.
    pub fn next_frame(&mut self) -> std::io::Result<Option<&[u8]>> {
        let mut filled = 0;
        while filled < self.buffer.len() {
            let n = self.stdout.read(&mut self.buffer[filled..])?;
            if n == 0 {
                return Ok(None);
            }
            filled += n;
        }
        Ok(Some(&self.buffer))
    }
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

/// Ancho y alto del primer flujo de video segun ffprobe.
pub fn probe_size(mut ffprobe: Command, video: &Path) -> std::io::Result<(usize, usize)> {
    let out = ffprobe
        .args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0"])
        .arg(video)
        .output()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let mut parts = text.trim().split(',').map(|p| p.trim().parse::<usize>());
    match (parts.next(), parts.next()) {
        (Some(Ok(w)), Some(Ok(h))) if w > 0 && h > 0 => Ok((w, h)),
        _ => Err(std::io::Error::other(format!("ffprobe no dio el tamano del video: {}", text.trim()))),
    }
}
