//! Ensayo opcional AMF. Solo se publica un archivo completo verificado.
use super::{export::ExportVideoRequest, ffmpeg};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc, LazyLock, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

type Flag = Arc<AtomicBool>;
static JOBS: LazyLock<Mutex<HashMap<String, Flag>>> = LazyLock::new(Default::default);

pub fn cancel(id: &str) -> bool {
    if let Some(flag) = JOBS.lock().unwrap().get(id) {
        flag.store(true, Ordering::Release);
        true
    } else {
        false
    }
}

struct Temp(PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn run(cmd: &mut Command, stop: &AtomicBool) -> Result<(), String> {
    if stop.load(Ordering::Acquire) {
        return Err("Cancelado".into());
    }
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(120);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(status)) => return Err(format!("Proceso nativo: {status}")),
            Ok(None) if Instant::now() < deadline && !stop.load(Ordering::Acquire) => {
                std::thread::sleep(Duration::from_millis(40))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Cancelación o tiempo agotado".into());
            }
        }
    }
}
fn probe(path: &Path, dir: &Path, stop: &AtomicBool) -> Result<serde_json::Value, String> {
    let file = dir.join("streams.json");
    run(ffmpeg::command("ffprobe").args(["-v","error","-show_entries","stream=codec_name,codec_type,pix_fmt,width,height,color_space,color_range,avg_frame_rate,nb_frames,duration:stream_side_data=rotation","-of","json","-o"]).arg(&file).arg(path), stop)?;
    let bytes = fs::read(&file).map_err(|e| e.to_string())?;
    fs::remove_file(file).map_err(|e| e.to_string())?;
    serde_json::from_slice(&bytes).map_err(|e| e.to_string())
}

/// Valores por cuadro y del recorte del césped que espera el compositor.
const POSE: usize = 144;
const GRASS: usize = 260;

fn bytes(values: impl Iterator<Item = f32>) -> Vec<u8> {
    values.flat_map(f32::to_le_bytes).collect()
}

