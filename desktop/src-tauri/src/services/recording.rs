//! Escritura incremental de grabaciones de una cámara local.
//!
//! MediaRecorder entrega un WebM sin índice ni duración: FFprobe lo ve con
//! duración 0 y 1000 cuadros por segundo, y una secuencia lo tomaría como un
//! video vacío. Por eso los bloques se escriben en un archivo temporal y, al
//! terminar, FFmpeg los reempaqueta sin recodificar (`-c copy`, sin pérdida de
//! calidad) al archivo elegido: `.mp4` para H.264 o `.webm` para VP8.
use super::ffmpeg;
use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::State;

struct RecordingFile {
    /// Archivo final que eligió el usuario.
    path: PathBuf,
    /// Bloques tal como llegan de MediaRecorder.
    temp: PathBuf,
    file: File,
}

#[derive(Default)]
pub struct Recordings(Mutex<HashMap<String, RecordingFile>>);

/// Archivo temporal al lado del final: `clip.mp4` → `clip.mp4.grabando.webm`.
fn temp_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".grabando.webm");
    path.with_file_name(name)
}

/// `clip.mp4` o, si ese nombre se ocupó mientras se grababa, `clip (2).mp4`.
fn free_path(path: &Path) -> PathBuf {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let extension = path.extension().unwrap_or_default().to_string_lossy();
    std::iter::once(path.to_path_buf())
        .chain((2..).map(|n| path.with_file_name(format!("{stem} ({n}).{extension}"))))
        .find(|candidate| !candidate.exists())
        .unwrap_or_else(|| path.to_path_buf())
}

/// Reempaqueta `temp` sin recodificar y devuelve dónde quedó: `output` o, si ya hay un archivo
/// con ese nombre, uno libre. Nunca reemplaza archivos. FFmpeg escribe en un archivo propio que
/// se comprueba antes de darlo por bueno: con `-n` sobre uno existente no escribía nada y
/// terminaba sin error, y la grabación se borraba.
pub fn remux(temp: &Path, output: &Path) -> Result<PathBuf, String> {
    let extension = output.extension().unwrap_or_default().to_string_lossy().into_owned();
    let mut name = output.file_name().unwrap_or_default().to_os_string();
    name.push(format!(".terminando.{extension}"));
    let own = output.with_file_name(name);
    let mut command = ffmpeg::command("ffmpeg");
    command
        .args(["-hide_banner", "-nostdin", "-loglevel", "error", "-i"])
        .arg(temp)
        .args(["-map", "0", "-c", "copy"]);
    if extension.eq_ignore_ascii_case("mp4") {
        command.args(["-movflags", "+faststart"]);
    }
    let result = command
        .arg("-y")
        .arg(&own)
        .output()
        .map_err(|e| format!("no se pudo ejecutar FFmpeg: {e}"))?;
    let checked = if result.status.success() {
        super::media::probe(&own).and_then(|media| {
            let recorded = media.has_video && media.duration_ms > 0.0;
            recorded.then_some(()).ok_or_else(|| "el archivo terminado no tiene video".to_string())
        })
    } else {
        Err(String::from_utf8_lossy(&result.stderr).trim().to_string())
    };
    let moved = checked.and_then(|()| {
        let target = free_path(output);
        std::fs::rename(&own, &target).map_err(|e| e.to_string()).map(|()| target)
    });
    if moved.is_err() {
        // Lo que FFmpeg haya dejado a medias no sirve.
        let _ = std::fs::remove_file(&own);
    }
    moved
}