fn perform(
    r: &ExportVideoRequest,
    poses: &[Vec<f32>],
    grass: &[f32],
    stop: &AtomicBool,
    progress: impl Fn(u8),
) -> Result<(), String> {
    let output = Path::new(&r.output_path);
    let n = poses.len();
    if !cfg!(windows)
        || output.exists()
        || !output.is_absolute()
        || !r.hardware_acceleration
        || !r.frames
        || r.segments.len() != 1
        || r.width != 1280
        || r.height != 720
        || r.fps != 50.
        || r.codec != "h264"
        || r.quality != "high"
        || r.pixel_format != "yuv420p"
        || !(1..=6000).contains(&n)
        || poses.iter().any(|p| p.len() != POSE)
        || grass.len() != GRASS
        || poses
            .iter()
            .flatten()
            .chain(grass)
            .any(|v| !v.is_finite() || v.abs() > 100000.)
    {
        return Err("Formato fuera del perfil AMF".into());
    }
    let s = &r.segments[0];
    if s.start_ms < 0.
        || s.start_ms.fract() != 0.
        || s.pad_before_ms != 0.
        || s.pad_after_ms != 0.
        || ((s.end_ms - s.start_ms) / 20.).round() != n as f64
        || (r.audio && !s.has_audio)
    {
        return Err("Tramo incompatible".into());
    }
    let exe = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name("tobby-compositor.exe");
    if !exe.is_file() {
        return Err("Compositor no instalado".into());
    }
    let dir = output
        .parent()
        .ok_or("Sin carpeta")?
        .join(format!(".tobby-{:032x}", rand::random::<u128>()));
    fs::create_dir(&dir).map_err(|e| e.to_string())?;
    let _temp = Temp(dir.clone());
    let input = Path::new(&s.path);
    let info = probe(input, &dir, stop)?;
    let streams = info["streams"].as_array().ok_or("Sin pistas")?;
    let mut videos = streams.iter().filter(|v| v["codec_type"] == "video");
    let v = videos.next().ok_or("Sin vídeo")?;
    if videos.next().is_some()
        || v["codec_name"] != "vp9"
        || v["pix_fmt"] != "yuv420p"
        || v["color_space"] != "bt709"
        || v["color_range"] != "tv"
        || v["width"] != 1280
        || v["height"] != 720
        || v["avg_frame_rate"] != "50/1"
        || v["side_data_list"]
            .as_array()
            .is_some_and(|a| a.iter().any(|d| d["rotation"].as_i64().unwrap_or(0) != 0))
    {
        return Err("Fuente incompatible".into());
    }
    let ivf = dir.join("input.ivf");
    let pose = dir.join("poses.bin");
    let mask = dir.join("cesped.bin");
    let h264 = dir.join("render.h264");
    let mp4 = dir.join("result.mp4");
    fs::write(&pose, bytes(poses.iter().flatten().copied())).map_err(|e| e.to_string())?;
    fs::write(&mask, bytes(grass.iter().copied())).map_err(|e| e.to_string())?;
    let start = (s.start_ms / 1000.).to_string();
    let duration = (n as f64 / 50.).to_string();
    let flags = ["-v", "error", "-xerror", "-nostdin", "-n"];
    progress(5);
    run(
        ffmpeg::command("ffmpeg")
            .args(flags)
            .args(["-ss", &start, "-copyts", "-i"])
            .arg(input)
            .args([
                "-an",
                "-c:v",
                "copy",
                "-to",
                &((s.start_ms + n as f64 * 20.) / 1000.).to_string(),
                "-f",
                "ivf",
            ])
            .arg(&ivf),
        stop,
    )?;
    let mut cmd = Command::new(exe);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    progress(15);
    run(
        cmd.arg(&ivf)
            .arg(&pose)
            .arg(&h264)
            .arg(s.start_ms.to_string())
            .arg(n.to_string())
            .arg(&mask),
        stop,
    )?;
    progress(85);
    let mut mux = ffmpeg::command("ffmpeg");
    mux.args(flags).args(["-framerate", "50", "-i"]).arg(&h264);
    if r.audio {
        mux.args(["-ss", &start, "-t", &duration, "-i"])
            .arg(input)
            .args([
                "-map",
                "0:v",
                "-map",
                "1:a:0",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-ar",
                &r.audio_sample_rate.to_string(),
            ]);
    }
    run(
        mux.args([
            "-c:v",
            "copy",
            "-bsf:v",
            "h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1",
            "-t",
            &duration,
        ])
        .arg(&mp4),
        stop,
    )?;
    progress(95);
    let result = probe(&mp4, &dir, stop)?;
    let streams = result["streams"].as_array().ok_or("Archivo sin pistas")?;
    if streams.len() != 1 + usize::from(r.audio)
        || streams[0]["codec_name"] != "h264"
        || streams[0]["nb_frames"] != n.to_string()
        || streams[0]["width"] != 1280
        || streams[0]["height"] != 720
        || (r.audio && streams[1]["codec_name"] != "aac")
        || streams.iter().any(|x| {
            x["duration"]
                .as_str()
                .and_then(|s| s.parse::<f64>().ok())
                .is_none_or(|d| (d - n as f64 / 50.).abs() > 0.025)
        })
    {
        return Err("Duración o pistas incorrectas".into());
    }
    if stop.load(Ordering::Acquire) {
        return Err("Cancelado".into());
    }
    // En el mismo volumen. Si otro proceso creó el destino, no lo sobrescribe.
    fs::hard_link(mp4, output).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn export_native_clip(
    request: ExportVideoRequest,
    poses: Vec<Vec<f32>>,
    grass: Vec<f32>,
    progress: tauri::ipc::Channel<u8>,
) -> Result<(), String> {
    let id = request.id.clone();
    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut jobs = JOBS.lock().unwrap();
        if jobs.contains_key(&id) {
            return Err("Exportación duplicada".into());
        }
        jobs.insert(id.clone(), stop.clone());
    }
    let res = tokio::task::spawn_blocking(move || {
        perform(&request, &poses, &grass, &stop, |p| {
            let _ = progress.send(p);
        })
    })
    .await;
    JOBS.lock().unwrap().remove(&id);
    res.map_err(|e| e.to_string())?
}