impl Recordings {
    fn start(&self, id: String, path: PathBuf) -> Result<(), String> {
        if id.is_empty() {
            return Err("falta el identificador de la grabación".into());
        }
        let valid = path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("webm") || ext.eq_ignore_ascii_case("mp4"));
        if !valid {
            return Err("la grabación debe guardarse como .mp4 o .webm".into());
        }
        if path.exists() {
            return Err(format!(
                "ya existe '{}'; elige otro nombre para no reemplazarlo",
                path.display()
            ));
        }
        let mut entries = self.0.lock().map_err(|e| e.to_string())?;
        if entries.contains_key(&id) {
            return Err("la grabación ya está iniciada".into());
        }
        let temp = temp_path(&path);
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(|e| format!("no se pudo crear '{}': {e}", temp.display()))?;
        entries.insert(id, RecordingFile { path, temp, file });
        Ok(())
    }

    fn write(&self, id: &str, bytes: &[u8]) -> Result<(), String> {
        if bytes.len() > 8 * 1024 * 1024 {
            return Err("el bloque de grabación supera 8 MB".into());
        }
        let mut entries = self.0.lock().map_err(|e| e.to_string())?;
        let recording = entries.get_mut(id).ok_or("no hay una grabación activa")?;
        recording
            .file
            .write_all(bytes)
            .map_err(|e| format!("no se pudo escribir la grabación: {e}"))
    }

    fn finish(&self, id: &str) -> Result<String, String> {
        let RecordingFile {
            path,
            temp,
            mut file,
        } = self
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .remove(id)
            .ok_or("no hay una grabación activa")?;
        file.flush().map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        drop(file);
        match remux(&temp, &path) {
            Ok(saved) => {
                let _ = std::fs::remove_file(&temp);
                Ok(saved.to_string_lossy().into_owned())
            }
            // Nunca se pierde lo grabado: queda el archivo sin procesar.
            Err(error) => Err(format!(
                "no se pudo terminar el archivo ({error}); la grabación sin procesar quedó en '{}'",
                temp.display()
            )),
        }
    }

    fn cancel(&self, id: &str) -> Result<(), String> {
        if let Some(recording) = self.0.lock().map_err(|e| e.to_string())?.remove(id) {
            drop(recording.file);
            std::fs::remove_file(recording.temp).map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}

#[tauri::command]
pub async fn recording_start(
    id: String,
    output_path: String,
    recordings: State<'_, Arc<Recordings>>,
) -> Result<(), String> {
    let recordings = recordings.inner().clone();
    tauri::async_runtime::spawn_blocking(move || recordings.start(id, PathBuf::from(output_path)))
        .await
        .map_err(|e| e.to_string())?
}

/// Un bloque de la grabación `x-recording-id`, como bytes crudos en el cuerpo
/// (un `Vec<u8>` en JSON llegaría como un arreglo de números, ~4 veces más grande).
#[tauri::command]
pub async fn recording_write(
    request: tauri::ipc::Request<'_>,
    recordings: State<'_, Arc<Recordings>>,
) -> Result<(), String> {
    let id = request
        .headers()
        .get("x-recording-id")
        .and_then(|v| v.to_str().ok())
        .ok_or("falta el id de la grabación")?
        .to_string();
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        _ => return Err("el bloque de grabación debe llegar como bytes".into()),
    };
    let recordings = recordings.inner().clone();
    tauri::async_runtime::spawn_blocking(move || recordings.write(&id, &bytes))
        .await
        .map_err(|e| e.to_string())?
}

/// Cierra la grabación y la reempaqueta; devuelve la ruta del archivo final.
#[tauri::command]
pub async fn recording_finish(
    id: String,
    recordings: State<'_, Arc<Recordings>>,
) -> Result<String, String> {
    let recordings = recordings.inner().clone();
    tauri::async_runtime::spawn_blocking(move || recordings.finish(&id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn recording_cancel(
    id: String,
    recordings: State<'_, Arc<Recordings>>,
) -> Result<(), String> {
    let recordings = recordings.inner().clone();
    tauri::async_runtime::spawn_blocking(move || recordings.cancel(&id))
        .await
        .map_err(|e| e.to_string())?
}

/// Tras un cierre a mitad de una captura: si quedó el temporal, lo reempaqueta en
/// `path`. Devuelve `false` si no había nada que recuperar.
#[tauri::command]
pub async fn recording_recover<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    path: String,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        super::network_paths::check(&app, &path)?;
        let output = PathBuf::from(path);
        let temp = temp_path(&output);
        if !temp.exists() {
            return Ok(false);
        }
        if output.exists() {
            return Err(format!("ya existe '{}'; no se reemplaza", output.display()));
        }
        remux(&temp, &output)?;
        let _ = std::fs::remove_file(&temp);
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::test_support::temp_dir;

    #[test]
    fn recuperar_sin_temporal_no_hace_nada() {
        let dir = temp_dir();
        let output = dir.join("nada.mp4");
        assert!(!tauri::async_runtime::block_on(recording_recover(
            crate::state::test_support::app().handle().clone(),
            output.to_string_lossy().into_owned()
        ))
        .unwrap());
        assert!(!output.exists());
    }

    #[test]
    fn escribe_en_un_temporal_y_no_reemplaza_archivos() {
        let dir = temp_dir();
        let path = dir.join("clip.mp4");
        let recordings = Recordings::default();
        assert!(recordings.start("x".into(), dir.join("clip.avi")).is_err());
        recordings.start("a".into(), path.clone()).unwrap();
        recordings.write("a", b"abc").unwrap();
        recordings.write("a", b"def").unwrap();
        assert_eq!(std::fs::read(temp_path(&path)).unwrap(), b"abcdef");
        // El mismo destino no se puede usar dos veces a la vez.
        assert!(recordings.start("b".into(), path.clone()).is_err());
        // Bytes que no son video: el error conserva lo grabado y avisa dónde quedó.
        let error = recordings.finish("a").unwrap_err();
        assert!(error.contains("grabando.webm"), "{error}");
        assert!(temp_path(&path).exists());
        assert!(!path.exists());
        // Un archivo final ya existente no se reemplaza.
        std::fs::write(dir.join("existe.webm"), b"x").unwrap();
        assert!(recordings
            .start("c".into(), dir.join("existe.webm"))
            .is_err());
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn cancelar_borra_el_archivo_parcial() {
        let dir = temp_dir();
        let path = dir.join("clip.webm");
        let recordings = Recordings::default();
        recordings.start("a".into(), path.clone()).unwrap();
        recordings.write("a", b"parcial").unwrap();
        recordings.cancel("a").unwrap();
        assert!(!temp_path(&path).exists());
        assert!(!path.exists());
        std::fs::remove_dir_all(dir).ok();
    }

    /// Con FFmpeg: otro archivo ocupó el nombre mientras se grababa.
    #[test]
    fn si_el_nombre_se_ocupa_mientras_graba_no_se_pierde_ninguno_de_los_dos() {
        let dir = temp_dir();
        let live = dir.join("vivo.webm");
        let made = ffmpeg::command("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=30:duration=1", "-c:v", "libx264", "-f", "matroska", "-y"])
            .arg(&live)
            .status();
        if !made.is_ok_and(|s| s.success()) {
            eprintln!("sin FFmpeg: se omite");
            return;
        }
        let path = dir.join("clip.mp4");
        let recordings = Recordings::default();
        recordings.start("a".into(), path.clone()).unwrap();
        recordings.write("a", &std::fs::read(&live).unwrap()).unwrap();
        std::fs::write(&path, b"otro archivo").unwrap();
        let saved = PathBuf::from(recordings.finish("a").unwrap());
        assert_eq!(saved, dir.join("clip (2).mp4"));
        assert_eq!(std::fs::read(&path).unwrap(), b"otro archivo");
        assert!(crate::services::media::probe(&saved).unwrap().duration_ms > 800.0);
        assert!(!temp_path(&path).exists());
        std::fs::remove_dir_all(dir).ok();
    }

    /// Con FFmpeg: una grabación "en vivo" sin duración queda con su duración real.
    #[test]
    fn reempaqueta_con_duracion_real() {
        use crate::services::media::probe;
        let dir = temp_dir();
        for (codec, format, output) in [
            ("libx264", "matroska", "h264.mp4"),
            ("libvpx", "webm", "vp8.webm"),
        ] {
            let live = dir.join(format!("{output}.vivo"));
            let made = ffmpeg::command("ffmpeg")
                .args([
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc=size=320x240:rate=30:duration=2",
                    "-c:v",
                    codec,
                    "-f",
                    format,
                    "-live",
                    "1",
                    "-y",
                ])
                .arg(&live)
                .status();
            if !made.is_ok_and(|s| s.success()) {
                eprintln!("sin FFmpeg o sin {codec}: se omite");
                continue;
            }
            let path = dir.join(output);
            let recordings = Recordings::default();
            recordings.start("a".into(), path.clone()).unwrap();
            for chunk in std::fs::read(&live).unwrap().chunks(4096) {
                recordings.write("a", chunk).unwrap();
            }
            assert_eq!(recordings.finish("a").unwrap(), path.to_string_lossy());
            assert!(!temp_path(&path).exists());
            let info = probe(&path).unwrap();
            assert!(
                (info.duration_ms - 2000.0).abs() < 200.0,
                "{output}: duración {}",
                info.duration_ms
            );
            assert!((info.fps - 30.0).abs() < 2.0, "{output}: cps {}", info.fps);
        }
        std::fs::remove_dir_all(dir).ok();
    }
}
